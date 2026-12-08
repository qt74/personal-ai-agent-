# Personal AI OS — Phase 1

Your private AI company: 18 specialised employees in a live animated office. You run it from your Mac or PC, from your iPhone, and around the clock from the cloud.

> **بالعربي باختصار:** هذي المرحلة الأولى الشغالة من نظامك. السيرفر يشتغل في السحابة ٢٤/٧ حتى لو جهازك مطفي، وتتحكم فيه من الآيفون كتطبيق. الموظفين يشتغلون بس لما تعطيهم مهمة، والأشياء البسيطة (الجدول، المواعيد، فرز البريد، التكاليف) تشتغل بالكود بدون توكنز. أي إرسال أو حجز أو تغيير يحتاج موافقتك. اتبع خطوات «التشغيل» تحت.

---

## What works today

| Area | What's real |
|---|---|
| **Virtual office** | 2D floor plan with 14 rooms and 18 animated employees. The characters were designed in Higgsfield (Nano Banana 2.1, one style reference, 18 × 1.5 credits) and are stored as small transparent WebP files in `public/agents/`, about 13 KB each. Animations come only from backend events (SSE). There's a low-resource display mode and reduced motion is respected. |
| **Employee control** | Click anyone to see: current task, activity, progress, model, task tokens and cost, blockers, pending and finished work, sources, activity history, performance stats. You can assign, reprioritise, cancel, retry, pause, disable, and change permission level and model tier. You can also hire new specialists. |
| **Engine** | One shared engine. Keyword routing picks the employee at zero tokens. The cheapest capable model is chosen per task and mode. Context is compact: only relevant confirmed memories. The stable prompt part is cached. Tool loop runs up to 5 turns. Web search is available for research roles. |
| **Token control** | Every model call is checked first against 8 limits: per request, task, employee per day, daily and monthly tokens, task cost, and daily and monthly QAR. Real usage comes from API responses. Costs show "—" until you enter prices: nothing is invented. Background work pauses at 80% of the daily budget. Eco mode is the default. |
| **Approvals** | Sending email, creating calendar events and desktop actions all become approvals. You can edit an email reply before approving it, on desktop or iPhone. |
| **Email** | Gmail (history API) and Outlook (Graph delta), synced incrementally. Deterministic rules classify mail first: VIP, blocked, spam, phishing, newsletter, promo, urgent, university. Only *important* mail gets one AI summary, cached by content hash. Auto-spam is off until you switch it on. Email text is treated as untrusted data. |
| **Calendar** | Google and Outlook events for the next 21 days. Events are created only after approval. |
| **Daily planner** | Zero tokens. Takes classes, calendar events, prayer times (if you enter them), meals, gym, study blocks spread before each deadline, breaks, family time and sleep. Capped at 6h of focus a day, keeps at least 1h free, and flags conflicts. |
| **Academic** | Courses with class times, deadlines, and reminders at 72h, 24h and 3h. The Academic Assistant explains and quizzes, and won't write graded work for you. |
| **Business** | Elegant Baby Qatar is pre-created. Metrics are recorded as **actual** or **estimate** and kept separate. The Strategy Analyst gives one-click analysis. |
| **Memory** | Employees can only *propose* memories. Only items you confirm are used. You can view, add, delete, export, disable, and set retention. |
| **Security** | Passphrase plus authenticator-app code (MFA). Devices are listed and can be revoked. Login is rate-limited. OAuth tokens are encrypted (AES-256-GCM). There's CSRF protection, strict security headers, and a deterministic security review. |
| **24/7** | A Postgres-backed queue with `SKIP LOCKED`, retries with backoff, crash recovery, duplicate prevention, adaptive polling and an emergency stop. |
| **Desktop agent** | Outbound-only connection, so your PC is never exposed. It can read and list files only inside folders you authorise, and tasks wait in the queue while your PC is off. |
| **iPhone** | Installable PWA with push notifications (iOS 16.4+, after adding it to your Home Screen), voice commands, and Arabic/English with right-to-left layout. |

Commands that cost **zero tokens**: `today` / `جدولي اليوم`, `deadlines` / `المواعيد`, `usage` / `كم صرفت`, `mode eco|balanced|performance|max`, `emergency stop` / `أوقف الكل`, `resume` / `استأنف`.

## Not in Phase 1 (honest list)

- **Native desktop app shell** (tray icon, autostart, global hotkey). Today you open the PWA in your browser and run the desktop agent as a background service (see below). Phase 2 wraps both in Electron or Tauri.
- **Desktop control beyond reading files** (opening apps, browser automation). Phase 2, behind approvals.
- **GitHub skill discovery and installing skills or MCP servers**, sections 21–22. Phase 3. The Innovation Manager can already *research* tools, but nothing is installed automatically.
- **Higgsfield, Notion, n8n, Lovable and Vercel integrations.** Phase 3.
- **Apple Calendar.** It has no public server API. Subscribe to your Google or Outlook calendar in Apple Calendar instead.
- **Automatic prayer times.** Enter them in planner settings for now.
- **Local models (Ollama).** The routing tier exists; the adapter comes in Phase 2.
- Your spec file ended mid-sentence in section 22, so anything after that point wasn't seen.

