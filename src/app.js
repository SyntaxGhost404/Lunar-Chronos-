import { daySky, localDateKey, lunarSnapshot, nextPhases, skyEvents } from './astronomy.js';
import { GREENWICH, clearLocation, loadLocation, requestDeviceLocation, saveLocation } from './location.js';
import { getPreviewFrame, imageTimeKey, loadMoonFrame } from './imagery.js';
import { byId, announce, fullDate, readPref, timeText, writePref, zoneName } from './format.js';
import { fillIcons } from './graphics.js';
import { stageMarkup, updateStage, updatePhase, updateSky, updateConditions, updateLiveLink, upcoming, upcomingRows } from './observation.js';
import { loadClouds, loadTides } from './conditions.js';
import { loadAurora } from './space-weather.js';
import { loadDeepSpaceLink, loadFlybys, nasaHour } from './nasa.js';
import { PhaseCalendar } from './calendar.js';
import { Sheets } from './sheets.js';
import { attachHourSwipe, expandedGestures } from './gestures.js';

const HOUR = 3_600_000;
const stored = loadLocation();
const state = {
  date:new Date(), live:true, location:stored || GREENWICH, geoStatus:stored?.source === 'device' ? 'saved' : 'idle',
  geoError:'', geoErrorCode:'', orientation:readPref('orientation','local') === 'north' ? 'north' : 'local', page:'observatory',
  snapshot:null, phases:[], frame:null, frameKey:null, fetching:false, frameError:'',
  conditions:{}, events:null, flybys:[], nasa:null, nasaCorrection:0, link:null
};
let geoController, imageController, minuteKey, clockZoneKey, ticker, hiddenAt = null, openZoom = null;
let conditionsKey = null, conditionsController = null, conditionsTimer = 0, eventsKey = null, nasaKey = null, upcomingSignature = '';
let auroraKey = null, auroraAt = 0, linkAt = 0, flybysAt = 0;
const mainStage = byId('main-stage'), expanded = byId('expanded');
const calendar = new PhaseCalendar();
const sheets = new Sheets(state,{ setLocation,setTime });
mainStage.innerHTML = stageMarkup();
fillIcons();
attachHourSwipe(mainStage,stepHour);

function setLocation(location, deviceFix = false) {
  if (!deviceFix) { geoController?.abort(); state.geoStatus = 'manual'; }
  state.location = location; state.geoError = ''; state.geoErrorCode = '';
  saveLocation(location);
  updateLocationLabel();
  updateObservation(true);
  if (state.page === 'calendar') calendar.open(state.date,location,true);
  if (sheets.type === 'location' && !deviceFix) sheets.close();
  announce('Observing location updated to ' + location.name + '.');
}

function updateLocationLabel() {
  const l = state.location;
  const isDevice = l.source === 'device', isReference = l.source === 'reference';
  // A phone shows no tooltips, so the header itself reports a pending or failed request.
  // A refusal is the visitor's choice and keeps the reference label.
  const failed = state.geoStatus === 'failed' && state.geoErrorCode !== 'denied';
  const label = state.geoStatus === 'requesting' ? 'Finding location…' : isReference ? (failed ? 'Location unavailable' : 'Reference location') :
    isDevice && state.geoStatus !== 'ready' ? 'Last device fix' : 'Observing from';
  byId('location-kind').textContent = label;
  byId('location-name').textContent = l.name;
  const button = document.querySelector('.location-button');
  button.title = state.geoError || 'Change observing location';
  button.setAttribute('aria-label',label + ', ' + l.name + '. Change observing location.');
}

async function locate(explicit = false) {
  geoController?.abort();
  const controller = new AbortController();
  geoController = controller;
  state.geoError = ''; state.geoErrorCode = ''; state.geoStatus = 'requesting';
  sheets.geoMessage(); updateLocationLabel();
  try {
    const fix = await requestDeviceLocation({ signal:controller.signal });
    if (controller.signal.aborted) return;
    state.geoStatus = 'ready'; setLocation(fix,true);
    if (sheets.type === 'location') { if (explicit) sheets.close(); else sheets.location(); }
  } catch (error) {
    if (controller.signal.aborted) return;
    state.geoStatus = 'failed'; state.geoError = error.message; state.geoErrorCode = error.code || '';
    updateLocationLabel(); sheets.geoMessage();
    if (state.location.source === 'reference') updateObservation(true);
    if (explicit) announce(error.message);
  }
}

