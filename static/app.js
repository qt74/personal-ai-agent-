"use strict";
const $ = (id) => document.getElementById(id);
const token = localStorage.getItem("app_token") || "";
const headers = () => ({ "Content-Type": "application/json",
  ...(token ? { "X-App-Token": token } : {}) });

const I18N = {
  ar: {
    title: "نظام الشركة الرقمية", finance: "المال", office: "المكتب",
    officeHint: "اضغط على أي موظف لعرض ملفه.", employee: "ملف الموظف",
    close: "إغلاق", approvals: "طابور الموافقات", projects: "المشاريع",
    newTask: "مهمة جديدة", tasks: "المهام", ledger: "السجل المالي",
    voice: "الصوت — مساعد", memory: "الذاكرة", costs: "تكلفة الذكاء الاصطناعي",
    audit: "سجل التدقيق", stopBtn: "إيقاف طارئ", releaseBtn: "تحرير الإيقاف",
    stopOn: "الإيقاف الطارئ مُفعَّل — لا شيء يعمل حتى تحرّره.",
    modeManual: "يدوي", modeSemi: "شبه تلقائي", modeAuto: "مستقل محدود",
    taskTitle: "عنوان المهمة", taskPrompt: "ماذا يجب أن يفعل الموظف؟",
    needsApproval: "تتطلب موافقتي قبل التنفيذ", create: "إنشاء المهمة",
    executeNote: "EXECUTE تعني أثراً في العالم الحقيقي، وتتطلب موافقتك دائماً في كل الأوضاع.",
    projName: "اسم المشروع", projNameAr: "الاسم بالعربية", add: "إضافة",
    noProject: "بدون مشروع", revenue: "إيراد", expense: "مصروف",
    realized: "محقق", projectedOpt: "متوقع", amount: "المبلغ",
    description: "الوصف", record: "تسجيل", memKey: "المفتاح", memValue: "القيمة",
    save: "حفظ", approve: "موافقة", reject: "رفض", run: "تشغيل", del: "حذف",
    none: "لا توجد بيانات.", noData: "لا توجد بيانات",
    capital: "رأس المال المتبقي", revRealized: "الإيراد المحقق",
    expTotal: "إجمالي المصروف", netRealized: "صافي الربح المحقق",
    projectedLine: "متوقع (ليس إيراداً): إيراد {r} · مصروف {e} · صافي {n} ريال",
    capsDay: "اليوم", capsMonth: "الشهر", of: "من",
    readSummary: "اقرأ الملخص اليومي", listen: "🎙️ أمر صوتي",
    voiceNote: "مساعد ذكاء اصطناعي لا موظف بشري. الأوامر الحسّاسة تُعاد عليك للتأكيد قبل التنفيذ.",
    heard: "سمعت", notUnderstood: "لم أفهم الأمر. الأوامر المتاحة: الملخص، الأرباح، إيقاف.",
    confirmStop: "هل تريد تفعيل الإيقاف الطارئ؟ سيتوقف كل شيء.",
    confirmRelease: "هل تريد تحرير الإيقاف الطارئ؟",
    noVoice: "متصفحك لا يدعم الأوامر الصوتية. استخدم Chrome أو Edge.",
    noSpeech: "متصفحك لا يدعم النطق الآلي.",
    permissions: "الصلاحيات", ownerOnly: "صلاحيات المالك فقط (لا يملكها أي موظف)",
    activate: "تنشيط", deactivate: "تعطيل", tokensLbl: "رمز",
    cost: "التكلفة", contributed: "المشاريع التي ساهم فيها", history: "سجل النشاط",
    pastTasks: "المهام السابقة", status: "الحالة", dormantNote: "معطّل",
    tasksDone: "منجزة", tasksOpen: "قيد التنفيذ", net: "الصافي",
    pause: "إيقاف مؤقت", stopProject: "إيقاف", activateProject: "تنشيط",
    st_idle: "متفرّغ", st_working: "يعمل", st_waiting_approval: "ينتظر موافقة",
    st_dormant: "معطّل", st_queued: "في الطابور", st_approved: "معتمدة",
    st_rejected: "مرفوضة", st_running: "قيد التشغيل", st_done: "منجزة",
    st_failed: "فشلت", st_active: "نشط", st_paused: "موقوف مؤقتاً",
    st_stopped: "موقوف",
  },
  en: {
    title: "Personal AI OS", finance: "Money", office: "Office",
    officeHint: "Tap an employee to open their file.", employee: "Employee file",
    close: "Close", approvals: "Approvals queue", projects: "Projects",
    newTask: "New task", tasks: "Tasks", ledger: "Ledger",
    voice: "Voice — Musaid", memory: "Memory", costs: "AI cost",
    audit: "Audit log", stopBtn: "Emergency stop", releaseBtn: "Release stop",
    stopOn: "Emergency stop is engaged — nothing runs until you release it.",
    modeManual: "Manual", modeSemi: "Semi-automatic", modeAuto: "Limited autonomy",
    taskTitle: "Task title", taskPrompt: "What should the employee do?",
    needsApproval: "Requires my approval before running", create: "Create task",
    executeNote: "EXECUTE touches the real world and always needs your approval, in every mode.",
    projName: "Project name", projNameAr: "Arabic name", add: "Add",
    noProject: "No project", revenue: "Revenue", expense: "Expense",
    realized: "Realized", projectedOpt: "Projected", amount: "Amount",
    description: "Description", record: "Record", memKey: "key", memValue: "value",
    save: "Save", approve: "Approve", reject: "Reject", run: "Run", del: "Delete",
    none: "No data yet.", noData: "No data",
    capital: "Capital remaining", revRealized: "Realized revenue",
    expTotal: "Total expenses", netRealized: "Realized net profit",
    projectedLine: "Projected (not income): revenue {r} · expense {e} · net {n} QAR",
    capsDay: "Today", capsMonth: "This month", of: "of",
    readSummary: "Read the daily summary", listen: "🎙️ Voice command",
    voiceNote: "An AI assistant, not a human employee. Sensitive commands are read back for confirmation.",
    heard: "Heard", notUnderstood: "I did not understand. Try: summary, profit, stop.",
    confirmStop: "Engage the emergency stop? Everything halts.",
    confirmRelease: "Release the emergency stop?",
    noVoice: "This browser has no speech recognition. Use Chrome or Edge.",
    noSpeech: "This browser has no speech synthesis.",
    permissions: "Permissions", ownerOnly: "Owner-only powers (no employee holds these)",
    activate: "Activate", deactivate: "Deactivate", tokensLbl: "tokens",
    cost: "Cost", contributed: "Projects contributed to", history: "Activity log",
    pastTasks: "Past tasks", status: "Status", dormantNote: "dormant",
    tasksDone: "done", tasksOpen: "open", net: "net",
    pause: "Pause", stopProject: "Stop", activateProject: "Activate",
    st_idle: "idle", st_working: "working", st_waiting_approval: "waiting approval",
    st_dormant: "dormant", st_queued: "queued", st_approved: "approved",
    st_rejected: "rejected", st_running: "running", st_done: "done",
    st_failed: "failed", st_active: "active", st_paused: "paused",
    st_stopped: "stopped",
  },
};
let lang = localStorage.getItem("lang") || "ar";
const t = (k) => (I18N[lang] && I18N[lang][k]) || k;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Latin digits even in Arabic: the audit log, token counts and IDs are Latin,
// and one screen mixing both numeral systems is harder to read than either.
const LOCALE = () => (lang === "ar" ? "ar-QA-u-nu-latn" : "en-US");
const num = (n, dp = 2) => Number(n || 0).toLocaleString(LOCALE(),
  { maximumFractionDigits: dp });
