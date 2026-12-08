// Gmail + Google Calendar through the official Google APIs and OAuth 2.0.
// googleapis is large: load it only when Google is actually used (keeps memory low on small servers).
let _google;
const gapi = async () => (_google ||= (await import('googleapis')).google);
import { config } from '../config.js';
import { q, q1 } from '../db.js';
import { encrypt, decrypt } from '../crypto.js';

const SCOPES = [
  'openid', 'email',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/calendar.events',
];
const redirect = () => `${config.publicUrl}/api/integrations/google/callback`;
export const googleConfigured = () => !!(config.google.clientId && config.google.clientSecret);

async function oauth() { const google = await gapi(); return new google.auth.OAuth2(config.google.clientId, config.google.clientSecret, redirect()); }

export async function googleAuthUrl(state) {
  return (await oauth()).generateAuthUrl({ access_type: 'offline', prompt: 'consent', scope: SCOPES, state });
}

export async function googleCallback(code) {
  const google = await gapi();
  const o = await oauth();
  const { tokens } = await o.getToken(code);
  o.setCredentials(tokens);
  const info = await google.oauth2({ version: 'v2', auth: o }).userinfo.get();
  await q(`INSERT INTO integrations(provider,account,tokens_enc,scopes,status,sync_state) VALUES('google',$1,$2,$3,'connected','{}')
    ON CONFLICT (provider) DO UPDATE SET account=EXCLUDED.account, tokens_enc=EXCLUDED.tokens_enc, scopes=EXCLUDED.scopes, status='connected', last_error=NULL, sync_state='{}'`,
    [info.data.email, encrypt(tokens), tokens.scope]);
}

async function client() {
  const row = await q1(`SELECT * FROM integrations WHERE provider='google' AND status='connected'`);
  if (!row) return null;
  const google = await gapi();
  const o = await oauth();
  o.setCredentials(decrypt(row.tokens_enc));
  o.on('tokens', async (t) => { // persist refreshed tokens
    const merged = { ...decrypt(row.tokens_enc), ...t };
    await q(`UPDATE integrations SET tokens_enc=$1 WHERE provider='google'`, [encrypt(merged)]);
  });
  return { o, row, gmail: google.gmail({ version: 'v1', auth: o }), cal: google.calendar({ version: 'v3', auth: o }) };
}

const header = (msg, name) => (msg.payload?.headers || []).find((h) => h.name.toLowerCase() === name.toLowerCase())?.value;

// Incremental Gmail sync: history API after the first run. Returns normalized messages.
export async function syncGmail() {
  const c = await client();
  if (!c) return [];
  const state = c.row.sync_state || {};
  let ids = [];
  let historyId = state.gmailHistoryId;
  try {
    if (historyId) {
      let pageToken;
      do {
        const h = await c.gmail.users.history.list({ userId: 'me', startHistoryId: historyId, historyTypes: ['messageAdded'], labelId: 'INBOX', pageToken });
        for (const rec of h.data.history || []) for (const m of rec.messagesAdded || []) ids.push(m.message.id);
        pageToken = h.data.nextPageToken;
        if (h.data.historyId) historyId = h.data.historyId;
      } while (pageToken);
    } else throw Object.assign(new Error('first sync'), { code: 404 });
  } catch (e) {
    if (e.code !== 404) throw e;
    const prof = await c.gmail.users.getProfile({ userId: 'me' });
    historyId = prof.data.historyId;
    const list = await c.gmail.users.messages.list({ userId: 'me', q: 'in:inbox newer_than:3d', maxResults: 40 });
    ids = (list.data.messages || []).map((m) => m.id);
  }
  ids = [...new Set(ids)];
  const existing = new Set((await q('SELECT id FROM emails WHERE id = ANY($1)', [ids.map((i) => `google:${i}`)])).map((r) => r.id));
  const out = [];
  for (const id of ids) {
    if (existing.has(`google:${id}`)) continue; // never reprocess unchanged messages
    const m = await c.gmail.users.messages.get({ userId: 'me', id, format: 'metadata', metadataHeaders: ['From', 'Subject', 'Date', 'List-Unsubscribe', 'Message-ID'] });
    out.push({
      provider: 'google', id: `google:${id}`, rawId: id, threadId: m.data.threadId, from: header(m.data, 'From'), subject: header(m.data, 'Subject'),
      snippet: m.data.snippet, receivedAt: new Date(Number(m.data.internalDate)), labels: m.data.labelIds || [], listUnsubscribe: !!header(m.data, 'List-Unsubscribe'),
    });
  }
  await q(`UPDATE integrations SET sync_state = sync_state || $1::jsonb, last_sync=now(), last_error=NULL WHERE provider='google'`, [JSON.stringify({ gmailHistoryId: historyId })]);
  return out;
}

