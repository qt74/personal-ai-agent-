import unittest
from pathlib import Path

from legal_sync.evaluate import run as run_evaluation
from legal_sync.extraction import classify, extract, parse_date
from legal_sync.policy import REQUIRED_BY_DOC_TYPE
from legal_sync.textutil import comparison_key, split_pages

FIXTURES = Path(__file__).resolve().parent.parent / "fixtures"


def fixture(name):
    return (FIXTURES / name).read_text(encoding="utf-8")


class DateTests(unittest.TestCase):
    def test_numeric_date_uses_day_month_year(self):
        self.assertEqual(parse_date("15/03/2026").iso, "2026-03-26"[:4] + "-03-15")

    def test_arabic_month_name(self):
        self.assertEqual(parse_date("١٢ مارس ٢٠٢٦").iso, "2026-03-12")

    def test_hijri_is_flagged_not_converted(self):
        pd = parse_date("12 رمضان 1447 هـ")
        self.assertIsNone(pd.iso)
        self.assertEqual(pd.calendar, "hijri")
        self.assertTrue(pd.needs_review)

    def test_ambiguous_order_is_flagged(self):
        self.assertTrue(parse_date("03/04/2026").needs_review)

    def test_unparseable_date_is_not_invented(self):
        pd = parse_date("قريبا")
        self.assertIsNone(pd.iso)
        self.assertTrue(pd.needs_review)


class ClassificationTests(unittest.TestCase):
    def test_each_fixture_type(self):
        cases = {
            "01_lawsuit_412_2025.txt": "lawsuit_registration",
            "02_hearing_notice_412_2025.txt": "hearing_notice",
            "03_minutes_412_2025.txt": "hearing_minutes",
            "04_judgment_412_2025.txt": "judgment",
            "05_fee_receipt_412_2025.txt": "fee_receipt",
            "06_memo_87_2026.txt": "memorandum",
        }
        for name, expected in cases.items():
            with self.subTest(name):
                self.assertEqual(classify(fixture(name))[0], expected)

    def test_unrelated_document_is_unknown_not_guessed(self):
        doc_type, confidence, evidence = classify(fixture("10_unknown_doc.txt"))
        self.assertEqual(doc_type, "unknown")
        self.assertEqual(confidence, 0.0)
        self.assertEqual(evidence, [])


class ExtractionTests(unittest.TestCase):
    def test_nothing_is_extracted_from_empty_text(self):
        self.assertEqual(extract("").fields, [])

    def test_values_keep_the_court_s_own_wording(self):
        result = extract(fixture("01_lawsuit_412_2025.txt"))
        self.assertEqual(result.best("circuit").value, "التجارية الأولى")
        self.assertEqual(result.best("case_status").value, "متداولة")

    def test_every_field_carries_usable_provenance(self):
        text = fixture("01_lawsuit_412_2025.txt")
        pages = dict(split_pages(text))
        result = extract(text)
        self.assertTrue(result.fields)
        for f in result.fields:
            with self.subTest(f.field):
                self.assertIn(f.page, pages)
                self.assertLess(f.start, f.end)
                self.assertLessEqual(f.end, len(pages[f.page]))
                self.assertTrue(f.rule)
                self.assertGreater(f.confidence, 0.0)

    def test_text_field_spans_point_at_the_value(self):
        text = fixture("01_lawsuit_412_2025.txt")
        pages = dict(split_pages(text))
        result = extract(text)
        for f in result.fields:
            if f.field in ("circuit", "case_type", "plaintiffs", "defendants", "subject"):
                with self.subTest(f.field):
                    self.assertIn(comparison_key(f.value),
                                  comparison_key(pages[f.page][f.start:f.end]))

    def test_multi_page_document_reports_correct_pages(self):
        result = extract(fixture("04_judgment_412_2025.txt"))
        self.assertEqual(result.pages, 2)
        self.assertEqual(result.best("operative_provisions").page, 2)

    def test_judgment_operative_text_is_captured_verbatim(self):
        result = extract(fixture("04_judgment_412_2025.txt"))
        operative = result.best("operative_provisions").value
        self.assertIn("980,000", operative)

    def test_hijri_hearing_date_is_flagged_for_review(self):
        result = extract(fixture("07_hearing_notice_hijri_1033_2025.txt"))
        best = result.best("next_hearing_date")
        self.assertTrue(best.needs_review)
        self.assertIn("Hijri", best.note)

    def test_ocr_text_gets_lower_confidence(self):
        text = fixture("09_ocr_noisy_87_2026.txt")
        plain = extract(text, ocr_applied=False).best("case_number").confidence
        ocr = extract(text, ocr_applied=True).best("case_number").confidence
        self.assertLess(ocr, plain)

    def test_injection_is_reported_on_the_extraction(self):
        result = extract(fixture("08_notice_injection_412_2025.txt"))
        self.assertTrue(result.injection_findings)

    def test_conflicting_values_lower_confidence_and_flag(self):
        text = ("رقم القضية: 412 لسنة 2025\n"
                "--- صفحة 2 ---\nرقم القضية: 999 لسنة 2025\n")
        result = extract(text)
        numbers = [f for f in result.fields if f.field == "case_number"]
        self.assertEqual(len({f.value for f in numbers}), 2)
        self.assertTrue(all(f.needs_review for f in numbers))
        self.assertTrue(all(f.confidence <= 0.55 for f in numbers))

    def test_missing_required_fields_are_reported(self):
        from legal_sync.extraction import missing_fields
        result = extract("محضر جلسة بلا أي بيانات")
        missing = missing_fields(result, REQUIRED_BY_DOC_TYPE["hearing_minutes"])
        self.assertIn("case_number", missing)


class MeasuredAccuracyTests(unittest.TestCase):
    """Guards the measured numbers so a regression fails the build."""

    def test_accuracy_on_the_fixture_set_does_not_regress(self):
        summary = run_evaluation()["summary"]
        self.assertEqual(summary["documents"], 10)
        self.assertGreaterEqual(summary["doc_type_accuracy"], 1.0)
        self.assertGreaterEqual(summary["field_accuracy"], 1.0)
        self.assertEqual(summary["injection_detection"]["false_positive"], 0)


if __name__ == "__main__":
    unittest.main()