const qar = (n) => `${num(n)} ${lang === "ar" ? "ر.ق" : "QAR"}`;
/** Translate a machine status into the current language, never a raw token. */
const st = (s) => t(`st_${s}`);

let state = { employees: [], projects: [], openEmployee: null };

async function api(path, options = {}) {
  const res = await fetch(path, { headers: headers(), ...options });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.status);
  return data;
}
const post = (path, body) => api(path, { method: "POST", body: JSON.stringify(body || {}) });

function applyLang() {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  $("lang").textContent = lang === "ar" ? "English" : "العربية";
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll("[data-i18n-ph]").forEach((el) => {
    el.placeholder = t(el.dataset.i18nPh);
  });
}

// ----------------------------------------------------------------- renderers
function renderFinance(fin) {
  const r = fin.realized;
  const cards = [
    [t("capital"), qar(fin.capital_remaining_qar), ""],
    [t("revRealized"), qar(r.revenue_qar), "good"],
    [t("expTotal"), qar(r.total_expense_qar), "warn"],
    [t("netRealized"), qar(r.net_qar), r.net_qar >= 0 ? "good" : "bad"],
  ];
  $("finance").innerHTML = cards.map(([label, value, cls]) => `<div class="stat">
    <small>${esc(label)}</small><b class="${cls}">${esc(value)}</b></div>`).join("");
  const p = fin.projected;
  $("projected").textContent = (p.revenue_qar || p.expense_qar)
    ? t("projectedLine").replace("{r}", p.revenue_qar)
        .replace("{e}", p.expense_qar).replace("{n}", p.net_qar)
    : "";
  if (!fin.has_ledger_data && !r.ai_cost_qar) {
    $("finance").insertAdjacentHTML("beforeend",
      `<div class="stat"><small>${esc(t("noData"))}</small></div>`);
  }
}

