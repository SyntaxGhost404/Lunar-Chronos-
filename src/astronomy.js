import {
  AngleBetween, Equator, GeoVector, Horizon, Illumination, KM_PER_AU, Libration, MoonPhase,
  NextLunarApsis, NextLunarEclipse, NextMoonQuarter, Observer, SearchHourAngle,
  SearchLocalSolarEclipse, SearchLunarApsis, SearchLunarEclipse, SearchMoonPhase,
  SearchMoonQuarter, SearchRiseSet, SiderealTime
} from '../vendor/astronomy-engine.js';

const DAY = 86400000;
const HOUR = 3600000;
const RAD = Math.PI / 180;
const phases = ['New moon', 'First quarter', 'Full moon', 'Third quarter'];
const intermediatePhases = ['Waxing crescent', 'Waxing gibbous', 'Waning gibbous', 'Waning crescent'];
const bearings = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const formatters = new Map();
const dayCache = new Map();
const monthCache = new Map();
let lunation;
let upcoming;

function remember(cache, key, value) {
  if (cache.size >= 12) cache.delete(cache.keys().next().value);
  cache.set(key, value);
  return value;
}

function civilParts(date, timeZone) {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone, calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
    remember(formatters, timeZone, formatter);
  }
  const parts = {};
  for (const { type, value } of formatter.formatToParts(date)) {
    if (type !== 'literal') parts[type] = Number(value);
  }
  return parts;
}

function keyFromParts({ year, month, day }) {
  return [String(year).padStart(4, '0'), String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
}

export function localDateKey(date, timeZone = 'UTC') {
  return keyFromParts(civilParts(date, timeZone));
}

// An artificial UTC timestamp identifies a wall-clock reading independent of its zone.
function wallClock({ year, month, day, hour = 0, minute = 0, second = 0 }) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  return date.getTime();
}

function adjacentDateKey(dateKey, days) {
  const date = new Date(dateKey + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// Repeated times resolve to their first occurrence. Skipped times move ahead
// by the size of the clock change, including non-hour DST transitions.
export function localInstant(dateKey, hour = 0, minute = 0, timeZone = 'UTC') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !Number.isInteger(hour) || hour < 0 || hour > 23 ||
      !Number.isInteger(minute) || minute < 0 || minute > 59) {
    throw new RangeError('Choose a valid date and time.');
  }
  const [year, month, day] = dateKey.split('-').map(Number);
  const target = wallClock({ year, month, day, hour, minute });
  if (new Date(target).toISOString().slice(0, 10) !== dateKey) throw new RangeError('Choose a valid date.');
  if (timeZone === 'UTC') return new Date(target);

  const candidates = new Set();
  for (const probe of [target - 36 * HOUR, target + 36 * HOUR]) {
    const offset = wallClock(civilParts(probe, timeZone)) - probe;
    candidates.add(target - offset);
  }
  let afterGap;
  for (const candidate of [...candidates].sort((a, b) => a - b)) {
    const localClock = wallClock(civilParts(candidate, timeZone));
    if (localClock === target) return new Date(candidate);
    if (localClock > target && (!afterGap || localClock < afterGap.localClock)) {
      afterGap = { candidate, localClock };
    }
  }
  if (afterGap) return new Date(afterGap.candidate);
  throw new RangeError('This local time could not be resolved.');
}

export function shiftLocalDay(date, days, timeZone = 'UTC') {
  if (days === 0) return new Date(date);
  const parts = civilParts(date, timeZone);
  const targetKey = adjacentDateKey(keyFromParts(parts), days);
  const minuteStart = localInstant(targetKey, parts.hour, parts.minute, timeZone);
  return new Date(+minuteStart + parts.second * 1000 + new Date(date).getUTCMilliseconds());
}

function observerFor(location) {
  if (!location || !Number.isFinite(location.lat) || Math.abs(location.lat) > 90 ||
      !Number.isFinite(location.lon) || Math.abs(location.lon) > 180) return null;
  // A GPS altitude can be absent or outside the atmosphere model's range.
  const height = Number.isFinite(location.elevation) ? Math.max(-500, Math.min(100000, location.elevation)) : 0;
  return new Observer(location.lat, location.lon, height);
}

