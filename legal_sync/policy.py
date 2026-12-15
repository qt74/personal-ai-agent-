"""Field policy and autonomy boundaries — the system's rulebook.

This module is the single source of truth for:
  * which court field maps to which field in the firm's internal system,
  * how sensitive each field is, and therefore
  * whether an update may be applied automatically or must be approved,
  * what the system is never allowed to do at all.

``docs/DATA_MAPPING.md`` is generated from this table (``python3 -m
legal_sync.gen_docs``) so the document and the running code cannot drift apart.
"""

# Sensitivity tiers
ROUTINE = "routine"        # low legal consequence; auto-apply above threshold
SENSITIVE = "sensitive"    # auto-apply only when confident AND not overwriting
CRITICAL = "critical"      # never auto-applied — a human always approves


class FieldPolicy:
    def __init__(self, field, ar_label, en_label, target, tier,
                 auto_threshold=0.90, never_overwrite=False, notify=None, note=""):
        self.field = field
        self.ar_label = ar_label
        self.en_label = en_label
        self.target = target              # field in the firm's internal system
        self.tier = tier
        self.auto_threshold = auto_threshold
        self.never_overwrite = never_overwrite
        self.notify = notify              # notification kind when it changes
        self.note = note

    @property
    def requires_approval(self):
        return self.tier == CRITICAL

    def as_dict(self):
        return {
            "field": self.field, "ar_label": self.ar_label, "en_label": self.en_label,
            "target": self.target, "tier": self.tier, "auto_threshold": self.auto_threshold,
            "never_overwrite": self.never_overwrite, "requires_approval": self.requires_approval,
            "notify": self.notify, "note": self.note,
        }


FIELD_POLICIES = {p.field: p for p in [
    FieldPolicy("case_number", "رقم القضية", "Case number", "case.number", CRITICAL,
                never_overwrite=True, note="Identity field: used for matching, never rewritten by sync"),
    FieldPolicy("case_year", "سنة القضية", "Case year", "case.year", CRITICAL,
                never_overwrite=True, note="Identity field"),
    FieldPolicy("case_type", "نوع القضية", "Case type", "case.type", SENSITIVE, 0.92),
    FieldPolicy("court_name", "اسم المحكمة", "Court name", "case.court", SENSITIVE, 0.92),
    FieldPolicy("circuit", "الدائرة", "Judicial circuit", "case.circuit", ROUTINE, 0.88),
    FieldPolicy("registration_date", "تاريخ القيد", "Registration date",
                "case.registered_on", SENSITIVE, 0.92, never_overwrite=True),
    FieldPolicy("case_status", "حالة القضية", "Case status", "case.status", SENSITIVE, 0.92,
                notify="case_status_changed"),
    FieldPolicy("next_hearing_date", "موعد الجلسة القادمة", "Next hearing date",
                "case.next_hearing", CRITICAL, notify="hearing_scheduled",
                note="A missed or wrong hearing date can forfeit a client's rights — always reviewed"),
    FieldPolicy("hearing_time", "وقت الجلسة", "Hearing time", "case.next_hearing_time",
                CRITICAL, notify="hearing_scheduled"),
    FieldPolicy("hearing_date", "تاريخ الجلسة", "Hearing date (held)", "hearing.date",
                SENSITIVE, 0.92),
    FieldPolicy("subject", "موضوع الدعوى", "Case subject", "case.subject", ROUTINE, 0.88),
    FieldPolicy("requests", "الطلبات", "Legal requests", "case.requests", ROUTINE, 0.90),
    FieldPolicy("operative_provisions", "منطوق الحكم", "Operative provisions",
                "judgment.operative_text", CRITICAL, notify="judgment_issued",
                note="Official judgment text — stored verbatim, approved by a lawyer, never summarised in place"),
    FieldPolicy("judgment_date", "تاريخ الحكم", "Judgment date", "judgment.date",
                CRITICAL, notify="judgment_issued"),
    FieldPolicy("court_fees", "الرسوم القضائية", "Court fees", "case.fees_total", CRITICAL,
                notify="fees_recorded", note="Financial value — reviewed before it reaches accounting"),
    FieldPolicy("claim_amount", "قيمة الدعوى", "Claim amount", "case.claim_value", CRITICAL,
                notify="fees_recorded"),
    FieldPolicy("receipt_number", "رقم الإيصال", "Receipt number", "payment.receipt_no",
                ROUTINE, 0.90),
    FieldPolicy("plaintiffs", "المدعون", "Plaintiffs", "case.parties.plaintiff", SENSITIVE,
                0.92, never_overwrite=True),
    FieldPolicy("defendants", "المدعى عليهم", "Defendants", "case.parties.defendant",
                SENSITIVE, 0.92, never_overwrite=True),
    FieldPolicy("lawyers", "المحامون", "Lawyers of record", "case.parties.counsel",
                ROUTINE, 0.90),
    FieldPolicy("last_official_update", "آخر تحديث رسمي", "Last official update",
                "case.court_updated_at", ROUTINE, 0.85),
]}

