const formats = new Map();
export const byId = id => document.getElementById(id);
export const clamp = (number, low, high) => Math.max(low, Math.min(number, high));
export const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export function formatDate(date, zone, options) {
  const key = zone + JSON.stringify(options);
  if (!formats.has(key)) {
    if (formats.size > 100) formats.clear();
    formats.set(key, new Intl.DateTimeFormat('en-GB', { timeZone: zone, ...options }));
  }
  return formats.get(key).format(date);
}
export const fullDate = (date, zone) => formatDate(date, zone, { weekday:'long', day:'numeric', month:'long', year:'numeric' });
export const timeText = (date, zone, seconds = false) => formatDate(date, zone, { hour:'2-digit', minute:'2-digit', ...(seconds ? { second:'2-digit' } : {}), hourCycle:'h23' });
export const shortDate = (date, zone) => formatDate(date, zone, { month:'short', day:'numeric' });
export const signed = n => ((n < 0 ? '−' : '') + Math.abs(n).toFixed(1) + '°');
export function zoneName(date, zone) {
  const format = new Intl.DateTimeFormat('en-GB', { timeZone:zone, timeZoneName:'short' });
  return format.formatToParts(date).find(part => part.type === 'timeZoneName')?.value || zone;
}
export function readPref(key, fallback) {
  try { return localStorage.getItem('lunar-chronos.' + key) || fallback; } catch { return fallback; }
}
export function writePref(key, value) {
  try { localStorage.setItem('lunar-chronos.' + key, value); } catch { /* Preferences are optional. */ }
}
export function announce(message) {
  const el = byId('announcer');
  el.textContent = '';
  requestAnimationFrame(() => { el.textContent = message; });
}
