#!/usr/bin/env bash
#
# Put the office on this machine and expose it to your phone over Tailscale.
# Works on Linux and on macOS, where Tailscale's CLI lives inside the app
# bundle rather than on PATH.
#
# Safe to run more than once: every step checks before it acts, and nothing
# here deletes data. Run it from the repository root.
#
#   bash scripts/bootstrap.sh
#
# It will ask you to authenticate Tailscale in a browser if this host has not
# joined your tailnet yet. It never prints your access token to a log file —
# only to this terminal, at the end.

set -euo pipefail

say() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[33m    %s\033[0m\n' "$*"; }
die() { printf '\n\033[31merror: %s\033[0m\n' "$*" >&2; exit 1; }

[[ -f package.json && -d packages/server ]] || die "run this from the repository root"

OS="$(uname -s)"
case "$OS" in
  Linux|Darwin) ;;
  *) die "this script covers Linux and macOS; on Windows see docs/PHONE.md" ;;
esac

# ---------------------------------------------------------------- docker ----
say "Checking Docker"
if ! command -v docker >/dev/null 2>&1; then
  if [[ "$OS" == Darwin ]]; then
    die "Docker Desktop is not installed. Get it from https://docs.docker.com/desktop/install/mac-install/ and start it."
  fi
  die "Docker is not installed. Install it first: https://docs.docker.com/engine/install/"
fi
if ! docker compose version >/dev/null 2>&1; then
  die "The Docker Compose plugin is missing. Install docker-compose-plugin."
fi
if ! docker info >/dev/null 2>&1; then
  if [[ "$OS" == Darwin ]]; then
    die "Docker Desktop is installed but not running. Start it, wait for the whale icon to settle, then run this again."
  fi
  die "Docker is installed but not usable by this user. Try: sudo usermod -aG docker $USER, then log out and back in."
fi
echo "    ok"

# ------------------------------------------------------------------- env ----
say "Preparing .env"
if [[ -f .env ]]; then
  echo "    .env already exists — leaving it exactly as it is"
else
  cp .env.example .env
  echo "    created .env from .env.example"
  warn "No ANTHROPIC_API_KEY is set, so work that needs a model will be clearly"
  warn "marked simulated. Rules, the scheduler and connectors still run for real."
  warn "Add the key to .env and re-run this script whenever you want model work."
fi

# ----------------------------------------------------------------- build ----
say "Building and starting the office"
docker compose up -d --build

say "Waiting for it to answer"
for _ in $(seq 1 60); do
  if curl -fsS -o /dev/null http://127.0.0.1:8787/api/health; then
    echo "    healthy"
    break
  fi
  sleep 2
done
curl -fsS -o /dev/null http://127.0.0.1:8787/api/health \
  || die "the office did not come up — check: docker compose logs --tail 50"

# ------------------------------------------------------------- tailscale ----
say "Checking Tailscale"
# On macOS the CLI ships inside the app bundle and needs no sudo; on Linux it
# is on PATH and the daemon calls do.
TS=""
SUDO="sudo"
if [[ "$OS" == Darwin ]]; then
  SUDO=""
  for candidate in \
    /Applications/Tailscale.app/Contents/MacOS/Tailscale \
    /usr/local/bin/tailscale \
    /opt/homebrew/bin/tailscale; do
    [[ -x "$candidate" ]] && TS="$candidate" && break
  done
  [[ -n "$TS" ]] || die "Tailscale is not installed. Get it from the Mac App Store or https://tailscale.com/download/mac, open it once, then run this again."
else
  if ! command -v tailscale >/dev/null 2>&1; then
    echo "    installing Tailscale"
    curl -fsSL https://tailscale.com/install.sh | sh
  fi
  TS="$(command -v tailscale)"
fi
echo "    using $TS"

if "$TS" status >/dev/null 2>&1; then
  echo "    already joined your tailnet"
else
  warn "This machine needs to join your tailnet. Sign in with the SAME account"
  warn "as your phone, or the two will not see each other."
  $SUDO "$TS" up
fi

say "Putting HTTPS in front of the office"
# `serve` publishes it to your tailnet only — never to the public internet.
$SUDO "$TS" serve --bg 8787 >/dev/null
URL="$("$TS" status --json | sed -n 's/.*"DNSName": *"\([^"]*\)\..*/https:\/\/\1/p' | head -1)"

# ----------------------------------------------------------------- token ----
say "Your access token"
TOKEN="$(docker compose exec -T ai-os cat /data/access-token 2>/dev/null || true)"
if [[ -z "$TOKEN" ]]; then
  warn "could not read the token — try: docker compose exec ai-os cat /data/access-token"
else
  printf '    %s\n' "$TOKEN"
fi

cat <<EOF

────────────────────────────────────────────────────────────────────────
On your iPhone, with Tailscale connected:

  1. Open ${URL:-the https://<host>.<tailnet>.ts.net URL above} in Safari
  2. Paste the token above when it asks
  3. Share → Add to Home Screen

The office runs while this machine is awake. If it sleeps, the scheduler
and the queue stop until it wakes — nothing is lost, it just pauses.
To keep it awake on macOS, run this in its own terminal window:

  caffeinate -is

That token is the only thing protecting this office. It does not expire
and cannot yet be revoked without deleting /data/access-token and
restarting. Do not put it anywhere shared.
────────────────────────────────────────────────────────────────────────
EOF
