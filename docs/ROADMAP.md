# Roadmap

## v0.1 (this MVP)
Agents, tasks + approval gate, editable memory, cost + audit logs, ECO mode,
EN/AR dashboard, demo/Anthropic/OpenAI providers, Docker.

## v0.2 — daily usefulness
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
- Approvals before sending, spending or publishing.
- No credentials in memory or code. Costs always visible.
- Real status only — never simulated work.
