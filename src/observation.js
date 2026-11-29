import { localDateKey, localInstant } from './astronomy.js';
import { valueAt } from './conditions.js';
import { icon, dial, setDial, phaseGlyph } from './graphics.js';
import { byId, clamp, escapeHTML as esc, formatDate, fullDate, shortDate, signed, timeText } from './format.js';

const DAY = 86400000;

export function stageMarkup(expanded = false) {
  const buttonAction = expanded ? 'close-expanded' : 'expand';
  const title = expanded ? 'Close expanded view' : 'Expand lunar view';
  const zoom = expanded ? '<div class="zoom-actions"><button data-action="zoom-less" aria-label="Zoom out" title="Zoom out">' + icon('minus') + '</button><button class="zoom-factor" data-action="zoom-reset" title="Reset zoom" aria-label="Reset zoom">1×</button><button data-action="zoom-more" aria-label="Zoom in" title="Zoom in">' + icon('plus') + '</button></div>' : '';
  return '<div class="stage-top"><span class="stage-source">' + icon('aperture') + 'NASA Dial-A-Moon</span><button class="small-icon" data-action="' + buttonAction + '" aria-label="' + title + '" title="' + title + '">' + icon(expanded ? 'close' : 'expand') + '</button></div>' +
    '<div class="scope-field"><div class="moon-holder"><img class="moon-img" alt="Moon" fetchpriority="high" draggable="false"></div>' + dial() + '</div>' +
    '<div class="stage-bottom"><button class="orient-button" data-action="orientation">' + icon('compass') + '<span class="orient-name"></span>' + icon('retry','switch-mark') + '</button>' + zoom +
    '<button class="frame-capture" data-action="frame" aria-haspopup="dialog" title="Image source and frame time"></button></div>';
}

export function updateStage(stage, state) {
  const { snapshot, frame, orientation, fetching, frameError } = state;
  if (!frame) return;
  const rotation = orientation === 'north' ? 0 : snapshot.rotation || 0;
  const img = stage.querySelector('.moon-img');
  const button = stage.querySelector('.orient-button');
  const previous = Number(stage.dataset.angle ?? rotation);
  const angle = previous + ((rotation - previous + 540) % 360 - 180);
  img.classList.toggle('turning',stage.dataset.orientation !== undefined && stage.dataset.orientation !== orientation);
  stage.dataset.angle = String(angle);
  stage.dataset.orientation = orientation;
  img.style.setProperty('--rotate',angle.toFixed(3) + 'deg');
  if (img.getAttribute('src') !== frame.src) img.src = frame.src;
  img.alt = snapshot.phase + (frame.kind === 'reference' ? ' shown by a NASA phase reference.' : frame.kind === 'minute' ? ' shown in NASA’s eclipse rendering.' : ' shown in NASA’s hourly rendering.');
  if (stage.dataset.rotation !== rotation.toFixed(2)) {
    stage.dataset.rotation = rotation.toFixed(2);
    setDial(stage.querySelector('.dial'),rotation);
  }
  const oriented = orientation !== 'north';
  button.querySelector('.orient-name').textContent = oriented ? 'Local horizon' : 'North up';
  button.title = oriented ? 'Switch to celestial north up' : 'Switch to local horizon';
  button.setAttribute('aria-label', (oriented ? 'Local horizon. ' : 'North up. ') + button.title);
  const stamp = stage.querySelector('.frame-capture');
  const label = frame.kind !== 'reference' ? 'Frame ' + timeText(frame.time,'UTC') + ' UTC' : 'Phase reference';
  stamp.innerHTML = (frameError ? icon('info') : '') + '<span>' + label + '</span>';
  stamp.title = fetching && frame.kind === 'reference' ? 'Loading the hourly image. View frame details.' : 'Image source and frame time';
}

/** From the visitor's location to the Moon's centre when a location is known.
 *  The Greenwich reference falls back to the distance between the centres of Earth and the Moon.
 *  A correction in km, from NASA's ephemeris for the hour, removes the lunar model's offset. */
export function distanceReading(snapshot, location, correction = 0) {
  const own = Boolean(location) && location.source !== 'reference' && Number.isFinite(snapshot.observerDistance);
  const km = (own ? snapshot.observerDistance : snapshot.distance) + (Number.isFinite(correction) ? correction : 0);
  return { own, label: own ? 'Distance from you' : 'Earth distance', km };
}