function renderCaps(caps) {
  const bar = (label, used, cap, unit) => {
    if (!cap) return "";
    const pct = Math.min(100, (used / cap) * 100);
    const cls = pct >= 100 ? "bad" : pct >= 80 ? "warn" : "good";
    return `<div class="cap"><small>${esc(label)}: ${esc(unit(used))} ${t("of")}
      ${esc(unit(cap))}</small>
      <div class="meter"><span class="${cls}" style="width:${pct}%"></span></div></div>`;
  };
  const money = (n) => `$${Number(n).toFixed(4)}`;
  const toks = (n) => num(n, 0);
  $("caps").innerHTML =
    bar(`${t("capsDay")} $`, caps.day.usd, caps.day.cap_usd, money) +
    bar(`${t("capsDay")} ${t("tokensLbl")}`, caps.day.tokens, caps.day.cap_tokens, toks) +
    bar(`${t("capsMonth")} $`, caps.month.usd, caps.month.cap_usd, money) +
    bar(`${t("capsMonth")} ${t("tokensLbl")}`, caps.month.tokens, caps.month.cap_tokens, toks);
}

function renderOffice(employees) {
  // A 2D office floor. The dot is derived from real task state, not animation.
  $("office").innerHTML = employees.map((e) => `<button class="desk desk-${e.status}"
    onclick="openEmployee('${esc(e.id)}')">
    <span class="dot status-${e.status}"></span>
    <b>${esc(lang === "ar" ? e.name_ar : e.name)}</b>
    <small>${esc(st(e.status))}</small>
    <small class="muted">${e.task_counts.done || 0} ${esc(t("tasksDone"))}</small>
  </button>`).join("");
}

function renderEmployee(e) {
  const perms = e.permissions.length ? e.permissions.join(", ") : "—";
  const projects = e.contributed_projects.length
    ? e.contributed_projects.map((p) => `<div class="muted">
        ${esc(lang === "ar" ? (p.name_ar || p.name) : p.name)} —
        ${p.tasks_done} ${esc(t("tasksDone"))} ·
        ${esc(t("revenue"))}: ${esc(qar(p.project_realized_revenue_qar))}</div>`).join("")
    : `<div class="muted">${esc(t("none"))}</div>`;
  const tasks = e.tasks.length
    ? e.tasks.slice(0, 12).map((x) => `<div class="muted">#${x.id} ${esc(x.title)}
        — ${esc(x.mode)} / ${esc(st(x.status))}</div>`).join("")
    : `<div class="muted">${esc(t("none"))}</div>`;
  const activity = e.activity.length
    ? e.activity.slice(0, 12).map((a) => `<div><span class="muted">${esc(a.created_at)}</span>
        <b>${esc(a.event)}</b></div>`).join("")
    : `<div class="muted">${esc(t("none"))}</div>`;
  $("employee").innerHTML = `
    <h3>${esc(lang === "ar" ? e.name_ar : e.name)}</h3>
    <p>${esc(lang === "ar" ? (e.role_ar || e.role) : e.role)}</p>
    <div class="stats">
      <div class="stat"><small>${esc(t("status"))}</small><b>${esc(st(e.status))}</b></div>
      <div class="stat"><small>${esc(t("cost"))}</small><b>$${Number(e.cost_usd).toFixed(4)}</b></div>
      <div class="stat"><small>${esc(t("tokensLbl"))}</small><b>${num(e.tokens, 0)}</b></div>
    </div>
    <p><b>${esc(t("permissions"))}:</b> ${esc(perms)}</p>
    <p class="muted small">${esc(t("ownerOnly"))}: ${esc((e.owner_only || []).join(", ") || "—")}</p>
    <div class="actions">
      <button class="${e.active ? "danger" : ""}"
        onclick="toggleEmployee('${esc(e.id)}', ${e.active ? "false" : "true"})">
        ${esc(e.active ? t("deactivate") : t("activate"))}</button>
    </div>
    <h4>${esc(t("contributed"))}</h4>${projects}
    <p class="muted small">${esc(e.revenue_attribution_note)}</p>
    <h4>${esc(t("pastTasks"))}</h4>${tasks}
    <h4>${esc(t("history"))}</h4><div class="log">${activity}</div>`;
  $("employee-section").classList.remove("hidden");
}

