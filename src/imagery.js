import { firstBundledFrame, hourlyRecords, referenceRecords } from './lunar-archive.js';

// NASA SVS / Ernie Wright, Moon Phase and Libration, editions 5587 and 5691.
// Bundled images and seekable clips retain the original hourly frame sequence.
// The 4K 2026 landscape and 2027 full-resolution portrait editions are mirrored at
// https://commons.wikimedia.org/wiki/Category:NASA_Scientific_Visualization_Studio

const NASA = 'https://svs.gsfc.nasa.gov';
const SOURCE = 'NASA Scientific Visualization Studio';
const CACHE_KEY = 'lunar-chronos:nasa-frame:v1';
const HOUR = 3_600_000;

// NASA's annual editions. The API also resolves years published after this list.
const editions = {
  2011: 3810, 2012: 3894, 2013: 4000, 2014: 4118, 2015: 4236,
  2016: 4404, 2017: 4537, 2018: 4604, 2019: 4442, 2020: 4768,
  2021: 4874, 2022: 4955, 2023: 5048, 2024: 5187, 2025: 5415,
  2026: 5587, 2027: 5691,
};

// These are CORS-enabled, seekable VP9 copies of the same NASA hourly
// animation. The browser requests the range containing the selected frame.
const mirrorDirectories = { 2024: 'f/f9', 2025: 'e/e1', 2026: 'f/f3', 2027: 'e/e5' };
const recent = new Map();
let storedRead = false;

function atHour(date) {
  const value = new Date(date).getTime();
  if (!Number.isFinite(value)) throw new RangeError('Choose a valid date and time.');
  return new Date(Math.floor(value / HOUR) * HOUR);
}

function numberInYear(time) {
  return 1 + (time.getTime() - Date.UTC(time.getUTCFullYear(), 0, 1)) / HOUR;
}

function frameRecord(time, src, kind, frameNumber, via, values = []) {
  const edition = editions[time.getUTCFullYear()];
  const [phase, age, distance] = values;
  return {
    src, kind, time, source: SOURCE, via, phase, age, distance, frameNumber,
    sourceUrl: edition ? NASA + '/' + edition + '/' : NASA + '/gallery/moonphase/',
  };
}

function localImage(name) {
  return new URL('../assets/moon/' + name + '.webp', import.meta.url).href;
}

function bundled(time) {
  const n = numberInYear(time);
  const data = time.getUTCFullYear() === 2026 && hourlyRecords[n - firstBundledFrame];
  if (data) return frameRecord(time, localImage('hour-' + n), 'hourly', n, 'bundled', data);
  if (time.getUTCFullYear() !== 2026) return null;
  const reference = referenceRecords.find(row => row[1] === n);
  if (!reference) return null;
  const [name, , , ...values] = reference;
  return frameRecord(time, localImage(name), 'hourly', n, 'bundled', values);
}

function readStored() {
  if (storedRead) return;
  storedRead = true;
  try {
    const item = JSON.parse(localStorage.getItem(CACHE_KEY));
    if (!item || typeof item.src !== 'string' || item.src.length > 1_000_000 ||
        !/^data:image\/(?:webp|jpeg|png);base64,/.test(item.src)) return;
    const time = atHour(item.time);
    if (time.toISOString() !== item.time) return;
    recent.set(+time, frameRecord(time, item.src, 'hourly', numberInYear(time), 'cached'));
  } catch {
    // Browser storage is optional, including in a private browsing session.
  }
}

function remember(frame) {
  recent.delete(+frame.time);
  recent.set(+frame.time, frame);
  if (recent.size > 10) recent.delete(recent.keys().next().value);
  if (frame.src.startsWith('data:image/') && frame.src.length < 1_000_000) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ time: frame.time.toISOString(), src: frame.src }));
    } catch { /* The in-memory copy remains available. */ }
  }
  return frame;
}

