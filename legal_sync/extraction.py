"""Document Intelligence: classification + structured field extraction.

Deterministic, rule-based, and auditable. Every extracted value carries its
source page, character span, the rule that produced it and a confidence score,
so a reviewer can always jump from a field back to the exact words in the
document. No value is ever invented: if a rule does not fire, the field is
absent (and reported as missing), never guessed.

An optional LLM pass can be layered on top for free-text fields (see
``docs/ARCHITECTURE.md``); it is deliberately NOT required for the fields a
hearing date or a judgment depends on.
"""
import re
from dataclasses import dataclass, field as dc_field, asdict

from .textutil import (normalize_digits, normalize_text, normalize_arabic, normalize_with_map,
                       original_span, split_pages, comparison_key)

# --------------------------------------------------------------------------
# Document types
# --------------------------------------------------------------------------
DOC_TYPES = {
    "lawsuit_registration": ("Lawsuit registration", "صحيفة دعوى"),
    "hearing_notice": ("Hearing notice", "إشعار جلسة"),
    "hearing_minutes": ("Hearing minutes", "محضر جلسة"),
    "judgment": ("Judgment", "حكم"),
    "memorandum": ("Legal memorandum", "مذكرة"),
    "fee_receipt": ("Fee receipt", "إيصال رسوم"),
    "notification": ("Official notification", "إعلان"),
    "unknown": ("Unclassified", "غير مصنف"),
}

# Classification cues: (doc_type, weight, normalised phrase)
_CUES_RAW = [
    ("judgment", 3.0, "منطوق الحكم"),
    ("judgment", 2.5, "حكمت المحكمه"),
    ("judgment", 2.0, "باسم صاحب السمو"),
    ("judgment", 1.5, "الحيثيات"),
    ("hearing_notice", 3.0, "اشعار بموعد جلسه"),
    ("hearing_notice", 2.5, "اشعار جلسه"),
    ("hearing_notice", 2.0, "يرجى الحضور"),
    ("hearing_minutes", 3.0, "محضر جلسه"),
    ("hearing_minutes", 1.5, "وبمناداه الطرفين"),
    ("hearing_minutes", 1.5, "قررت المحكمه تاجيل"),
    ("lawsuit_registration", 3.0, "صحيفه دعوى"),
    ("lawsuit_registration", 2.5, "اشعار قيد دعوى"),
    ("lawsuit_registration", 1.5, "تم قيد الدعوى"),
    ("memorandum", 3.0, "مذكره دفاع"),
    ("memorandum", 2.5, "مذكره جوابيه"),
    ("memorandum", 2.0, "مذكره"),
    ("fee_receipt", 3.0, "ايصال سداد"),
    ("fee_receipt", 2.5, "ايصال رسوم"),
    ("fee_receipt", 2.0, "الرسوم القضائيه"),
    ("notification", 2.5, "اعلان قضائي"),
    # English cues for bilingual documents
    ("judgment", 2.5, "judgment"),
    ("hearing_notice", 2.5, "hearing notice"),
    ("fee_receipt", 2.0, "fee receipt"),
    ("memorandum", 2.0, "memorandum"),
]

_CUES = [(dt, w, normalize_arabic(p)) for dt, w, p in _CUES_RAW]

# --------------------------------------------------------------------------
# Dates
# --------------------------------------------------------------------------
_AR_MONTHS = {
    "يناير": 1, "كانون الثاني": 1, "فبراير": 2, "شباط": 2, "مارس": 3, "اذار": 3,
    "ابريل": 4, "نيسان": 4, "مايو": 5, "ايار": 5, "يونيو": 6, "حزيران": 6,
    "يوليو": 7, "تموز": 7, "اغسطس": 8, "اب": 8, "سبتمبر": 9, "ايلول": 9,
    "اكتوبر": 10, "تشرين الاول": 10, "نوفمبر": 11, "تشرين الثاني": 11,
    "ديسمبر": 12, "كانون الاول": 12,
}
_EN_MONTHS = {m: i + 1 for i, m in enumerate(
    ["january", "february", "march", "april", "may", "june", "july",
     "august", "september", "october", "november", "december"])}
