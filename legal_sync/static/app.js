/* Legal Sync AI dashboard. No framework, no external requests. */
"use strict";

const I18N = {
  ar: {
    appName: "نظام المزامنة القضائية", syncAll: "مزامنة الكل",
    tabOverview: "نظرة عامة", tabCases: "القضايا", tabReview: "مركز المراجعة",
    tabAgents: "الوكلاء", tabSync: "سجل المزامنة", tabSecurity: "الأمن", tabAudit: "سجل التدقيق",
    upcomingHearings: "الجلسات القادمة", measuredAccuracy: "دقة الاستخراج المقاسة",
    docsByType: "المستندات حسب النوع", pendingApprovals: "تحديثات بانتظار المراجعة",
    reviewHint: "تُعرض القيمة الحالية والقيمة الجديدة ومصدرها (الصفحة والموضع) قبل الاعتماد.",
    boundaries: "حدود الاستقلالية", syncRuns: "عمليات المزامنة", securityEvents: "أحداث أمنية",
    casesInScope: "قضايا ضمن النطاق", documents: "مستندات", autoApplied: "تحديثات تلقائية",
    pendingReview: "بانتظار المراجعة", securityOpen: "تنبيهات أمنية مفتوحة",
    syncRate: "نجاح المزامنة", timeSaved: "الوقت الموفر", approve: "اعتماد", reject: "رفض",
    current: "القيمة الحالية", proposed: "القيمة الجديدة", source: "المصدر", page: "صفحة",
    confidence: "الثقة", none: "لا يوجد", caseNo: "رقم القضية", client: "العميل",
    nextHearing: "الجلسة القادمة", openReviews: "مراجعات مفتوحة", lawyer: "المحامي",
    noItems: "لا توجد عناصر", pause: "إيقاف", resume: "تشغيل", status: "الحالة",
    field: "الحقل", reason: "السبب", at: "التاريخ", actor: "المنفذ", action: "الإجراء",
    runMode: "النوع", docsNew: "مستندات جديدة", applied: "مطبّق", staged: "للمراجعة",
    notMeasured: "لم يُقَس بعد", rollback: "تراجع", history: "السجل",
    devMode: "وضع تطوير محلي: كل الطلبات بصلاحية مدير. لا تعرّض هذا المنفذ للشبكة.",
    synthetic: "مصدر البيانات: مستندات تجريبية مُصطنعة — لا يوجد اتصال بأي نظام محكمة حقيقي.",
  },
  en: {
    appName: "Legal Sync AI", syncAll: "Sync all",
    tabOverview: "Overview", tabCases: "Cases", tabReview: "Review centre",
    tabAgents: "Agents", tabSync: "Sync log", tabSecurity: "Security", tabAudit: "Audit log",
    upcomingHearings: "Upcoming hearings", measuredAccuracy: "Measured extraction accuracy",
    docsByType: "Documents by type", pendingApprovals: "Updates awaiting review",
    reviewHint: "Existing value, proposed value and its source (page and span) are shown before approval.",
    boundaries: "Automation boundaries", syncRuns: "Synchronisation runs", securityEvents: "Security events",
    casesInScope: "Cases in scope", documents: "Documents", autoApplied: "Auto-applied updates",
    pendingReview: "Awaiting review", securityOpen: "Open security alerts",
    syncRate: "Sync success", timeSaved: "Time saved", approve: "Approve", reject: "Reject",
    current: "Current value", proposed: "Proposed value", source: "Source", page: "page",
    confidence: "Confidence", none: "none", caseNo: "Case no.", client: "Client",
    nextHearing: "Next hearing", openReviews: "Open reviews", lawyer: "Lawyer",
    noItems: "Nothing here", pause: "Pause", resume: "Resume", status: "Status",
    field: "Field", reason: "Reason", at: "When", actor: "Actor", action: "Action",
    runMode: "Mode", docsNew: "New documents", applied: "Applied", staged: "Staged",
    notMeasured: "not measured yet", rollback: "Roll back", history: "History",
    devMode: "Local dev mode: every request runs as admin. Do not expose this port.",
    synthetic: "Data source: synthetic fixture documents — no real court system is contacted.",
  },
};

let lang = localStorage.getItem("ls_lang") || "ar";
let overview = null;
const t = (k) => (I18N[lang][k] || k);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function api(path, options) {
  const res = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options?.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function toast(msg, ms = 3200) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add("hidden"), ms);
}

function applyLang() {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  document.getElementById("langBtn").textContent = lang === "ar" ? "EN" : "ع";
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.dataset.i18n;
    const pill = el.querySelector(".pill");
    el.textContent = t(key);
    if (pill) el.appendChild(pill);
  });
}

