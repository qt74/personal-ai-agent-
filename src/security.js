// Deterministic security review (zero tokens) used by the Cybersecurity Officer.
import { q, getSetting } from './db.js';
import { config } from './config.js';

export async function securityReview() {
  const findings = [];
  const add = (level, item, fix) => findings.push({ level, item, fix });
  if (!config.appSecret || config.appSecret.length < 32) add('high', 'APP_SECRET missing or short', 'Set a 32+ char random APP_SECRET');
  if (!config.publicUrl.startsWith('https://') && !config.publicUrl.includes('localhost')) add('high', 'Public URL is not HTTPS', 'Serve behind HTTPS');
  const sessions = await q(`SELECT device_name, last_seen FROM sessions WHERE NOT revoked AND expires_at > now()`);
  if (sessions.length > 4) add('medium', `${sessions.length} active devices`, 'Revoke devices you do not recognise in Settings → Devices');
  const stale = sessions.filter((s) => new Date(s.last_seen) < new Date(Date.now() - 14 * 86400000));
  if (stale.length) add('low', `${stale.length} device(s) unused for 14+ days`, 'Revoke unused devices');
  const integ = await q(`SELECT provider, status, last_error FROM integrations`);
  for (const i of integ) if (i.status === 'reauth_required') add('medium', `${i.provider} needs re-authorisation`, 'Reconnect it in Integration Center');
  const email = await getSetting('email');
  if (email.autoMoveSpam && email.spamConfidence < 0.9) add('medium', 'Auto-spam threshold below 0.90', 'Raise spamConfidence');
  const sus = await q(`SELECT COUNT(*)::int AS n FROM emails WHERE category='suspicious' AND received_at > now() - interval '7 days'`);
  if (sus[0].n) add('info', `${sus[0].n} suspicious email(s) this week`, 'Review them in the Email view; do not click their links');
  if (!config.desktopAgentToken) add('info', 'Desktop agent token not set', 'Set DESKTOP_AGENT_TOKEN before running the desktop agent');
  return { checkedAt: new Date().toISOString(), findings, activeDevices: sessions.length };
}
