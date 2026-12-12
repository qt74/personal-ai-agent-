"use strict";
const $ = (id) => document.getElementById(id);
const token = localStorage.getItem("app_token") || "";
const headers = () => ({ "Content-Type": "application/json",
  ...(token ? { "X-App-Token": token } : {}) });

const I18N = {
  en: { title: "Personal AI OS", agents: "Agents", newTask: "New task",
    taskTitle: "Task title", taskPrompt: "What should the agent do?",
    needsApproval: "Requires my approval before running", create: "Create task",
    approvals: "Approvals queue", tasks: "Tasks", memory: "Memory",
    memKey: "key", memValue: "value", save: "Save", costs: "Costs",
    audit: "Audit log", approve: "Approve", reject: "Reject", run: "Run",
    del: "Delete", none: "Nothing here yet.", total: "Total (est.)",
    tokens: "tokens", provider: "provider",
    bestSelf: "Best-Self Engine", autopilot: "Autopilot", autonomy: "Autonomy",
    autoFull: "Full: act without asking", autoGated: "Gated: ask before send/spend/publish",
    every: "Work every (min)", tokenCap: "Daily token cap", usdCap: "Daily $ cap",
    goals: "Goals", addGoal: "Add a goal", goalTitle: "What should be true when this is done?",
    goalNotes: "Context, constraints, what done looks like",
    decisions: "Decision log (final)", outbox: "Outbox: real-world actions", cycles: "Cycles",
    runNow: "Run cycle now", pause: "Pause", resume: "Resume", markDone: "Done",
    next: "Next", reverse: "Reverse", revisitIf: "revisit if", today: "today",
    on: "ON: working on its own", off: "OFF: nothing runs until you switch it on",
    nextUp: "next up", running: "a cycle is running…", started: "Cycle started" },
  ar: { title: "نظام الذكاء الشخصي", agents: "الوكلاء", newTask: "مهمة جديدة",
    taskTitle: "عنوان المهمة", taskPrompt: "ماذا يجب أن يفعل الوكيل؟",
    needsApproval: "تتطلب موافقتي قبل التنفيذ", create: "إنشاء المهمة",
    approvals: "قائمة الموافقات", tasks: "المهام", memory: "الذاكرة",
    memKey: "المفتاح", memValue: "القيمة", save: "حفظ", costs: "التكاليف",
    audit: "سجل التدقيق", approve: "موافقة", reject: "رفض", run: "تشغيل",
    del: "حذف", none: "لا شيء هنا بعد.", total: "المجموع (تقديري)",
    tokens: "رمز", provider: "المزوّد",
    bestSelf: "محرّك النسخة الأفضل", autopilot: "الطيار الآلي", autonomy: "الاستقلالية",
    autoFull: "كاملة: ينفّذ بدون ما يسألني", autoGated: "مقيّدة: يسألني قبل الإرسال/الصرف/النشر",
    every: "يشتغل كل (دقيقة)", tokenCap: "حد الرموز اليومي", usdCap: "حد الدولار اليومي",
    goals: "الأهداف", addGoal: "أضف هدف", goalTitle: "شو لازم يكون صار لما يخلص هالهدف؟",
    goalNotes: "السياق، القيود، شكل النجاح",
    decisions: "سجل القرارات (نهائية)", outbox: "الصادر: إجراءات حقيقية", cycles: "الدورات",
    runNow: "شغّل دورة الحين", pause: "إيقاف مؤقت", resume: "استئناف", markDone: "تم",
    next: "الخطوة الجاية", reverse: "إلغاء القرار", revisitIf: "يُراجع إذا", today: "اليوم",
    on: "شغّال: يشتغل بروحه", off: "طافي: ما يشتغل شي لين تشغّله",
    nextUp: "الجاي", running: "في دورة شغّالة…", started: "بدأت الدورة" },
};
let lang = localStorage.getItem("lang") || "en";
const t = (k) => I18N[lang][k] || k;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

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
  document.querySelectorAll("[data-i18n]").forEach((el) => el.textContent = t(el.dataset.i18n));
  document.querySelectorAll("[data-i18n-ph]").forEach((el) => el.placeholder = t(el.dataset.i18nPh));
}