function taskHtml(task, withActions) {
  const actions = [];
  if (withActions && task.status === "queued") {
    actions.push(`<button onclick="act(${task.id},'approve')">${t("approve")}</button>`,
      `<button class="danger" onclick="act(${task.id},'reject')">${t("reject")}</button>`);
  }
  if (["queued", "approved", "failed"].includes(task.status) &&
      (!task.requires_approval || task.status === "approved")) {
    actions.push(`<button class="secondary" onclick="act(${task.id},'run')">${t("run")}</button>`);
  }
  const project = state.projects.find((p) => p.id === task.project_id);
  return `<div class="task"><b>#${task.id} ${esc(task.title)}</b>
    <div class="muted">${esc(task.agent_id)} · ${esc(task.mode)} · ${esc(st(task.status))}${
      task.requires_approval ? " · 🔒" : ""}${
      project ? ` · ${esc(lang === "ar" ? (project.name_ar || project.name) : project.name)}` : ""}</div>
    <div dir="auto">${esc(task.prompt)}</div>
    ${task.result ? `<pre dir="auto">${esc(task.result)}</pre>` : ""}
    <div class="actions">${actions.join("")}</div></div>`;
}

function renderProjects(projects) {
  $("projects").innerHTML = projects.length ? projects.map((p) => `<div class="card">
    <b>${esc(lang === "ar" ? (p.name_ar || p.name) : p.name)}</b>
    <small class="muted">${esc(st(p.status))}</small>
    <div><small>${esc(t("revenue"))}: ${esc(qar(p.realized_revenue_qar))}</small></div>
    <div><small>${esc(t("net"))}: ${esc(qar(p.realized_net_qar))}</small></div>
    <div><small>${p.tasks_done} ${esc(t("tasksDone"))} · ${p.tasks_open} ${esc(t("tasksOpen"))}</small></div>
    <div class="actions">${p.status === "active"
      ? `<button class="secondary small-btn" onclick="projectStatus(${p.id},'paused')">${t("pause")}</button>
         <button class="danger small-btn" onclick="projectStatus(${p.id},'stopped')">${t("stopProject")}</button>`
      : `<button class="small-btn" onclick="projectStatus(${p.id},'active')">${t("activateProject")}</button>`}
    </div></div>`).join("") : `<p class="muted">${t("none")}</p>`;
}

function fillSelect(el, items, placeholder) {
  const current = el.value;
  el.innerHTML = (placeholder ? `<option value="">${esc(placeholder)}</option>` : "") +
    items.map((i) => `<option value="${esc(i.value)}">${esc(i.label)}</option>`).join("");
  if (current) el.value = current;
}

