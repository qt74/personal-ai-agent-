# Data mapping — court field to firm field

*Generated from `legal_sync/policy.py` and `legal_sync/extraction.py` on 2026-12-15 12:07 UTC.*
*Do not edit by hand: change the policy table and regenerate.*

`target` is the field in the firm's existing case management system. Those names are
placeholders until the firm supplies its real schema — see [01_FEASIBILITY.md](01_FEASIBILITY.md), 'What we need from the firm'.

| Court field | Arabic label | English label | Target field | Sensitivity | Auto threshold | Overwrite protected | Notifies | Extraction rules |
|---|---|---|---|---|---|---|---|---|
| `case_number` | رقم القضية | Case number | `case.number` | **critical** | n/a (always reviewed) | yes | — | 3 |
| `case_year` | سنة القضية | Case year | `case.year` | **critical** | n/a (always reviewed) | yes | — | 2 |
| `case_type` | نوع القضية | Case type | `case.type` | **sensitive** | 0.92 | no | — | 2 |
| `court_name` | اسم المحكمة | Court name | `case.court` | **sensitive** | 0.92 | no | — | 2 |
| `circuit` | الدائرة | Judicial circuit | `case.circuit` | **routine** | 0.88 | no | — | 2 |
| `registration_date` | تاريخ القيد | Registration date | `case.registered_on` | **sensitive** | 0.92 | yes | — | 1 |
| `case_status` | حالة القضية | Case status | `case.status` | **sensitive** | 0.92 | no | case_status_changed | 1 |
| `next_hearing_date` | موعد الجلسة القادمة | Next hearing date | `case.next_hearing` | **critical** | n/a (always reviewed) | no | hearing_scheduled | 3 |
| `hearing_time` | وقت الجلسة | Hearing time | `case.next_hearing_time` | **critical** | n/a (always reviewed) | no | hearing_scheduled | 1 |
| `hearing_date` | تاريخ الجلسة | Hearing date (held) | `hearing.date` | **sensitive** | 0.92 | no | — | 1 |
| `subject` | موضوع الدعوى | Case subject | `case.subject` | **routine** | 0.88 | no | — | 1 |
| `requests` | الطلبات | Legal requests | `case.requests` | **routine** | 0.90 | no | — | 1 |
| `operative_provisions` | منطوق الحكم | Operative provisions | `judgment.operative_text` | **critical** | n/a (always reviewed) | no | judgment_issued | 2 |
| `judgment_date` | تاريخ الحكم | Judgment date | `judgment.date` | **critical** | n/a (always reviewed) | no | judgment_issued | 1 |
| `court_fees` | الرسوم القضائية | Court fees | `case.fees_total` | **critical** | n/a (always reviewed) | no | fees_recorded | 1 |
| `claim_amount` | قيمة الدعوى | Claim amount | `case.claim_value` | **critical** | n/a (always reviewed) | no | fees_recorded | 1 |
| `receipt_number` | رقم الإيصال | Receipt number | `payment.receipt_no` | **routine** | 0.90 | no | — | 1 |
| `plaintiffs` | المدعون | Plaintiffs | `case.parties.plaintiff` | **sensitive** | 0.92 | yes | — | 1 |
| `defendants` | المدعى عليهم | Defendants | `case.parties.defendant` | **sensitive** | 0.92 | yes | — | 1 |
| `lawyers` | المحامون | Lawyers of record | `case.parties.counsel` | **routine** | 0.90 | no | — | 1 |
| `last_official_update` | آخر تحديث رسمي | Last official update | `case.court_updated_at` | **routine** | 0.85 | no | — | 1 |

## Sensitivity tiers

- **routine** — auto-applied above its confidence threshold. Fields: `circuit`, `subject`, `requests`, `receipt_number`, `lawyers`, `last_official_update`
- **sensitive** — auto-applied only when confident and not overwriting. Fields: `case_type`, `court_name`, `registration_date`, `case_status`, `hearing_date`, `plaintiffs`, `defendants`
- **critical** — always reviewed by a human. Fields: `case_number`, `case_year`, `next_hearing_date`, `hearing_time`, `operative_provisions`, `judgment_date`, `court_fees`, `claim_amount`

## Required fields per document type

A required field that is absent is reported as missing data. It is never guessed.

| Document type | Arabic | Required fields |
|---|---|---|
| `lawsuit_registration` | صحيفة دعوى | `case_number`, `case_year`, `plaintiffs`, `defendants` |
| `hearing_notice` | إشعار جلسة | `case_number`, `next_hearing_date` |
| `hearing_minutes` | محضر جلسة | `case_number` |
| `judgment` | حكم | `case_number`, `operative_provisions`, `judgment_date` |
| `memorandum` | مذكرة | `case_number` |
| `fee_receipt` | إيصال رسوم | `case_number`, `court_fees` |
| `notification` | إعلان | `case_number` |
| `unknown` | غير مصنف | — |

## Fields with notes

- `case_number` — Identity field: used for matching, never rewritten by sync
- `case_year` — Identity field
- `next_hearing_date` — A missed or wrong hearing date can forfeit a client's rights — always reviewed
- `operative_provisions` — Official judgment text — stored verbatim, approved by a lawyer, never summarised in place
- `court_fees` — Financial value — reviewed before it reaches accounting

## Automation boundaries

Actions the system refuses outright, enforced in `policy.assert_allowed`:

- `submit_to_court` — Filing memoranda, requests or appeals with the court
- `pay_fees` — Paying court fees or making any payment
- `delete_original_document` — Deleting or altering an original court document
- `modify_judgment_text` — Editing the official text of a judgment
- `write_back_to_court` — Any write-back to the court platform (phase 1 is one-way)
- `access_unauthorised_case` — Reading a case the firm has not authorised
- `bypass_authentication` — Bypassing CAPTCHA, MFA or any access control
- `legal_advice` — Issuing a legal conclusion or decision in a lawyer's place
- `auto_approve_critical` — Auto-approving a critical field without a human
- `train_on_client_data` — Using client data to train or fine-tune a model
- `external_llm_without_consent` — Sending case documents to an external AI provider without authorisation
