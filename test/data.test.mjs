import assert from 'node:assert/strict';
import test from 'node:test';
import { daySky, libration, localInstant, skyEvents } from '../dist/src/astronomy.js';
import { Observer, SearchAltitude } from '../dist/vendor/astronomy-engine.js';
import { offlineCities, GREENWICH } from '../dist/src/location.js';
import { query, tideExtremes, utcRange, valueAt } from '../dist/src/conditions.js';
import { memo } from '../dist/src/net.js';
import { auroraAt, geomagneticLatitude } from '../dist/src/space-weather.js';
import { parseDsn } from '../dist/src/nasa.js';
import { distanceReading, upcomingRows } from '../dist/src/observation.js';
import worker from '../worker/index.js';

const HOUR = 3600000;
const near = (date, iso, minutes) => Math.abs(date - new Date(iso)) <= minutes * 60000;
const greenwich = { ...GREENWICH, source: 'city' };

test('the Sun shades the day: sunrise, sunset and twilight for Greenwich', () => {
  const day = daySky(localInstant('2026-11-29', 12, 0, 'Europe/London'), greenwich);
  assert.ok(near(day.sun.rise, '2026-11-29T07:40:30Z', 2));
  // JPL Horizons: the Sun's centre reaches 0.8333° below the horizon at 15:55:56 and 12° below at 17:16:46.
  assert.ok(near(day.sun.set, '2026-11-29T15:55:56Z', 0.5));
  // Each change of light sits within a minute of the moment the Sun crosses that altitude.
  const observer = new Observer(greenwich.lat, greenwich.lon, 0);
  const dusk = day.sun.periods.find(p => Math.abs(p.start - day.sun.set) < 60000);
  assert.equal(dusk?.kind, 'twilight');
  const night = day.sun.periods.find(p => p.kind === 'night' && +p.start > +day.sun.set);
  assert.ok(Math.abs(night.start - SearchAltitude('Sun', observer, -1, day.sun.set, 1, -12).date) < 60000);
  assert.ok(near(night.start, '2026-11-29T17:16:46Z', 0.75));
  assert.equal(+night.end, +day.end);
  const dawn = day.sun.periods.find(p => p.kind === 'twilight' && +p.end <= +day.sun.rise + 60000);
  assert.ok(Math.abs(dawn.end - day.sun.rise) < 60000);
  assert.ok(Math.abs(dawn.start - SearchAltitude('Sun', observer, 1, day.start, 1, -12).date) < 60000);
  const polar = daySky(new Date('2026-12-21T12:00:00Z'), { name: 'Pole', lat: 89, lon: 0, timeZone: 'UTC', source: 'coordinates' });
  assert.equal(polar.sun.rise, null);
  assert.equal(polar.sun.visibility, 'down');
});

test('libration and size agree with NASA for the same hour', () => {
  const view = libration(new Date('2026-11-29T06:00:00Z'));
  assert.ok(Math.abs(view.lon - 5.412) < 0.02);
  assert.ok(Math.abs(view.lat - -1.446) < 0.05);
  assert.ok(Math.abs(view.diameter * 60 - 1947.9) < 1);
});

test('events depend on where you stand', () => {
  const start = new Date('2026-11-29T08:00:00Z');
  const london = skyEvents(start, greenwich), dhaka = skyEvents(start, offlineCities('Dhaka')[0]);
  assert.equal(london.eclipses.length, 1);
  assert.equal(london.eclipses[0].type, 'lunar');
  assert.equal(london.eclipses[0].kind, 'penumbral');
  assert.ok(near(london.eclipses[0].time, '2027-02-20T23:12:44Z', 2));
  // Late on the eclipse day, the list moves on to the next eclipse seen from London.
  const eclipseNight = skyEvents(new Date('2027-02-20T23:30:00Z'), greenwich);
  assert.equal(eclipseNight.eclipses.length, 2);
  const rows = upcomingRows({ phases: [], events: eclipseNight, date: new Date('2027-02-20T23:30:00Z') });
  assert.equal(rows.at(-1).kind, 'eclipse');
  assert.ok(+rows.at(-1).time > +new Date('2027-02-21'));
  const jupiter = london.meetings.find(m => m.body === 'Jupiter');
  assert.ok(near(jupiter.time, '2026-11-30T07:00:00Z', 60));
  assert.ok(jupiter.separation < 3);
  // The same meeting falls in Dhaka's daylight, so the next one it can see is in December.
  assert.ok(!dhaka.meetings.some(m => m.body === 'Jupiter' && +m.time < +new Date('2026-12-02')));
  assert.ok(dhaka.meetings.some(m => m.body === 'Jupiter' && near(m.time, '2026-12-27T15:40:00Z', 120)));
  assert.ok(near(london.perigees[0].time, '2026-12-24T08:32:00Z', 5));
  assert.equal(Math.round(london.perigees[0].distance), 356641);
});

