# Roadmap

## v0.1 (this MVP)
Agents, tasks + approval gate, editable memory, cost + audit logs, ECO mode,
EN/AR dashboard, demo/Anthropic/OpenAI providers, Docker.

## v0.2 — Best-Self Engine (done)
Goals, autonomous cycles (plan → research → decide → execute → summarise),
final decision log with revisit triggers, outbox with full/gated autonomy,
autopilot + daily digest, daily token/USD caps, restart-safe cycles.

## v0.3 — digital company (done)
12 employees, QA loop, rule-based security guard, per-action/per-employee
permissions (spend + sign locked to ask), $50 budget + ledger (actual vs
expected, QAR/USD), emergency stop, notifications, lessons, memory export,
9-section daily report, tabbed dashboard, PWA, token login.

## v0.4 — connect the world (needs keys/OAuth from the owner)
- Research tool: web search API for the Research employee
- Gmail + Google Calendar (read, draft; send through the Outbox)
- GitHub (Developer employee), Higgsfield (Marketing visuals)
- Push notifications for approvals; host with persistent storage + Tailscale

## v0.5 — 3D office + voice
- React Three Fiber office driven by /api/agents (status, current task, cost,
  revenue), drag desks, add employees
- Voice chat with the CEO (speech-to-text + TTS provider)

## v0.2.x — daily usefulness (partly superseded)
- Morning/evening briefings (scheduled job + summary task)
- Gmail + Google Calendar read-only integrations (summaries, prep)
- Task scheduling (run at a time / recurring)
- Per-agent model choice and monthly cost cap with alerts

## v0.3 — departments
- More agents (email, creative, finance, QA, security) with own prompts
- Agent-to-agent handoffs with CEO approval between steps
- File/image inputs; content-factory pipeline for Elegant Baby

## v0.4 — always-on
- Decide hosting: local Docker + Tailscale vs small cloud host
  (privacy/cost trade-off; approval-waiting tasks must survive restarts)
- PWA install on iPhone home screen, push notifications for approvals
- Virtual office view driven by real agent/task status

## Rules that never change
- Ask the owner before spending, signing, sharing sensitive info, public
  publishing or anything irreversible (spend + sign can never be auto).
  Autonomy never justifies exceeding permissions.
- The system never changes its own goals, permissions or budget.
- Real numbers only; expected money is never shown as actual money.
- No credentials in memory or code. Costs always visible.
- Real status only — never simulated work.
