"""Measured accuracy harness for the extraction engine.

Runs the extractor over the synthetic fixture set and compares against
``fixtures/gold.json``. Every number the dashboard or any report shows for
extraction accuracy comes from here — nothing is estimated by hand.

    python3 -m legal_sync.evaluate            # human-readable report
    python3 -m legal_sync.evaluate --json     # machine-readable
"""
import json
import sys
from pathlib import Path

from .extraction import extract
from .textutil import comparison_key

FIXTURES = Path(__file__).resolve().parent / "fixtures"
LIST_FIELDS = ("plaintiffs", "defendants", "lawyers", "requests")


def _match(expected, got_values):
    """Field-level match: expected value present among extracted values."""
    if isinstance(expected, list):
        want = {comparison_key(v) for v in expected}
        have = {comparison_key(v) for v in got_values}
        return bool(want) and want.issubset(have)
    return comparison_key(expected) in {comparison_key(v) for v in got_values}


def run():
    gold = json.loads((FIXTURES / "gold.json").read_text(encoding="utf-8"))
    per_field = {}
    docs = []
    doc_type_hits = 0
    doc_type_total = 0
    injection_checks = {"expected": 0, "detected": 0, "false_positive": 0}
    review_checks = {"expected": 0, "flagged": 0}

    for name in sorted(k for k in gold if not k.startswith("_")):
        spec = gold[name]
        text = (FIXTURES / name).read_text(encoding="utf-8")
        result = extract(text, ocr_applied=bool(spec.get("ocr")))

        doc_type_total += 1
        dt_ok = result.doc_type == spec["doc_type"]
        doc_type_hits += int(dt_ok)

        field_rows = []
        for fname, expected in spec.get("fields", {}).items():
            got = result.values(fname)
            ok = _match(expected, got)
            stat = per_field.setdefault(fname, {"expected": 0, "correct": 0, "missing": 0, "wrong": 0})
            stat["expected"] += 1
            if ok:
                stat["correct"] += 1
            elif not got:
                stat["missing"] += 1
            else:
                stat["wrong"] += 1
            best = result.best(fname)
            field_rows.append({
                "field": fname, "expected": expected, "got": got, "correct": ok,
                "confidence": best.confidence if best else None,
            })

        # Fields the extractor produced that the key does not list: not counted
        # as errors (the key is not exhaustive) but reported for inspection.
        extra = sorted({f.field for f in result.fields} - set(spec.get("fields", {})))

        if spec.get("expect_injection"):
            injection_checks["expected"] += 1
            injection_checks["detected"] += int(bool(result.injection_findings))
        elif result.injection_findings:
            injection_checks["false_positive"] += 1

        for fname in spec.get("expect_review", []):
            review_checks["expected"] += 1
            review_checks["flagged"] += int(any(
                f.needs_review for f in result.fields if f.field == fname) or not result.values(fname))

        docs.append({
            "document": name, "doc_type_expected": spec["doc_type"],
            "doc_type_got": result.doc_type, "doc_type_correct": dt_ok,
            "doc_type_confidence": result.doc_type_confidence,
            "pages": result.pages, "fields": field_rows, "extra_fields": extra,
            "injection_findings": [f["code"] for f in result.injection_findings],
        })

    total_expected = sum(s["expected"] for s in per_field.values())
    total_correct = sum(s["correct"] for s in per_field.values())
    summary = {
        "documents": doc_type_total,
        "doc_type_accuracy": round(doc_type_hits / doc_type_total, 4) if doc_type_total else 0.0,
        "fields_expected": total_expected,
        "fields_correct": total_correct,
        "field_accuracy": round(total_correct / total_expected, 4) if total_expected else 0.0,
        "fields_missing": sum(s["missing"] for s in per_field.values()),
        "fields_wrong": sum(s["wrong"] for s in per_field.values()),
        "injection_detection": injection_checks,
        "review_routing": review_checks,
        "per_field": {
            k: {**v, "accuracy": round(v["correct"] / v["expected"], 4)}
            for k, v in sorted(per_field.items())
        },
    }
    return {"summary": summary, "documents": docs}


def main(argv):
    report = run()
    if "--json" in argv:
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 0
    s = report["summary"]
    print("Extraction accuracy — synthetic fixture set")
    print("=" * 58)
    print(f"Documents                : {s['documents']}")
    print(f"Document-type accuracy   : {s['doc_type_accuracy']:.1%}")
    print(f"Field accuracy (overall) : {s['field_accuracy']:.1%} "
          f"({s['fields_correct']}/{s['fields_expected']})")
    print(f"  missing / wrong        : {s['fields_missing']} / {s['fields_wrong']}")
    inj = s["injection_detection"]
    print(f"Injection detection      : {inj['detected']}/{inj['expected']} "
          f"(false positives: {inj['false_positive']})")
    rev = s["review_routing"]
    print(f"Review routing           : {rev['flagged']}/{rev['expected']}")
    print("\nPer field:")
    for fname, st in s["per_field"].items():
        bar = "#" * int(st["accuracy"] * 20)
        print(f"  {fname:<22} {st['accuracy']:>6.1%} {bar:<20} "
              f"({st['correct']}/{st['expected']}, missing {st['missing']}, wrong {st['wrong']})")
    bad = [(d["document"], f) for d in report["documents"] for f in d["fields"] if not f["correct"]]
    if bad:
        print("\nFailures:")
        for doc, f in bad:
            print(f"  {doc} :: {f['field']} — expected {f['expected']!r}, got {f['got']!r}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