/** A usable first paint, explicitly marked as a reference unless its hour matches. */
export function getPreviewFrame(date, phaseDegrees) {
  const time = atHour(date);
  readStored();
  const exact = bundled(time) || recent.get(+time);
  if (exact) return exact;
  const angle = Number.isFinite(phaseDegrees) ? (phaseDegrees % 360 + 360) % 360 : 0;
  const row = referenceRecords[Math.round(angle / 15) % referenceRecords.length];
  const [name, number, stamp, ...values] = row;
  const referenceTime = new Date(stamp);
  const kind = +referenceTime === +time ? 'hourly' : 'reference';
  return frameRecord(referenceTime, localImage(name), kind, number, 'bundled', values);
}

function aborted(signal) {
  if (signal?.aborted) throw new DOMException('Request cancelled.', 'AbortError');
}

async function within(parent, milliseconds, operation) {
  aborted(parent);
  const controller = new AbortController();
  const stop = () => controller.abort();
  const timer = setTimeout(stop, milliseconds);
  parent?.addEventListener('abort', stop, { once: true });
  try {
    return await operation(controller.signal);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', stop);
    controller.abort();
  }
}

async function readDialAMoon(time, signal) {
  const stamp = time.toISOString().slice(0, 16);
  const response = await fetch(NASA + '/api/dialamoon/' + stamp, { signal, credentials: 'omit' });
  if (!response.ok) throw new Error('The NASA record is unavailable.');
  const data = await response.json();
  // Do not substitute a clamped archive date for the requested year or hour.
  if (typeof data.time !== 'string' || data.time.slice(0, 16) !== stamp) return null;
  const url = new URL(data.image.url, NASA);
  if (!['http:', 'https:'].includes(url.protocol) || url.hostname !== 'svs.gsfc.nasa.gov') return null;
  url.protocol = 'https:';
  return { url: url.href, values: [data.phase, data.age, data.distance] };
}

function directImage(time, id = editions[time.getUTCFullYear()], frame = numberInYear(time)) {
  if (!id) return null;
  const group = String(Math.floor(id / 100) * 100).padStart(6, '0');
  const item = String(id).padStart(6, '0');
  const n = String(frame).padStart(4, '0');
  const fps = time.getUTCFullYear() < 2013 ? 60 : 30;
  return NASA + '/vis/a000000/a' + group + '/a' + item + '/frames/730x730_1x1_' + fps + 'p/moon.' + n + '.jpg';
}

function testImage(src, signal) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const done = (ok, error) => {
      img.onload = null;
      img.onerror = null;
      signal.removeEventListener('abort', cancel);
      if (ok) resolve();
      else reject(error);
    };
    function cancel() {
      done(false, new DOMException('Image request cancelled.', 'AbortError'));
      img.removeAttribute('src');
    }
    img.onload = () => img.naturalWidth > 0 ? done(true) : done(false, new Error('Empty image.'));
    img.onerror = () => done(false, new Error('NASA could not deliver the image.'));
    signal.addEventListener('abort', cancel, { once: true });
    img.referrerPolicy = 'no-referrer';
    img.src = src;
  });
}

function mirrorURL(year) {
  // The portrait edition retains all 8,760 frames in the 2027 VP9 transcode.
  const suffix = year === 2027 ? '_plain_v_1920p30).webm' : '_plain_2160p30).webm';
  const name = encodeURIComponent('Moon_Phase_and_Libration,_' + year + '_(SVS' +
    editions[year] + '_-_phases_' + year + suffix);
  return 'https://upload.wikimedia.org/wikipedia/commons/transcoded/' +
    mirrorDirectories[year] + '/' + name + '/' + name + '.1080p.vp9.webm';
}