test('tides: high and low waters from hourly heights', () => {
  const start = Date.parse('2026-11-29T00:00:00Z');
  const hours = Array.from({ length: 30 }, (_, i) => ({ time: new Date(start + i * HOUR), value: 1.5 * Math.cos(2 * Math.PI * (i - 3.3) / 12.42) }));
  const extremes = tideExtremes(hours);
  assert.deepEqual(extremes.map(e => e.kind), ['high', 'low', 'high', 'low', 'high']);
  [3.3, 9.51, 15.72, 21.93, 28.14].forEach((hour, i) => assert.ok(Math.abs((extremes[i].time - start) / HOUR - hour) < 0.05));
  assert.ok(Math.abs(extremes[2].height - 1.5) < 0.02);
  assert.ok(Math.abs(extremes[3].height + 1.5) < 0.02);
  assert.equal(valueAt(hours, new Date(start + 4.4 * HOUR)), hours[4].value);
  assert.equal(valueAt([], new Date(start)), null);
  assert.deepEqual(utcRange(new Date('2026-11-28T18:00:00Z'), new Date('2026-11-29T18:00:00Z')), { start_date: '2026-11-28', end_date: '2026-11-29' });
});

test('aurora: geomagnetic latitude and the observer cell', () => {
  assert.ok(Math.abs(geomagneticLatitude(69.65, 18.96) - 66.7) < 1.5);
  assert.ok(Math.abs(geomagneticLatitude(23.71, 90.41)) < 20);
  const coordinates = [];
  for (let lon = 0; lon < 360; lon++) for (let lat = -90; lat <= 90; lat++) coordinates.push([lon, lat, lon === 19 && lat === 70 ? 37 : 0]);
  const data = { coordinates, 'Forecast Time': '2026-11-29T07:01:00Z' };
  assert.equal(auroraAt(data, 69.65, 18.96).chance, 37);
  assert.equal(auroraAt(data, 69.65, -341.04).chance, 37);
});

test('Deep Space Network: only contacts at lunar distance, active when a signal is live', () => {
  const xml = '<dsn><station name="mdscc" friendlyName="Madrid" timeUTC="1"/>' +
    '<dish name="DSS54"><upSignal active="false" spacecraft="KPLO"/><downSignal active="true" spacecraft="KPLO"/><target name="KPLO" id="155" uplegRange="364000" downlegRange="364000" rtlt="2.43"/></dish>' +
    '<dish name="DSS63"><downSignal active="true" spacecraft="MRO"/><target name="MRO" downlegRange="178000000" rtlt="1187"/></dish>' +
    '<station name="cdscc" friendlyName="Canberra"/><dish name="DSS35"><downSignal active="false" spacecraft="LRO"/><target name="LRO" downlegRange="391000" rtlt="2.6"/></dish></dsn>';
  const links = parseDsn(xml);
  assert.equal(links.length, 2);
  assert.deepEqual(links[0], { station: 'Madrid', dish: 'DSS 54', code: 'KPLO', name: 'Danuri', range: 364000, roundTrip: 2.43, active: true });
  assert.equal(links[1].station, 'Canberra');
  assert.equal(links[1].active, false);
});

test('NASA distance correction and the Upcoming list', () => {
  const snapshot = { distance: 367980, observerDistance: 372300 };
  assert.equal(distanceReading(snapshot, greenwich, -25).km, 372275);
  assert.equal(distanceReading(snapshot, GREENWICH, -25).km, 367955);
  const date = new Date('2026-11-29T08:00:00Z');
  const phases = [['Third quarter', 270, '2026-12-01T06:09Z'], ['New moon', 0, '2026-12-09T00:51Z'], ['First quarter', 90, '2026-12-17T05:42Z'], ['Full moon', 180, '2026-12-24T01:28Z']]
    .map(([phase, phaseAngle, time]) => ({ phase, phaseAngle, time: new Date(time) }));
  const events = skyEvents(date, greenwich);
  const flybys = [{ name: '2019 XF2', time: new Date('2026-12-04T00:34Z'), lunarDistances: 3.1 }, { name: 'Far', time: new Date('2026-12-05T00:00Z'), lunarDistances: 15 }];
  const rows = upcomingRows({ phases, events, flybys, date });
  assert.deepEqual(rows.map(r => r.name), ['Moon near Jupiter', 'Third quarter', 'Asteroid 2019 XF2', 'New moon', 'First quarter', 'Full moon near perigee', 'Penumbral lunar eclipse']);
  assert.ok(rows.every((r, i) => i === 0 || r.kind === 'eclipse' || r.time >= rows[i - 1].time));
  assert.equal(rows[2].note, '3.1 LD');
});

