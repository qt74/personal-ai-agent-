"""Seed the development database with SYNTHETIC firm-side cases.

These stand in for the records the firm's existing case management system
already holds. Everything here is fabricated for development: no real client,
company, lawyer or case is represented. Baseline manual-entry timings are
placeholders marked as such and are NOT used for any reported figure until the
firm records its own measurements (see docs/KPIS.md).
"""
from .store import Store, now

SYNTHETIC_CASES = [
    dict(internal_ref="FIRM-001", case_number="412", case_year="2025",
         court_name="محكمة أول درجة", circuit="التجارية الأولى",
         case_type="تجارية", status="متداولة", client_name="شركة الخليج للمقاولات ذ.م.م",
         responsible_lawyer="خالد سعيد المري",
         parties=[("شركة الخليج للمقاولات ذ.م.م", "plaintiff"),
                  ("شركة النهضة للتجارة العامة", "defendant")]),
    dict(internal_ref="FIRM-002", case_number="87", case_year="2026",
         court_name="محكمة أول درجة", circuit="العمالية الثانية",
         case_type="عمالية", status="متداولة", client_name="شركة الخليج للمقاولات ذ.م.م",
         responsible_lawyer="نورة أحمد السويدي",
         parties=[("ماجد عبد الله الكواري", "plaintiff"),
                  ("شركة الخليج للمقاولات ذ.م.م", "defendant")]),
    dict(internal_ref="FIRM-003", case_number="1033", case_year="2025",
         court_name="محكمة أول درجة", circuit="المدنية الثالثة",
         case_type="مدنية", status="متداولة", client_name="سالم راشد النعيمي",
         responsible_lawyer="خالد سعيد المري",
         parties=[("سالم راشد النعيمي", "plaintiff"),
                  ("مؤسسة الواحة للخدمات", "defendant")]),
    # Out of scope on purpose: proves least-privilege filtering works.
    dict(internal_ref="FIRM-004", case_number="555", case_year="2025",
         court_name="محكمة أول درجة", circuit="الجزائية",
         case_type="جزائية", status="متداولة", client_name="عميل خارج النطاق",
         responsible_lawyer="غير محدد", sync_enabled=0, parties=[]),
]


def seed(store: Store, with_baselines=False):
    created = []
    for spec in SYNTHETIC_CASES:
        existing = store.one(
            "SELECT id FROM cases WHERE case_number = ? AND case_year = ?",
            (spec["case_number"], spec["case_year"]))
        if existing:
            created.append(existing["id"])
            continue
        created.append(store.add_case(**spec))
    store.set_setting("seeded_at", now())
    store.set_setting("data_source", "synthetic_fixtures")
    if with_baselines:
        # Clearly-labelled placeholders so the KPI panel has a shape to show.
        # Replace with the firm's own stopwatch measurements before use.
        for case_id in created[:3]:
            store.execute(
                "INSERT INTO time_measurements (at, kind, case_id, seconds, recorded_by, note)"
                " VALUES (?,?,?,?,?,?)",
                (now(), "manual_baseline", case_id, 0.0, "placeholder",
                 "PLACEHOLDER — no real baseline recorded yet"))
    return created


if __name__ == "__main__":
    import sys
    db = sys.argv[1] if len(sys.argv) > 1 else "legal_sync.db"
    s = Store(db)
    ids = seed(s)
    print(f"seeded {len(ids)} synthetic cases into {db}")