_EN_MONTHS.update({m[:3]: i + 1 for m, i in list(_EN_MONTHS.items())})

# "هـ" (normalisation strips the tatweel), "هجري", or a 13xx/14xx year.
_HIJRI_HINT = re.compile(r"(هـ|هجري|\b1[34][0-9]{2}\b)")
_DATE_NUMERIC = re.compile(r"\b(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{4})\b")
_DATE_ISO = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")
_DATE_WORDS = re.compile(
    r"\b(\d{1,2})\s+([^\W\d_]{2,20}(?:\s+[^\W\d_]{2,10})?)\s+(\d{4})\b", re.UNICODE)

DAY_NAMES = {
    "الاحد": "Sunday", "الاثنين": "Monday", "الثلاثاء": "Tuesday",
    "الاربعاء": "Wednesday", "الخميس": "Thursday",
}


@dataclass
class ParsedDate:
    iso: str | None
    calendar: str           # "gregorian" | "hijri" | "unknown"
    raw: str
    needs_review: bool
    note: str = ""


def parse_date(raw: str) -> ParsedDate:
    """Parse a date string to ISO. Hijri dates are flagged, never converted.

    Converting a Hijri court date to Gregorian changes a legal deadline, so the
    system refuses to do it silently and routes the value to a human.
    """
    text = normalize_text(raw or "")
    # Check the raw string too: normalisation strips the tatweel in "هـ".
    if _HIJRI_HINT.search(text) or _HIJRI_HINT.search(raw or ""):
        return ParsedDate(None, "hijri", raw.strip(), True,
                          "Hijri date — conversion requires lawyer confirmation")
    m = _DATE_ISO.search(text)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
        return _build(y, mo, d, raw)
    m = _DATE_NUMERIC.search(text)
    if m:
        a, b, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
        # Qatari/Gulf court convention is DD/MM/YYYY.
        if a > 12 and b <= 12:
            d, mo = a, b
        elif b > 12 and a <= 12:
            d, mo = b, a
        else:
            d, mo = a, b
            if a <= 12 and b <= 12 and a != b:
                return _build(y, mo, d, raw,
                              note="Ambiguous day/month order (DD/MM assumed)",
                              needs_review=True)
        return _build(y, mo, d, raw)
    m = _DATE_WORDS.search(text)
    if m:
        d, word, y = int(m.group(1)), m.group(2).strip(), int(m.group(3))
        mo = _AR_MONTHS.get(word) or _EN_MONTHS.get(word.lower())
        if mo:
            return _build(y, mo, d, raw)
    return ParsedDate(None, "unknown", (raw or "").strip(), True, "Unrecognised date format")


def _build(y, mo, d, raw, note="", needs_review=False) -> ParsedDate:
    if not (1 <= mo <= 12 and 1 <= d <= 31 and 1900 <= y <= 2200):
        return ParsedDate(None, "unknown", (raw or "").strip(), True, "Date out of range")
    return ParsedDate(f"{y:04d}-{mo:02d}-{d:02d}", "gregorian", (raw or "").strip(),
                      needs_review, note)


# --------------------------------------------------------------------------
# Field rules
# --------------------------------------------------------------------------
@dataclass
class Rule:
    field: str
    pattern: str
    base_confidence: float
    doc_types: tuple = ()        # empty = all
    kind: str = "text"           # text | date | money | int | list
    group: int = 1
    multi: bool = False
    flags: int = re.MULTILINE
    note: str = ""

    def compiled(self):
        # Patterns are authored in natural Arabic orthography but matched
        # against normalised text, so normalise the literals the same way
        # (regex metacharacters are ASCII and pass through untouched).
        return re.compile(normalize_arabic(self.pattern), self.flags)