function table(headers, rows) {
  if (!rows.length) return `<p class="hint">${t("noItems")}</p>`;
  return `<table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
    <tbody>${rows.join("")}</tbody></table>`;
}

/* ---------- views ---------- */
function renderOverview(o) {
  const tm = o.time;
  const saved = tm.time_saved_per_case_seconds;
  const kpis = [
    { v: `${o.cases.in_scope}/${o.cases.total}`, l: t("casesInScope"), sub: `${o.cases.out_of_scope} out of scope` },
    { v: o.documents.total, l: t("documents") },
    { v: o.updates.auto_applied, l: t("autoApplied"), sub: `${o.updates.human_approved} human-approved` },
    { v: o.updates.pending_review, l: t("pendingReview") },
    { v: o.security_open, l: t("securityOpen") },
    { v: o.sync_success_rate.rate === null ? "—" : `${Math.round(o.sync_success_rate.rate * 100)}%`,
      l: t("syncRate"), sub: `${o.sync_success_rate.success}/${o.sync_success_rate.runs} runs` },
    { v: saved === null ? "—" : `${saved}s`, l: t("timeSaved"),
      sub: saved === null ? t("notMeasured") : tm.basis },
  ];
  document.getElementById("kpis").innerHTML = kpis.map((k) =>
    `<div class="kpi"><div class="v">${esc(k.v)}</div><div class="l">${esc(k.l)}</div>
     ${k.sub ? `<div class="sub">${esc(k.sub)}</div>` : ""}</div>`).join("");

  document.getElementById("hearings").innerHTML = table(
    [t("caseNo"), t("nextHearing"), t("status")],
    o.hearings_upcoming.map((h) =>
      `<tr><td>${esc(h.case_number)}/${esc(h.case_year)}</td><td>${esc(h.hearing_date)} ${esc(h.hearing_time || "")}</td>
       <td>${esc(h.status)}</td></tr>`));

  document.getElementById("docTypes").innerHTML = table(
    ["type", "count"], o.documents.by_type.map((d) =>
      `<tr><td>${esc(d.doc_type)}</td><td>${esc(d.c)}</td></tr>`));
}