// -------------------------------------------------------------------- actions
window.act = async (id, action) => {
  try { await post(`/api/tasks/${id}/${action}`); } catch (e) { alert(e.message); }
  refresh();
};
window.openEmployee = async (id) => {
  state.openEmployee = id;
  try {
    const [employee, status] = await Promise.all([
      api(`/api/employees/${id}`), api("/api/status")]);
    employee.owner_only = status.owner_only_powers;
    renderEmployee(employee);
    $("employee-section").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (e) { alert(e.message); }
};
window.toggleEmployee = async (id, activate) => {
  try {
    await post(`/api/employees/${id}/${activate ? "activate" : "deactivate"}`);
    await window.openEmployee(id);
    refresh();
  } catch (e) { alert(e.message); }
};
window.projectStatus = async (id, status) => {
  try { await post(`/api/projects/${id}/status`, { status }); } catch (e) { alert(e.message); }
  refresh();
};
window.delMemory = async (id) => { await api(`/api/memory/${id}`, { method: "DELETE" }); refresh(); };
window.delLedger = async (id) => { await api(`/api/ledger/${id}`, { method: "DELETE" }); refresh(); };

// --------------------------------------------------------------------- voice
function speak(text) {
  if (!("speechSynthesis" in window)) { $("voice-log").textContent = t("noSpeech"); return; }
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = lang === "ar" ? "ar-QA" : "en-US";
  const voice = speechSynthesis.getVoices().find((v) => v.lang.startsWith(utter.lang))
    || speechSynthesis.getVoices().find((v) => v.lang.startsWith(lang === "ar" ? "ar" : "en"));
  if (voice) utter.voice = voice;
  speechSynthesis.cancel();
  speechSynthesis.speak(utter);
}

async function readSummary() {
  const s = await api(`/api/summary?lang=${lang}`);
  $("summary").textContent = s.text;
  speak(s.text);
}

async function handleVoiceCommand(said) {
  const text = said.toLowerCase();
  $("voice-log").textContent = `${t("heard")}: ${said}`;
  const has = (...words) => words.some((w) => text.includes(w));
  if (has("ملخص", "summary", "تقرير")) return readSummary();
  if (has("ربح", "أرباح", "ارباح", "مال", "profit", "money", "revenue")) {
    const fin = await api("/api/finance");
    const r = fin.realized;
    const msg = lang === "ar"
      ? (fin.has_ledger_data || r.ai_cost_qar
        ? `الإيراد المحقق ${r.revenue_qar} ريال، والمصروف ${r.total_expense_qar} ريال، والصافي ${r.net_qar} ريال.`
        : "لا توجد بيانات مالية مسجّلة حتى الآن.")
      : (fin.has_ledger_data || r.ai_cost_qar
        ? `Realized revenue ${r.revenue_qar} riyals, expenses ${r.total_expense_qar}, net ${r.net_qar}.`
        : "No financial data recorded yet.");
    $("summary").textContent = msg;
    return speak(msg);
  }
  // Sensitive: read back and require an explicit confirmation.
  if (has("إيقاف", "ايقاف", "اوقف", "أوقف", "stop", "halt")) {
    const question = t("confirmStop");
    speak(question);
    if (window.confirm(question)) { await post("/api/emergency_stop", { on: true }); refresh(); }
    return;
  }
  $("voice-log").textContent = t("notUnderstood");
  speak(t("notUnderstood"));
}

function startListening() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) { $("voice-log").textContent = t("noVoice"); return; }
  const rec = new Recognition();
  rec.lang = lang === "ar" ? "ar-QA" : "en-US";
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  rec.onresult = (ev) => handleVoiceCommand(ev.results[0][0].transcript).catch(
    (e) => { $("voice-log").textContent = e.message; });
  rec.onerror = (ev) => { $("voice-log").textContent = `${t("heard")}: — ${ev.error}`; };
  rec.start();
}

