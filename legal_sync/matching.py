"""Case Matching: link an incoming document to a case in the firm's system.

Scoring is explicit and inspectable. A match is only ever auto-accepted when
the court's own case key (number + year, and court when available) agrees; name
similarity alone can raise confidence but never carries a match on its own,
because attaching a document to the wrong case is the most damaging error this
system can make.
"""
import difflib
from dataclasses import dataclass, field as dc_field

from .textutil import comparison_key, name_key, token_set_ratio

AUTO_MATCH_THRESHOLD = 0.90      # at/above: match applied (still field-gated)
REVIEW_THRESHOLD = 0.55          # at/above: proposed to a human
# below REVIEW_THRESHOLD: reported as unmatched


@dataclass
class MatchCandidate:
    case_id: int
    score: float
    reasons: list = dc_field(default_factory=list)
    blockers: list = dc_field(default_factory=list)


@dataclass
class MatchResult:
    status: str                  # matched | review | ambiguous | unmatched
    case_id: int | None
    score: float
    candidates: list = dc_field(default_factory=list)
    reasons: list = dc_field(default_factory=list)

    @property
    def needs_human(self):
        return self.status in ("review", "ambiguous", "unmatched")


def name_similarity(a: str, b: str) -> float:
    """Max of token-set overlap and character ratio on de-spaced name keys.

    The character ratio catches Arabic spacing variants such as
    "عبدالله" vs "عبد الله", which token overlap alone misses.
    """
    ka, kb = name_key(a), name_key(b)
    if not ka or not kb:
        return 0.0
    char_ratio = difflib.SequenceMatcher(None, ka.replace(" ", ""), kb.replace(" ", "")).ratio()
    return max(token_set_ratio(a, b), char_ratio)


def _party_overlap(doc_names, case_names) -> float:
    if not doc_names or not case_names:
        return 0.0
    best = []
    for dn in doc_names:
        best.append(max((name_similarity(dn, cn) for cn in case_names), default=0.0))
    return sum(best) / len(best)


def score_case(extracted: dict, case: dict) -> MatchCandidate:
    """Score one candidate case against the fields extracted from a document.

    ``extracted`` keys: case_number, case_year, court_name, circuit,
    plaintiffs, defendants (lists). ``case`` is a row from the firm's system.
    """
    cand = MatchCandidate(case_id=case["id"], score=0.0)
    num_doc = (extracted.get("case_number") or "").strip().lstrip("0")
    num_case = str(case.get("case_number") or "").strip().lstrip("0")
    year_doc = str(extracted.get("case_year") or "").strip()
    year_case = str(case.get("case_year") or "").strip()

    if not num_doc or not num_case:
        cand.blockers.append("no_case_number")
        return cand
    if num_doc != num_case:
        cand.blockers.append("case_number_mismatch")
        return cand
    cand.score += 0.55
    cand.reasons.append(f"case_number={num_doc}")

    if year_doc and year_case:
        if year_doc == year_case:
            cand.score += 0.25
            cand.reasons.append(f"case_year={year_doc}")
        else:
            cand.blockers.append("case_year_mismatch")
            cand.score -= 0.45
            cand.reasons.append(f"year differs (doc {year_doc} vs case {year_case})")
    else:
        cand.reasons.append("case_year unavailable")

    court_doc = comparison_key(extracted.get("court_name") or "")
    court_case = comparison_key(case.get("court_name") or "")
    if court_doc and court_case:
        # Court names appear in many shapes ("محكمة أول درجة" vs
        # "محكمة أول درجة - الدائرة التجارية"), so compare by similarity and
        # treat only a clear difference as a blocker.
        court_sim = name_similarity(court_doc, court_case)
        if court_doc in court_case or court_case in court_doc or court_sim >= 0.65:
            cand.score += 0.10
            cand.reasons.append(f"court matches ({court_sim:.2f})")
        elif court_sim <= 0.35:
            cand.score -= 0.15
            cand.blockers.append("court_mismatch")
            cand.reasons.append(f"court differs ({court_sim:.2f})")
        else:
            cand.reasons.append(f"court similarity {court_sim:.2f} (inconclusive)")

    doc_parties = list(extracted.get("plaintiffs") or []) + list(extracted.get("defendants") or [])
    case_parties = list(case.get("parties") or [])
    overlap = _party_overlap(doc_parties, case_parties)
    if doc_parties and case_parties:
        if overlap >= 0.6:
            cand.score += 0.15
            cand.reasons.append(f"party overlap {overlap:.2f}")
        elif overlap <= 0.2:
            cand.score -= 0.25
            cand.blockers.append("party_mismatch")
            cand.reasons.append(f"party overlap only {overlap:.2f}")
        else:
            cand.reasons.append(f"party overlap {overlap:.2f} (weak)")

    cand.score = round(max(0.0, min(1.0, cand.score)), 3)
    return cand


def match(extracted: dict, cases: list) -> MatchResult:
    """Pick the best case for a document, or route it to a human."""
    scored = [score_case(extracted, c) for c in cases]
    scored = [c for c in scored if c.score > 0]
    scored.sort(key=lambda c: c.score, reverse=True)
    if not scored:
        return MatchResult("unmatched", None, 0.0, [],
                           ["No case in the firm's system matches this case number"])

    top = scored[0]
    runner_up = scored[1] if len(scored) > 1 else None
    # Two cases scoring close together means the key is not discriminating.
    if runner_up and (top.score - runner_up.score) < 0.10:
        return MatchResult("ambiguous", None, top.score, scored[:5],
                           ["Two or more cases match equally well — human review required"])
    if top.score >= AUTO_MATCH_THRESHOLD and not top.blockers:
        return MatchResult("matched", top.case_id, top.score, scored[:5], top.reasons)
    if top.score >= REVIEW_THRESHOLD:
        return MatchResult("review", top.case_id, top.score, scored[:5],
                           top.reasons + [f"below auto-match threshold {AUTO_MATCH_THRESHOLD}"]
                           + [f"blocker: {b}" for b in top.blockers])
    return MatchResult("unmatched", None, top.score, scored[:5],
                       ["Best candidate scored too low to propose"] + top.reasons)