async function renderAccuracy() {
  const el = document.getElementById("accuracy");
  try {
    const { measured, scope } = await api("/api/accuracy");
    const rows = Object.entries(measured.per_field).map(([f, s]) =>
      `<tr><td>${esc(f)}</td><td>${(s.accuracy * 100).toFixed(0)}%</td>
       <td><div class="bar"><i data-w="${(s.accuracy * 100).toFixed(0)}"></i></div></td>
       <td>${s.correct}/${s.expected}</td></tr>`);
    el.innerHTML =
      `<p class="hint">${esc(scope)}</p>
       <p><strong>${(measured.field_accuracy * 100).toFixed(1)}%</strong>
        (${measured.fields_correct}/${measured.fields_expected}) ·
        doc type ${(measured.doc_type_accuracy * 100).toFixed(0)}% ·
        ${measured.documents} documents</p>` + table(["field", "acc", "", "n"], rows);
    // Widths are applied through the CSSOM, not a style attribute: the page
    // runs under a strict Content-Security-Policy with no inline styles.
    el.querySelectorAll(".bar > i[data-w]").forEach((b) => { b.style.width = `${b.dataset.w}%`; });
  } catch (e) { el.innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
}

async function renderCases() {
  const { cases } = await api("/api/cases");
  document.getElementById("casesList").innerHTML = table(
    [t("caseNo"), t("client"), t("status"), t("documents"), t("nextHearing"), t("openReviews")],
    cases.map((c) => `<tr class="clickable" data-case="${c.id}">
      <td>${esc(c.case_number)}/${esc(c.case_year)}${c.sync_enabled ? "" : " 🔒"}</td>
      <td>${esc(c.client_name || "")}</td><td>${esc(c.status || "")}</td>
      <td>${c.documents}</td><td>${esc(c.next_hearing || "—")}</td>
      <td>${c.open_reviews}</td></tr>`));
  document.querySelectorAll("[data-case]").forEach((tr) =>
    tr.addEventListener("click", () => showCase(tr.dataset.case)));
}

async function showCase(id) {
  const d = await api(`/api/cases/${id}`);
  document.getElementById("caseDetailCard").classList.remove("hidden");
  document.getElementById("caseDetailTitle").textContent =
    `${d.case.case_number}/${d.case.case_year} — ${d.case.client_name || ""}`;
  const current = Object.entries(d.current).map(([f, v]) =>
    `<tr><td>${esc(f)}</td><td>${esc(v.value)}</td>
     <td>${esc(v.source_title || "")} ${v.source_page ? `(${t("page")} ${v.source_page})` : ""}</td>
     <td>${v.confidence ?? "—"}</td><td>${esc(v.approved_by || "")}</td>
     <td><button class="sm danger" data-rollback="${esc(f)}" data-case="${d.case.id}">${t("rollback")}</button></td></tr>`);
  const docs = d.documents.map((x) =>
    `<tr><td>${esc(x.doc_type)}</td><td>${esc(x.title)}</td><td>${esc(x.retrieved_at)}</td>
     <td><code>${esc((x.content_hash || "").slice(0, 10))}</code></td></tr>`);
  document.getElementById("caseDetail").innerHTML =
    `<h2>${t("current")}</h2>` +
    table([t("field"), t("current"), t("source"), t("confidence"), t("actor"), ""], current) +
    `<h2>${t("documents")}</h2>` + table(["type", "title", "retrieved", "hash"], docs);
  document.querySelectorAll("[data-rollback]").forEach((b) =>
    b.addEventListener("click", async () => {
      try {
        await api("/api/rollback", { method: "POST", body: JSON.stringify(
          { case_id: Number(b.dataset.case), field: b.dataset.rollback }) });
        toast("rolled back"); showCase(b.dataset.case); refresh();
      } catch (e) { toast(e.message); }
    }));
}

async function renderReview() {
  const { items } = await api("/api/reviews");
  document.getElementById("reviewCount").textContent = items.length;
  const box = document.getElementById("reviewList");
  if (!items.length) { box.innerHTML = `<p class="hint">${t("noItems")}</p>`; return; }
  box.innerHTML = items.map((it) => {
    const payload = it.payload_json ? JSON.parse(it.payload_json) : {};
    const tier = payload.tier || (it.severity === "high" ? "critical" : "routine");
    return `<div class="review-item">
      <div class="review-head">
        <strong>${esc(it.case_number ? `${it.case_number}/${it.case_year}` : it.kind)}
          ${it.field ? ` · ${esc(it.field)}` : ""}</strong>
        <span><span class="tag ${esc(tier)}">${esc(tier)}</span>
          <span class="tag">${esc(it.kind)}</span>
          ${it.confidence != null ? `<span class="tag">${t("confidence")} ${it.confidence}</span>` : ""}</span>
      </div>
      ${it.field ? `<div class="diff">
        <div><span class="lab">${t("current")}</span><span class="old">${esc(it.old_value ?? t("none"))}</span></div>
        <div><span class="lab">${t("proposed")}</span><span class="new">${esc(it.new_value ?? "")}</span></div>
      </div>` : ""}
      <div class="src">${t("reason")}: ${esc(it.reason || "")}</div>
      ${payload.page ? `<div class="src">${t("source")}: ${t("page")} ${payload.page}
        ${payload.span ? `· ${payload.span[0]}–${payload.span[1]}` : ""}
        ${payload.raw ? `· <code>${esc(String(payload.raw).slice(0, 90))}</code>` : ""}</div>` : ""}
      <div class="actions">
        <button class="sm ok" data-approve="${it.id}">${t("approve")}</button>
        <button class="sm danger" data-reject="${it.id}">${t("reject")}</button>
        ${it.document_id ? `<button class="sm" data-doc="${it.document_id}">${t("source")}</button>` : ""}
      </div></div>`;
  }).join("");
  box.querySelectorAll("[data-approve]").forEach((b) => b.addEventListener("click", () =>
    resolve(b.dataset.approve, "approve")));
  box.querySelectorAll("[data-reject]").forEach((b) => b.addEventListener("click", () =>
    resolve(b.dataset.reject, "reject")));
  box.querySelectorAll("[data-doc]").forEach((b) => b.addEventListener("click", async () => {
    const d = await api(`/api/documents/${b.dataset.doc}`);
    toast(`${d.document.title} · ${d.extraction?.fields?.length || 0} fields · ${d.document.pages}p`, 5000);
  }));
}

async function resolve(id, action) {
  try {
    await api(`/api/reviews/${id}/${action}`, { method: "POST", body: "{}" });
    toast(`${action}d #${id}`);
    renderReview(); refresh();
  } catch (e) { toast(e.message); }
}

async function renderAgents() {
  const { agents } = await api("/api/agents");
  document.getElementById("agentList").innerHTML = table(
    [t("action"), t("status"), "permission", "runs", "errors", "last", ""],
    agents.map((a) => `<tr>
      <td><strong>${esc(lang === "ar" ? a.ar_name : a.en_name)}</strong></td>
      <td>${a.enabled ? "✅" : `⏸ ${esc(a.paused_reason || "")}`}</td>
      <td><code>${esc(a.permission)}</code></td><td>${a.runs_total}</td><td>${a.errors_total}</td>
      <td>${esc(a.last_run_at || "—")}</td>
      <td><button class="sm" data-agent="${esc(a.agent)}" data-on="${a.enabled ? 0 : 1}">
        ${a.enabled ? t("pause") : t("resume")}</button></td></tr>`));
  document.querySelectorAll("[data-agent]").forEach((b) => b.addEventListener("click", async () => {
    try {
      await api(`/api/agents/${b.dataset.agent}/${b.dataset.on === "1" ? "resume" : "pause"}`,
        { method: "POST", body: JSON.stringify({ reason: "paused from dashboard" }) });
      renderAgents();
    } catch (e) { toast(e.message); }
  }));
  const { boundaries } = await api("/api/policy");
  document.getElementById("boundaries").innerHTML = table(["action", "description"],
    Object.entries(boundaries).map(([k, v]) => `<tr><td><code>${esc(k)}</code></td><td>${esc(v)}</td></tr>`));
}

async function renderRuns() {
  const { runs } = await api("/api/sync/runs");
  document.getElementById("runs").innerHTML = table(
    ["#", t("runMode"), t("status"), t("docsNew"), "dup", t("applied"), t("staged"), "ms", t("at")],
    runs.map((r) => `<tr><td>${r.id}</td><td>${esc(r.mode)}</td><td>${esc(r.status)}</td>
      <td>${r.docs_new}</td><td>${r.docs_duplicate}</td><td>${r.fields_applied}</td>
      <td>${r.items_for_review}</td><td>${r.duration_ms ?? ""}</td><td>${esc(r.started_at)}</td></tr>`));
}

async function renderSecurity() {
  const { events } = await api("/api/security");
  document.getElementById("securityList").innerHTML = table(
    [t("at"), "kind", "severity", "document", "detail"],
    events.map((e) => `<tr><td>${esc(e.at)}</td><td>${esc(e.kind)}</td><td>${esc(e.severity)}</td>
      <td>${e.document_id ?? "—"}</td><td><code>${esc(String(e.detail_json).slice(0, 120))}</code></td></tr>`));
}

async function renderAudit() {
  const { entries } = await api("/api/audit?limit=120");
  document.getElementById("auditList").innerHTML = table(
    [t("at"), t("actor"), t("action"), "entity", "detail"],
    entries.map((e) => `<tr><td>${esc(e.at)}</td><td>${esc(e.actor)}</td><td>${esc(e.action)}</td>
      <td>${esc(e.entity || "")} ${esc(e.entity_id || "")}</td>
      <td><code>${esc(String(e.detail_json || "").slice(0, 110))}</code></td></tr>`));
}

const VIEWS = { overview: null, cases: renderCases, review: renderReview, agents: renderAgents,
                sync: renderRuns, security: renderSecurity, audit: renderAudit };

async function refresh() {
  overview = await api("/api/overview");
  document.getElementById("modeBadge").textContent =
    `${overview.connector.name} · ${overview.connector.mode}`;
  const notice = [];
  if (overview.dev_mode) notice.push(t("devMode"));
  if (overview.data_source === "synthetic_fixtures") notice.push(t("synthetic"));
  document.getElementById("sourceNotice").textContent = notice.join("  ");
  document.getElementById("statusDot").className =
    "dot " + (overview.security_open ? "bad" : overview.updates.pending_review ? "busy" : "ok");
  renderOverview(overview);
  const { items } = await api("/api/reviews");
  document.getElementById("reviewCount").textContent = items.length;
}

function showView(name) {
  document.querySelectorAll(".view").forEach((v) => v.classList.add("hidden"));
  document.getElementById(`view-${name}`).classList.remove("hidden");
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  if (VIEWS[name]) VIEWS[name]().catch((e) => toast(e.message));
  if (name === "overview") renderAccuracy();
}

document.getElementById("tabs").addEventListener("click", (e) => {
  if (e.target.dataset.view) showView(e.target.dataset.view);
});
document.getElementById("langBtn").addEventListener("click", () => {
  lang = lang === "ar" ? "en" : "ar";
  localStorage.setItem("ls_lang", lang);
  applyLang(); refresh(); showView(document.querySelector(".tab.active").dataset.view);
});
document.getElementById("syncBtn").addEventListener("click", async (e) => {
  e.target.disabled = true;
  document.getElementById("statusDot").className = "dot busy";
  try {
    const r = await api("/api/sync", { method: "POST", body: JSON.stringify({ mode: "manual" }) });
    toast(`${r.status}: +${r.docs_new} new, ${r.docs_duplicate} duplicate, ` +
          `${r.fields_applied} applied, ${r.fields_staged} staged`, 6000);
  } catch (err) { toast(err.message); }
  e.target.disabled = false;
  refresh(); showView(document.querySelector(".tab.active").dataset.view);
});

applyLang();
refresh().then(() => renderAccuracy()).catch((e) => toast(e.message));