# Fields a document must carry for its type to be considered complete. Anything
# listed here and absent is reported as missing data, never filled in by guess.
REQUIRED_BY_DOC_TYPE = {
    "lawsuit_registration": ("case_number", "case_year", "plaintiffs", "defendants"),
    "hearing_notice": ("case_number", "next_hearing_date"),
    "hearing_minutes": ("case_number",),
    "judgment": ("case_number", "operative_provisions", "judgment_date"),
    "memorandum": ("case_number",),
    "fee_receipt": ("case_number", "court_fees"),
    "notification": ("case_number",),
    "unknown": (),
}

# --------------------------------------------------------------------------
# Hard autonomy boundaries. These are refusals, not preferences.
# --------------------------------------------------------------------------
FORBIDDEN_ACTIONS = {
    "submit_to_court": "Filing memoranda, requests or appeals with the court",
    "pay_fees": "Paying court fees or making any payment",
    "delete_original_document": "Deleting or altering an original court document",
    "modify_judgment_text": "Editing the official text of a judgment",
    "write_back_to_court": "Any write-back to the court platform (phase 1 is one-way)",
    "access_unauthorised_case": "Reading a case the firm has not authorised",
    "bypass_authentication": "Bypassing CAPTCHA, MFA or any access control",
    "legal_advice": "Issuing a legal conclusion or decision in a lawyer's place",
    "auto_approve_critical": "Auto-approving a critical field without a human",
    "train_on_client_data": "Using client data to train or fine-tune a model",
    "external_llm_without_consent": "Sending case documents to an external AI provider without authorisation",
}


class ActionForbidden(PermissionError):
    pass


def assert_allowed(action: str):
    """Raise if an agent attempts an action outside the system's remit."""
    if action in FORBIDDEN_ACTIONS:
        raise ActionForbidden(f"{action}: {FORBIDDEN_ACTIONS[action]} — not permitted by policy")
    return True


# --------------------------------------------------------------------------
# The decision function: apply, review, or reject.
# --------------------------------------------------------------------------
def decide(field, confidence, old_value, new_value, match_status="matched",
           needs_review=False, conflict=False):
    """Return (action, reason) where action is auto_apply | review | reject.

    Conservative by construction: anything unknown, uncertain, conflicting, or
    touching a critical field goes to a human.
    """
    policy = FIELD_POLICIES.get(field)
    if policy is None:
        return "review", f"No policy defined for field '{field}'"
    if match_status != "matched":
        return "review", f"Case match status is '{match_status}'"
    if old_value is not None and str(old_value) == str(new_value):
        return "reject", "Value unchanged"
    if conflict:
        return "review", "Conflicting values extracted for this field"
    if needs_review:
        return "review", "Extractor flagged this value for human confirmation"
    if policy.requires_approval:
        return "review", f"Field is {CRITICAL}: {policy.note or 'requires lawyer approval'}"
    if policy.never_overwrite and old_value not in (None, ""):
        return "review", "Existing value is protected from overwrite"
    if confidence is None or confidence < policy.auto_threshold:
        return "review", (f"Confidence {confidence:.2f} below threshold "
                          f"{policy.auto_threshold:.2f}" if confidence is not None
                          else "No confidence score")
    return "auto_apply", (f"{policy.tier} field, confidence {confidence:.2f} "
                          f"≥ {policy.auto_threshold:.2f}, no existing value conflict")