export async function gmailBody(rawId) {
  const c = await client();
  const m = await c.gmail.users.messages.get({ userId: 'me', id: rawId, format: 'full' });
  const walk = (p) => {
    if (!p) return '';
    if (p.mimeType === 'text/plain' && p.body?.data) return Buffer.from(p.body.data, 'base64url').toString('utf8');
    return (p.parts || []).map(walk).join('\n');
  };
  return walk(m.data.payload).slice(0, 4000) || m.data.snippet;
}

export async function syncGoogleCalendar() {
  const c = await client();
  if (!c) return 0;
  const now = Date.now();
  const r = await c.cal.events.list({ calendarId: 'primary', timeMin: new Date(now - 86400000).toISOString(), timeMax: new Date(now + 21 * 86400000).toISOString(), singleEvents: true, orderBy: 'startTime', maxResults: 250 });
  await q(`DELETE FROM calendar_events WHERE provider='google' AND starts_at > now() - interval '1 day'`);
  for (const e of r.data.items || []) {
    if (e.status === 'cancelled') continue;
    const allDay = !!e.start.date;
    await q(`INSERT INTO calendar_events(id,provider,title,starts_at,ends_at,location,all_day) VALUES($1,'google',$2,$3,$4,$5,$6)
      ON CONFLICT (id) DO UPDATE SET title=EXCLUDED.title, starts_at=EXCLUDED.starts_at, ends_at=EXCLUDED.ends_at, location=EXCLUDED.location`,
      [`google:${e.id}`, e.summary || '(no title)', e.start.dateTime || `${e.start.date}T00:00:00+03:00`, e.end.dateTime || `${e.end.date}T00:00:00+03:00`, e.location || null, allDay]);
  }
  return (r.data.items || []).length;
}

// ---- Actions (only ever called after the CEO approves) ----
export async function gmailReply(rawId, body) {
  const c = await client();
  const m = await c.gmail.users.messages.get({ userId: 'me', id: rawId, format: 'metadata', metadataHeaders: ['From', 'Subject', 'Message-ID', 'Reply-To'] });
  const to = header(m.data, 'Reply-To') || header(m.data, 'From');
  const subj = header(m.data, 'Subject') || '';
  const mid = header(m.data, 'Message-ID');
  const mime = [`To: ${to}`, `Subject: ${/^re:/i.test(subj) ? subj : 'Re: ' + subj}`, mid ? `In-Reply-To: ${mid}` : '', mid ? `References: ${mid}` : '',
    'Content-Type: text/plain; charset="UTF-8"', '', body].filter((l, i) => l !== '' || i > 3).join('\r\n');
  const r = await c.gmail.users.messages.send({ userId: 'me', requestBody: { raw: Buffer.from(mime).toString('base64url'), threadId: m.data.threadId } });
  return `Sent (Gmail id ${r.data.id})`;
}
export async function gmailMoveToSpam(rawId) {
  const c = await client();
  await c.gmail.users.messages.modify({ userId: 'me', id: rawId, requestBody: { addLabelIds: ['SPAM'], removeLabelIds: ['INBOX'] } });
}
export async function googleCreateEvent(ev) {
  const c = await client();
  const r = await c.cal.events.insert({ calendarId: 'primary', requestBody: { summary: ev.title, location: ev.location, start: { dateTime: ev.start, timeZone: 'Asia/Qatar' }, end: { dateTime: ev.end, timeZone: 'Asia/Qatar' } } });
  return `Created Google Calendar event ${r.data.htmlLink}`;
}
