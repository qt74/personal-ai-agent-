// Asia/Qatar is UTC+03:00 all year (no daylight saving), which keeps date math simple.
export const QATAR_OFFSET_MIN = 180;

export function qatarDate(d = new Date()) {
  return new Date(d.getTime() + QATAR_OFFSET_MIN * 60000).toISOString().slice(0, 10);
}
export function qatarNowString(d = new Date()) {
  const s = new Date(d.getTime() + QATAR_OFFSET_MIN * 60000).toISOString();
  const day = new Date(d.getTime() + QATAR_OFFSET_MIN * 60000).getUTCDay();
  return `${s.slice(0, 10)} ${s.slice(11, 16)} (${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day]}, Asia/Qatar)`;
}
// "2026-12-08" + "07:30" (Qatar local) → Date
export function qatarTime(dateStr, hhmm) {
  return new Date(`${dateStr}T${hhmm}:00+03:00`);
}
export function qatarHHMM(d) {
  return new Date(d.getTime() + QATAR_OFFSET_MIN * 60000).toISOString().slice(11, 16);
}
export function qatarWeekday(dateStr) { return new Date(`${dateStr}T12:00:00+03:00`).getUTCDay(); }
export const minutes = (a, b) => Math.round((b - a) / 60000);
