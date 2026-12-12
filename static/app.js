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
    resources: "Community library", resSearch: "Search 72 resources…",
    all: "All", open: "Open page", sendTo: "Send to agent", close: "Close",
    links: "Links", commands: "Commands", askPh: "Ask the agent about this resource (optional)",
    sent: "Sent to the approvals queue as a task.", noRes: "No resource matches.",
    source: "Source", updated: "updated" },
  ar: { title: "نظام الذكاء الشخصي", agents: "الوكلاء", newTask: "مهمة جديدة",
    taskTitle: "عنوان المهمة", taskPrompt: "ماذا يجب أن يفعل الوكيل؟",
    needsApproval: "تتطلب موافقتي قبل التنفيذ", create: "إنشاء المهمة",
    approvals: "قائمة الموافقات", tasks: "المهام", memory: "الذاكرة",
    memKey: "المفتاح", memValue: "القيمة", save: "حفظ", costs: "التكاليف",
    audit: "سجل التدقيق", approve: "موافقة", reject: "رفض", run: "تشغيل",
    del: "حذف", none: "لا شيء هنا بعد.", total: "المجموع (تقديري)",
    tokens: "رمز", provider: "المزوّد",
    resources: "مكتبة المجتمع", resSearch: "ابحث في ٧٢ مورد…",
    all: "الكل", open: "افتح الصفحة", sendTo: "أرسل لوكيل", close: "إغلاق",
    links: "الروابط", commands: "الأوامر", askPh: "اسأل الوكيل عن هذا المورد (اختياري)",
    sent: "أُرسل كمهمة إلى قائمة الموافقات.", noRes: "ما في مورد مطابق.",
    source: "المصدر", updated: "آخر تحديث" },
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

async function refresh() {
  const [health, agents, tasks, memory, costs, audit] = await Promise.all([
    api("/api/health"), api("/api/agents"), api("/api/tasks"),
    api("/api/memory"), api("/api/costs"), api("/api/audit")]);
  $("provider").textContent = `${t("provider")}: ${health.provider}`;
  $("eco").checked = health.eco;
  $("agents").innerHTML = agents.map((a) => `<div class="card">
    <b>${esc(lang === "ar" ? a.name_ar : a.name)}</b>
    <span class="status-${a.status}">● ${esc(a.status)}</span>
    <div><small>${esc(a.role)}</small></div></div>`).join("");
  window.__agents = agents;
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
window.delMemory = async (id) => {
  await api(`/api/memory/${id}`, { method: "DELETE" }); refresh();
};


// -- community library ----------------------------------------------------
let resCategory = "";
let resTimer = null;

function resCardHtml(r) {
  const cat = lang === "ar" ? r.category : (r.category_en || r.category);
  return `<div class="res-card" onclick="openResource('${esc(r.slug)}')">
    <div class="res-top"><span class="res-n">${r.n}</span>
      <span class="badge">${esc(cat)}</span></div>
    <b>${esc(r.title)}</b>
    <small class="muted">${esc(r.summary)}</small>
    <div class="res-meta muted">
      ${r.links.length ? `🔗 ${r.links.length}` : ""}
      ${r.commands.length ? ` · ⌘ ${r.commands.length}` : ""}
      ${r.agent_id ? ` · 🤖 ${esc(r.agent_id)}` : ""}</div></div>`;
}

async function loadResources() {
  const params = new URLSearchParams();
  if ($("res-q").value.trim()) params.set("q", $("res-q").value.trim());
  if (resCategory) params.set("category", resCategory);
  const data = await api(`/api/resources?${params}`);
  $("res-count").textContent = `${data.results.length} / ${data.count || 0}`;
  $("res-source").innerHTML = data.source
    ? `${t("source")}: <a href="${esc(data.source)}" target="_blank" rel="noopener">
       ${esc(data.source_name || data.source)}</a> · ${t("updated")}
       ${esc(String(data.fetched_at || "").slice(0, 10))}` : "";
  $("res-list").innerHTML = data.results.length
    ? data.results.map(resCardHtml).join("") : `<p class="muted">${t("noRes")}</p>`;
}

async function loadCategories() {
  const cats = await api("/api/resources/categories");
  const chip = (label, value, count) =>
    `<button class="chip${resCategory === value ? " on" : ""}"
       onclick="pickCategory('${esc(value)}')">${esc(label)}${count ? ` <span class="muted">${count}</span>` : ""}</button>`;
  $("res-cats").innerHTML = chip(t("all"), "", 0) +
    cats.map((c) => chip(lang === "ar" ? c.category : c.category_en,
                         c.category, c.count)).join("");
}

window.pickCategory = (value) => {
  resCategory = value;
  loadCategories(); loadResources();
};

window.openResource = async (slug) => {
  const r = await api(`/api/resources/${slug}`);
  const agentOpts = (window.__agents || []).map((a) =>
    `<option value="${a.id}"${a.id === r.agent_id ? " selected" : ""}>
       ${esc(lang === "ar" ? a.name_ar : a.name)}</option>`).join("");
  $("res-detail").innerHTML = `
    <div class="res-top"><span class="res-n">${r.n}</span>
      <span class="badge">${esc(lang === "ar" ? r.category : r.category_en)}</span></div>
    <h3>${esc(r.title)}</h3>
    <p class="muted">${esc(r.summary)}</p>
    <pre class="res-body">${esc(r.body.join("\n"))}</pre>
    ${r.commands.length ? `<b>${t("commands")}</b>
      <pre class="res-cmds">${esc(r.commands.join("\n"))}</pre>` : ""}
    ${r.links.length ? `<b>${t("links")}</b><div class="res-links">${r.links.map((u) =>
      `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(u)}</a>`).join("")}</div>` : ""}
    <p><a href="${esc(r.url)}" target="_blank" rel="noopener">${t("open")} ↗</a></p>
    <textarea id="res-ask" rows="2" placeholder="${t("askPh")}"></textarea>
    <div class="row">
      <select id="res-agent">${agentOpts}</select>
      <select id="res-mode"><option>CONSULT</option><option>REVIEW</option>
        <option>IMPROVE</option><option>EXECUTE</option></select>
      <button onclick="sendResource('${esc(r.slug)}')">${t("sendTo")}</button>
    </div>`;
  $("res-dialog").showModal();
};

window.sendResource = async (slug) => {
  try {
    await post(`/api/resources/${slug}/task`, {
      question: $("res-ask").value, agent_id: $("res-agent").value,
      mode: $("res-mode").value });
    $("res-dialog").close();
    alert(t("sent"));
    refresh();
  } catch (e) { alert(e.message); }
};

$("res-q").addEventListener("input", () => {
  clearTimeout(resTimer);
  resTimer = setTimeout(loadResources, 220);
});
$("res-close").addEventListener("click", () => $("res-dialog").close());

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
  localStorage.setItem("lang", lang); applyLang();
  refresh(); loadCategories(); loadResources();
});

applyLang();
refresh()
  .then(() => Promise.all([loadCategories(), loadResources()]))
  .catch((e) => alert(e.message));