test('Worker: validates input and reshapes NASA and JPL answers', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async url => {
      if (String(url).includes('dialamoon/2026-11-29T06:00')) return Response.json({ time: '2026-11-29T06:00', image: { url: 'http://svs.gsfc.nasa.gov/vis/a000000/a005500/a005587/frames/730x730_1x1_30p/moon.7975.jpg' }, distance: 367955.0, diameter: 1947.9, subearth_lon: 5.412, subearth_lat: -1.446, phase: 71.87 });
      if (String(url).includes('dialamoon/2028')) return Response.json({ time: '2027-12-31T23:00', image: { url: '/x.jpg' } });
      if (String(url).includes('cad.api')) return Response.json({ fields: ['des', 'orbit_id', 'jd', 'cd', 'dist', 'dist_min', 'dist_max', 'v_rel', 'v_inf', 't_sigma_f', 'h'], data: [['2019 XF2', '9', '2461378.5', '2026-Dec-04 00:35', '0.00795386356544704', '0', '0', '8.9', '8.8', '< 00:01', '27.1']] });
      return new Response('nope', { status: 500 });
    };
    const ok = await (await worker.fetch(new Request('https://x/api/moon?time=2026-11-29T06:00'))).json();
    assert.equal(ok.image, 'https://svs.gsfc.nasa.gov/vis/a000000/a005500/a005587/frames/730x730_1x1_30p/moon.7975.jpg');
    assert.equal(ok.distance, 367955);
    assert.deepEqual(ok.subEarth, { lon: 5.412, lat: -1.446 });
    const outside = await worker.fetch(new Request('https://x/api/moon?time=2028-03-01T00:00'));
    assert.equal(outside.status, 200);
    assert.deepEqual(await outside.json(), { available: false, time: '2028-03-01T00:00' });
    assert.equal((await worker.fetch(new Request('https://x/api/moon?time=tomorrow'))).status, 400);
    const { items } = await (await worker.fetch(new Request('https://x/api/flybys'))).json();
    assert.equal(items[0].name, '2019 XF2');
    assert.equal(items[0].time, '2026-12-04T00:33:50.816Z');
    assert.equal(items[0].lunarDistances, 3.1);
    assert.equal((await worker.fetch(new Request('https://x/api/elsewhere'))).status, 404);
  } finally {
    globalThis.fetch = original;
  }
});

test('requests: one shared request per key, and one caller leaving does not cancel it', async () => {
  const remember = memo(4);
  let calls = 0, release;
  const load = () => { calls++; return new Promise(resolve => { release = resolve; }); };
  const leaving = new AbortController();
  const first = remember('k', 60000, load, { signal: leaving.signal });
  const second = remember('k', 60000, load);
  await Promise.resolve();
  leaving.abort();
  await assert.rejects(first, { name: 'AbortError' });
  release(42);
  assert.equal(await second, 42);
  assert.equal(await remember('k', 60000, load), 42);
  assert.equal(calls, 1);
  let failures = 0;
  const broken = () => { failures++; return Promise.reject(new Error('down')); };
  await assert.rejects(remember('b', 60000, broken), /down/);
  await assert.rejects(remember('b', 60000, broken), /down/);
  assert.equal(failures, 1);
});

test('Open-Meteo ranges stop at the last forecast day', () => {
  const now = Date.parse('2026-11-29T12:00:00Z');
  const newYork = { lat: 40.71, lon: -74.01 };
  const day = { start: new Date('2026-12-14T05:00:00Z'), end: new Date('2026-12-15T05:00:00Z') };
  const forecast = new URL(query('https://api.open-meteo.com/v1/forecast', newYork, day.start, day.end, 'cloud_cover', now));
  assert.equal(forecast.searchParams.get('start_date'), '2026-12-14');
  assert.equal(forecast.searchParams.get('end_date'), '2026-12-14');
  const archive = new URL(query('https://archive-api.open-meteo.com/v1/archive', newYork, new Date('2026-03-01T05:00:00Z'), new Date('2026-03-02T05:00:00Z'), 'cloud_cover', now));
  assert.equal(archive.searchParams.get('end_date'), '2026-03-02');
  assert.equal(forecast.searchParams.get('latitude'), '40.71');
});