function extractVideo({ url, seconds, duration, type, centerY = 0.5 }, signal) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    if (!video.canPlayType(type)) {
      reject(new Error('This browser cannot read the archive movie.'));
      return;
    }
    const clean = () => {
      signal.removeEventListener('abort', cancel);
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
    };
    function fail(error) { clean(); reject(error); }
    function cancel() { fail(new DOMException('Archive request cancelled.', 'AbortError')); }
    signal.addEventListener('abort', cancel, { once: true });
    video.crossOrigin = 'anonymous';
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.onerror = () => fail(new Error('The archive could not load.'));
    video.onloadedmetadata = () => {
      if (!Number.isFinite(video.duration) || Math.abs(video.duration - duration) > 0.04) {
        fail(new Error('This archive has a different frame schedule.'));
        return;
      }
      video.currentTime = seconds;
    };
    video.onseeked = () => {
      try {
        const size = Math.min(video.videoWidth, video.videoHeight);
        if (!size || Math.abs(video.currentTime - seconds) >= 1 / 30) {
          throw new Error('The requested frame could not be decoded.');
        }
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = Math.min(size, 848);
        const context = canvas.getContext('2d', { alpha: false });
        if (!context) throw new Error('This browser cannot display the archive image.');
        context.filter = 'grayscale(1)';
        const left = (video.videoWidth - size) / 2;
        const top = video.videoHeight * centerY - size / 2;
        context.drawImage(video, left, top, size, size, 0, 0, canvas.width, canvas.height);
        const src = canvas.toDataURL('image/webp', 0.89);
        if (!src.startsWith('data:image/')) throw new Error('The archive image is empty.');
        clean();
        resolve(src);
      } catch (error) { fail(error); }
    };
    video.src = url;
  });
}

async function fromNASA(time, signal) {
  let info = null;
  try { info = await within(signal, 3500, inner => readDialAMoon(time, inner)); }
  catch { aborted(signal); }
  const local = bundled(time);
  if (local && !info) return local;
  const candidates = [...new Set([info?.url, directImage(time)].filter(Boolean))];
  for (const src of candidates) {
    try {
      // Image display can succeed when cross-origin JSON or bitmap access fails.
      await within(signal, 4500, inner => testImage(src, inner));
      return nasaFrame(time,src,'hourly',info?.values);
    } catch { aborted(signal); }
  }
  if (local) return local;
  throw new Error('NASA could not deliver this frame.');
}

function localClip(time) {
  const year = time.getUTCFullYear();
  if (year !== 2026 && year !== 2027) return null;
  // Each independently seekable file contains five days, one frame per hour.
  const index = numberInYear(time) - 1;
  const part = String(1 + Math.floor(index / 120)).padStart(2, '0');
  return {
    url: new URL('../assets/moon/clips/' + year + '/' + part + '.mp4', import.meta.url).href,
    seconds: (index % 120 + 0.5) / 30, duration: 4,
    type: 'video/mp4; codecs="avc1.4D401E"',
  };
}

async function fromClip(time, clip, via, signal, timeout) {
  const src = await within(signal, timeout, inner => extractVideo(clip, inner));
  return frameRecord(time, src, 'hourly', numberInYear(time), via);
}

/** Get the NASA frame at the start of the selected UTC hour. A missing frame rejects:
 *  callers retain their labeled phase reference and can retry when the network returns. */
