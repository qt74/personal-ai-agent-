# Architecture — MVP v0.1

Single Python file (`app.py`, standard library only) + static dashboard.
SQLite (`personal_ai_os.db`) is the only state. No build step, no pip deps,
so it runs the same on a laptop (Docker Desktop/WSL2), a small VPS, or any
container host.

## Components

- **Store** — SQLite tables: `agents`, `tasks`, `memory`, `costs`, `audit`,
  `settings`. Agent status is computed from task states, so the dashboard
  shows real status only.
- **Providers** — `DemoProvider` (no key; clearly labelled template, never
  fakes model work), `AnthropicProvider`, `OpenAIProvider`. Keys come from
  environment variables only and are never written to the DB or logs.
  ECO mode caps `max_tokens` (512 vs 2048).
- **Approval gate** — tasks with `requires_approval=1` can only run from
  status `approved`; `POST /api/tasks/{id}/run` returns `409` otherwise.
  This is the enforcement point for "ask before spending/publishing/sending".
- **HTTP API** — JSON under `/api/*`; optional `APP_TOKEN` auth
  (`X-App-Token` header). Static dashboard served from `static/`.

## Security notes

- Binds to `127.0.0.1` by default. Before exposing (Tailscale, LAN, cloud),
  set `APP_TOKEN` and keep the port private where possible.
- No credentials in memory, code or DB. `.env` is git-ignored.
- Every state change writes an audit row.

## Deliberately not in v0.1

Email/calendar integrations, scheduling/briefings, multi-agent chaining,
voice, virtual-office 3D, multi-user auth. See ROADMAP.md.