// -------------------------------------------------------------------- refresh
async function refresh() {
  const [health, employees, projects, tasks, memory, costs, finance, ledger, audit] =
    await Promise.all([
      api("/api/health"), api("/api/employees"), api("/api/projects"),
      api("/api/tasks"), api("/api/memory"), api("/api/costs"),
      api("/api/finance"), api("/api/ledger"), api("/api/audit")]);
  state.employees = employees;
  state.projects = projects;

  $("provider").textContent = `${health.provider} · v${health.version}`;
  $("eco").checked = health.eco;
  $("op-mode").value = health.op_mode;
  $("stop-banner").classList.toggle("hidden", !health.emergency_stop);
  $("stop").textContent = health.emergency_stop ? t("releaseBtn") : t("stopBtn");
  $("stop").dataset.on = health.emergency_stop ? "1" : "0";

  renderFinance(finance);
  renderCaps(costs.caps);
  renderOffice(employees);
  renderProjects(projects);

  fillSelect($("t-agent"), employees.filter((e) => e.active)
    .map((e) => ({ value: e.id, label: lang === "ar" ? e.name_ar : e.name })));
  const projectOptions = projects.map((p) => ({
    value: p.id, label: lang === "ar" ? (p.name_ar || p.name) : p.name }));
  fillSelect($("t-project"), projectOptions, t("noProject"));
  fillSelect($("l-project"), projectOptions, t("noProject"));

  const pending = tasks.filter((x) => x.requires_approval && x.status === "queued");
  $("approvals").innerHTML = pending.length
    ? pending.map((x) => taskHtml(x, true)).join("") : `<p class="muted">${t("none")}</p>`;
  $("tasks").innerHTML = tasks.length
    ? tasks.map((x) => taskHtml(x, false)).join("") : `<p class="muted">${t("none")}</p>`;
  $("memory").innerHTML = memory.length ? memory.map((m) => `<div class="task">
    <b dir="auto">${esc(m.key)}</b>: <span dir="auto">${esc(m.value)}</span>
    <button class="danger small-btn" onclick="delMemory(${m.id})">${t("del")}</button></div>`).join("")
    : `<p class="muted">${t("none")}</p>`;
  $("ledger").innerHTML = ledger.length ? ledger.map((l) => `<div class="task">
    <b class="${l.kind === "revenue" ? "good" : "warn"}">${esc(t(l.kind))}</b>
    ${esc(qar(l.amount))} · ${esc(t(l.state === "realized" ? "realized" : "projectedOpt"))}
    ${l.description ? `· <span dir="auto">${esc(l.description)}</span>` : ""}
    <span class="muted">${esc((l.occurred_at || "").slice(0, 10))}</span>
    <button class="danger small-btn" onclick="delLedger(${l.id})">${t("del")}</button></div>`).join("")
    : `<p class="muted">${t("none")}</p>`;
  $("costs").innerHTML = `<b>$${Number(costs.total_est_usd).toFixed(4)}</b>
    <span class="muted">(${num(costs.total_tokens, 0)} ${t("tokensLbl")})</span>
    ${costs.rate_warning ? `<p class="note">${esc(costs.rate_warning)}</p>` : ""}` +
    costs.entries.slice(0, 20).map((c) => `<div class="muted small">#${c.task_id}
      ${esc(c.provider)}/${esc(c.model)} ${c.input_tokens}+${c.output_tokens}
      · $${Number(c.est_cost_usd).toFixed(4)}</div>`).join("");
  $("audit").innerHTML = audit.map((a) =>
    `<div><span class="muted">${esc(a.created_at)}</span> <b>${esc(a.event)}</b>
      <span dir="auto">${esc(a.detail)}</span></div>`).join("");
  if (state.openEmployee) window.openEmployee(state.openEmployee);
}

// ---------------------------------------------------------------- listeners
$("task-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await post("/api/tasks", {
      title: $("t-title").value, agent_id: $("t-agent").value,
      mode: $("t-mode").value, prompt: $("t-prompt").value,
      requires_approval: $("t-approval").checked,
      project_id: $("t-project").value ? Number($("t-project").value) : null });
    e.target.reset(); refresh();
  } catch (err) { alert(err.message); }
});
$("project-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await post("/api/projects", { name: $("p-name").value, name_ar: $("p-name-ar").value });
    e.target.reset(); refresh();
  } catch (err) { alert(err.message); }
});
$("ledger-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await post("/api/ledger", {
      kind: $("l-kind").value, state: $("l-state").value,
      amount: Number($("l-amount").value), currency: $("l-currency").value,
      project_id: $("l-project").value ? Number($("l-project").value) : null,
      description: $("l-desc").value });
    e.target.reset(); refresh();
  } catch (err) { alert(err.message); }
});
$("memory-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await post("/api/memory", { key: $("m-key").value, value: $("m-value").value });
    e.target.reset(); refresh();
  } catch (err) { alert(err.message); }
});
$("eco").addEventListener("change", async (e) => {
  await post("/api/settings", { eco: e.target.checked }); refresh();
});
$("op-mode").addEventListener("change", async (e) => {
  try { await post("/api/settings/op_mode", { op_mode: e.target.value }); } catch (err) { alert(err.message); }
  refresh();
});
$("stop").addEventListener("click", async () => {
  const on = $("stop").dataset.on !== "1";
  if (!window.confirm(on ? t("confirmStop") : t("confirmRelease"))) return;
  await post("/api/emergency_stop", { on }); refresh();
});
$("close-employee").addEventListener("click", () => {
  state.openEmployee = null;
  $("employee-section").classList.add("hidden");
});
$("speak").addEventListener("click", () => readSummary().catch((e) => alert(e.message)));
$("listen").addEventListener("click", startListening);
$("lang").addEventListener("click", () => {
  lang = lang === "ar" ? "en" : "ar";
  localStorage.setItem("lang", lang);
  applyLang(); refresh();
});

applyLang();
refresh().catch((e) => alert(e.message));
setInterval(() => refresh().catch(() => {}), 20000);
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