export function updatePhase(snapshot, location, correction = 0) {
  byId('current-phase').innerHTML = snapshot.phase.split(' ').map(word => '<span>' + esc(word) + '</span>').join(' ');
  byId('ill-value').textContent = snapshot.illumination.toFixed(1) + '%';
  byId('ill-bar').style.width = snapshot.illumination + '%';
  byId('lunar-age').innerHTML = snapshot.age.toFixed(1) + ' <span class="unit">days</span>';
  const distance = distanceReading(snapshot, location, correction);
  byId('distance-label').textContent = distance.label;
  byId('lunar-distance').innerHTML = Math.round(distance.km).toLocaleString('en-US') + ' <span class="unit">km</span>';
}

/** A Deep Space Network antenna in contact with a spacecraft at the Moon, shown only while live. */
export function updateLiveLink(link) {
  const line = byId('live-link');
  line.hidden = !link;
  if (!link) { line.innerHTML = ''; return; }
  line.title = 'NASA Deep Space Network, live';
  line.innerHTML = icon('dish') + '<span>' + esc(link.station + ' ' + link.dish + ' is in contact with ' + link.name) + '</span>' +
    (link.roundTrip ? '<span class="link-time">Round trip ' + link.roundTrip.toFixed(1) + ' s</span>' : '');
}

const capital = text => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * The Upcoming list: the next four principal phases, visible Moon and planet meetings and the
 * nearest asteroid flyby within ten lunar distances before the last of them, then the next eclipse
 * visible from the observer. A full moon within a day of perigee says so.
 */
export function upcomingRows({ phases = [], events = null, flybys = [], date }) {
  const rows = phases.map(p => {
    const near = p.phase === 'Full moon' && (events?.perigees || []).some(g => Math.abs(g.time - p.time) <= DAY);
    return { kind: 'phase', time: p.time, name: near ? 'Full moon near perigee' : p.phase, angle: p.phaseAngle };
  });
  const until = phases.length ? +phases[phases.length - 1].time : +date + 30 * DAY;
  for (const m of events?.meetings || []) {
    if (+m.time > +date && +m.time <= until) {
      rows.push({ kind: 'planet', time: m.time, name: 'Moon near ' + m.body, note: m.separation.toFixed(1) + '°', spoken: m.separation.toFixed(1) + '° apart' });
    }
  }
  const flyby = flybys.filter(f => +f.time > +date && +f.time <= until && f.lunarDistances <= 10)
    .sort((a, b) => a.lunarDistances - b.lunarDistances)[0];
  if (flyby) {
    rows.push({ kind: 'flyby', time: flyby.time, name: 'Asteroid ' + flyby.name, note: flyby.lunarDistances.toFixed(1) + ' LD', spoken: flyby.lunarDistances.toFixed(1) + ' lunar distances from Earth' });
  }
  rows.sort((a, b) => a.time - b.time);
  const list = rows.slice(0, 6);
  const eclipse = (events?.eclipses || []).find(e => +e.time > +date);
  if (eclipse) {
    const solar = eclipse.type === 'solar';
    const share = solar && Number.isFinite(eclipse.obscuration) ? Math.round(eclipse.obscuration * 100) + '%' : '';
    list.push({ kind: 'eclipse', time: eclipse.time, name: capital(eclipse.kind) + (solar ? ' solar eclipse' : ' lunar eclipse'), note: share, spoken: share ? share + ' of the Sun covered here' : 'visible here' });
  }
  return list;
}

const rowIcons = { planet: 'orbit', flyby: 'rock', eclipse: 'eclipse' };

export function upcoming(rows, zone, date) {
  const year = time => formatDate(time, zone, { year: 'numeric' });
  byId('phase-list').innerHTML = rows.map(row => {
    const when = fullDate(row.time, zone) + ' at ' + timeText(row.time, zone);
    const label = (row.kind === 'phase' ? 'Observe ' + row.name.toLowerCase() : row.name + (row.spoken ? ', ' + row.spoken : '')) + ', ' + when;
    const day = year(row.time) === year(date) ? shortDate(row.time, zone) : formatDate(row.time, zone, { day: 'numeric', month: 'short', year: 'numeric' });
    const mark = row.kind === 'phase' ? phaseGlyph(row.angle) : '<span class="event-icon">' + icon(rowIcons[row.kind]) + '</span>';
    return '<button class="event-row" data-action="phase-event" data-time="' + (+row.time) + '" title="' + esc(label) + '" aria-label="' + esc(label) + '">' + mark +
      '<span class="event-name">' + esc(row.name) + '</span><span class="event-date">' + (row.note ? '<span class="event-note">' + esc(row.note) + '</span>' : '') + day + icon('right') + '</span></button>';
  }).join('');
}

