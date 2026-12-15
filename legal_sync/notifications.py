"""Notification dispatch with a confidentiality rule per channel.

The rule: the more external the channel, the less it may say. In-app
notifications can name the case; email gets a redacted summary; an external
messaging service gets a pointer only, never case content. Nothing is sent to a
channel the firm has not enabled.
"""
from .security import redact
from .store import now

# channel -> how much content may leave the system
CHANNEL_POLICY = {
    "in_app":   {"content": "full",     "default": True,
                 "note": "Inside the firm's own authenticated UI"},
    "email":    {"content": "redacted", "default": False,
                 "note": "Identifiers masked; enable per firm policy"},
    "push":     {"content": "pointer",  "default": False,
                 "note": "Title only — no case content on a mobile lock screen"},
    "calendar": {"content": "pointer",  "default": False,
                 "note": "Hearing date and case reference only"},
    "external_chat": {"content": "pointer", "default": False,
                      "note": "Third-party service: pointer only, never document text"},
}

POINTER_BODY = "Open Legal Sync to view this update."


class NotificationDispatcher:
    """Writes notifications to the queue. Actual delivery is deliberately not
    implemented: wiring a live SMTP/push provider is a production step that
    needs the firm's own approved servers and consent."""

    def __init__(self, store, enabled_channels=None):
        self.store = store
        self.enabled = set(enabled_channels or [c for c, p in CHANNEL_POLICY.items()
                                                if p["default"]])

    def send(self, kind, title, body="", case_id=None, severity="info",
             channels=None, recipient=None):
        queued, skipped = [], []
        for channel in (channels or sorted(self.enabled)):
            if channel not in CHANNEL_POLICY:
                skipped.append({"channel": channel, "reason": "unknown channel"})
                continue
            if channel not in self.enabled:
                skipped.append({"channel": channel, "reason": "channel not enabled by the firm"})
                continue
            mode = CHANNEL_POLICY[channel]["content"]
            out_body = body if mode == "full" else (
                redact(body) if mode == "redacted" else POINTER_BODY)
            nid = self.store.notify(kind, title if mode != "pointer" else f"[{kind}]",
                                    body=out_body, case_id=case_id, severity=severity,
                                    channel=channel, recipient=recipient)
            queued.append({"channel": channel, "id": nid, "content_mode": mode})
        self.store.audit("system", "notification.queued", "notification", None,
                         {"kind": kind, "queued": queued, "skipped": skipped, "at": now()})
        return {"queued": queued, "skipped": skipped}