# Arabic label patterns. Written against *normalised* text (see textutil).
RULES = [
    Rule("case_number", r"رقم (?:القضيه|الدعوى|الطعن)\s*[:：]?\s*([0-9]{1,8})", 0.96),
    Rule("case_number", r"(?:القضيه|الدعوى) رقم\s*[:：]?\s*([0-9]{1,8})", 0.94),
    Rule("case_number", r"case (?:no\.?|number)\s*[:：]?\s*([0-9]{1,8})", 0.90, flags=re.I | re.M),
    Rule("case_year", r"(?:لسنه|لعام)\s*([0-9]{4})", 0.95, kind="int"),
    Rule("case_year", r"رقم (?:القضيه|الدعوى)\s*[:：]?\s*[0-9]{1,8}\s*/\s*([0-9]{4})", 0.95, kind="int"),
    Rule("case_type", r"نوع (?:القضيه|الدعوى)\s*[:：]?\s*(.{2,40}?)\s*$", 0.90),
    Rule("case_type", r"دعوى\s+(مدنيه|تجاريه|عماليه|جزائيه|اداريه|ايجاريه|اسريه)", 0.80),
    # Capture the word "محكمة" too, so the stored value matches the court
    # name as the firm records it rather than a bare fragment.
    Rule("court_name", r"((?:محكمة|المحكمة)\s+(?:الاستئناف|التمييز|أول درجة|الأسرة|العمالية|الإدارية|المدنية|التجارية)[^\n,،\-–—]{0,20})", 0.90),
    Rule("court_name", r"امام\s+(محكمه[^\n,،]{2,40})", 0.85),
    # Labelled form ("الدائرة: ...") is authoritative; the page header
    # often carries only a shortened circuit name, so it scores lower.
    Rule("circuit", r"الدائرة\s*[:：]\s*([^\n,،]{2,40})", 0.94),
    Rule("circuit", r"(?:الدائرة|دائرة)\s+([^\n,،:：]{2,40})", 0.76),
    Rule("registration_date", r"تاريخ (?:القيد|التسجيل|قيد الدعوى)\s*[:：]?\s*([^\n]{6,40})", 0.93, kind="date"),
    Rule("next_hearing_date", r"(?:موعد|تاريخ) (?:الجلسه القادمه|الجلسه)\s*[:：]?\s*([^\n]{6,60})", 0.93, kind="date"),
    Rule("next_hearing_date", r"تاجيل (?:الدعوى|القضيه|نظر الدعوى) (?:الى|ل)\s*(?:جلسه)?\s*([^\n]{6,60})", 0.90, kind="date"),
    Rule("next_hearing_date", r"(?:حدد|تحدد|يحدد)ت?\s+جلسه\s*(?:بتاريخ)?\s*([^\n]{6,60})", 0.88, kind="date"),
    Rule("hearing_date", r"(?:جلسه|بجلسه) (?:يوم )?([^\n]{6,60}?)(?:\s*الموافق\s*([^\n]{6,30}))?$", 0.70, kind="date",
         doc_types=("hearing_minutes",)),
    Rule("hearing_time", r"(?:الساعه|في تمام الساعه)\s*[:：]?\s*([0-9]{1,2}(?:[:.][0-9]{2})?\s*(?:صباحا|مساء|ص|م)?)", 0.88),
    Rule("case_status", r"حاله (?:القضيه|الدعوى)\s*[:：]?\s*([^\n,،]{2,40})", 0.92),
    Rule("subject", r"(?:موضوع (?:الدعوى|القضيه)|الموضوع)\s*[:：]?\s*([^\n]{3,300})", 0.90),
    Rule("requests", r"(?:الطلبات|يطلب المدعي|طلبات المدعي)\s*[:：]?\s*([^\n]{3,400})", 0.85, multi=True),
    Rule("operative_provisions", r"منطوق الحكم\s*[:：]?\s*([\s\S]{10,1200}?)(?:\n\s*\n|$)", 0.92,
         doc_types=("judgment",)),
    Rule("operative_provisions", r"حكمت المحكمه\s*[:：]?\s*([\s\S]{10,1200}?)(?:\n\s*\n|$)", 0.90,
         doc_types=("judgment",)),
    Rule("judgment_date", r"(?:صدر|صدور) (?:هذا )?الحكم (?:بتاريخ|في)\s*([^\n]{6,40})", 0.92, kind="date",
         doc_types=("judgment",)),
    Rule("court_fees", r"(?:الرسوم القضائيه|رسوم القضيه|اجمالي الرسوم|المبلغ المسدد)\s*[:：]?\s*([0-9.,]{1,15})", 0.93,
         kind="money"),
    Rule("claim_amount", r"(?:قيمه الدعوى|المبلغ المطالب به)\s*[:：]?\s*([0-9.,]{1,18})", 0.92, kind="money"),
    Rule("receipt_number", r"رقم (?:الايصال|السند)\s*[:：]?\s*([A-Za-z0-9\-]{2,20})", 0.92,
         doc_types=("fee_receipt",)),
    Rule("plaintiffs", r"(?:المدعي|المدعيه|الطاعن)\s*(?:/|:|：)\s*([^\n]{3,120})", 0.90, multi=True),
    Rule("defendants", r"(?:المدعى عليه|المدعي عليه|المدعى عليها|المطعون ضده)\s*(?:/|:|：)\s*([^\n]{3,120})", 0.90,
         multi=True),
    Rule("lawyers", r"(?:المحامي|وكيل المدعي|وكيل المدعى عليه|الاستاذ)\s*(?:/|:|：)\s*([^\n]{3,80})", 0.85, multi=True),
    Rule("last_official_update", r"(?:اخر تحديث|تاريخ التحديث)\s*[:：]?\s*([^\n]{6,40})", 0.90, kind="date"),
]

