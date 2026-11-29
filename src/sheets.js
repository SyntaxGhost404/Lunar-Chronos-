import { formatCoordinates, locationFromCoordinates, offlineCities, searchCities } from './location.js';
import { libration, localDateKey, localInstant } from './astronomy.js';
import { byId, escapeHTML as esc, fullDate, timeText, zoneName } from './format.js';
import { icon } from './graphics.js';

const link = (href, label) => '<a rel="noopener noreferrer" target="_blank" href="' + esc(href) + '">' + esc(label) + icon('link') + '</a>';

export class Sheets {
  constructor(state, actions) {
    this.state = state;
    this.actions = actions;
    this.dialog = byId('sheet');
    this.results = [];
    this.dialog.addEventListener('close', () => {
      this.stopSearch(); this.type = null;
      if (!this.dialog.open) this.dialog.innerHTML = '';
    });
    this.dialog.addEventListener('click',event => {
      if (event.target === this.dialog) {
        const bounds = this.dialog.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) this.close();
      }
    });
    this.dialog.addEventListener('submit',event => this.submit(event));
    this.dialog.addEventListener('input',event => {
      if (event.target.id === 'city-input') this.query(event.target.value);
    });
    let start = null;
    this.dialog.addEventListener('pointerdown',event => {
      if (!event.target.closest('.drag-handle,.sheet-head') || event.target.closest('button') || !matchMedia('(max-width:540px)').matches) return;
      start = { y:event.clientY, id:event.pointerId }; this.dialog.setPointerCapture(event.pointerId);
    });
    this.dialog.addEventListener('pointermove',event => {
      if (start?.id === event.pointerId) this.dialog.style.transform = 'translateY(' + Math.max(0,event.clientY-start.y) + 'px)';
    });
    const end = event => {
      if (!start || start.id !== event.pointerId) return;
      const distance = event.clientY - start.y;
      start = null; this.dialog.style.transform = '';
      if (distance > 62 && event.type !== 'pointercancel') this.close();
    };
    this.dialog.addEventListener('pointerup',end);
    this.dialog.addEventListener('pointercancel',end);
  }

  shell(type, title, content) {
    this.stopSearch();
    this.type = type;
    this.dialog.innerHTML = '<div class="drag-handle" aria-hidden="true"><span></span></div><div class="sheet-body"><div class="sheet-head"><h2 id="sheet-title">' + esc(title) + '</h2><button class="small-icon" data-action="close-sheet" autofocus aria-label="Close dialog" title="Close">' + icon('close') + '</button></div>' + content + '</div>';
    if (!this.dialog.open) this.dialog.showModal();
  }

  close() { if (this.dialog.open) this.dialog.close(); }
  stopSearch() { clearTimeout(this.timer); this.searchController?.abort(); this.searchController = null; }

  location() {
    const loc = this.state.location;
    const source = loc.source === 'reference' ? 'Reference location' : loc.source === 'device' ? (this.state.geoStatus === 'ready' ? 'Device location' : 'Saved device fix') : 'Selected location';
    let details = formatCoordinates(loc,loc.source === 'device' || loc.source === 'coordinates' ? 5 : 3) + ' · ' + loc.timeZone.replaceAll('_',' ');
    if (Number.isFinite(loc.accuracy)) details += ' · Accuracy ' + Math.round(loc.accuracy).toLocaleString('en-US') + ' m';
    this.shell('location','Observing location','<div class="active-place">' + icon('pin') + '<div><strong>' + esc(loc.source === 'device' ? source : loc.name) + '</strong>' +
      '<p>' + (loc.source === 'reference' ? 'Reference location · ' : '') + esc(details) + '</p>' + (loc.source === 'reference' ? '' : '<button class="clear-place" data-action="clear-location">Clear saved location</button>') + '</div></div>' +
      '<button class="primary-button full-width" data-action="device">' + icon('target') + '<span id="device-button-name">Use device location</span></button><p id="geo-message" class="message" role="status"></p>' +
      '<div class="location-methods" aria-label="Manual location method"><button data-action="city-method" aria-pressed="true">City search</button><button data-action="coords-method" aria-pressed="false">Coordinates</button></div>' +
      '<div id="location-fields"></div>');
    this.locationMethod('city',false);
    this.geoMessage();
  }

  geoMessage() {
    if (this.type !== 'location') return;
    const busy = this.state.geoStatus === 'requesting';
    const btn = byId('device-button-name');
    btn.textContent = busy ? 'Finding location…' : 'Use device location';
    btn.parentElement.disabled = busy;
    const message = byId('geo-message');
    message.textContent = this.state.geoError || '';
    message.classList.toggle('error-message',Boolean(this.state.geoError));
  }

  locationMethod(mode, focus = true) {
    this.stopSearch();
    this.dialog.querySelector('[data-action="city-method"]').setAttribute('aria-pressed',String(mode === 'city'));
    this.dialog.querySelector('[data-action="coords-method"]').setAttribute('aria-pressed',String(mode === 'coords'));
    const fields = byId('location-fields');
    if (mode === 'city') {
      fields.innerHTML = '<label class="field" for="city-input">City or town<span class="search-box">' + icon('search') + '<input id="city-input" type="search" maxlength="120" autocomplete="off" placeholder="Search by place name"></span></label><div class="place-results" id="city-results"></div><p class="message" id="city-status" role="status"></p>';
      this.showCities(offlineCities(''));
      if (focus) byId('city-input').focus();
      return;
    }
    const existing = this.state.location.source === 'coordinates' ? this.state.location : null;
    fields.innerHTML = '<form id="coordinate-form" novalidate><div class="field-pair"><label class="field">Latitude<input name="latitude" inputmode="text" maxlength="24" placeholder="23.8103" required value="' + esc(existing?.lat) + '"></label><label class="field">Longitude<input name="longitude" inputmode="text" maxlength="24" placeholder="90.4125" required value="' + esc(existing?.lon) + '"></label></div>' +
      '<label class="field zone-field">Time zone (optional)<input name="zone" autocomplete="off" placeholder="Detected from coordinates" maxlength="100" value="' + esc(existing?.timeZone) + '"></label><p class="message error-message" id="coords-error" role="status"></p><button class="primary-button full-width" type="submit">Use coordinates</button></form>';
    if (focus) fields.querySelector('input').focus();
  }

  query(value) {
    this.stopSearch();
    const text = value.trim(), local = offlineCities(text);
    this.showCities(local);
    if (text.length < 2) {
      byId('city-status').textContent = text ? 'Enter at least two characters.' : '';
      return;
    }
    byId('city-status').textContent = local.length ? '' : 'Searching…';
    const controller = new AbortController();
    this.searchController = controller;
    this.timer = setTimeout(async () => {
      try {
        const cities = await searchCities(text,{ signal:controller.signal });
        if (controller.signal.aborted || !byId('city-status')) return;
        this.showCities(cities);
        byId('city-status').textContent = cities.length ? '' : 'No matching places. Try another name or enter coordinates.';
      } catch (error) {
        if (!controller.signal.aborted && byId('city-status')) byId('city-status').textContent = error.message;
      }
    },280);
  }

  showCities(rows) {
    this.results = rows;
    byId('city-results').innerHTML = rows.map((item,index) => '<button class="place-row" data-action="choose-city" data-index="' + index + '"><span><strong>' + esc(item.name) + '</strong><small>' + esc([item.region,item.country].filter(Boolean).join(', ')) + '</small></span>' + icon('right') + '</button>').join('');
  }

  time() {
    const { date, location } = this.state;
    const zone = location.timeZone;
    this.shell('time','Observation time','<p class="sheet-sub">' + esc(location.name) + ' · ' + esc(zone.replaceAll('_',' ')) + '</p><form id="time-form" novalidate><div class="field-pair"><label class="field">Date<input name="date" type="date" required value="' + localDateKey(date,zone) + '"></label><label class="field">Local time<input name="time" type="time" step="60" required value="' + timeText(date,zone) + '"></label></div><p class="sheet-note">Swipe across the lunar view to move one hour.</p><p class="message error-message" id="time-error" role="status"></p><div class="dialog-actions"><button class="secondary-button" type="button" data-action="live">Use current time</button><button class="primary-button" type="submit">View time</button></div></form>');
  }

  submit(event) {
    if (!['coordinate-form','time-form'].includes(event.target.id)) return;
    event.preventDefault();
    const data = new FormData(event.target);
    if (event.target.id === 'coordinate-form') {
      try { this.actions.setLocation(locationFromCoordinates(data.get('latitude'),data.get('longitude'),data.get('zone'))); this.close(); }
      catch (error) { byId('coords-error').textContent = error.message; }
    } else {
      try {
        const [hour,minute] = data.get('time').split(':').map(Number);
        const chosen = localInstant(data.get('date'),hour,minute,this.state.location.timeZone);
        this.actions.setTime(chosen); this.close();
      } catch (error) { byId('time-error').textContent = error.message; }
    }
  }

  sources() {
    const item = (url,name,copy,extra = '') => '<div class="source-item">' + link(url,name) + '<p>' + copy + '</p>' + extra + '</div>';
    this.shell('sources','Data sources',
      item('https://svs.gsfc.nasa.gov/gallery/moonphase/','NASA Dial-A-Moon','NASA’s Scientific Visualization Studio renders the Moon hourly using Lunar Reconnaissance Orbiter data. Local horizon rotates the frame to your observing position.') +
      item('https://svs.gsfc.nasa.gov/help/#dial-a-moon-api','NASA Dial-A-Moon data','NASA’s distance, apparent size and libration for each hour, read through this site. NASA’s distance refines the distance shown on the dashboard.') +
      item('https://github.com/cosinekitty/astronomy','Astronomy Engine','Phase, illumination, sky position, sunset, twilight, eclipses and planet meetings are calculated on your device. Rise and set assume a clear, level horizon. Distance is measured from your observing location to the centre of the Moon. For the reference location it is measured between the centres of Earth and the Moon.') +
      item('https://ssd-api.jpl.nasa.gov/doc/cad.html','NASA JPL close approaches','Asteroids passing within about 19 lunar distances of Earth in the next 60 days, read through this site.') +
      item('https://eyes.nasa.gov/dsn/dsn.html','NASA Deep Space Network','Live contacts between Earth antennas and spacecraft at the Moon.') +
      item('https://open-meteo.com/en/docs','Open-Meteo forecast and marine','Cloud cover and sea level for your location. Coordinates are rounded to about 1 km. Tides are a model and are not for navigation.') +
      item('https://www.swpc.noaa.gov/products/aurora-30-minute-forecast','NOAA Space Weather Prediction Center','Aurora chance for the next hour, checked only at latitudes where aurora can be seen.') +
      item('https://open-meteo.com/en/docs/geocoding-api','Open-Meteo','City search uses GeoNames place data. Only the search text is sent. Your observing location is saved on this device.','<p class="source-mini">' + link('https://www.geonames.org/','GeoNames') + ' · ' + link('https://creativecommons.org/licenses/by/4.0/','CC BY 4.0') + '</p>'));
  }

  frame() {
    const { frame, date, frameError, fetching, location } = this.state;
    if (!frame) return;
    const exact = frame.kind !== 'reference';
    const dateAt = (t,zone) => esc(fullDate(t,zone) + ', ' + timeText(t,zone) + ' ' + zoneName(t,zone));
    const detail = frame.kind === 'minute' ? 'NASA eclipse rendering for the selected minute' : exact ? 'Hourly NASA rendering' : 'Reference for a similar phase';
    const status = exact ? '' : frameError || (fetching ? 'Loading the image for your selected hour.' : 'The image for this hour is unavailable.');
    const outsideArchive = date.getUTCFullYear() < 2011;
    const retry = exact ? '' : outsideArchive ? '<button class="secondary-button full-width" data-action="time">' + icon('calendar') + 'Choose another date</button>' : '<button class="secondary-button full-width" data-action="retry-image"' + (fetching ? ' disabled' : '') + '>' + icon('retry') + 'Retry hourly image</button>';
    // NASA's values for the selected hour when available; otherwise the same quantities from the device.
    const nasa = this.state.nasa;
    const view = nasa ? { lon: nasa.subEarth.lon, lat: nasa.subEarth.lat, diameter: nasa.diameter / 60 } : libration(date);
    const centre = nasa ? nasa.distance : this.state.snapshot?.distance;
    const east = v => Math.abs(v).toFixed(1) + '° ' + (v < 0 ? 'W' : 'E'), north = v => Math.abs(v).toFixed(1) + '° ' + (v < 0 ? 'S' : 'N');
    const geometry = Number.isFinite(view.lon) && Number.isFinite(view.diameter) ?
      '<dl class="frame-facts"><dt>Apparent size</dt><dd>' + view.diameter.toFixed(1) + '′</dd><dt>Libration</dt><dd>' + east(view.lon) + ', ' + north(view.lat) + '</dd>' +
      (Number.isFinite(centre) ? '<dt>Distance, centre to centre</dt><dd>' + Math.round(centre).toLocaleString('en-US') + ' km</dd>' : '') + '</dl>' +
      '<p class="sheet-note geometry-note">' + (nasa ? 'From NASA for ' + esc(timeText(new Date(nasa.time + 'Z'),'UTC')) + ' UTC.' : 'Calculated on your device.') + '</p>' : '';
    this.shell('frame','Lunar image','<p class="sheet-sub">' + detail + '</p><dl class="frame-facts"><dt>Selected time</dt><dd>' + dateAt(date,location.timeZone) + '</dd><dt>Image time</dt><dd>' + dateAt(frame.time,'UTC') + '</dd></dl>' + geometry +
      '<div class="source-item">' + link(frame.sourceUrl || 'https://svs.gsfc.nasa.gov/gallery/moonphase/',frame.source) + '<p>NASA frame ' + Number(frame.frameNumber) + '.</p></div>' +
      (status ? '<p class="message image-message" role="status">' + esc(status) + '</p>' : '') + retry);
  }
}