function taskHtml(task, withActions) {
  const actions = [];
  if (withActions && task.status === "queued")
    actions.push(`<button onclick="act(${task.id},'approve')">${t("approve")}</button>`,
                 `<button class="danger" onclick="act(${task.id},'reject')">${t("reject")}</button>`);
  if (["queued", "approved", "failed"].includes(task.status) &&
      (!task.requires_approval || task.status === "approved"))
    actions.push(`<button class="secondary" onclick="act(${task.id},'run')">${t("run")}</button>`);
  return `<div class="task"><b>#${task.id} ${esc(task.title)}</b>
    <div class="muted">${esc(task.agent_id)} · ${esc(task.mode)} · ${esc(task.status)}${task.requires_approval ? " · 🔒" : ""}</div>
    <div>${esc(task.prompt)}</div>
    ${task.result ? `<pre>${esc(task.result)}</pre>` : ""}
    <div class="actions">${actions.join("")}</div></div>`;
}

async function act(id, action) {
  try { await post(`/api/tasks/${id}/${action}`); } catch (e) { alert(e.message); }
  refresh();
}
window.act = act;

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
      ${g.last_cycle_at ? `<span class="pill muted">↻ ${esc(g.last_cycle_at.slice(0, 16))}</span>` : ""}</div>
    ${g.next_step ? `<div class="next">➜ ${t("next")}: ${esc(g.next_step)}</div>` : ""}
    <div class="actions">${btns.join("")}</div></div>`;
}

async function refresh() {
  const [health, agents, tasks, memory, costs, audit, ap, goals, decisions, actions, cycles] =
    await Promise.all([
    api("/api/health"), api("/api/agents"), api("/api/tasks"),
    api("/api/memory"), api("/api/costs"), api("/api/audit"), api("/api/autopilot"),
    api("/api/goals"), api("/api/decisions"), api("/api/actions"), api("/api/cycles")]);
  if (document.activeElement?.closest?.(".hero") == null) {
    $("ap-on").checked = ap.autopilot; $("ap-autonomy").value = ap.autonomy;
    $("ap-interval").value = ap.interval_min; $("ap-cap").value = ap.daily_token_cap;
    $("ap-usd").value = ap.daily_usd_cap;
  }
  $("ap-line").textContent = `${ap.autopilot ? t("on") : t("off")} · ${t("today")}: ` +
    `${ap.usage_today.tokens} ${t("tokens")} / $${ap.usage_today.usd}` +
    (ap.cycle_running ? ` · ${t("running")}` : ap.next_goal ? ` · ${t("nextUp")}: ${ap.next_goal}` : "");
  $("goals").innerHTML = goals.length ? goals.map(goalHtml).join("") : `<p class="muted">${t("none")}</p>`;
  $("decisions").innerHTML = decisions.length ? decisions.map((d) =>
    `<div class="dec ${d.status === "reversed" ? "reversed" : ""}"><b>${esc(d.choice)}</b>
      <div class="muted">${esc(d.question)} · ${Math.round((d.confidence || 0) * 100)}% ·
      ${t("revisitIf")}: ${esc(d.revisit_if || "-")}</div><small>${esc(d.reasoning)}</small>
      ${d.status === "final" ? `<div><button class="secondary" onclick="reverseDec(${d.id})">${t("reverse")}</button></div>` : ""}
    </div>`).join("") : `<p class="muted">${t("none")}</p>`;
  $("actions").innerHTML = actions.length ? actions.map((a) =>
    `<div class="task"><b>${esc(a.type)} → ${esc(a.target)}</b>
      <span class="st-${esc(a.status)}">● ${esc(a.status)}</span>
      <pre>${esc(a.content)}</pre><div class="muted">${esc(a.note)}</div>
      ${a.status === "pending" ? `<div class="actions">
        <button onclick="actionAct(${a.id},'approve')">${t("approve")}</button>
        <button class="danger" onclick="actionAct(${a.id},'reject')">${t("reject")}</button></div>` : ""}
    </div>`).join("") : `<p class="muted">${t("none")}</p>`;
  $("cycles").innerHTML = cycles.length ? cycles.slice(0, 15).map((c) =>
    `<div class="task"><b>#${c.id} ${esc(c.goal_title)}</b>
      <span class="st-${esc(c.status)}">● ${esc(c.status)}</span>
      <span class="muted">${esc(c.trigger)} · ${esc((c.started_at || "").slice(0, 16))}</span>
      ${c.summary ? `<pre>${esc(c.summary)}</pre>` : ""}</div>`).join("") : `<p class="muted">${t("none")}</p>`;
  $("provider").textContent = `${t("provider")}: ${health.provider}`;
  $("eco").checked = health.eco;
  $("agents").innerHTML = agents.map((a) => `<div class="card">
    <b>${esc(lang === "ar" ? a.name_ar : a.name)}</b>
    <span class="status-${a.status}">● ${esc(a.status)}</span>
    <div><small>${esc(a.role)}</small></div></div>`).join("");
  const sel = $("t-agent");
  if (!sel.options.length)
    sel.innerHTML = agents.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join("");
  const pending = tasks.filter((x) => x.requires_approval && x.status === "queued");
  $("approvals").innerHTML = pending.length
    ? pending.map((x) => taskHtml(x, true)).join("") : `<p class="muted">${t("none")}</p>`;
  $("tasks").innerHTML = tasks.length
    ? tasks.map((x) => taskHtml(x, false)).join("") : `<p class="muted">${t("none")}</p>`;
  $("memory").innerHTML = memory.length ? memory.map((m) => `<div class="task">
    <b>${esc(m.key)}</b>: ${esc(m.value)}
    <button class="danger" onclick="delMemory(${m.id})">${t("del")}</button></div>`).join("")
    : `<p class="muted">${t("none")}</p>`;
  $("costs").innerHTML = `<b>${t("total")}: $${Number(costs.total_est_usd).toFixed(4)}</b>
    <span class="muted">(${costs.total_tokens} ${t("tokens")})</span>` +
    costs.entries.map((c) => `<div class="muted">#${c.task_id} ${esc(c.provider)}/${esc(c.model)}
      ${c.input_tokens}+${c.output_tokens} ${t("tokens")} · $${Number(c.est_cost_usd).toFixed(4)}</div>`).join("");
  $("audit").innerHTML = audit.map((a) =>
    `<div><span class="muted">${esc(a.created_at)}</span> <b>${esc(a.event)}</b> ${esc(a.detail)}</div>`).join("");
}
window.goalAct = async (id, action) => {
  try { await post(`/api/goals/${id}/${action}`); if (action === "cycle") toast(t("started")); }
  catch (e) { alert(e.message); }
  refresh();
};
window.actionAct = async (id, action) => {
  try { await post(`/api/actions/${id}/${action}`); } catch (e) { alert(e.message); }
  refresh();
};
window.reverseDec = async (id) => {
  const reason = prompt("Why? / ليش؟");
  if (reason === null) return;
  await post(`/api/decisions/${id}/reverse`, { reason }); refresh();
};
function toast(msg) { $("ap-line").textContent = msg; }
$("ap-on").addEventListener("change", async (e) => {
  await post("/api/autopilot", { autopilot: e.target.checked }); refresh();
});
$("ap-save").addEventListener("click", async () => {
  try {
    await post("/api/autopilot", { autonomy: $("ap-autonomy").value,
      interval_min: Number($("ap-interval").value), daily_token_cap: Number($("ap-cap").value),
      daily_usd_cap: Number($("ap-usd").value) });
  } catch (e) { alert(e.message); }
  document.activeElement.blur(); refresh();
});
$("goal-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await post("/api/goals", { title: $("g-title").value, agent_id: $("g-agent").value,
      priority: Number($("g-priority").value), deadline: $("g-deadline").value,
      notes: $("g-notes").value });
    e.target.reset();
  } catch (err) { alert(err.message); }
  refresh();
});
window.delMemory = async (id) => {
  await api(`/api/memory/${id}`, { method: "DELETE" }); refresh();
};

$("task-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  await post("/api/tasks", { title: $("t-title").value, agent_id: $("t-agent").value,
    mode: $("t-mode").value, prompt: $("t-prompt").value,
    requires_approval: $("t-approval").checked });
  e.target.reset(); refresh();
});
$("memory-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  await post("/api/memory", { key: $("m-key").value, value: $("m-value").value });
  e.target.reset(); refresh();
});
$("eco").addEventListener("change", async (e) => {
  await post("/api/settings/eco", { eco: e.target.checked }); refresh();
});
$("lang").addEventListener("click", () => {
  lang = lang === "ar" ? "en" : "ar";
  localStorage.setItem("lang", lang); applyLang(); refresh();
});

applyLang();
refresh().catch((e) => alert(e.message));
setInterval(() => refresh().catch(() => {}), 8000);