// A principal phase has an exact instant. The live readout names that phase
// within the minute of the event; the calendar marks its entire local date.
function currentPhase(angle) {
  const quarter = Math.round(angle / 90);
  if (Math.abs(angle - quarter * 90) < 0.004) return phases[quarter % 4];
  return intermediatePhases[Math.floor(angle / 90) % 4];
}

function previousNewMoon(date) {
  const time = +date;
  if (!lunation || time < lunation.start || time >= lunation.end) {
    const start = SearchMoonPhase(0, date, -32).date.getTime();
    const end = SearchMoonPhase(0, new Date(start + DAY), 32).date.getTime();
    lunation = { start, end };
  }
  return lunation.start;
}

function horizontal(date, observer) {
  const eq = Equator('Moon', date, observer, true, true);
  const sky = Horizon(date, observer, eq.ra, eq.dec, 'normal');
  return { eq, sky };
}

/**
 * Phase angle is the Moon's ecliptic longitude east of the Sun (0 to 360).
 * Illumination is a percentage; age is elapsed days since conjunction.
 * Distance is Earth-center to Moon-center in km; observerDistance is site to Moon-center.
 * Azimuth is degrees clockwise from true north. Rotation is CSS-clockwise,
 * taking a celestial-north-up NASA frame into the zenith-up sky orientation.
 */
export function lunarSnapshot(date, location = null) {
  const phaseAngle = MoonPhase(date);
  const illum = Illumination('Moon', date);
  const result = {
    phase: currentPhase(phaseAngle), phaseAngle, illumination: illum.phase_fraction * 100,
    age: Math.max(0, (+date - previousNewMoon(date)) / DAY), distance: illum.geo_dist * KM_PER_AU,
    observerDistance: null, altitude: null, azimuth: null, direction: null, rotation: null
  };
  const observer = observerFor(location);
  if (!observer) return result;
  const { eq, sky } = horizontal(date, observer);
  const latitude = observer.latitude * RAD;
  const declination = eq.dec * RAD;
  const hourAngle = (15 * (SiderealTime(date) - eq.ra) + observer.longitude) * RAD;
  const rotation = Math.atan2(
    Math.cos(latitude) * Math.sin(hourAngle),
    Math.sin(latitude) * Math.cos(declination) - Math.cos(latitude) * Math.sin(declination) * Math.cos(hourAngle)
  ) / RAD;
  return {
    ...result, observerDistance: eq.dist * KM_PER_AU, altitude: sky.altitude, azimuth: sky.azimuth,
    direction: bearings[Math.round(sky.azimuth / 22.5) % 16], rotation
  };
}

// A local date is the interval between successive local midnights. DST days
// can have 23, 24.5, 25, or another number of elapsed hours.
export function daySky(date, location) {
  const zone = location?.timeZone || 'UTC';
  const key = localDateKey(date, zone);
  const observer = observerFor(location);
  const cacheKey = [key, zone, observer?.latitude, observer?.longitude, observer?.height].join('/');
  if (dayCache.has(cacheKey)) return dayCache.get(cacheKey);
  const start = localInstant(key, 0, 0, zone);
  const end = localInstant(adjacentDateKey(key, 1), 0, 0, zone);
  const result = { start, end, rise: null, transit: null, set: null, points: [], visibility: null };
  if (!observer) return remember(dayCache, cacheKey, result);
  const limitDays = (end - start) / DAY;
  const inDay = event => event && +event >= +start && +event < +end ? event : null;
  result.rise = inDay(SearchRiseSet('Moon', observer, 1, start, limitDays)?.date);
  result.set = inDay(SearchRiseSet('Moon', observer, -1, start, limitDays)?.date);
  result.transit = inDay(SearchHourAngle('Moon', observer, 0, start).time.date);

  const segments = Math.ceil((end - start) / (HOUR / 2));
  for (let i = 0; i <= segments; i++) {
    const time = new Date(+start + (end - start) * i / segments);
    result.points.push({ time, altitude: horizontal(time, observer).sky.altitude });
  }
  if (!result.rise && !result.set) {
    result.visibility = result.points[Math.floor(segments / 2)].altitude >= 0 ? 'above' : 'below';
  }
  result.sun = sunDay(start, end, observer);
  return remember(dayCache, cacheKey, result);
}

