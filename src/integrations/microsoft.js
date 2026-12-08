// Outlook mail + calendar through Microsoft Graph and OAuth 2.0 (official APIs).
import { config } from '../config.js';
import { q, q1 } from '../db.js';
import { encrypt, decrypt } from '../crypto.js';

const SCOPES = 'offline_access openid email User.Read Mail.ReadWrite Mail.Send Calendars.ReadWrite';
const AUTH = () => `https://login.microsoftonline.com/${config.microsoft.tenant}/oauth2/v2.0`;
const GRAPH = 'https://graph.microsoft.com/v1.0';
const redirect = () => `${config.publicUrl}/api/integrations/microsoft/callback`;
export const msConfigured = () => !!(config.microsoft.clientId && config.microsoft.clientSecret);

export function msAuthUrl(state) {
  const p = new URLSearchParams({ client_id: config.microsoft.clientId, response_type: 'code', redirect_uri: redirect(), response_mode: 'query', scope: SCOPES, state });
  return `${AUTH()}/authorize?${p}`;
}

async function tokenRequest(params) {
  const r = await fetch(`${AUTH()}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: config.microsoft.clientId, client_secret: config.microsoft.clientSecret, redirect_uri: redirect(), scope: SCOPES, ...params }) });
  const j = await r.json();
  if (!r.ok) throw new Error(`Microsoft token error: ${j.error_description || j.error}`);
  return { ...j, expires_at: Date.now() + (j.expires_in - 60) * 1000 };
}

export async function msCallback(code) {
  const t = await tokenRequest({ grant_type: 'authorization_code', code });
  const me = await (await fetch(`${GRAPH}/me`, { headers: { authorization: `Bearer ${t.access_token}` } })).json();
  await q(`INSERT INTO integrations(provider,account,tokens_enc,scopes,status,sync_state) VALUES('microsoft',$1,$2,$3,'connected','{}')
    ON CONFLICT (provider) DO UPDATE SET account=EXCLUDED.account, tokens_enc=EXCLUDED.tokens_enc, status='connected', last_error=NULL, sync_state='{}'`,
    [me.mail || me.userPrincipalName, encrypt(t), SCOPES]);
}

async function token() {
  const row = await q1(`SELECT * FROM integrations WHERE provider='microsoft' AND status='connected'`);
  if (!row) return null;
  let t = decrypt(row.tokens_enc);
  if (Date.now() > t.expires_at) {
    t = { ...t, ...(await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh_token })) };
    await q(`UPDATE integrations SET tokens_enc=$1 WHERE provider='microsoft'`, [encrypt(t)]);
  }
  return { access: t.access_token, row };
}
async function graph(path, opts = {}) {
  const t = await token();
  if (!t) return null;
  const r = await fetch(path.startsWith('http') ? path : GRAPH + path, { ...opts, headers: { authorization: `Bearer ${t.access}`, 'content-type': 'application/json', ...(opts.headers || {}) } });
  if (r.status === 202 || r.status === 204) return {};
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(`Graph ${r.status}: ${j.error?.message}`), { status: r.status });
  return j;
}

// Incremental mail sync with Graph delta queries.
export async function syncOutlook() {
  const t = await token();
  if (!t) return [];
  const state = t.row.sync_state || {};
  let url = state.mailDelta || `${GRAPH}/me/mailFolders/inbox/messages/delta?$select=id,subject,from,bodyPreview,receivedDateTime,conversationId,internetMessageHeaders,inferenceClassification&$top=40`;
  const out = [];
  let deltaLink = null;
  let pages = 0;
  while (url && pages++ < 10) {
    const j = await graph(url, { headers: { Prefer: 'odata.maxpagesize=40' } });
    for (const m of j.value || []) {
      if (m['@removed']) continue;
      out.push({ provider: 'microsoft', id: `microsoft:${m.id}`, rawId: m.id, threadId: m.conversationId,
        from: m.from ? `${m.from.emailAddress.name} <${m.from.emailAddress.address}>` : '', subject: m.subject, snippet: m.bodyPreview,
        receivedAt: new Date(m.receivedDateTime), labels: m.inferenceClassification === 'focused' ? ['IMPORTANT'] : ['CATEGORY_UPDATES'],
        listUnsubscribe: (m.internetMessageHeaders || []).some((h) => h.name.toLowerCase() === 'list-unsubscribe') });
    }
    url = j['@odata.nextLink'] || null;
    deltaLink = j['@odata.deltaLink'] || deltaLink;
  }
  const existing = new Set((await q('SELECT id FROM emails WHERE id = ANY($1)', [out.map((m) => m.id)])).map((r) => r.id));
  await q(`UPDATE integrations SET sync_state = sync_state || $1::jsonb, last_sync=now(), last_error=NULL WHERE provider='microsoft'`, [JSON.stringify({ mailDelta: deltaLink || state.mailDelta })]);
  return out.filter((m) => !existing.has(m.id));
}

export async function outlookBody(rawId) {
  const j = await graph(`/me/messages/${rawId}?$select=body`, { headers: { Prefer: 'outlook.body-content-type="text"' } });
  return (j.body?.content || '').slice(0, 4000);
}

export async function syncOutlookCalendar() {
  const t = await token();
  if (!t) return 0;
  const start = new Date(Date.now() - 86400000).toISOString();
  const end = new Date(Date.now() + 21 * 86400000).toISOString();
  const j = await graph(`/me/calendarView?startDateTime=${start}&endDateTime=${end}&$top=250&$select=id,subject,start,end,location,isAllDay,isCancelled`, { headers: { Prefer: 'outlook.timezone="UTC"' } });
  await q(`DELETE FROM calendar_events WHERE provider='microsoft' AND starts_at > now() - interval '1 day'`);
  for (const e of j.value || []) {
    if (e.isCancelled) continue;
    await q(`INSERT INTO calendar_events(id,provider,title,starts_at,ends_at,location,all_day) VALUES($1,'microsoft',$2,$3,$4,$5,$6)
      ON CONFLICT (id) DO UPDATE SET title=EXCLUDED.title, starts_at=EXCLUDED.starts_at, ends_at=EXCLUDED.ends_at`,
      [`microsoft:${e.id}`, e.subject || '(no title)', e.start.dateTime + 'Z', e.end.dateTime + 'Z', e.location?.displayName || null, e.isAllDay]);
  }
  return (j.value || []).length;
}

// ---- Actions (only after approval) ----
export async function outlookReply(rawId, body) { await graph(`/me/messages/${rawId}/reply`, { method: 'POST', body: JSON.stringify({ comment: body }) }); return 'Sent via Outlook'; }
export async function outlookMoveToJunk(rawId) { await graph(`/me/messages/${rawId}/move`, { method: 'POST', body: JSON.stringify({ destinationId: 'junkemail' }) }); }
export async function outlookCreateEvent(ev) {
  const r = await graph('/me/events', { method: 'POST', body: JSON.stringify({ subject: ev.title, location: { displayName: ev.location || '' },
    start: { dateTime: ev.start.slice(0, 19), timeZone: 'Arab Standard Time' }, end: { dateTime: ev.end.slice(0, 19), timeZone: 'Arab Standard Time' } }) });
  return `Created Outlook event ${r.webLink || ''}`;
}
