// Lunar Chronos data API. Cloudflare serves the site's files before this runs; only /api/* reaches it.
// Both upstream services answer browsers without CORS headers, so the site reads them through here.

const NASA = 'https://svs.gsfc.nasa.gov';
const CAD = 'https://ssd-api.jpl.nasa.gov/cad.api';
const AU_KM = 149597870.7;
const LUNAR_DISTANCE_KM = 384400;
// JPL lists close approaches in TDB, which runs 69.184 s ahead of UTC.
const TDB_MINUS_UTC = 69184;

function json(body, status = 200, maxAge = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': maxAge ? 'public, max-age=' + maxAge : 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

const number = value => {
  const n = Number(value);
  return value !== null && value !== '' && Number.isFinite(n) ? n : null;
};

/** NASA's Dial-A-Moon record for one UTC minute: frame address and the hour's lunar geometry. */
export async function moon(url) {
  const time = url.searchParams.get('time') || '';
  const year = Number(time.slice(0, 4));
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(time) || year < 2011 || year > 2100) {
    return json({ error: 'Use time=YYYY-MM-DDTHH:MM in UTC.' }, 400);
  }
  let data;
  try {
    const response = await fetch(NASA + '/api/dialamoon/' + time, { headers: { Accept: 'application/json' } });
    if (!response.ok) return json({ error: 'NASA answered ' + response.status + '.' }, 502, 60);
    data = await response.json();
  } catch {
    return json({ error: 'NASA did not respond.' }, 502, 60);
  }
  // NASA answers dates outside its published editions with the nearest frame it has.
  // That is a complete answer, not a failure: there is no NASA frame for this hour.
  if (typeof data?.time !== 'string' || data.time.slice(0, 16) !== time) return json({ available: false, time }, 200, 86400);
  let image;
  try { image = new URL(data.image.url, NASA); } catch { return json({ error: 'NASA sent no frame address.' }, 502, 60); }
  if (image.hostname !== 'svs.gsfc.nasa.gov') return json({ error: 'NASA sent an unexpected frame address.' }, 502, 60);
  image.protocol = 'https:';
  return json({
    available: true, time, image: image.href,
    phase: number(data.phase), age: number(data.age), diameter: number(data.diameter),
    distance: number(data.distance), obscuration: number(data.obscuration), posAngle: number(data.posangle),
    subEarth: { lon: number(data.subearth_lon), lat: number(data.subearth_lat) },
    subSolar: { lon: number(data.subsolar_lon), lat: number(data.subsolar_lat) },
  }, 200, 86400);
}

const months = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };

function cadTime(text) {
  const m = /^(\d{4})-([A-Z][a-z]{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(text || '');
  if (!m || !(m[2] in months)) return null;
  return new Date(Date.UTC(+m[1], months[m[2]], +m[3], +m[4], +m[5]) - TDB_MINUS_UTC);
}

/** Asteroids and comets passing within 0.05 au (about 19 lunar distances) of Earth in the next 60 days. */
export async function flybys() {
  let data;
  try {
    const response = await fetch(CAD + '?dist-max=0.05&date-min=now&date-max=%2B60&sort=date');
    if (!response.ok) return json({ error: 'JPL answered ' + response.status + '.' }, 502, 300);
    data = await response.json();
  } catch {
    return json({ error: 'JPL did not respond.' }, 502, 300);
  }
  const fields = Array.isArray(data?.fields) ? data.fields : [];
  const at = name => fields.indexOf(name);
  const items = (Array.isArray(data?.data) ? data.data : []).map(row => {
    const au = number(row[at('dist')]);
    const time = cadTime(row[at('cd')]);
    const name = String(row[at('des')] || '').trim().slice(0, 40);
    if (!name || au === null || !time) return null;
    return {
      name, time: time.toISOString(),
      km: Math.round(au * AU_KM), lunarDistances: Math.round(au * AU_KM / LUNAR_DISTANCE_KM * 100) / 100,
      speed: number(row[at('v_rel')]), magnitude: number(row[at('h')]),
    };
  }).filter(Boolean);
  return json({ items }, 200, 21600);
}

export default {
  async fetch(request) {
    if (request.method !== 'GET') return json({ error: 'Use GET.' }, 405);
    const url = new URL(request.url);
    if (url.pathname === '/api/moon') return moon(url);
    if (url.pathname === '/api/flybys') return flybys();
    return json({ error: 'Not found.' }, 404);
  },
};
