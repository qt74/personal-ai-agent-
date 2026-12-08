// Long-term memory. Facts are PROPOSED by employees and only used once the CEO
// confirms them. The CEO can view, edit, delete, export, disable, and set retention.
import { q, getSetting } from './db.js';

const STOP = new Set('the a an and or to of in on for is are be with my me i you it this that what how من في على الى إلى عن مع هذا هذه ما كيف انا أنا'.split(' '));
const words = (s) => (s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter((w) => !STOP.has(w));

// Zero-token retrieval: keyword overlap ranking over confirmed memories.
export async function relevantMemories(text, k = 5) {
  const mem = await getSetting('memory');
  if (mem && mem.disabled) return [];
  const rows = await q(`SELECT id, content, kind, tags FROM memories WHERE status='confirmed' AND (expires_at IS NULL OR expires_at > now())`);
  const qw = new Set(words(text));
  return rows
    .map((r) => {
      const w = words(r.content + ' ' + (r.tags || []).join(' '));
      let score = w.filter((x) => qw.has(x)).length;
      if (r.kind === 'preference' && (r.tags || []).includes('global')) score += 1;
      return { ...r, score };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}

export async function applyRetention() {
  const mem = (await getSetting('memory')) || {};
  if (mem.retentionDays) await q(`DELETE FROM memories WHERE status='proposed' AND created_at < now() - ($1::int || ' days')::interval`, [mem.retentionDays]);
  await q('DELETE FROM memories WHERE expires_at IS NOT NULL AND expires_at < now()');
}