let plot = null;
export function updateSky(date, location, snapshot, day, live, conditions = {}) {
  const above = snapshot.altitude >= 0;
  const badge = byId('horizon-state');
  badge.classList.toggle('down',!above);
  badge.innerHTML = icon(above ? 'above' : 'below') + (above ? 'Above horizon' : 'Below horizon');
  const zone = location.timeZone;
  if (plot?.day !== day) {
    drawPlot(day, zone);
    byId('sky-events').innerHTML = [['rise','Moonrise'],['transit','Transit'],['set','Moonset']].map(([key,label]) => {
      const event = day[key];
      const display = event ? timeText(event,zone) : (key === 'rise' ? 'No rise' : key === 'set' ? 'No set' : 'No transit');
      return '<div><dt>' + icon(key) + label + '</dt><dd>' + display + '</dd></div>';
    }).join('');
  }
  plot.current = { date, altitude:snapshot.altitude, azimuth:snapshot.azimuth, direction:snapshot.direction, live };
  updateConditions(date, conditions, live);
}

const cloudLevel = cover => cover < 10 ? 0 : cover < 35 ? 1 : cover < 65 ? 2 : cover < 90 ? 3 : 4;

// Sunset, or sunrise on a day the Sun only rises, or the polar day or night when it does neither.
function sunCell(sun, zone) {
  if (sun.set) return ['sun', 'Sunset', timeText(sun.set, zone)];
  if (sun.rise) return ['sun', 'Sunrise', timeText(sun.rise, zone)];
  return ['sun', 'Sun', sun.visibility === 'up' ? 'Midnight sun' : 'Polar night'];
}

/**
 * Cloud cover under the altitude chart, and a second row of facts for the observing day: sunset,
 * clouds at the selected hour, the next tide on a coast and aurora chance at high latitude.
 * Each appears only when its data exists.
 */
export function updateConditions(date, conditions = {}, live = false) {
  if (!plot) return;
  const { day, zone } = plot;
  plot.conditions = conditions;
  const hours = (conditions.clouds?.hours || []).filter(h => +h.time > +day.start - DAY / 48 && +h.time < +day.end + DAY / 48);
  const strip = byId('cloud-strip');
  strip.hidden = !hours.length;
  strip.innerHTML = hours.map(h => {
    const level = cloudLevel(h.value);
    if (!level) return '';
    const left = plot.x(new Date(+h.time - DAY / 48)), right = plot.x(new Date(+h.time + DAY / 48));
    return '<i class="c' + level + '" style="left:' + left.toFixed(2) + '%;width:' + (right - left).toFixed(2) + '%"></i>';
  }).join('');

  const cells = [];
  if (day.sun) cells.push(sunCell(day.sun, zone));
  const cloud = valueAt(hours, date);
  if (cloud !== null) cells.push(['cloud', 'Clouds', Math.round(cloud) + '%']);
  const tide = (conditions.tides?.extremes || []).find(t => +t.time >= +date);
  if (tide) {
    const another = localDateKey(tide.time, zone) !== localDateKey(date, zone);
    cells.push(['wave', tide.kind === 'high' ? 'High tide' : 'Low tide', (another ? formatDate(tide.time, zone, { weekday: 'short' }) + ' ' : '') + timeText(tide.time, zone)]);
  }
  if (live && conditions.aurora?.chance >= 5) cells.push(['aurora', 'Aurora', Math.round(conditions.aurora.chance) + '%']);
  const extras = byId('sky-extras');
  extras.hidden = !cells.length;
  extras.dataset.cells = String(cells.length);
  extras.innerHTML = cells.map(([name, label, value]) => '<div><dt>' + icon(name) + esc(label) + '</dt><dd>' + esc(value) + '</dd></div>').join('');
  if (!plot.inspecting) markPlot(null);
}

