"use strict";
const $ = (id) => document.getElementById(id);
const getToken = () => { try { return localStorage.getItem("app_token") || ""; } catch { return ""; } };
const headers = () => ({ "Content-Type": "application/json",
  ...(getToken() ? { "X-App-Token": getToken() } : {}) });
const store = {
  get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

const I18N = {
  en: { title: "Personal AI OS", stop: "Emergency stop", release: "Release",
    haltedMsg: "Emergency stop is ON. Nothing runs, nothing is sent.",
    confirmStop: "Stop ALL operations now?",
    tOverview: "Overview", tGoals: "Goals", tTeam: "Team", tMoney: "Money", tSystem: "System",
    revActual: "Revenue (actual)", revExpected: "Revenue (expected)", expenses: "Expenses",
    net: "Net profit", budgetLeft: "Budget left", agentsActive: "Active employees",
    projects: "Active projects", tasksDone: "Tasks done", pending: "Need your approval",
    bestSelf: "Best-Self Engine", autopilot: "Autopilot", every: "Work every (min)",
    tokenCap: "Daily token cap", usdCap: "Daily $ cap", budget: "Total budget $", save: "Save",
    on: "ON: working on its own", off: "OFF: nothing runs until you switch it on",
    today: "today", tokens: "tokens", nextUp: "next up", running: "a cycle is running…",
    started: "Cycle started", approvals: "Approvals center", notifications: "Notifications",
    report: "Daily report", makeReport: "Write now", noReport: "No report yet: it is written at 21:00 when Autopilot is on.",
    goals: "Goals & projects", addGoal: "Add a goal", goalTitle: "What should be true when this is done?",
    goalNotes: "Context, constraints, what done looks like", runNow: "Run cycle now", pause: "Pause",
    resume: "Resume", markDone: "Done", next: "Next", decisions: "Decision log (final)",
    reverse: "Reverse", revisitIf: "revisit if", lessons: "Lessons learned", cycles: "Cycles",
    agents: "Employees", perms: "Permissions",
    permsHelp: "Ask = waits in the Approvals center. Auto = runs on its own. Spending and contracts are locked to Ask.",
    whoCan: "Who may propose what", outbox: "Outbox: real-world actions", ask: "Ask", auto: "Auto",
    locked: "locked", employee: "Employee", finance: "Finance",
    financeNote: "Only real entries count as revenue. Expected money is a forecast, not money. AI cost is estimated from your provider price.",
    addEntry: "Add an entry", revenue: "Revenue", expense: "Expense", actual: "Actual",
    expected: "Expected", amount: "Amount", description: "Description", ledger: "Ledger",
    costByProject: "Cost per project", aiCost: "AI cost (est.)", noGoal: "(no project)",
    noAgent: "(no employee)", newTask: "Give one employee a task", taskTitle: "Task title",
    taskPrompt: "What should the employee do?", needsApproval: "Requires my approval before running",
    create: "Create task", memory: "Memory", export: "Export all (JSON)", memKey: "key",
    memValue: "value", tasks: "Tasks (every employee step)", costs: "AI costs",
    audit: "Activity log", approve: "Approve", reject: "Reject", run: "Run", del: "Delete",
    none: "Nothing here yet.", total: "Total (est.)", provider: "provider", done: "done",
    failed: "failed", qa: "QA passed", current: "Now", paused: "paused",
    tokenPrompt: "This server needs your access token:",
    n_approvals: "items need your approval", n_halted: "Emergency stop is on",
    n_budget_low: "Budget is running low" },
  ar: { title: "نظام الذكاء الشخصي", stop: "إيقاف طارئ", release: "إلغاء الإيقاف",
    haltedMsg: "الإيقاف الطارئ شغّال. ما يشتغل شي وما ينرسل شي.",
    confirmStop: "توقف كل العمليات الحين؟",
    tOverview: "نظرة عامة", tGoals: "الأهداف", tTeam: "الفريق", tMoney: "الفلوس", tSystem: "النظام",
    revActual: "الإيرادات (فعلية)", revExpected: "الإيرادات (متوقعة)", expenses: "المصاريف",
    net: "صافي الربح", budgetLeft: "الميزانية الباقية", agentsActive: "الموظفين النشطين",
    projects: "المشاريع الحالية", tasksDone: "المهام المكتملة", pending: "تحتاج موافقتك",
    bestSelf: "محرّك النسخة الأفضل", autopilot: "الطيار الآلي", every: "يشتغل كل (دقيقة)",
    tokenCap: "حد الرموز اليومي", usdCap: "حد الدولار اليومي", budget: "الميزانية الكلية $", save: "حفظ",
    on: "شغّال: يشتغل بروحه", off: "طافي: ما يشتغل شي لين تشغّله",
    today: "اليوم", tokens: "رمز", nextUp: "الجاي", running: "في دورة شغّالة…",
    started: "بدأت الدورة", approvals: "مركز الموافقات", notifications: "الإشعارات",
    report: "التقرير اليومي", makeReport: "اكتبه الحين", noReport: "ما في تقرير للحين: ينكتب الساعة 9 بالليل إذا الطيار الآلي شغّال.",
    goals: "الأهداف والمشاريع", addGoal: "أضف هدف", goalTitle: "شو لازم يكون صار لما يخلص هالهدف؟",
    goalNotes: "السياق، القيود، شكل النجاح", runNow: "شغّل دورة الحين", pause: "إيقاف مؤقت",
    resume: "استئناف", markDone: "تم", next: "الخطوة الجاية", decisions: "سجل القرارات (نهائية)",
    reverse: "إلغاء القرار", revisitIf: "يُراجع إذا", lessons: "الدروس المستفادة", cycles: "الدورات",
    agents: "الموظفين", perms: "الصلاحيات",
    permsHelp: "اسأل = ينتظر في مركز الموافقات. تلقائي = ينفّذ بروحه. الصرف والعقود مقفلة على اسأل.",
    whoCan: "مين يقدر يقترح شو", outbox: "الصادر: إجراءات حقيقية", ask: "اسأل", auto: "تلقائي",
    locked: "مقفل", employee: "الموظف", finance: "المالية",
    financeNote: "بس القيود الحقيقية تنحسب إيرادات. المتوقع توقّع مو فلوس. تكلفة الذكاء الاصطناعي تقديرية حسب سعر المزوّد.",
    addEntry: "أضف قيد", revenue: "إيراد", expense: "مصروف", actual: "فعلي",
    expected: "متوقع", amount: "المبلغ", description: "الوصف", ledger: "دفتر القيود",
    costByProject: "التكلفة لكل مشروع", aiCost: "تكلفة الذكاء (تقديري)", noGoal: "(بدون مشروع)",
    noAgent: "(بدون موظف)", newTask: "عطِ موظف مهمة", taskTitle: "عنوان المهمة",
    taskPrompt: "شو المطلوب من الموظف؟", needsApproval: "تحتاج موافقتي قبل التنفيذ",
    create: "إنشاء المهمة", memory: "الذاكرة", export: "تصدير الكل (JSON)", memKey: "المفتاح",
    memValue: "القيمة", tasks: "المهام (كل خطوة لكل موظف)", costs: "تكاليف الذكاء الاصطناعي",
    audit: "سجل الأنشطة", approve: "موافقة", reject: "رفض", run: "تشغيل", del: "حذف",
    none: "ما في شي للحين.", total: "المجموع (تقديري)", provider: "المزوّد", done: "خلصت",
    failed: "فشلت", qa: "نجحت بالجودة", current: "الحين", paused: "موقوف",
    tokenPrompt: "السيرفر يحتاج رمز الدخول:",
    n_approvals: "أشياء تحتاج موافقتك", n_halted: "الإيقاف الطارئ شغّال",
    n_budget_low: "الميزانية قاربت تخلص" },
};
let lang = store.get("lang", "en");
let tab = store.get("tab", "overview");
const t = (k) => I18N[lang][k] ?? I18N.en[k] ?? k;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const usd = (n) => `$${Number(n || 0).toFixed(2)}`;
const qar = (n) => `${(Number(n || 0) * 3.64).toFixed(0)} QAR`;
const none = () => `<p class="muted">${t("none")}</p>`;

async function api(path, options = {}) {
  const res = await fetch(path, { headers: headers(), ...options });
  if (res.status === 401) {
    const tok = prompt(t("tokenPrompt"));
    if (tok) { store.set("app_token", tok); return api(path, options); }
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.status);
  return data;
}
const post = (path, body) => api(path, { method: "POST", body: JSON.stringify(body || {}) });
const safe = (fn) => async (...a) => { try { await fn(...a); } catch (e) { alert(e.message); } refresh(); };

function applyLang() {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  $("lang").textContent = lang === "ar" ? "English" : "العربية";
  document.querySelectorAll("[data-i18n]").forEach((el) => el.textContent = t(el.dataset.i18n));
  document.querySelectorAll("[data-i18n-ph]").forEach((el) => el.placeholder = t(el.dataset.i18nPh));
}
function showTab(name) {
  tab = name; store.set("tab", name);
  document.querySelectorAll("[data-pane]").forEach((s) => s.hidden = s.dataset.pane !== name);
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
}
const agentName = (agents, id) => {
  const a = agents.find((x) => x.id === id); return a ? (lang === "ar" ? a.name_ar : a.name) : id;
};

function taskHtml(task, withActions) {
  const actions = [];
  if (withActions && task.status === "queued")
    actions.push(`<button onclick="act(${task.id},'approve')">${t("approve")}</button>`,
                 `<button class="danger" onclick="act(${task.id},'reject')">${t("reject")}</button>`);
  if (["queued", "approved", "failed"].includes(task.status) && !task.cycle_id &&
      (!task.requires_approval || task.status === "approved"))
    actions.push(`<button class="secondary" onclick="act(${task.id},'run')">${t("run")}</button>`);
  return `<div class="task"><b>#${task.id} ${esc(task.title)}</b>
    <div class="muted">${esc(task.agent_id)} · ${esc(task.mode)} · ${esc(task.status)}${task.requires_approval ? " · 🔒" : ""}${task.qa_status ? ` · QA: ${esc(task.qa_status)}` : ""}</div>
    ${task.result ? `<details><summary>${esc(task.result.slice(0, 90))}…</summary><pre>${esc(task.result)}</pre></details>` : ""}
    <div class="actions">${actions.join("")}</div></div>`;
}
function actionHtml(a, agents) {
  return `<div class="task"><b>${esc(a.type)} → ${esc(a.target)}</b>
    <span class="st-${esc(a.status)}">● ${esc(a.status)}</span>
    <span class="muted">${esc(agentName(agents, a.agent_id))}${a.amount ? ` · ${esc(a.amount)} ${esc(a.currency || "")}` : ""}</span>
    <pre>${esc(a.content)}</pre><div class="muted">${esc(a.note)}</div>
    ${a.status === "pending" ? `<div class="actions">
      <button onclick="actionAct(${a.id},'approve')">${t("approve")}</button>
      <button class="danger" onclick="actionAct(${a.id},'reject')">${t("reject")}</button></div>` : ""}</div>`;
}
function goalHtml(g) {
  const btn = (a, label, cls = "secondary") =>
    `<button class="${cls}" onclick="goalAct(${g.id},'${a}')">${t(label)}</button>`;
  const btns = g.status === "active"
    ? [btn("cycle", "runNow", ""), btn("pause", "pause"), btn("done", "markDone")]
    : [btn("resume", "resume")];
  return `<div class="goal"><b>${esc(g.title)}</b>
    <div class="meta"><span class="pill p${g.priority}">P${g.priority}</span>
      <span class="pill">${esc(g.agent_id)}</span><span class="pill st-${esc(g.status)}">${esc(g.status)}</span>
      ${g.deadline ? `<span class="pill">⏰ ${esc(g.deadline)}</span>` : ""}
      ${g.last_cycle_at ? `<span class="pill muted">↻ ${esc(g.last_cycle_at.slice(0, 16))}</span>` : ""}
      <span class="pill muted">${usd(g.cost_usd)}</span></div>
    ${g.next_step ? `<div class="next">➜ ${t("next")}: ${esc(g.next_step)}</div>` : ""}
    <div class="actions">${btns.join("")}</div></div>`;
}
const kpi = (label, value, sub = "", cls = "") =>
  `<div class="kpi ${cls}"><small>${esc(label)}</small><b>${esc(value)}</b>${sub ? `<span class="muted">${esc(sub)}</span>` : ""}</div>`;

let permsCache = null;
async function refresh() {
  const [health, agents, tasks, memory, costs, audit, ap, goals, decisions, actions, cycles,
         ov, fin, perms, notes, lessons, report] = await Promise.all([
    api("/api/health"), api("/api/agents"), api("/api/tasks"), api("/api/memory"),
    api("/api/costs"), api("/api/audit"), api("/api/autopilot"), api("/api/goals"),
    api("/api/decisions"), api("/api/actions"), api("/api/cycles"), api("/api/overview"),
    api("/api/finance"), api("/api/permissions"), api("/api/notifications"),
    api("/api/lessons"), api("/api/report")]);
  $("provider").textContent = `${t("provider")}: ${health.provider}`;
  $("eco").checked = health.eco;
  $("halt-banner").hidden = !ov.halted;
  $("stop").disabled = ov.halted;

  // ---- overview
  $("kpis").innerHTML = [
    kpi(t("revActual"), usd(ov.revenue_actual_usd), qar(ov.revenue_actual_usd), "good"),
    kpi(t("expenses"), usd(ov.expenses_actual_usd), qar(ov.expenses_actual_usd)),
    kpi(t("net"), usd(ov.net_profit_actual_usd), "", ov.net_profit_actual_usd < 0 ? "bad" : "good"),
    kpi(t("budgetLeft"), usd(ov.budget_remaining_usd), `/ ${usd(ov.budget_usd)}`,
        ov.budget_remaining_usd <= ov.budget_usd * 0.2 ? "bad" : ""),
    kpi(t("agentsActive"), `${ov.agents_active}/${ov.agents_total}`),
    kpi(t("projects"), ov.projects_active), kpi(t("tasksDone"), ov.tasks_done),
    kpi(t("pending"), ov.approvals_pending, "", ov.approvals_pending ? "warn" : ""),
  ].join("");
  if (!document.activeElement?.closest?.(".hero")) {
    $("ap-on").checked = ap.autopilot; $("ap-interval").value = ap.interval_min;
    $("ap-cap").value = ap.daily_token_cap; $("ap-usd").value = ap.daily_usd_cap;
    $("ap-budget").value = ap.budget_usd;
  }
  $("ap-on").disabled = ap.halted;
  $("ap-line").textContent = `${ap.autopilot ? t("on") : t("off")} · ${t("today")}: ` +
    `${ap.usage_today.tokens} ${t("tokens")} / $${ap.usage_today.usd}` +
    (ap.cycle_running ? ` · ${t("running")}` : ap.next_goal ? ` · ${t("nextUp")}: ${ap.next_goal}` : "");
  const pendingActions = actions.filter((a) => a.status === "pending");
  const gatedTasks = tasks.filter((x) => x.requires_approval && x.status === "queued");
  $("approvals").innerHTML = pendingActions.length + gatedTasks.length
    ? pendingActions.map((a) => actionHtml(a, agents)).join("") + gatedTasks.map((x) => taskHtml(x, true)).join("")
    : none();
  $("notifications").innerHTML = notes.length ? notes.map((n) =>
    `<div class="note lv-${esc(n.level)}"><b>${esc(I18N[lang]["n_" + n.key] ? t("n_" + n.key) : n.key)}</b>
      ${n.count ? ` (${n.count})` : ""} ${esc(n.detail || "")} <span class="muted">${esc((n.at || "").slice(0, 16))}</span></div>`).join("")
    : none();
  $("report").innerHTML = report.result
    ? `<div class="muted">${esc(report.title)}</div><pre>${esc(report.result)}</pre>`
    : `<p class="muted">${t("noReport")}</p>`;

  // ---- goals
  $("goals").innerHTML = goals.length ? goals.map(goalHtml).join("") : none();
  $("decisions").innerHTML = decisions.length ? decisions.map((d) =>
    `<div class="dec ${d.status === "reversed" ? "reversed" : ""}"><b>${esc(d.choice)}</b>
      <div class="muted">${esc(d.question)} · ${Math.round((d.confidence || 0) * 100)}% ·
      ${t("revisitIf")}: ${esc(d.revisit_if || "-")}</div><small>${esc(d.reasoning)}</small>
      ${d.status === "final" ? `<div><button class="secondary" onclick="reverseDec(${d.id})">${t("reverse")}</button></div>` : ""}
    </div>`).join("") : none();
  $("lessons").innerHTML = lessons.length ? lessons.map((l) =>
    `<div>• ${esc(l.text)} <span class="muted">${esc(l.created_at.slice(0, 10))}</span></div>`).join("") : none();
  $("cycles").innerHTML = cycles.length ? cycles.slice(0, 15).map((c) =>
    `<div class="task"><b>#${c.id} ${esc(c.goal_title)}</b>
      <span class="st-${esc(c.status)}">● ${esc(c.status)}</span>
      <span class="muted">${esc(c.trigger)} · ${esc((c.started_at || "").slice(0, 16))}</span>
      ${c.summary ? `<pre>${esc(c.summary)}</pre>` : ""}</div>`).join("") : none();

  // ---- team
  $("agents").innerHTML = agents.map((a) => `<div class="card ${a.enabled ? "" : "off"}">
    <b>${esc(lang === "ar" ? a.name_ar : a.name)}</b>
    <span class="status-${esc(a.status)}">● ${esc(a.status === "paused" ? t("paused") : a.status)}</span>
    <div><small>${esc(a.role)}</small></div>
    ${a.current_task ? `<div class="next">${t("current")}: ${esc(a.current_task)}</div>` : ""}
    <div class="stats"><span>✓ ${a.done}</span><span>✗ ${a.failed}</span>
      ${a.qa_reviewed ? `<span>QA ${a.qa_passed}/${a.qa_reviewed}</span>` : ""}
      <span>${usd(a.cost_usd)}</span>${a.revenue_usd ? `<span class="good">+${usd(a.revenue_usd)}</span>` : ""}</div>
    ${a.id === "chief" ? "" : `<button class="secondary" onclick="agentAct('${a.id}','${a.enabled ? "pause" : "resume"}')">${t(a.enabled ? "pause" : "resume")}</button>`}
  </div>`).join("");
  if (!document.activeElement?.closest?.("#policy, #agent-perms")) {
    permsCache = perms;
    $("policy").innerHTML = perms.action_types.map((ty) => `<label>
      <span class="muted">${esc(ty)}${perms.locked.includes(ty) ? ` 🔒 ${t("locked")}` : ""}</span>
      <select data-policy="${ty}" ${perms.locked.includes(ty) ? "disabled" : ""}>
        <option value="ask" ${perms.action_policy[ty] === "ask" ? "selected" : ""}>${t("ask")}</option>
        <option value="auto" ${perms.action_policy[ty] === "auto" ? "selected" : ""}>${t("auto")}</option>
      </select></label>`).join("");
    const workers = Object.keys(perms.agent_permissions).length ? agents.filter((a) =>
      !["chief", "qa", "security"].includes(a.id)) : [];
    $("agent-perms").innerHTML = `<table><tr><th>${t("employee")}</th>${perms.action_types.map((ty) =>
      `<th>${esc(ty)}</th>`).join("")}</tr>${workers.map((a) => `<tr><td>${esc(lang === "ar" ? a.name_ar : a.name)}</td>${
      perms.action_types.map((ty) => `<td><input type="checkbox" data-agent="${a.id}" data-type="${ty}"
        ${(perms.agent_permissions[a.id] || []).includes(ty) ? "checked" : ""}></td>`).join("")}</tr>`).join("")}</table>`;
  }
  $("actions").innerHTML = actions.length ? actions.map((a) => actionHtml(a, agents)).join("") : none();

  // ---- money
  $("finance").innerHTML = [
    kpi(t("revActual"), usd(fin.revenue_actual_usd), qar(fin.revenue_actual_usd), "good"),
    kpi(t("revExpected"), usd(fin.revenue_expected_usd), qar(fin.revenue_expected_usd), "muted-kpi"),
    kpi(t("expenses"), usd(fin.expenses_actual_usd), `${t("aiCost")}: ${usd(fin.ai_cost_usd)}`),
    kpi(t("net"), usd(fin.net_profit_actual_usd), qar(fin.net_profit_actual_usd),
        fin.net_profit_actual_usd < 0 ? "bad" : "good"),
    kpi(t("budgetLeft"), usd(fin.budget_remaining_usd), `/ ${usd(fin.budget_usd)}`),
  ].join("");
  if (document.activeElement?.closest?.("#ledger-form") == null) {
    $("l-goal").innerHTML = `<option value="">${t("noGoal")}</option>` +
      goals.map((g) => `<option value="${g.id}">${esc(g.title.slice(0, 40))}</option>`).join("");
    $("l-agent").innerHTML = `<option value="">${t("noAgent")}</option>` +
      agents.map((a) => `<option value="${a.id}">${esc(lang === "ar" ? a.name_ar : a.name)}</option>`).join("");
  }
  $("ledger").innerHTML = fin.entries.length ? fin.entries.map((e) => `<div class="task">
    <b class="${e.kind === "revenue" ? "good" : ""}">${e.kind === "revenue" ? "+" : "−"}${esc(e.amount)} ${esc(e.currency)}</b>
    <span class="pill ${e.status === "expected" ? "" : "p3"}">${t(e.status)}</span> ${esc(e.description)}
    <span class="muted">${esc(e.created_at.slice(0, 10))}</span>
    <button class="danger" onclick="delLedger(${e.id})">${t("del")}</button></div>`).join("") : none();
  $("goal-costs").innerHTML = goals.map((g) =>
    `<div>${usd(g.cost_usd)} · ${esc(g.title)}</div>`).join("") || none();

  // ---- system
  const sel = $("t-agent"), gsel = $("g-agent");
  if (!sel.options.length) {
    sel.innerHTML = agents.filter((a) => a.id !== "security").map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join("");
    gsel.innerHTML = agents.filter((a) => !["chief", "qa", "security"].includes(a.id))
      .map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join("");
  }
  $("tasks").innerHTML = tasks.length ? tasks.slice(0, 40).map((x) => taskHtml(x, false)).join("") : none();
  $("memory").innerHTML = memory.length ? memory.map((m) => `<div class="task">
    <b>${esc(m.key)}</b>: ${esc(m.value)}
    <button class="danger" onclick="delMemory(${m.id})">${t("del")}</button></div>`).join("") : none();
  $("costs").innerHTML = `<b>${t("total")}: $${Number(costs.total_est_usd).toFixed(4)}</b>
    <span class="muted">(${costs.total_tokens} ${t("tokens")})</span>` +
    costs.entries.slice(0, 30).map((c) => `<div class="muted">#${c.task_id} ${esc(c.provider)}/${esc(c.model)}
      ${c.input_tokens}+${c.output_tokens} ${t("tokens")} · $${Number(c.est_cost_usd).toFixed(4)}</div>`).join("");
  $("audit").innerHTML = audit.map((a) =>
    `<div><span class="muted">${esc(a.created_at)}</span> <b>${esc(a.event)}</b> ${esc(a.detail)}</div>`).join("");
}

window.act = safe((id, action) => post(`/api/tasks/${id}/${action}`));
window.goalAct = safe(async (id, action) => {
  await post(`/api/goals/${id}/${action}`);
  if (action === "cycle") $("ap-line").textContent = t("started");
});
window.actionAct = safe((id, action) => post(`/api/actions/${id}/${action}`));
window.agentAct = safe((id, action) => post(`/api/agents/${id}/${action}`));
window.delLedger = safe((id) => api(`/api/ledger/${id}`, { method: "DELETE" }));
window.delMemory = safe((id) => api(`/api/memory/${id}`, { method: "DELETE" }));
window.reverseDec = async (id) => {
  const reason = prompt("Why? / ليش؟");
  if (reason === null) return;
  await safe(() => post(`/api/decisions/${id}/reverse`, { reason }))();
};

$("stop").addEventListener("click", () => { if (confirm(t("confirmStop"))) safe(() => post("/api/emergency-stop"))(); });
$("release").addEventListener("click", safe(() => post("/api/release")));
$("ap-on").addEventListener("change", safe((e) => post("/api/autopilot", { autopilot: e.target.checked })));
$("ap-save").addEventListener("click", safe(async () => {
  await post("/api/autopilot", { interval_min: Number($("ap-interval").value),
    daily_token_cap: Number($("ap-cap").value), daily_usd_cap: Number($("ap-usd").value),
    budget_usd: Number($("ap-budget").value) });
  document.activeElement.blur();
}));
$("make-report").addEventListener("click", safe(() => post("/api/digest")));
$("perms-save").addEventListener("click", safe(async () => {
  const action_policy = {};
  document.querySelectorAll("[data-policy]").forEach((s) => { if (!s.disabled) action_policy[s.dataset.policy] = s.value; });
  const agent_permissions = {};
  document.querySelectorAll("[data-agent]").forEach((c) => {
    agent_permissions[c.dataset.agent] ??= [];
    if (c.checked) agent_permissions[c.dataset.agent].push(c.dataset.type);
  });
  await post("/api/permissions", { action_policy, agent_permissions });
  document.activeElement.blur();
}));
$("export").addEventListener("click", safe(async () => {
  const data = await api("/api/memory/export");
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob),
    download: `ai-os-export-${new Date().toISOString().slice(0, 10)}.json` });
  a.click(); URL.revokeObjectURL(a.href);
}));
$("goal-form").addEventListener("submit", safe(async (e) => {
  e.preventDefault();
  await post("/api/goals", { title: $("g-title").value, agent_id: $("g-agent").value,
    priority: Number($("g-priority").value), deadline: $("g-deadline").value, notes: $("g-notes").value });
  e.target.reset();
}));
$("ledger-form").addEventListener("submit", safe(async (e) => {
  e.preventDefault();
  await post("/api/ledger", { kind: $("l-kind").value, status: $("l-status").value,
    amount: Number($("l-amount").value), currency: $("l-currency").value,
    description: $("l-desc").value, goal_id: Number($("l-goal").value) || null,
    agent_id: $("l-agent").value || null });
  e.target.reset(); document.activeElement.blur();
}));
$("task-form").addEventListener("submit", safe(async (e) => {
  e.preventDefault();
  await post("/api/tasks", { title: $("t-title").value, agent_id: $("t-agent").value,
    mode: $("t-mode").value, prompt: $("t-prompt").value, requires_approval: $("t-approval").checked });
  e.target.reset();
}));
$("memory-form").addEventListener("submit", safe(async (e) => {
  e.preventDefault();
  await post("/api/memory", { key: $("m-key").value, value: $("m-value").value });
  e.target.reset();
}));
$("eco").addEventListener("change", safe((e) => post("/api/settings/eco", { eco: e.target.checked })));
$("lang").addEventListener("click", () => {
  lang = lang === "ar" ? "en" : "ar"; store.set("lang", lang);
  $("t-agent").innerHTML = ""; applyLang(); refresh();
});
document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));

applyLang(); showTab(tab);
refresh().catch((e) => alert(e.message));
setInterval(() => refresh().catch(() => {}), 8000);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