async function loadHourlyFrame(date, { signal } = {}) {
  const time = atHour(date);
  aborted(signal);
  readStored();
  const cached = recent.get(+time);
  if (cached) return cached;
  const year = time.getUTCFullYear();
  if (year < 2011) throw new Error('NASA’s hourly archive begins in 2011.');
  const still = bundled(time);
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (offline && still) return still;
  if (still) {
    const frame = await fromNASA(time, signal);
    aborted(signal);
    return remember(frame);
  }

  const clip = localClip(time);
  try {
    const frame = await within(signal, 9700, inner => {
      const candidates = [];
      if (!offline) candidates.push(fromNASA(time, inner));
      if (clip) candidates.push(fromClip(time, clip, 'bundled', inner, 8500));
      return Promise.any(candidates);
    });
    aborted(signal);
    return remember(frame);
  } catch { aborted(signal); }

  if (offline) throw new Error('Reconnect to load the NASA image for this hour.');
  if (mirrorDirectories[year]) {
    const annual = {
      url: mirrorURL(year), seconds: (numberInYear(time) - 0.5) / 30,
      duration: (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / HOUR / 30,
      type: 'video/webm; codecs="vp9"', centerY: year === 2027 ? 0.525 : 0.5,
    };
    try {
      const frame = await fromClip(time, annual, 'archive', signal, 12000);
      aborted(signal);
      return remember(frame);
    } catch { aborted(signal); }
  }
  throw new Error('The NASA image for this hour is unavailable. Try again or select another time.');
}

function nasaFrame(time, src, kind, values) {
  const media = new URL(src).pathname.match(/\/a(\d+)\/frames\/.*?\.(\d+)\.\w+$/);
  const frame = frameRecord(time,src,kind,media ? Number(media[2]) : numberInYear(atHour(time)),'nasa',values);
  if (media) frame.sourceUrl = NASA + '/' + Number(media[1]) + '/';
  return frame;
}

// Verified NASA eclipse editions run at six source frames per minute. The
// anchor is an actual API record; some movies start before the interactive window.
const eclipseEditions = [
  ['2022-11-08','07:20','14:59','10:59',1315,5033],
  ['2025-03-14','03:50','10:09','06:59',1555,5472],
  ['2026-03-03','08:06','15:39','11:34',1249,5605],
].map(([day,first,last,anchor,number,id]) => {
  const utc = hhmm => Date.parse(day+'T'+hhmm+':00Z');
  return { first:utc(first),end:utc(last),anchor:utc(anchor),number,id };
});
const eclipseCache = new Map();
function eclipseEdition(time) { return eclipseEditions.find(item => +time >= item.first && +time < item.end); }

export function imageTimeKey(date, illumination) {
  // Near opposition, the API may have a minute-resolution eclipse edition.
  // This is a request heuristic. A timestamp and edition identify an actual frame.
  const minute = date.getUTCFullYear() >= 2011 && (eclipseEdition(date) || illumination >= 99.96);
  return (minute ? 'm' : 'h') + Math.floor(+date / (minute ? 60000 : HOUR));
}

async function eclipseFrame(time, signal) {
  if (eclipseCache.has(+time)) return eclipseCache.get(+time);
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('Offline');
  let info;
  try { info = await within(signal,2300,inner => readDialAMoon(time,inner)); }
  catch { aborted(signal); }
  const series = eclipseEdition(time);
  let src = info?.url;
  if (src && nasaFrame(time,src,'minute').sourceUrl === NASA + '/' + editions[time.getUTCFullYear()] + '/') src = null;
  if (!src && series) {
    const n = series.number + 6 * Math.round((+time-series.anchor)/60000);
    src = directImage(time,series.id,n);
  }
  if (!src) throw new Error('No minute frame');
  await within(signal,3300,inner => testImage(src,inner));
  const frame = nasaFrame(time,src,'minute',info?.values);
  if (eclipseCache.size >= 8) eclipseCache.delete(eclipseCache.keys().next().value);
  eclipseCache.set(+time,frame);
  return frame;
}

/** Promote an hourly rendering to the matching eclipse minute when NASA provides it. */
export async function loadMoonFrame(date, { signal, minute = false, onHourly } = {}) {
  if (!minute) return loadHourlyFrame(date,{ signal });
  const hourly = loadHourlyFrame(date,{ signal });
  let promoted = false;
  hourly.then(frame => { if (!signal?.aborted && !promoted) onHourly?.(frame); },() => {});
  try {
    const frame = await eclipseFrame(new Date(Math.floor(+date/60000)*60000),signal);
    promoted = true; return frame;
  } catch { aborted(signal); return hourly; }
}
