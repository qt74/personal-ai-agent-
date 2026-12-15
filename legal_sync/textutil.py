"""Arabic/English text normalisation helpers.

Deterministic, dependency-free. Everything here is pure text handling: no AI,
no network. Used by extraction and matching so that both see the same
normalised view of a document.
"""
import re
import unicodedata

# Arabic-Indic and Eastern Arabic-Indic digits -> ASCII
_DIGIT_MAP = {ord(c): str(i) for i, c in enumerate("٠١٢٣٤٥٦٧٨٩")}
_DIGIT_MAP.update({ord(c): str(i) for i, c in enumerate("۰۱۲۳۴۵۶۷۸۹")})

# Tashkeel (harakat) and tatweel
_TASHKEEL = re.compile("[ؐ-ًؚ-ٰٟۖ-ۜ۟-۪ۨ-ۭـ]")

_ALEF = re.compile("[آأإٱ]")       # آ أ إ ٱ -> ا
_YEH = re.compile("[ىی]")                     # ى ی -> ي
_WAW_HAMZA = re.compile("[ؤ]")                     # ؤ -> و
_YEH_HAMZA = re.compile("[ئ]")                     # ئ -> ي
_TEH_MARBUTA = re.compile("ة")                     # ة -> ه

_PUNCT = re.compile(r"[،؛؟٪-٭۔.,;:!?()\[\]{}\"'«»/\\|*_#-]+")
_WS = re.compile(r"\s+")

# Honorifics / role words that are not part of a person's name.
_NAME_STOPWORDS = (
    "السيد", "السيدة", "الشركة", "شركة", "مؤسسة", "المحامي", "المحاميه",
    "الاستاذ", "الاستاذه", "ذ م م", "ذمم", "المحدوده", "المحدودة", "و شركاه",
    "وشركاه", "المدعي", "المدعى", "المدعيه", "عليه", "عليها", "الطاعن",
    "المطعون", "ضده", "ضدها", "بصفته", "بصفتها", "ممثل", "ممثلا",
)


def normalize_digits(text: str) -> str:
    """Convert Arabic-Indic digits to ASCII digits."""
    return (text or "").translate(_DIGIT_MAP)


def strip_diacritics(text: str) -> str:
    return _TASHKEEL.sub("", text or "")


def normalize_arabic(text: str) -> str:
    """Letter-level normalisation: unify alef/yeh/teh-marbuta forms.

    Lossy on purpose — only for comparison keys, never for stored values.
    """
    t = strip_diacritics(unicodedata.normalize("NFKC", text or ""))
    t = _ALEF.sub("ا", t)
    t = _WAW_HAMZA.sub("و", t)
    t = _YEH_HAMZA.sub("ي", t)
    t = _YEH.sub("ي", t)
    t = _TEH_MARBUTA.sub("ه", t)
    return t


def normalize_text(text: str) -> str:
    """Full normalisation used for extraction scanning (digits + letters)."""
    return normalize_digits(normalize_arabic(text))


def comparison_key(text: str) -> str:
    """Aggressive key for fuzzy equality: normalised, de-punctuated, collapsed."""
    t = normalize_text(text).lower()
    t = _PUNCT.sub(" ", t)
    return _WS.sub(" ", t).strip()


def name_key(name: str) -> str:
    """Comparison key for a party name, with honorifics/role words removed."""
    tokens = [tok for tok in comparison_key(name).split() if tok not in _NAME_STOPWORDS]
    tokens = [tok for tok in tokens if len(tok) > 1 or tok.isdigit()]
    return " ".join(tokens)


def token_set_ratio(a: str, b: str) -> float:
    """Jaccard-style similarity over token sets of two names. 0.0 - 1.0."""
    ta, tb = set(name_key(a).split()), set(name_key(b).split())
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / len(ta | tb)


def split_pages(text: str):
    """Split a document into (page_number, page_text) using page markers.

    Recognises the synthetic/OCR convention ``--- صفحة N ---`` / ``--- Page N ---``
    and form-feed. A document with no markers is a single page.
    """
    marker = re.compile(
        r"^[ \t]*-{2,}[ \t]*(?:صفحة|page)[ \t]*([0-9٠-٩]+)[ \t]*-{2,}[ \t]*$",
        re.IGNORECASE | re.MULTILINE,
    )
    hits = list(marker.finditer(text or ""))
    if not hits:
        parts = (text or "").split("\f")
        if len(parts) == 1:
            return [(1, text or "")]
        return [(i + 1, p) for i, p in enumerate(parts)]
    pages = []
    for i, m in enumerate(hits):
        start = m.end()
        end = hits[i + 1].start() if i + 1 < len(hits) else len(text)
        pages.append((int(normalize_digits(m.group(1))), text[start:end]))
    # Text before the first marker (a letterhead, or a document whose first
    # page carries no marker) belongs to the first page — never dropped.
    preamble = text[:hits[0].start()]
    if preamble.strip():
        number, body = pages[0]
        if number <= 1:
            pages[0] = (number, preamble + body)   # letterhead above the marker
        else:
            pages.insert(0, (max(1, number - 1), preamble))
    return pages


def normalize_with_map(text: str):
    """Length-aware normalisation that remembers where each character came from.

    Returns ``(normalised_text, index_map)`` where ``index_map[i]`` is the index
    in the ORIGINAL string of the i-th normalised character. Rules match against
    the normalised text, but the value stored for a case is always sliced from
    the original — the firm's records must hold the court's own wording, not our
    comparison form.
    """
    out, idx = [], []
    for i, ch in enumerate(text or ""):
        if _TASHKEEL.match(ch):           # diacritics and tatweel: dropped
            continue
        mapped = ch
        if ord(ch) in _DIGIT_MAP:
            mapped = _DIGIT_MAP[ord(ch)]
        elif _ALEF.match(ch):
            mapped = "ا"
        elif _WAW_HAMZA.match(ch):
            mapped = "و"
        elif _YEH_HAMZA.match(ch) or _YEH.match(ch):
            mapped = "ي"
        elif _TEH_MARBUTA.match(ch):
            mapped = "ه"
        out.append(mapped)
        idx.append(i)
    return "".join(out), idx


def original_span(index_map, start, end, original_length):
    """Translate a span on normalised text back to a span on the original."""
    if not index_map:
        return 0, 0
    start = max(0, min(start, len(index_map) - 1))
    if end <= start:
        return index_map[start], index_map[start] + 1
    end_idx = min(end, len(index_map)) - 1
    return index_map[start], min(index_map[end_idx] + 1, original_length)
