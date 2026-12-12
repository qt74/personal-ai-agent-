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


## Community resource library (v0.2)

```
tools/sync_resources.py  ──crawl──>  data/resources.json  ──load──>  resources.py
                                                                        │
                                       /api/resources*  <── app.py ─────┤
                                                                        │
                        POST /api/resources/<slug>/task ──> store.create_task()
```

- `tools/sync_resources.py` is the only thing that touches the network; it
  crawls https://www.hazimai.com/community-resources and every resource page
  linked from it. The app itself never fetches at runtime.
- `data/resources.json` is committed, so the dashboard works offline and the
  library is reproducible. Missing file ⇒ the library degrades to empty
  rather than erroring (`ResourceLibrary.meta["available"]` is `False`).
- `resources.py` holds the search index. `normalize()` folds case and Arabic
  orthography (ألف/ى/ة, diacritics, tatweel) so "ادوات" finds "أدوات".
- `CATEGORY_AGENT` maps each category to the agent that owns that work, so a
  resource lands with the right agent by default.
- `task_payload()` sets `requires_approval` when a resource carries shell
  commands or the mode is `EXECUTE` — installing something is a consequential
  action, so it goes through the same approval gate as everything else.
