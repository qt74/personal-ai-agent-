# Running it on your phone

The client is already a PWA: a manifest, a service worker, an iOS home-screen
icon, and a layout built for a phone. What stands between that and your iPhone
is delivery — the office has to be reachable over **HTTPS**, because iOS will
not install a PWA or run a service worker over plain HTTP.

Two ways to do that. Pick one.

---

## Option A — Tailscale (recommended)

Your phone reaches the office directly over an encrypted private network.
Nothing is published to the internet, so there is no public attack surface at
all, and you get a real HTTPS certificate rather than a warning screen.

This is the right choice today, because the security program in
`docs/AUDIT.md` — passkeys, session revocation, MFA — is Phase 3 and is **not
built yet**. One bearer token is enough protection for a private network. It is
not enough for the open internet.

### On your own Mac or Linux machine

```bash
git clone <this repo> && cd personal-ai-agent-
bash scripts/bootstrap.sh
```

That script checks Docker, creates `.env` if it is missing, builds and starts
the office, waits for it to answer, installs and joins Tailscale, publishes it
to your tailnet over HTTPS, and prints the URL and your access token. It is
safe to run again — every step checks before it acts and nothing it does
deletes data.

If you would rather do it by hand, it is these five commands:

```bash
cp .env.example .env            # set ANTHROPIC_API_KEY if you want model work
docker compose up -d --build

curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
sudo tailscale serve --bg 8787  # HTTPS in front of the office, tailnet only
```

**Your phone must be signed in to the same Tailscale account as this machine.**
A tailnet with only the phone in it has nothing to connect to.

On macOS you need Docker Desktop running first, and Tailscale installed from
the Mac App Store or tailscale.com — open it once so it registers. The script
finds its CLI inside the app bundle; there is no `tailscale` on your PATH by
default, which is why the plain Linux instructions do not work there.

### On Windows

There is no bootstrap script for Windows. Install Docker Desktop with the WSL2
backend and Tailscale for Windows, then from the repository folder:

```powershell
copy .env.example .env
docker compose up -d --build
& "C:\Program Files\Tailscale\tailscale.exe" up
& "C:\Program Files\Tailscale\tailscale.exe" serve --bg 8787
& "C:\Program Files\Tailscale\tailscale.exe" status
docker compose exec ai-os cat /data/access-token
```

Run the Tailscale commands from an Administrator PowerShell.

### A laptop is not a server

On your own machine the office runs only while it is awake. When it sleeps the
scheduler stops, queued work waits, and the phone shows the last state it had
— nothing is lost, but nothing moves either. On macOS, `caffeinate -is` in its
own terminal window keeps it running; closing the lid will still suspend it
unless the machine is on power with that setting changed.

If you later want it running whether your laptop is on or not, the same script
works unchanged on a cheap always-on Linux VPS.

**On the phone:** install Tailscale from the App Store, sign in to the same
account, open that URL in Safari, then **Share → Add to Home Screen**. It
launches full-screen with no browser chrome.

**Signing in:** the office prints its access token on first start.

```bash
docker compose exec ai-os cat /data/access-token
```

Paste it once on the phone; it is kept in local storage and you stay signed in.
Treat it as the password to everything — anyone holding it has full CEO access,
and there is no way to revoke it yet short of deleting that file and
restarting.

---

## Option B — a public domain with Caddy

Use this only when you want the office reachable from a device that cannot run
Tailscale. It puts your office on the open internet.

Add both to `.env` first — the profile reads them from there:

```bash
echo "AI_OS_DOMAIN=office.example.com" >> .env   # an A record pointing here
echo "AI_OS_TLS_EMAIL=you@example.com"  >> .env
docker compose --profile public up -d --build
```

Caddy gets a Let's Encrypt certificate automatically and proxies to the office
on loopback. Ports 80 and 443 must be open; 8787 must **not** be.

Before doing this, read the open findings in `docs/AUDIT.md`. The token is
rate-limited now — repeated wrong tokens lock an address out for fifteen
minutes, while a correct token always gets through — but it still never
expires, there is no second factor, and there is no session list. I would not
leave this facing the internet for longer than you need to.

---

## Checking it worked

| Symptom | Cause |
| --- | --- |
| No "Add to Home Screen" option | Not HTTPS, or opened in a browser other than Safari |
| Opens with browser chrome | Added from a non-Safari browser; redo from Safari |
| Generic icon on the home screen | Old cached copy — remove and re-add |
| Blank after an update | Service worker holding the old shell; close all copies and reopen |
| Signed out after an update | Local storage cleared by iOS; paste the token again |

The office keeps running whether the phone is open or not — the scheduler, the
queue and the connectors live on the server. The phone is a window onto it, not
the thing doing the work.

## What is not built yet

- **No push notifications.** iOS supports them for installed PWAs, but the
  server has no push infrastructure. Work that needs you waits in Approvals
  until you look.
- **No offline use.** The service worker caches the shell so the app opens, but
  everything it displays comes from the server over a live WebSocket.
- **No second factor.** The token is the only thing protecting the office.