function setTime(date, live = false) {
  if (!(date instanceof Date) || !Number.isFinite(+date)) return;
  state.live = live; state.date = date;
  updateObservation(true);
  announce(live ? 'Following the current time.' : 'Viewing ' + fullDate(date,state.location.timeZone) + ' at ' + timeText(date,state.location.timeZone) + '.');
}
function stepHour(amount) { setTime(new Date(+state.date + amount * HOUR)); }

function updateClock() {
  const zone = state.location.timeZone;
  byId('clock').textContent = timeText(state.date,zone,true);
  const key = Math.floor(+state.date / 60000) + zone;
  if (clockZoneKey !== key) {
    clockZoneKey = key;
    byId('clock-zone').textContent = zoneName(state.date,zone);
  }
}

function currentStages() {
  const extra = expanded.open && expanded.querySelector('.stage');
  return extra ? [mainStage,extra] : [mainStage];
}
function drawStages() { for (const stage of currentStages()) updateStage(stage,state); }

async function refreshFrame(force = false) {
  const key = imageTimeKey(state.date,state.snapshot.illumination);
  if (state.frameKey === key && !force) { drawStages(); return; }
  imageController?.abort();
  const controller = new AbortController(); imageController = controller;
  const selected = new Date(state.date);
  state.frameKey = key; state.frameError = ''; state.fetching = true;
  state.frame = getPreviewFrame(selected,state.snapshot.phaseAngle);
  drawStages();
  if (sheets.type === 'frame') sheets.frame();
  try {
    const exact = await loadMoonFrame(selected,{
      signal:controller.signal, minute:key.startsWith('m'),
      onHourly(frame) {
        if (controller.signal.aborted || state.frameKey !== key) return;
        state.frame = frame; drawStages();
      }
    });
    if (controller.signal.aborted || state.frameKey !== key) return;
    state.frame = exact;
  } catch (error) {
    if (controller.signal.aborted) return;
    if (state.frame.kind === 'reference') state.frameError = error.message;
  } finally {
    if (!controller.signal.aborted) {
      state.fetching = false; drawStages();
      if (sheets.type === 'frame') sheets.frame();
    }
  }
}

// A first device fix is on its way, so the reference location is about to be replaced.
const awaitingFix = () => state.geoStatus === 'requesting' && state.location.source === 'reference';

// Clouds and tides for the observing day, reloaded when the place or the civil day changes.
// Requests wait a moment so quick changes settle, and never ask about a place about to be replaced.
function refreshConditions(day) {
  const place = state.location;
  const placeKey = place.lat.toFixed(2) + '/' + place.lon.toFixed(2);
  const key = placeKey + '/' + (+day.start);
  if (key === conditionsKey) return;
  const samePlace = conditionsKey?.startsWith(placeKey + '/');
  conditionsKey = key;
  conditionsController?.abort();
  clearTimeout(conditionsTimer);
  const controller = new AbortController();
  conditionsController = controller;
  state.conditions = samePlace ? { aurora: state.conditions.aurora } : {};
  const settle = (name, promise) => promise.then(value => {
    if (controller.signal.aborted || conditionsKey !== key) return;
    state.conditions = { ...state.conditions, [name]: value };
    updateConditions(state.date, state.conditions, state.live);
  }, () => {});
  conditionsTimer = setTimeout(() => {
    if (awaitingFix()) { conditionsKey = null; return; }
    settle('clouds', loadClouds(place, day, { signal:controller.signal }));
    settle('tides', loadTides(place, day, { signal:controller.signal }));
  }, 300);
}

// NASA's values for the selected hour. Their distance replaces the device model's few tens of km of error.
function refreshNasa() {
  const hour = Math.floor(+state.date / HOUR) * HOUR;
  if (hour === nasaKey) return;
  nasaKey = hour;
  nasaHour(new Date(hour)).then(record => {
    if (nasaKey !== hour) return;
    const correction = record && Number.isFinite(record.distance) ? record.distance - lunarSnapshot(new Date(hour), null).distance : 0;
    state.nasa = record;
    state.nasaCorrection = Math.abs(correction) < 200 ? correction : 0;
    updatePhase(state.snapshot, state.location, state.nasaCorrection);
    if (sheets.type === 'frame') sheets.frame();
  }, () => {});
}

