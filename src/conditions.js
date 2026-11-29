// Cloud cover and sea level for the observing site, from Open-Meteo.
// Coordinates leave the device rounded to two decimals, about 1 km.

import { getJSON, memo } from './net.js';

const FORECAST = 'https://api.open-meteo.com/v1/forecast';
const ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive';
const MARINE = 'https://marine-api.open-meteo.com/v1/marine';
const HOUR = 3600000;
const DAY = 86400000;
const remember = memo(16);

const round = n => Math.round(n * 100) / 100;
const isoDate = ms => new Date(ms).toISOString().slice(0, 10);

/** UTC dates that cover a civil day with an hour to spare at each end. */
export function utcRange(start, end) {
  return { start_date: isoDate(+start - HOUR), end_date: isoDate(+end + HOUR - 1) };
}

function series(data, field, start, end) {
  const times = data?.hourly?.time, values = data?.hourly?.[field];
  if (!Array.isArray(times) || !Array.isArray(values)) return [];
  const list = [];
  times.forEach((seconds, i) => {
    const ms = seconds * 1000;
    if (ms >= +start - 2 * HOUR && ms <= +end + 2 * HOUR && Number.isFinite(values[i])) list.push({ time: new Date(ms), value: values[i] });
  });
  return list;
}

// The forecast and marine services reach 15 days past today (UTC) and refuse any longer range.
export function query(base, location, start, end, field, now = Date.now()) {
  const range = utcRange(start, end), last = isoDate(now + 15 * DAY);
  if (base !== ARCHIVE && range.end_date > last) range.end_date = last;
  const params = new URLSearchParams({
    latitude: String(round(location.lat)), longitude: String(round(location.lon)),
    hourly: field, timeformat: 'unixtime', ...range,
  });
  return base + '?' + params;
}

/**
 * Hourly cloud cover in percent for the civil day. The forecast reaches about 90 days back and
 * 15 days ahead; older dates come from the reanalysis archive. Null when the date has no data.
 */
export async function loadClouds(location, day, { signal } = {}) {
  const now = Date.now();
  if (+day.start > now + 15 * DAY) return null;
  const archive = +day.end < now - 90 * DAY;
  const url = query(archive ? ARCHIVE : FORECAST, location, day.start, day.end, 'cloud_cover');
  const data = await remember(url, archive ? 30 * DAY : HOUR, () => getJSON(url), { signal });
  const hours = series(data, 'cloud_cover', day.start, day.end);
  return hours.length ? { hours } : null;
}

/**
 * Hourly sea level in metres above mean sea level, with high and low tides. Inland points have
 * no values, so the result is null there. It is a model at about 8 km resolution, not a tide table.
 * The next tide after a late evening time comes after midnight, so it reads half a day further.
 */
export async function loadTides(location, day, { signal } = {}) {
  if (+day.start > Date.now() + 15 * DAY) return null;
  const end = +day.end + DAY / 2;
  const url = query(MARINE, location, day.start, end, 'sea_level_height_msl');
  const data = await remember(url, 3 * HOUR, () => getJSON(url), { signal });
  const hours = series(data, 'sea_level_height_msl', day.start, end);
  return hours.length >= 6 ? { hours, extremes: tideExtremes(hours) } : null;
}

/** High and low tides from hourly heights, each refined by the parabola through its three samples. */
export function tideExtremes(hours) {
  const found = [];
  for (let i = 1; i < hours.length - 1; i++) {
    const a = hours[i - 1].value, b = hours[i].value, c = hours[i + 1].value;
    const high = b > a && b >= c, low = b < a && b <= c;
    if (!high && !low) continue;
    const curve = a - 2 * b + c;
    const shift = curve ? 0.5 * (a - c) / curve : 0;
    found.push({ kind: high ? 'high' : 'low', time: new Date(+hours[i].time + shift * HOUR), height: b - 0.25 * (a - c) * shift });
  }
  return found;
}

/** The hourly value nearest to an instant, if one lies within 45 minutes. */
export function valueAt(hours, date) {
  let best = null;
  for (const hour of hours || []) {
    const gap = Math.abs(hour.time - date);
    if (gap <= 45 * 60000 && (!best || gap < best.gap)) best = { gap, value: hour.value };
  }
  return best ? best.value : null;
}
