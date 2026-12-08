# My AI Company — Claude-hosted edition

The phone/desktop app published on claude.ai (private to the owner). Same 18 employees and
Higgsfield characters as the full server, running on Claude's artifact runtime:

- AI: `sample` (the owner's Claude plan — no API key, no per-token bill)
- Storage: `db`, private per-user path `data/users/<id>/…`
- Gmail + Google Calendar: `mcp` connectors (send/book only after approval in the app)
- Voice: `dictation` in, `tts` out

Work runs while the app is open. For 24/7 background work use the server in the repo root.