function renderUpcoming() {
  const rows = upcomingRows({ phases:state.phases, events:state.events, flybys:state.flybys, date:state.date });
  const signature = state.location.timeZone + rows.map(row => row.kind + row.name + (+row.time) + (row.note || '')).join('|');
  if (signature === upcomingSignature) return;
  upcomingSignature = signature;
  upcoming(rows, state.location.timeZone, state.date);
}

// Eclipses, planet meetings and perigees take tens of milliseconds, so they follow the first paint.
function refreshEvents() {
  const place = state.location;
  const key = [place.lat.toFixed(3), place.lon.toFixed(3), localDateKey(state.date, place.timeZone)].join('/');
  if (key === eventsKey) return;
  if (awaitingFix()) { eventsKey = null; return; }
  eventsKey = key;
  const date = new Date(state.date);
  setTimeout(() => {
    if (eventsKey !== key) return;
    try { state.events = skyEvents(date, place); } catch { state.events = null; }
    renderUpcoming();
  }, 0);
}

function refreshFlybys() {
  if (Date.now() - flybysAt < 6 * HOUR) return;
  flybysAt = Date.now();
  loadFlybys().then(items => { state.flybys = items; renderUpcoming(); }, () => {});
}

// Live data describes the present: Deep Space Network contacts every 3 minutes, aurora every 10.
function refreshLive() {
  if (!state.live) {
    if (state.link) { state.link = null; updateLiveLink(null); }
    return;
  }
  const now = Date.now(), place = state.location;
  if (now - linkAt > 3 * 60000) {
    linkAt = now;
    loadDeepSpaceLink().then(link => { if (state.live) { state.link = link; updateLiveLink(link); } }, () => {});
  }
  const key = place.lat.toFixed(1) + '/' + place.lon.toFixed(1);
  if (!awaitingFix() && (key !== auroraKey || now - auroraAt > 10 * 60000)) {
    auroraKey = key; auroraAt = now;
    loadAurora(place).then(aurora => {
      if (auroraKey !== key) return;
      state.conditions = { ...state.conditions, aurora };
      updateConditions(state.date, state.conditions, state.live);
    }, () => {});
  }
}

function updateObservation(force = false) {
  updateClock();
  const key = Math.floor(+state.date / 60000);
  if (!force && key === minuteKey) return;
  minuteKey = key;
  const date = state.date, location = state.location;
  state.snapshot = lunarSnapshot(date,location);
  byId('selected-date').textContent = fullDate(date,location.timeZone);
  byId('mode-tag').classList.toggle('review',!state.live);
  byId('mode-tag-label').textContent = state.live ? 'Live' : 'Go live';
  byId('mode-tag').title = state.live ? 'Following the current time' : 'Return to the current time';
  updatePhase(state.snapshot,location,state.nasaCorrection);
  const day = daySky(date,location);
  refreshConditions(day);
  updateSky(date,location,state.snapshot,day,state.live,state.conditions);
  if (force || !state.phases.length || +state.phases[0].time <= +date) state.phases = nextPhases(date);
  renderUpcoming();
  refreshFrame();
  refreshNasa();
  refreshEvents();
  refreshFlybys();
  refreshLive();
}

function tick() {
  clearTimeout(ticker);
  if (document.hidden) return;
  if (state.live) {
    const previous = state.date;
    state.date = new Date(); updateObservation();
    if (state.page === 'calendar' && localDateKey(previous,state.location.timeZone) !== localDateKey(state.date,state.location.timeZone)) calendar.render();
  }
  ticker = setTimeout(tick,1010 - Date.now() % 1000);
}

function route(force = false) {
  const page = location.hash === '#calendar' ? 'calendar' : 'observatory';
  if (!force && state.page === page) return;
  state.page = page;
  byId('observatory-page').hidden = page !== 'observatory';
  byId('calendar-page').hidden = page !== 'calendar';
  for (const item of document.querySelectorAll('[data-page]')) {
    if (item.dataset.page === page) item.setAttribute('aria-current','page');
    else item.removeAttribute('aria-current');
  }
  document.title = 'Lunar Chronos | ' + (page === 'calendar' ? 'Phase calendar' : 'Observatory');
  if (page === 'calendar') calendar.open(state.date,state.location,true);
  if (!force) { window.scrollTo({ top:0,behavior:'instant' }); byId('main').focus({ preventScroll:true }); }
}

