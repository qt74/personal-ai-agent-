// Web Push to the installed iPhone PWA (iOS 16.4+ when added to Home Screen).
import * as webpush from 'web-push';
import { config } from './config.js';
import { q } from './db.js';
import { bus } from './events.js';

export function initPush() {
  if (!config.vapid.publicKey) return false;
  webpush.setVapidDetails(config.vapid.subject, config.vapid.publicKey, config.vapid.privateKey);
  bus.on('notify', (n) => { if (n.level !== 'debug') sendAll({ title: n.title, body: n.body }).catch(() => {}); });
  return true;
}
export async function saveSubscription(sub) {
  await q('INSERT INTO push_subscriptions(endpoint,sub) VALUES($1,$2) ON CONFLICT (endpoint) DO UPDATE SET sub=EXCLUDED.sub', [sub.endpoint, JSON.stringify(sub)]);
}
async function sendAll(payload) {
  const subs = await q('SELECT endpoint, sub FROM push_subscriptions');
  for (const s of subs) {
    try { await webpush.sendNotification(s.sub, JSON.stringify(payload)); }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await q('DELETE FROM push_subscriptions WHERE endpoint=$1', [s.endpoint]); }
  }
}
