# Personal AI OS

Abdelrahman's private AI company: ten specialized AI employees, real status,
approval gates before anything consequential, a money ledger that keeps
realized and projected apart, hard spend caps, editable memory and a full
audit trail — Arabic and English. **v0.2, Python standard library only.**

## What is real in v0.2

- **10 employees** — Musaid (chief executive), opportunity research, strategy,
  content, marketing, product, sales, finance, Shariah/legal compliance, and
  quality/security. Status is derived from real task state, never simulated.
  Seven are active; three are dormant to keep token spend down, and a dormant
  employee cannot be given work until you activate them.
- **Hard limits, not warnings** — daily and monthly caps on both dollars and
  tokens. When one is reached the API refuses to run anything (HTTP 429) and
  records why.
- **Three operating modes** — `manual`, `semi` (default), `autonomous_limited`.
  An `EXECUTE` task always needs your approval, in every mode, whatever the
  caller asked for.
- **Emergency stop** — halts everything, returns running tasks to the queue and
  drops the system to manual.
- **Money ledger** — revenue and expenses in QAR, realized and projected kept
  strictly apart. Revenue is attributed to **projects only, never to an
  employee**, so the same riyal is never counted twice.
- **Voice** — Musaid reads the daily summary aloud and takes a small set of
  spoken commands in the browser (Web Speech API, no cost, no account).
  Sensitive commands are read back and need an explicit confirmation.
- **PWA** — installable on a phone, app shell cached offline. API calls always
  hit the network: a stale money figure would be worse than none.
- **Backups** — a consistent SQLite copy daily, last 14 kept.

## What no employee can do

No employee can send anything outside, publish, spend money, sign anything, or
change its own permissions, the caps or the operating mode. Those are
owner-only and have **no API surface reachable from a task** — a model's output
is text and nothing more. `tests/test_app.py` asserts this, including against a
direct prompt-injection attempt.

## Run it

```bash
python3 app.py            # http://127.0.0.1:8787
```

Or with Docker:

```bash
docker compose up --build # http://127.0.0.1:8787
```

## Model provider

With no key set the app runs in clearly labelled **demo mode** (a planning
template — no AI runs, nothing is faked). To use a real model set one key in
the environment (never commit keys):

```bash
ANTHROPIC_API_KEY=... python3 app.py     # or OPENAI_API_KEY=...
```

Set `PRICE_PER_1K_TOKENS_USD` to your provider's blended rate, or dollar costs
read as $0 and only the token caps will bite. See `.env.example` for every
setting, including `APP_TOKEN` — set it before exposing the app beyond
localhost (e.g. over Tailscale).

## Tests

```bash
python3 -m unittest discover -s tests -v    # 37 tests
```

## Documents

| File | What it is |
|------|-----------|
| `docs/PLAN-AR.md` | The 30-day business plan (Arabic), with the researched legal and payment constraints and the questions that still gate real trading. |
| `docs/OFFER-AR.md` | The sales kit: offer, free-audit script, pricing rule, objection log. |
| `docs/ARCHITECTURE.md` | How the system is put together and why. |
| `docs/ROADMAP.md` | What is next. |
