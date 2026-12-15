import unittest

from legal_sync import policy
from legal_sync.matching import AUTO_MATCH_THRESHOLD, match, name_similarity

CASES = [
    {"id": 1, "case_number": "412", "case_year": "2025", "court_name": "محكمة أول درجة",
     "parties": ["شركة الخليج للمقاولات ذ.م.م", "شركة النهضة للتجارة العامة"]},
    {"id": 2, "case_number": "412", "case_year": "2026", "court_name": "محكمة أول درجة",
     "parties": ["سالم النعيمي"]},
    {"id": 3, "case_number": "87", "case_year": "2026", "court_name": "محكمة أول درجة",
     "parties": ["ماجد عبد الله الكواري"]},
]


class MatchingTests(unittest.TestCase):
    def test_spacing_variants_of_a_name_still_match(self):
        self.assertGreater(name_similarity("ماجد عبدالله الكواري",
                                           "ماجد عبد الله الكوارى"), 0.9)

    def test_number_and_year_and_parties_give_a_confident_match(self):
        m = match({"case_number": "412", "case_year": "2025",
                   "plaintiffs": ["شركة الخليج للمقاولات ذ.م.م"], "defendants": []}, CASES)
        self.assertEqual(m.status, "matched")
        self.assertEqual(m.case_id, 1)
        self.assertGreaterEqual(m.score, AUTO_MATCH_THRESHOLD)

    def test_missing_year_between_two_same_numbered_cases_is_ambiguous(self):
        m = match({"case_number": "412", "case_year": None, "plaintiffs": [], "defendants": []}, CASES)
        self.assertEqual(m.status, "ambiguous")
        self.assertIsNone(m.case_id)

    def test_unknown_case_number_is_unmatched(self):
        m = match({"case_number": "999", "case_year": "2025", "plaintiffs": [], "defendants": []}, CASES)
        self.assertEqual(m.status, "unmatched")
        self.assertIsNone(m.case_id)

    def test_document_with_no_case_number_never_matches(self):
        m = match({"case_number": None, "case_year": "2025",
                   "plaintiffs": ["شركة الخليج للمقاولات ذ.م.م"], "defendants": []}, CASES)
        self.assertEqual(m.status, "unmatched")

    def test_wrong_parties_block_an_otherwise_matching_number(self):
        m = match({"case_number": "412", "case_year": "2025",
                   "plaintiffs": ["شخص آخر تماما"], "defendants": ["جهة مختلفة"]}, CASES)
        self.assertNotEqual(m.status, "matched")


class PolicyTests(unittest.TestCase):
    def test_critical_fields_never_auto_apply(self):
        for field in ("next_hearing_date", "operative_provisions", "court_fees", "judgment_date"):
            with self.subTest(field):
                action, _ = policy.decide(field, 0.99, None, "x")
                self.assertEqual(action, "review")

    def test_routine_field_auto_applies_when_confident(self):
        action, _ = policy.decide("circuit", 0.95, None, "التجارية الأولى")
        self.assertEqual(action, "auto_apply")

    def test_low_confidence_goes_to_review(self):
        action, _ = policy.decide("circuit", 0.40, None, "x")
        self.assertEqual(action, "review")

    def test_unchanged_value_is_rejected_not_reapplied(self):
        action, _ = policy.decide("circuit", 0.99, "same", "same")
        self.assertEqual(action, "reject")

    def test_protected_field_is_not_overwritten(self):
        action, reason = policy.decide("plaintiffs", 0.99, "الطرف الأول", "طرف آخر")
        self.assertEqual(action, "review")
        self.assertIn("protected", reason)

    def test_unmatched_case_blocks_every_field(self):
        action, _ = policy.decide("circuit", 0.99, None, "x", match_status="unmatched")
        self.assertEqual(action, "review")

    def test_unknown_field_is_never_written_blindly(self):
        action, _ = policy.decide("made_up_field", 0.99, None, "x")
        self.assertEqual(action, "review")

    def test_conflicting_extraction_goes_to_review(self):
        action, _ = policy.decide("circuit", 0.99, None, "x", conflict=True)
        self.assertEqual(action, "review")

    def test_forbidden_actions_raise(self):
        for action in ("pay_fees", "submit_to_court", "delete_original_document",
                       "write_back_to_court", "bypass_authentication"):
            with self.subTest(action):
                with self.assertRaises(policy.ActionForbidden):
                    policy.assert_allowed(action)

    def test_permitted_action_passes(self):
        self.assertTrue(policy.assert_allowed("read_document"))

    def test_every_policy_field_declares_a_target_in_the_firm_system(self):
        for name, pol in policy.FIELD_POLICIES.items():
            with self.subTest(name):
                self.assertTrue(pol.target)
                self.assertIn(pol.tier, (policy.ROUTINE, policy.SENSITIVE, policy.CRITICAL))


if __name__ == "__main__":
    unittest.main()