---

## Run it locally (5 minutes)

```bash
npm install
cp .env.example .env      # then set APP_SECRET at minimum
export $(grep -v '^#' .env | xargs) && npm start
# open http://localhost:8787 → set up passphrase + authenticator
npm test                  # 10 tests
```
Without `DATABASE_URL`, it uses a built-in Postgres (PGlite) in `./data`. Without `ANTHROPIC_API_KEY`, everything rule-based works and AI tasks stop with a clear message.

## Deploy for 24/7 (computer can be off)

**Why not Vercel for the server:** Vercel functions are short-lived. The queue worker, scheduler and live stream need an always-on process. Use Vercel later for marketing sites, not for this.

1. **Supabase.** Create a project in the region closest to you. Copy *Project settings → Database → Connection string (URI, session pooler)* into `DATABASE_URL`. Tables are created automatically on first start.
2. **Anthropic.** Create a key at console.anthropic.com → `ANTHROPIC_API_KEY`. Set a monthly spend limit there too, as a second safety net. Copy current prices from anthropic.com/pricing into `PRICES_JSON`, for example: `{"claude-haiku-5-5":{"in":X,"out":Y,"cacheRead":Z}}`.
3. **Render** (or Railway or Fly.io). Push this folder to a **private** GitHub repo, then choose *New → Blueprint*. It reads `render.yaml`. Use the *Starter* plan so the service never sleeps. Set `PUBLIC_URL` to the Render URL.
4. Open the URL. Create your passphrase and scan the QR code with iPhone Passwords, Google Authenticator or Microsoft Authenticator.

## Connect Gmail and Google Calendar
1. Go to console.cloud.google.com → new project → enable the **Gmail API** and **Google Calendar API**.
2. Open the *OAuth consent screen*. Choose External, add yourself as a test user, and add the scopes for Gmail modify, Gmail send and Calendar events.
3. Under *Credentials → OAuth client ID → Web application*, set the redirect URI to `https://YOUR-URL/api/integrations/google/callback`.
4. Put the ID and secret in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, restart, then go to **Settings → Connect**.

## Connect Outlook
1. In portal.azure.com, go to *App registrations → New*. Choose "Accounts in any org directory and personal Microsoft accounts".
2. Set the redirect URI (Web) to `https://YOUR-URL/api/integrations/microsoft/callback`.
3. Under *Certificates & secrets → New client secret*, create one. Under *API permissions*, add delegated `Mail.ReadWrite`, `Mail.Send`, `Calendars.ReadWrite`, `User.Read` and `offline_access`.
4. Set `MS_CLIENT_ID` and `MS_CLIENT_SECRET`, restart, then connect from Settings.

## iPhone
1. Run `npx web-push generate-vapid-keys` and set `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`.
2. On iPhone, open the URL in Safari, then tap **Share → Add to Home Screen**.
3. Open the app from the Home Screen, sign in, then tap **Settings → Turn on notifications**.

## Desktop agent (Mac / Windows)
```bash
AIOS_SERVER=https://YOUR-URL DESKTOP_AGENT_TOKEN=<same as server> \
AIOS_ALLOWED_DIRS="/Users/you/Documents/University:/Users/you/Documents/ElegantBaby" \
node desktop-agent/agent.js
```
On Windows, separate folders with `;`. To start it with the computer, use a LaunchAgent plist (macOS) or Task Scheduler with the "At log on" trigger (Windows). The agent only connects outward and reconnects automatically after sleep.

---

## Architecture

```
 iPhone PWA ─┐                 ┌─ Anthropic API (light / mid / advanced)
 Mac/PC PWA ─┼─ HTTPS + SSE ──▶│ Node server (Fastify)
             │                 │  ├ commands  (zero-token rules → router)
 Desktop ────┘ outbound only   │  ├ queue     (Postgres SKIP LOCKED, retries)
 agent                         │  ├ engine    (one engine, 18 role configs, tools)
                               │  ├ budget    (8 limits, real usage ledger)
                               │  ├ approvals (nothing external without you)
                               │  ├ scheduler (email sync, reminders, brief)
                               │  └ integrations (Gmail, GCal, Outlook, Graph)
                               └─ Supabase Postgres (all state, events, memory)
```

Code map: `src/engine.js` (the brain), `src/budget.js` (routing and limits), `src/tools.js` (what employees can do), `src/employees.js` (the 18 roles), `src/modules/planner.js`, `src/integrations/*`, `public/app.js` (the whole UI).

## Rough running cost
- **Server:** Render Starter is about US$7 a month (≈25 QAR).
- **Database:** the Supabase free tier is enough at first.
- **AI:** depends entirely on use. In Eco mode, most work runs on the light model and many requests cost zero tokens. Check the **Usage** tab after a week to see real numbers, and adjust the budgets there.

## Roadmap
- **Phase 2:** Electron or Tauri desktop shell (tray, autostart, hotkey). Approved app and browser control. Ollama adapter. Prayer-time calculation. Weekly and monthly calendar views.
- **Phase 3:** GitHub skill discovery, plus sandboxed install with code scanning, pinned versions and rollback. MCP client. Higgsfield, Notion and n8n integrations.
