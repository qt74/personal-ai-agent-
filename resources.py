"""Community resource library — the AI with Hazim collection, wired to agents.

Loads data/resources.json (produced by tools/sync_resources.py), serves it to
the dashboard with search and category filters, and turns any resource into a
ready-to-run task prompt for one of the agents.

Standard library only. Read-only: the dataset is never modified at runtime.
"""
import json
import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA_FILE = ROOT / "data" / "resources.json"

# Which agent a category belongs to, so a resource can be sent to the agent
# that actually handles that kind of work.
CATEGORY_AGENT = {
    "أدوات": "research",
    "وكلاء AI": "research",
    "برومبتات": "chief",
    "أمان": "research",
    "بزنس": "business",
    "تسويق": "business",
    "صناعة محتوى": "business",
    "إنتاجية": "chief",
    "وظائف": "academic",
    "خصوصية": "research",
    "قانون": "business",
}

_ARABIC_DIACRITICS = re.compile(r"[ً-ْـ]")


def normalize(text):
    """Fold case, strip Arabic diacritics/tatweel and unify alef/ya/ta-marbuta.

    Makes "برومبت"/"البرومبتات" and "Claude"/"claude" both findable.
    """
    text = unicodedata.normalize("NFKC", str(text or "")).casefold()
    text = _ARABIC_DIACRITICS.sub("", text)
    for src, dst in (("أإآا", "ا"), ("ى", "ي"), ("ة", "ه"), ("ؤ", "و"), ("ئ", "ي")):
        for ch in src:
            text = text.replace(ch, dst)
    return text


class ResourceLibrary:
    """In-memory index over the bundled resource dataset."""

    def __init__(self, data_file=DATA_FILE):
        self.data_file = Path(data_file)
        self.meta = {}
        self.resources = []
        self._by_slug = {}
        self._haystack = {}
        self.load()

    # -- loading -----------------------------------------------------------
    def load(self):
        if not self.data_file.is_file():
            self.meta, self.resources = {"count": 0, "available": False}, []
            self._by_slug, self._haystack = {}, {}
            return self
        payload = json.loads(self.data_file.read_text(encoding="utf-8"))
        self.resources = payload.get("resources", [])
        self.meta = {k: v for k, v in payload.items() if k != "resources"}
        self.meta["available"] = True
        self._by_slug = {r["slug"]: r for r in self.resources}
        self._haystack = {
            r["slug"]: normalize(" ".join([
                r.get("title", ""), r.get("summary", ""), r.get("category", ""),
                r.get("category_en", ""), r.get("slug", ""),
                " ".join(r.get("body", [])), " ".join(r.get("links", [])),
            ])) for r in self.resources
        }
        return self

    # -- reading -----------------------------------------------------------
    def summary(self, resource):
        """The card view: everything but the full body."""
        return {k: v for k, v in resource.items() if k != "body"} | {
            "body_lines": len(resource.get("body", [])),
            "agent_id": CATEGORY_AGENT.get(resource.get("category"), "chief"),
        }

    def get(self, slug):
        resource = self._by_slug.get(slug)
        if resource is None:
            return None
        return resource | {"agent_id": CATEGORY_AGENT.get(resource.get("category"), "chief")}

    def categories(self):
        counts = {}
        for r in self.resources:
            key = (r.get("category", ""), r.get("category_en", ""))
            counts[key] = counts.get(key, 0) + 1
        return [{"category": ar, "category_en": en, "count": n}
                for (ar, en), n in sorted(counts.items(), key=lambda kv: -kv[1])]

    def search(self, query="", category="", limit=200):
        """Filter by free text (Arabic or English) and/or exact category."""
        query_norm = normalize(query).strip()
        terms = [t for t in query_norm.split() if t]
        category_norm = normalize(category).strip()
        hits = []
        for resource in self.resources:
            if category_norm and normalize(resource.get("category")) != category_norm \
                    and normalize(resource.get("category_en")) != category_norm:
                continue
            if terms:
                haystack = self._haystack.get(resource["slug"], "")
                if not all(term in haystack for term in terms):
                    continue
            hits.append(self.summary(resource))
            if len(hits) >= limit:
                break
        return hits

    # -- wiring to agents --------------------------------------------------
    def task_prompt(self, slug, question=""):
        """Build an agent prompt that carries the whole resource as context."""
        resource = self.get(slug)
        if resource is None:
            raise KeyError(slug)
        parts = [
            "مورد من مكتبة مجتمع AI with Hazim "
            f"(#{resource['n']} · {resource.get('category', '')}):",
            f"العنوان: {resource['title']}",
            f"الرابط: {resource['url']}",
        ]
        if resource.get("summary"):
            parts.append(f"الوصف: {resource['summary']}")
        if resource.get("body"):
            parts += ["", "محتوى المورد:", "\n".join(resource["body"])]
        if resource.get("links"):
            parts += ["", "الروابط:", "\n".join(f"- {u}" for u in resource["links"])]
        if resource.get("commands"):
            parts += ["", "الأوامر المذكورة:",
                      "\n".join(f"- {c}" for c in resource["commands"])]
        parts += ["", "المطلوب:", question.strip() or
                  "اشرح لي هذا المورد وكيف أستفيد منه خطوة بخطوة في وضعي الحالي، "
                  "واذكر المخاطر أو التكاليف قبل أي تنفيذ. "
                  "لا تنفّذ أي أمر أو تثبيت — اقترح فقط."]
        return "\n".join(parts)

    def task_payload(self, slug, question="", agent_id=None, mode="CONSULT",
                     requires_approval=None):
        """Everything create_task() needs for this resource."""
        resource = self.get(slug)
        if resource is None:
            raise KeyError(slug)
        # Anything that installs or runs code is approval-gated by default.
        gated = bool(resource.get("commands")) or mode == "EXECUTE"
        return {
            "title": f"[مورد #{resource['n']}] {resource['title']}"[:200],
            "agent_id": agent_id or resource["agent_id"],
            "mode": mode,
            "prompt": self.task_prompt(slug, question),
            "requires_approval": gated if requires_approval is None else bool(requires_approval),
        }
