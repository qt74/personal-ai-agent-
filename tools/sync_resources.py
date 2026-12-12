#!/usr/bin/env python3
"""Sync the AI with Hazim community library into data/resources.json.

Crawls https://www.hazimai.com/community-resources and every resource page
linked from it, then writes a structured dataset the app serves offline.

Usage:
    python3 tools/sync_resources.py            # refresh data/resources.json
    python3 tools/sync_resources.py --out X    # write somewhere else

Standard library only. Network access to www.hazimai.com is required; the
bundled data/resources.json keeps the app working without it.
"""
import argparse
import html
import json
import re
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INDEX_URL = "https://www.hazimai.com/community-resources"
BASE = "https://www.hazimai.com"
UA = "PersonalAiOS-ResourceSync/1.0"

# Lines that start a shell command we want to surface as "run this".
CMD_RE = re.compile(
    r"^\s*(npx |npm |curl |claude |pip |pip3 |python |python3 |git |docker |"
    r"brew |uv |uvx |bash |sh |wget |cargo |go |yarn |pnpm )")

STOP_LINES = {"شارك المورد مع شخص يحتاجه.", "شوف باقي الموارد"}

CATEGORY_EN = {
    "أدوات": "Tools",
    "وكلاء AI": "AI agents",
    "برومبتات": "Prompts",
    "أمان": "Security",
    "بزنس": "Business",
    "تسويق": "Marketing",
    "صناعة محتوى": "Content",
    "إنتاجية": "Productivity",
    "وظائف": "Careers",
    "خصوصية": "Privacy",
    "قانون": "Legal",
}


def fetch(url, timeout=30):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", "replace")


def text_lines(markup):
    """Visible text of a page, as de-duplicated non-empty lines."""
    stripped = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", markup)
    text = html.unescape(re.sub(r"(?s)<[^>]+>", "\n", stripped))
    lines, prev = [], None
    for line in (x.strip() for x in text.split("\n")):
        if line and line != prev:
            lines.append(line)
        prev = line
    return lines


def slugs_from_index(index_markup):
    found = []
    for match in re.finditer(r'href="/community-resources/([a-z0-9-]+)"',
                             index_markup):
        slug = match.group(1)
        if slug not in found:
            found.append(slug)
    return found


def parse_resource(number, slug, markup):
    lines = text_lines(markup)
    title = lines[0].split(" | ")[0].strip() if lines else slug
    try:
        start = next(i for i, x in enumerate(lines) if "مكتبة المجتمع" in x)
    except StopIteration:
        start = 0
    category = lines[start + 1].strip() if len(lines) > start + 1 else ""
    body = []
    for line in lines[start + 2:]:
        if line in STOP_LINES or line.startswith("لو أفادك، تابعني"):
            break
        body.append(line)
    summary = ""
    for line in body[:4]:
        if len(line) > len(summary) and len(line) > 40:
            summary = line
    links = sorted({u for u in re.findall(r'href="(https?://[^"]+)"', markup)
                    if "hazimai.com" not in u})
    commands = [x for x in body
                if CMD_RE.match(x) and len(x) < 400 and not x.startswith("http")]
    return {
        "n": number,
        "slug": slug,
        "url": f"{BASE}/community-resources/{slug}",
        "category": category,
        "category_en": CATEGORY_EN.get(category, category),
        "title": title,
        "summary": summary,
        "body": body,
        "links": links,
        "commands": commands,
    }


def sync(out_path):
    print(f"index: {INDEX_URL}")
    index_markup = fetch(INDEX_URL)
    slugs = slugs_from_index(index_markup)
    print(f"found {len(slugs)} resources")
    resources, failed = [], []
    for i, slug in enumerate(slugs, 1):
        try:
            resources.append(parse_resource(i, slug, fetch(f"{BASE}/community-resources/{slug}")))
            print(f"  [{i:>2}/{len(slugs)}] {slug}")
        except (urllib.error.URLError, urllib.error.HTTPError, OSError) as exc:
            failed.append(slug)
            print(f"  [{i:>2}/{len(slugs)}] {slug} FAILED: {exc}", file=sys.stderr)
    if not resources:
        raise SystemExit("no resources fetched — nothing written")
    payload = {
        "source": INDEX_URL,
        "source_name": "AI with Hazim — مكتبة المجتمع",
        "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "count": len(resources),
        "categories": sorted({r["category"] for r in resources}),
        "resources": resources,
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=1),
                        encoding="utf-8")
    print(f"wrote {out_path} ({len(resources)} resources"
          f"{', ' + str(len(failed)) + ' failed' if failed else ''})")
    return payload


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", default=str(ROOT / "data" / "resources.json"))
    args = parser.parse_args()
    sync(Path(args.out))


if __name__ == "__main__":
    main()