// Geometric altitudes, as the twilight definitions use them.
function sunAltitude(time, observer) {
  const eq = Equator('Sun', time, observer, true, true);
  return Horizon(time, observer, eq.ra, eq.dec).altitude;
}

/**
 * Sunrise, sunset and the shaded periods of the civil day. Twilight runs from sunset until the
 * Sun is 12° below the horizon; night is below that. The day is walked in ten minute steps and
 * every change of light is pinned to within half a minute.
 */
function sunDay(start, end, observer) {
  const limitDays = (end - start) / DAY;
  const inDay = event => event && +event >= +start && +event < +end ? event : null;
  const rise = inDay(SearchRiseSet('Sun', observer, 1, start, limitDays)?.date);
  const set = inDay(SearchRiseSet('Sun', observer, -1, start, limitDays)?.date);
  const KINDS = [null, 'twilight', 'night'];
  const light = t => { const altitude = sunAltitude(new Date(t), observer); return altitude >= -0.8333 ? 0 : altitude >= -12 ? 1 : 2; };
  const step = 10 * 60000, periods = [];
  let t = +start, level = light(t), from = t;
  const close = until => { if (level) periods.push({ kind: KINDS[level], start: new Date(from), end: new Date(until) }); };
  while (t < +end) {
    const next = Math.min(t + step, +end), after = light(next);
    if (after !== level) {
      let low = t, high = next;
      while (high - low > 30000) { const mid = (low + high) / 2; if (light(mid) === level) low = mid; else high = mid; }
      close(high);
      level = after;
      from = high;
    }
    t = next;
  }
  close(+end);
  let visibility = null;
  if (!rise && !set) visibility = sunAltitude(new Date((+start + +end) / 2), observer) >= -0.8333 ? 'up' : 'down';
  return { rise, set, periods, visibility };
}

/** The sub-Earth point (libration in longitude and latitude) and apparent diameter in arcminutes. */
export function libration(date) {
  const value = Libration(date);
  return { lon: value.elon, lat: value.elat, diameter: value.diam_deg * 60 };
}

const eventCache = new Map();
const PLANETS = ['Venus', 'Mars', 'Jupiter', 'Saturn'];

function moonAltitude(time, observer) { return horizontal(time, observer).sky.altitude; }

function topocentricSeparation(body, time, observer) {
  const a = Equator('Moon', time, observer, true, true), b = Equator(body, time, observer, true, true);
  const cos = Math.sin(a.dec * RAD) * Math.sin(b.dec * RAD) +
    Math.cos(a.dec * RAD) * Math.cos(b.dec * RAD) * Math.cos((a.ra - b.ra) * 15 * RAD);
  return Math.acos(Math.min(1, Math.max(-1, cos))) / RAD;
}

// The next eclipse within about 18 months that is at least partly visible from the observer.
function nextEclipse(date, observer) {
  const limit = +date + 548 * DAY;
  let lunar = null;
  for (let e = SearchLunarEclipse(date), n = 0; n < 6 && +e.peak.date < limit; e = NextLunarEclipse(e.peak), n++) {
    const half = (e.sd_penum || 0) * 60000;
    if ([-1, -0.5, 0, 0.5, 1].some(f => moonAltitude(new Date(+e.peak.date + f * half), observer) > 0)) {
      lunar = { type: 'lunar', kind: e.kind, time: e.peak.date };
      break;
    }
  }
  const s = SearchLocalSolarEclipse(date, observer);
  const solar = s && +s.peak.time.date < limit ? { type: 'solar', kind: s.kind, time: s.peak.time.date, obscuration: s.obscuration } : null;
  return [lunar, solar].filter(Boolean).sort((a, b) => a.time - b.time)[0] || null;
}

// Close approaches of the Moon and a bright planet within 35 days, kept only when both can be seen
// from the observer: the Moon at least 5° up and the Sun at least 6° below the horizon.
function planetMeetings(date, observer) {
  const found = [];
  for (const body of PLANETS) {
    let a = null, b = null;
    for (let t = +date; t <= +date + 35 * DAY; t += 2 * HOUR) {
      const c = { t, sep: AngleBetween(GeoVector('Moon', new Date(t), true), GeoVector(body, new Date(t), true)) };
      if (a && b && b.sep < a.sep && b.sep <= c.sep && b.sep < 3) {
        let best = null;
        for (let u = b.t - 8 * HOUR; u <= b.t + 8 * HOUR; u += HOUR / 3) {
          const time = new Date(u);
          if (u < +date || moonAltitude(time, observer) < 5 || sunAltitude(time, observer) > -6) continue;
          const sep = topocentricSeparation(body, time, observer);
          if (!best || sep < best.sep) best = { time, sep };
        }
        if (best && best.sep < 4) found.push({ type: 'planet', body, time: best.time, separation: best.sep });
      }
      a = b; b = c;
    }
  }
  return found.sort((x, y) => x.time - y.time);
}