_MONEY_CLEAN = re.compile(r"[^\d.]")
_RULE_CACHE = {}


def _compiled(rule: "Rule"):
    key = id(rule)
    if key not in _RULE_CACHE:
        _RULE_CACHE[key] = rule.compiled()
    return _RULE_CACHE[key]


@dataclass
class ExtractedField:
    field: str
    value: str
    raw: str
    page: int
    start: int
    end: int
    confidence: float
    rule: str
    needs_review: bool = False
    note: str = ""

    def as_dict(self):
        return asdict(self)


@dataclass
class ExtractionResult:
    doc_type: str
    doc_type_confidence: float
    doc_type_evidence: list = dc_field(default_factory=list)
    fields: list = dc_field(default_factory=list)
    pages: int = 1
    injection_findings: list = dc_field(default_factory=list)
    ocr_applied: bool = False

    def value(self, name):
        vals = self.values(name)
        return vals[0] if vals else None

    def values(self, name):
        return [f.value for f in self.fields if f.field == name]

    def best(self, name):
        cands = [f for f in self.fields if f.field == name]
        return max(cands, key=lambda f: f.confidence) if cands else None

    def as_dict(self):
        return {
            "doc_type": self.doc_type,
            "doc_type_confidence": round(self.doc_type_confidence, 3),
            "doc_type_evidence": self.doc_type_evidence,
            "pages": self.pages,
            "ocr_applied": self.ocr_applied,
            "injection_findings": self.injection_findings,
            "fields": [f.as_dict() for f in self.fields],
        }


def classify(text: str):
    """Return (doc_type, confidence 0-1, evidence list)."""
    norm = normalize_text(text or "").lower()
    scores, evidence = {}, {}
    for doc_type, weight, phrase in _CUES:
        if phrase and phrase in norm:
            scores[doc_type] = scores.get(doc_type, 0.0) + weight
            evidence.setdefault(doc_type, []).append(phrase)
    if not scores:
        return "unknown", 0.0, []
    best = max(scores, key=scores.get)
    total = sum(scores.values())
    # Confidence: share of evidence for the winner, damped by absolute weight.
    share = scores[best] / total
    strength = min(1.0, scores[best] / 4.0)
    return best, round(0.45 * share + 0.55 * strength, 3), evidence[best]