function drawPlot(day, zone) {
  const values = day.points.map(p => p.altitude);
  let low = Math.min(0, Math.floor(Math.min(...values) / 30) * 30);
  let high = Math.max(0, Math.ceil(Math.max(...values) / 30) * 30);
  if (high === low) high += 30;
  const y = altitude => 4 + 92 * (high - altitude) / (high - low);
  const x = time => clamp((time - day.start) / (day.end - day.start) * 100,0,100);
  const coords = day.points.map(p => (x(p.time) * 10).toFixed(2) + ' ' + y(p.altitude).toFixed(2));
  const line = 'M' + coords.join(' L');
  const zero = y(0);
  const area = line + ' L1000 ' + zero + ' L0 ' + zero + ' Z';
  const gridLines = [], labels = [];
  for (let a = low; a <= high; a += 30) {
    const pos = y(a);
    gridLines.push('<path d="M0 ' + pos + 'H1000" fill="none" vector-effect="non-scaling-stroke" stroke="' + (a === 0 ? '#5a6253' : '#383c34') + '" stroke-dasharray="' + (a === 0 ? '4 4' : '2 5') + '" stroke-width=".8"/>');
    labels.push('<span class="axis-label" style="top:' + pos + '%">' + (a < 0 ? '−' + Math.abs(a) : a) + '°</span>');
  }
  // The Sun's twilight and night shade the background, two flat steps darker than the panel.
  const bands = (day.sun?.periods || []).map(p => '<rect x="' + (x(p.start) * 10).toFixed(2) + '" y="0" width="' + ((x(p.end) - x(p.start)) * 10).toFixed(2) +
    '" height="100" fill="' + (p.kind === 'night' ? '#10120f' : '#141612') + '"/>').join('');
  const dateKey = localDateKey(day.start, zone);
  const axis = [0,6,12,18,24].map(h => {
    const t = h === 24 ? day.end : localInstant(dateKey,h,0,zone);
    return '<span style="left:' + x(t).toFixed(2) + '%">' + String(h).padStart(2,'0') + ':00</span>';
  }).join('');
  byId('chart-wrap').innerHTML = '<div class="chart-meta"><span id="plot-info"></span><output id="plot-readout"></output></div><div class="chart"><div class="chart-field"><svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true"><defs><clipPath id="above-horizon"><rect x="0" y="0" width="1000" height="' + zero + '"/></clipPath><clipPath id="below-horizon"><rect x="0" y="' + zero + '" width="1000" height="' + (100-zero) + '"/></clipPath></defs>' + bands + gridLines.join('') + '<path d="' + area + '" fill="#bbeb77" opacity=".08" clip-path="url(#above-horizon)"/><path d="' + line + '" fill="none" stroke="#c3ee84" stroke-width="1.9" vector-effect="non-scaling-stroke" clip-path="url(#above-horizon)"/><path d="' + line + '" fill="none" stroke="#878e7c" stroke-width="1.35" stroke-dasharray="4 4" vector-effect="non-scaling-stroke" clip-path="url(#below-horizon)"/></svg><i id="plot-cursor"></i><i id="plot-dot"></i><input id="plot-slider" type="range" min="0" max="' + (day.points.length - 1) + '" step="1" aria-label="Inspect lunar altitude by time"></div>' + labels.join('') + '</div><div class="cloud-strip" id="cloud-strip" aria-hidden="true" hidden></div><div class="chart-labels">' + axis + '</div>';
  plot = { day, zone, y, x, current:null, inspecting:false, conditions:{} };
  const slider = byId('plot-slider');
  slider.addEventListener('input',() => { plot.inspecting = true; markPlot(Number(slider.value)); });
  slider.addEventListener('focus',() => { plot.inspecting = true; markPlot(Number(slider.value)); });
  slider.addEventListener('pointermove',event => {
    if (event.pointerType !== 'mouse') return;
    const rect = slider.getBoundingClientRect();
    const index = Math.round(clamp((event.clientX - rect.left) / rect.width,0,1) * (day.points.length - 1));
    plot.inspecting = true; markPlot(index);
  });
  const restore = () => { if (plot.current) { plot.inspecting = false; markPlot(null); } };
  slider.addEventListener('blur',restore);
  slider.addEventListener('pointerleave',() => { if (document.activeElement !== slider) restore(); });
  slider.addEventListener('keydown',event => { if (event.key === 'Escape') { restore(); slider.blur(); } });
}

function markPlot(index) {
  if (!plot?.current) return;
  const exact = index === null;
  const { date, altitude, azimuth, direction, live } = plot.current;
  const point = exact ? { time:date, altitude } : plot.day.points[index];
  const xx = plot.x(point.time);
  const yy = plot.y(point.altitude);
  const dot = byId('plot-dot'), cursor = byId('plot-cursor'), slider = byId('plot-slider');
  dot.style.left = cursor.style.left = xx + '%';
  cursor.style.top = yy + '%';
  dot.style.top = yy + '%';
  slider.value = String(exact ? Math.round(xx * (plot.day.points.length - 1) / 100) : index);
  const time = timeText(point.time,plot.zone);
  const cloud = valueAt(plot.conditions?.clouds?.hours, point.time);
  const clouds = cloud === null ? '' : ' · Clouds ' + Math.round(cloud) + '%';
  slider.setAttribute('aria-valuetext',time + ', altitude ' + signed(point.altitude) + (cloud === null ? '' : ', clouds ' + Math.round(cloud) + '%'));
  byId('plot-info').textContent = 'Altitude ' + signed(point.altitude) + clouds;
  byId('plot-readout').textContent = exact ? 'Az ' + Math.round(azimuth) + '° ' + direction : time;
  cursor.title = exact && live ? 'Now' : time;
}
