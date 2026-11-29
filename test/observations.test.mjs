import assert from 'node:assert/strict';
import test from 'node:test';
import { daySky, localDateKey, localInstant, lunarSnapshot, monthPhases, nextPhases } from '../dist/src/astronomy.js';
import { GREENWICH, locationFromCoordinates, nearbyCity, offlineCities, requestDeviceLocation } from '../dist/src/location.js';
import { distanceReading } from '../dist/src/observation.js';
import { getPreviewFrame, imageTimeKey, loadMoonFrame } from '../dist/src/imagery.js';

test('civil days and lunar events remain in the observing zone across clock changes', () => {
  const site = locationFromCoordinates(33.75,-84.39);
  assert.equal(site.timeZone,'America/New_York');
  for (const [date,hours] of [['2026-03-08',23],['2026-11-01',25]]) {
    const sky = daySky(localInstant(date,12,0,site.timeZone),site);
    assert.equal((sky.end - sky.start)/3600000,hours);
    for (const event of [sky.rise,sky.transit,sky.set].filter(Boolean)) assert.equal(localDateKey(event,site.timeZone),date);
  }
  assert.equal(localInstant('2026-03-08',2,30,site.timeZone).toISOString(),'2026-03-08T07:30:00.000Z');
  assert.equal(localInstant('2026-11-01',1,30,site.timeZone).toISOString(),'2026-11-01T05:30:00.000Z');
});

test('a fixed instant changes sky orientation and civil date with the observer', () => {
  const t=new Date('2026-11-28T20:35:00Z');
  const dhaka=offlineCities('Dhaka')[0], sydney=offlineCities('Sydney')[0];
  const a=lunarSnapshot(t,dhaka), b=lunarSnapshot(t,sydney);
  assert.equal(a.phase,'Waning gibbous');
  assert.equal(a.illumination,b.illumination);
  assert.ok(Math.abs(a.rotation-b.rotation)>30);
  assert.ok(Math.abs(a.altitude-69.6)<0.3);
  assert.equal(localDateKey(t,dhaka.timeZone),'2026-11-29');
  assert.deepEqual(offlineCities('Athens, GA')[0].country,'United States');
  assert.equal(offlineCities('Athens, Greece')[0].country,'Greece');
});

test('the calendar opens the event itself and upcoming phases advance past it', () => {
  const month=monthPhases(2026,12,'Asia/Dhaka');
  const christmasEve=month.find(day=>day.day===24);
  assert.equal(christmasEve.event.phase,'Full moon');
  const next=nextPhases(christmasEve.event.time);
  assert.equal(next[0].phase,'Third quarter');
  assert.ok(next.every((phase,i)=> i===0 || phase.time>next[i-1].time));
});

test('zero and polar coordinates remain valid, while out-of-range input is rejected', () => {
  assert.equal(locationFromCoordinates('0','0').lat,0);
  assert.equal(locationFromCoordinates('-90','180').lon,180);
  assert.throws(()=>locationFromCoordinates('91','0'),/latitude/);
  assert.throws(()=>locationFromCoordinates('','20'),/latitude/);
  assert.throws(()=>locationFromCoordinates('47','20','Fiction/City'),/time zone/);
  const sky=daySky(new Date('2026-11-29T12:00:00Z'),locationFromCoordinates(89,0,'UTC'));
  assert.equal(sky.rise,null); assert.equal(sky.set,null);
});

test('initial frames distinguish matching UTC hours and illustrative phase references', () => {
  const now=new Date('2026-11-28T20:59:59Z');
  const exact=getPreviewFrame(now,240);
  assert.equal(exact.kind,'hourly'); assert.equal(exact.frameNumber,7965);
  assert.equal(exact.time.toISOString(),'2026-11-28T20:00:00.000Z');
  const reference=getPreviewFrame(new Date('2010-01-01T00:00:00Z'),178);
  assert.equal(reference.kind,'reference'); assert.notEqual(reference.time.getUTCFullYear(),2010);
  assert.equal(imageTimeKey(now,75),imageTimeKey(new Date('2026-11-28T20:00:01Z'),75));
  assert.notEqual(imageTimeKey(new Date('2026-03-03T11:33Z'),99.99),imageTimeKey(new Date('2026-03-03T11:34Z'),99.99));
});

test('a slow precise fix falls back to a network position, and a refusal is final', async () => {
  const calls = [];
  const device = outcomes => ({ geolocation: { getCurrentPosition(ok, fail, options) {
    calls.push(options);
    const next = outcomes.shift();
    setTimeout(() => next.code ? fail({ code: next.code }) : ok({ coords: next, timestamp: 1 }), 0);
  } } });
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const use = value => Object.defineProperty(globalThis, 'navigator', { value, configurable: true });
  try {
    use(device([{ code: 3 }, { latitude: 23.72, longitude: 90.41, accuracy: 900, altitude: null }]));
    const fix = await requestDeviceLocation();
    assert.equal(fix.name, 'Near Dhaka');
    assert.equal(fix.timeZone, 'Asia/Dhaka');
    assert.deepEqual(calls.map(options => options.enableHighAccuracy), [true, false]);
    calls.length = 0;
    use(device([{ code: 1 }]));
    await assert.rejects(requestDeviceLocation(), { code: 'denied' });
    assert.equal(calls.length, 1);
  } finally {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  }
  assert.equal(nearbyCity(51.48, -0.0015), 'Greenwich');
  assert.equal(nearbyCity(35.68, 139.77), 'Tokyo');
  assert.equal(nearbyCity(0, -30), null);
});

test('distance is measured from the visitor when a location is known', () => {
  const t = new Date('2026-11-29T00:00:00Z');
  const dhaka = offlineCities('Dhaka')[0];
  const sky = lunarSnapshot(t, dhaka);
  const own = distanceReading(sky, dhaka);
  assert.equal(own.label, 'Distance from you');
  assert.equal(own.km, sky.observerDistance);
  // The Moon stands 63° above Dhaka, so the visitor is about 5,700 km nearer than Earth's centre.
  // JPL Horizons gives 5,710 km for this instant.
  assert.ok(Math.abs(sky.distance - sky.observerDistance - 5710) < 25);
  const reference = distanceReading(lunarSnapshot(t, GREENWICH), GREENWICH);
  assert.equal(reference.label, 'Earth distance');
  assert.equal(reference.km, lunarSnapshot(t, GREENWICH).distance);
  assert.equal(distanceReading(lunarSnapshot(t, null), null).label, 'Earth distance');
});

test('a cancelled request cannot publish an image after time navigation', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(loadMoonFrame(new Date('2027-01-01T00:00Z'),{signal:controller.signal}),{name:'AbortError'});
});
