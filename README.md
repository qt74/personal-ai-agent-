# Personal AI OS — a virtual AI company

A working system, not a mock-up: a cloud backend with a real database, an
event-driven worker, a three-stage execution router, and a live office floor
whose animation is driven entirely by measured backend state.

You are the CEO. Eighteen specialised employees work across fourteen rooms.
You assign work, watch it run, approve anything that leaves the building, and
see exactly what each task cost.

```
npm install
npm run build
npm start          # http://localhost:8787
```

On first start the server prints an access token and writes it to
`packages/server/data/access-token` (mode 0600). Paste it into the sign-in
screen; it is kept in that browser's localStorage and sent only as an
`Authorization` header to your own backend.

Without `ANTHROPIC_API_KEY`, the rule engine, the cache, the connectors, the
scheduler, the budget ledger and the whole UI run for real. Work that genuinely
needs a model is labelled **simulated** rather than silently faked.

## What it actually does

**Three-stage routing.** Every task tries, in order: the deterministic rule
engine, then the result cache, then a model. Inbox triage, day planning,
subscription review, cost reporting, connector health and permission audits all
complete with no tokens at all — that is measured, not asserted.

**Cost honesty.** `BudgetStatus` separates measured ledger facts (spend, tokens,
cache hits, zero-token operations) from the single field that is an estimate,
which always ships with the assumption used to derive it. Nothing invents a
saving.

**Modes.** ECO is the default: rules first, escalation capped at Sonnet, low
effort, per-task token ceilings cut to 60%. Balanced, Performance and Maximum
Quality widen that, and the UI states what each one changes.

**Approvals.** Every mutating connector capability is gated. A standing rule is
created only when you tick the box. Read-only employees are blocked outright.

**Quality review.** Every deliverable is checked by the QA Manager before it
is shown as done — empty or truncated output, leftover placeholders, unsourced
figures, overclaimed certainty, a short list where you asked for five. The
check is deterministic and costs nothing, and a pass says only that no defect
of those kinds was found, never that the content is correct.

**A company you can grow.** Create a specialist at runtime: give it a name,
a room, a mandate, routing keywords, connector grants and its own spend caps.
It appears at a desk immediately and the zero-token router starts assigning it
work. Built-in staff can be disabled but not deleted, so their history stays
attributable.

**Memory.** A proposed memory is never put into a prompt. Only confirmed ones
are, and you can edit, reject, export or disable the whole mechanism.

**Office animation.** A character types only while a task is executing, scans
while a research tool is running, and flashes only when something genuinely
waits on you. Low-resource mode freezes every animation and keeps every state
colour. No model call and no token is involved in rendering any of it.

**Bilingual.** Arabic and English are both first-class, with Qatari phrasing
where a string provides it, RTL layout, Asia/Qatar time and QAR reporting.

**24/7 and mobile.** The backend keeps running when your computer is off. Work
that genuinely needs the desktop is queued and marked as such until the desktop
heartbeat returns. The PWA installs on iPhone; its service worker caches the app
shell and never `/api` or `/ws`.

## Deployment

```
cp .env.example .env     # set your ceilings; the key is optional
docker compose up -d --build
```

The container binds to loopback by design — put TLS in front of it (Caddy,
nginx, Cloudflare Tunnel). Do not expose your desktop to the internet; the
desktop connects outbound to the cloud, never the other way round.

State lives in the `/data` volume: database, access token, credential key.
Back that volume up and you can rebuild everything else.

## Layout

```
packages/shared   types, roster, office geometry, model pricing, i18n
packages/server   Fastify API, worker, router, rules, connectors, ledger
packages/web      React PWA: office floor, panels, live event store
docs/ARCHITECTURE.md
```

## Status

Built and verified: office floor, employee control, tasks, approvals, memory,
cost, connectors, skill discovery, mission control, emergency stop, bilingual
UI, PWA shell, Docker deployment.

Specified and not yet built: the desktop Electron shell (tray, auto-start,
voice), push notifications, a local-model provider (Ollama), MFA and device
management, and a Postgres adapter for multi-node deployment.