def _postprocess(rule: Rule, raw: str):
    """Return (value, needs_review, note) for a captured string."""
    raw = (raw or "").strip().strip("،,.:;-")
    if rule.kind in ("money", "int"):
        raw = normalize_digits(raw)
    if rule.kind == "date":
        pd = parse_date(raw)
        return (pd.iso or pd.raw), pd.needs_review, (pd.note + (f" [{pd.calendar}]" if pd.calendar != "gregorian" else ""))
    if rule.kind == "money":
        cleaned = _MONEY_CLEAN.sub("", raw.replace(",", ""))
        if not cleaned or cleaned.count(".") > 1:
            return raw, True, "Unparseable amount"
        try:
            return f"{float(cleaned):.2f}", False, ""
        except ValueError:
            return raw, True, "Unparseable amount"
    if rule.kind == "int":
        digits = re.sub(r"\D", "", raw)
        return (digits, False, "") if digits else (raw, True, "No digits found")
    return re.sub(r"\s+", " ", raw), False, ""


def extract(text: str, doc_type: str | None = None, ocr_applied: bool = False) -> ExtractionResult:
    """Extract structured fields from a document's plain text."""
    from .security import scan_for_injection  # local import: avoids cycle at import time

    detected, dt_conf, dt_evidence = classify(text)
    doc_type = doc_type or detected
    result = ExtractionResult(
        doc_type=doc_type, doc_type_confidence=dt_conf, doc_type_evidence=dt_evidence,
        injection_findings=scan_for_injection(text), ocr_applied=ocr_applied)

    pages = split_pages(text or "")
    result.pages = len(pages)
    seen = set()
    for page_no, page_text in pages:
        norm, index_map = normalize_with_map(page_text)
        for rule in RULES:
            if rule.doc_types and doc_type not in rule.doc_types:
                continue
            rx = _compiled(rule)
            matches = rx.finditer(norm) if rule.multi else ([m] if (m := rx.search(norm)) else [])
            for m in matches:
                o_start, o_end = original_span(index_map, m.start(rule.group),
                                               m.end(rule.group), len(page_text))
                value, needs_review, note = _postprocess(rule, page_text[o_start:o_end])
                if not value:
                    continue
                key = (rule.field, comparison_key(value))
                if key in seen:
                    continue
                seen.add(key)
                conf = rule.base_confidence
                if ocr_applied:
                    conf *= 0.88          # OCR text is measurably noisier
                if needs_review:
                    conf *= 0.70
                result.fields.append(ExtractedField(
                    field=rule.field, value=value,
                    raw=page_text[original_span(index_map, m.start(), m.end(),
                                                len(page_text))[0]:
                                  original_span(index_map, m.start(), m.end(),
                                                len(page_text))[1]].strip()[:200],
                    page=page_no, start=o_start, end=o_end,
                    confidence=round(min(conf, 0.99), 3),
                    rule=f"{rule.field}:{RULES.index(rule)}",
                    needs_review=needs_review, note=note or rule.note,
                ))
    _flag_conflicts(result)
    return result


def _flag_conflicts(result: ExtractionResult):
    """Mark single-valued fields that got two different values."""
    single = ("case_number", "case_year", "court_fees", "claim_amount",
              "next_hearing_date", "judgment_date", "registration_date", "case_status")
    for name in single:
        cands = [f for f in result.fields if f.field == name]
        distinct = {comparison_key(f.value) for f in cands}
        if len(distinct) > 1:
            for f in cands:
                f.needs_review = True
                f.confidence = round(min(f.confidence, 0.55), 3)
                f.note = (f.note + " | Conflicting values found for this field").strip(" |")


def missing_fields(result: ExtractionResult, required):
    """Required fields with no extracted value — reported, never invented."""
    present = {f.field for f in result.fields}
    return [name for name in required if name not in present]