function perigees(date) {
  const list = [];
  let apsis = SearchLunarApsis(date);
  for (let i = 0; i < 4 && +apsis.time.date < +date + 45 * DAY; i++, apsis = NextLunarApsis(apsis)) {
    if (apsis.kind === 0) list.push({ time: apsis.time.date, distance: apsis.dist_km });
  }
  return list;
}

/**
 * Upcoming events for the observer: the next visible eclipses, visible Moon and planet meetings,
 * and perigees for marking full moons. Computed once per observer and civil day, from midnight.
 */
export function skyEvents(date, location) {
  const observer = observerFor(location);
  const zone = location?.timeZone || 'UTC';
  const key = [localDateKey(date, zone), observer?.latitude, observer?.longitude].join('/');
  if (eventCache.has(key)) return eventCache.get(key);
  const start = localInstant(localDateKey(date, zone), 0, 0, zone);
  const eclipses = [];
  if (observer) {
    const first = nextEclipse(start, observer);
    if (first) eclipses.push(first);
    // On the day of an eclipse the following one is ready for when the first has passed.
    const later = first && +first.time < +start + 26 * HOUR ? nextEclipse(new Date(+first.time + HOUR), observer) : null;
    if (later) eclipses.push(later);
  }
  const result = {
    eclipses,
    meetings: observer ? planetMeetings(start, observer) : [],
    perigees: perigees(start),
  };
  return remember(eventCache, key, result);
}

function phaseEvent(quarter) {
  return { phase: phases[quarter.quarter], phaseAngle: quarter.quarter * 90, time: quarter.time.date };
}

export function nextPhases(date, count = 4) {
  const result = [];
  if (!Number.isInteger(count) || count < 1) return result;
  if (upcoming?.events.length === count && +date >= upcoming.start && +date < +upcoming.events[0].time) {
    return upcoming.events;
  }
  let quarter = SearchMoonQuarter(date);
  // Reopening a phase event can reproduce the same root within numerical precision.
  if (+quarter.time.date - +date < 1000) quarter = NextMoonQuarter(quarter);
  for (let i = 0; i < count; i++) {
    if (i) quarter = NextMoonQuarter(quarter);
    result.push(phaseEvent(quarter));
  }
  upcoming = { start: +date, events: result };
  return result;
}

// Months are numbered 1 through 12. Sample the disk at local noon and attach
// the true instant of any principal phase that falls on that civil day.
export function monthPhases(year, month, timeZone = 'UTC') {
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new RangeError('Choose a valid month.');
  const cacheKey = [year, month, timeZone].join('/');
  if (monthCache.has(cacheKey)) return monthCache.get(cacheKey);
  const firstKey = keyFromParts({ year, month, day: 1 });
  const start = localInstant(firstKey, 0, 0, timeZone);
  let quarter = SearchMoonQuarter(new Date(+start - 1000));
  if (+quarter.time.date < +start) quarter = NextMoonQuarter(quarter);
  const days = new Date(wallClock({ year, month: month + 1, day: 0 })).getUTCDate();
  const result = [];
  for (let day = 1; day <= days; day++) {
    const key = keyFromParts({ year, month, day });
    const date = localInstant(key, 12, 0, timeZone);
    const phaseAngle = MoonPhase(date);
    const illumination = Illumination('Moon', date).phase_fraction * 100;
    const event = localDateKey(quarter.time.date, timeZone) === key ? phaseEvent(quarter) : null;
    result.push({ day, key, date, phase: event?.phase || currentPhase(phaseAngle), phaseAngle, illumination, event });
    if (event) quarter = NextMoonQuarter(quarter);
  }
  return remember(monthCache, cacheKey, result);
}