function expand() {
  if (expanded.open) return;
  expanded.innerHTML = '<div class="stage expanded-stage">' + stageMarkup(true) + '</div>';
  expanded.showModal();
  const stage = expanded.querySelector('.stage');
  updateStage(stage,state);
  openZoom = expandedGestures(stage);
  stage.querySelector('[data-action="close-expanded"]').focus({ preventScroll:true });
}
expanded.addEventListener('close',() => { openZoom = null; expanded.innerHTML = ''; });
expanded.addEventListener('click',event => {
  if (event.target !== expanded) return;
  const r = expanded.getBoundingClientRect();
  if (event.clientX<r.left || event.clientX>r.right || event.clientY<r.top || event.clientY>r.bottom) expanded.close();
});
const actions = {
  location:() => sheets.location(), device:() => locate(true),
  'clear-location':() => {
    geoController?.abort(); clearLocation(); state.location = GREENWICH;
    state.geoStatus = 'idle'; state.geoError = ''; state.geoErrorCode = ''; updateLocationLabel(); updateObservation(true);
    if (state.page === 'calendar') calendar.open(state.date,GREENWICH,true);
    sheets.location(); announce('Saved location cleared. Showing Greenwich.');
  },
  'city-method':() => sheets.locationMethod('city'), 'coords-method':() => sheets.locationMethod('coords'),
  'choose-city':el => { const city = sheets.results[Number(el.dataset.index)]; if (city) setLocation(city); },
  time:() => sheets.time(), live:() => { sheets.close(); setTime(new Date(),true); },
  'prev-hour':() => stepHour(-1), 'next-hour':() => stepHour(1),
  orientation:() => {
    state.orientation = state.orientation === 'north' ? 'local' : 'north';
    writePref('orientation',state.orientation); drawStages();
    announce(state.orientation === 'north' ? 'Celestial north is up.' : 'Image aligned to the local horizon.');
  },
  expand, 'close-expanded':() => expanded.close(), 'close-sheet':() => sheets.close(),
  'zoom-more':() => openZoom?.more(), 'zoom-less':() => openZoom?.less(), 'zoom-reset':() => openZoom?.reset(),
  'phase-event':el => setTime(new Date(Number(el.dataset.time))),
  'prev-month':() => calendar.step(-1), 'next-month':() => calendar.step(1),
  'calendar-today':() => calendar.select(localDateKey(new Date(),state.location.timeZone)),
  'pick-day':el => calendar.select(el.dataset.key,true),
  'open-calendar-date':() => { setTime(calendar.observationTime); location.hash = 'observatory'; },
  sources:() => sheets.sources(), frame:() => sheets.frame(), 'retry-image':() => refreshFrame(true)
};
document.addEventListener('click',event => {
  const el = event.target.closest('[data-action]');
  if (el && !el.disabled && actions[el.dataset.action]) actions[el.dataset.action](el);
});
document.querySelector('.skip').addEventListener('click',event => {
  event.preventDefault(); byId('main').focus(); byId('main').scrollIntoView({ block:'start' });
});
window.addEventListener('hashchange',() => route());
window.addEventListener('online',() => { if (state.frame?.kind === 'reference' || state.frameKey?.startsWith('m')) refreshFrame(true); });
document.addEventListener('visibilitychange',() => {
  if (document.hidden) { clearTimeout(ticker); hiddenAt = Date.now(); return; }
  tick();
  if (hiddenAt && Date.now() - hiddenAt > 15 * 60000 && state.location.source === 'device' && state.geoStatus !== 'failed') locate();
  hiddenAt = null;
});
window.addEventListener('pageshow',event => { if (event.persisted) tick(); });

updateLocationLabel();
if (!stored || stored.source === 'reference' || stored.source === 'device') locate();
updateObservation(true);
route(true);
tick();

// Install after the observation is interactive. Online viewing works with storage disabled.
if ('serviceWorker' in navigator && isSecureContext && !document.documentElement.hasAttribute('data-development')) {
  const install = () => navigator.serviceWorker.register(new URL('../service-worker.js',import.meta.url)).catch(() => {});
  if (document.readyState === 'complete') install();
  else window.addEventListener('load',install,{ once:true });
}
