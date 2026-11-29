import lookupZone from './vendor/tz-lookup.js';

const STORAGE_KEY = 'lunar-chronos.observer.v1';
const SEARCH_ENDPOINT = 'https://geocoding-api.open-meteo.com/v1/search';
const RESULT_LIMIT = 8;
const supportedSources = new Set(['device', 'city', 'coordinates', 'reference']);

export const GREENWICH = Object.freeze({
  name: 'Greenwich', region: 'England', country: 'United Kingdom',
  lat: 51.4779, lon: -0.0015, timeZone: 'Europe/London',
  source: 'reference', accuracy: null, elevation: null,
});

function problem(code, message) {
  return Object.assign(new Error(message), { code });
}

function cleanLabel(value) {
  if (typeof value !== 'string') return '';
  return value.normalize('NFC').replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '').replace(/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/\s*[\u2013\u2014]\s*|\s+-\s+/g, ', ').trim().slice(0, 140);
}

function decimal(value, label, maximum) {
  let number = value;
  if (typeof value === 'string') {
    const text = value.trim().replace(/^\u2212/, '-');
    number = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) ? Number(text) : NaN;
  }
  if (!Number.isFinite(number) || Math.abs(number) > maximum) {
    throw problem('coordinates', `Enter a ${label} from −${maximum} to ${maximum} in decimal degrees.`);
  }
  return number;
}

function validZone(zone) {
  if (typeof zone !== 'string' || !zone.trim() || zone.length > 100) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch { return false; }
}

function geographicZone(lat, lon) {
  // The boundary index and the browser's IANA database can have different release dates.
  const candidate = lookupZone(lat, lon);
  if (validZone(candidate)) return candidate;
  // A new IANA zone can be missing from an older browser. UTC remains unambiguous.
  return 'UTC';
}

/** An optional IANA time zone overrides the local boundary lookup near borders. */
export function locationFromCoordinates(latitude, longitude, timeZone) {
  const lat = decimal(latitude, 'latitude', 90);
  const lon = decimal(longitude, 'longitude', 180);
  const requested = typeof timeZone === 'string' ? timeZone.trim() : timeZone;
  if (requested != null && requested !== '' && !validZone(requested)) {
    throw problem('time-zone', 'Enter a recognized time zone such as Asia/Dhaka.');
  }
  return {
    name: 'Custom coordinates', region: '', country: '', lat, lon,
    timeZone: requested || geographicZone(lat, lon),
    source: 'coordinates', accuracy: null, elevation: null,
  };
}

export function formatCoordinates(location, digits = 2) {
  const precision = Number.isInteger(digits) ? Math.min(8, Math.max(0, digits)) : 2;
  const latitude = `${Math.abs(location.lat).toFixed(precision)}° ${location.lat < 0 ? 'S' : 'N'}`;
  const longitude = `${Math.abs(location.lon).toFixed(precision)}° ${location.lon < 0 ? 'W' : 'E'}`;
  return `${latitude}, ${longitude}`;
}

const optionalNumber = value => Number.isFinite(value) ? value : null;

function validateSaved(value) {
  if (!value || !supportedSources.has(value.source) || !cleanLabel(value.name)) return null;
  const lat = decimal(value.lat, 'latitude', 90);
  const lon = decimal(value.lon, 'longitude', 180);
  const accuracy = optionalNumber(value.accuracy);
  return {
    name: cleanLabel(value.name), region: cleanLabel(value.region), country: cleanLabel(value.country),
    lat, lon, timeZone: validZone(value.timeZone) ? value.timeZone : geographicZone(lat, lon),
    source: value.source, elevation: optionalNumber(value.elevation),
    accuracy: accuracy !== null && accuracy >= 0 ? accuracy : null,
    measuredAt: optionalNumber(value.measuredAt),
  };
}

/** Storage is optional, including when cookies or site storage are disabled. */
export function loadLocation() {
  try { return validateSaved(JSON.parse(globalThis.localStorage.getItem(STORAGE_KEY))); }
  catch { return null; }
}

export function saveLocation(location) {
  try {
    const record = validateSaved(location);
    if (!record) return false;
    globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
    return true;
  } catch { return false; }
}

export function clearLocation() {
  try { globalThis.localStorage.removeItem(STORAGE_KEY); } catch { /* Storage is optional. */ }
}

const deviceErrors = {
  1: ['denied', 'Location access is blocked. Allow it in site settings or choose a location.'],
  2: ['unavailable', 'Your device could not get a location. Check location services or choose a location.'],
  3: ['timeout', 'Your device took too long to find a location. Try again or choose a location.'],
};

const aborted = () => new DOMException('Location request canceled.', 'AbortError');

// A precise fix first. A phone indoors can take longer than that to reach GPS,
// so a network position follows, which is accurate enough for the Moon's place.
// Recent positions are accepted: the sky does not change over a short walk.
const attempts = [
  { enableHighAccuracy: true, maximumAge: 120000, timeout: 15000 },
  { enableHighAccuracy: false, maximumAge: 600000, timeout: 10000 },
];

function currentPosition(geo, options, signal) {
  return new Promise((resolve, reject) => {
    function finish(callback, value) {
      signal?.removeEventListener('abort', onAbort);
      callback(value);
    }
    const onAbort = () => finish(reject, aborted());
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      geo.getCurrentPosition(
        fix => finish(resolve, fix),
        error => finish(reject, problem(...(deviceErrors[error.code] || deviceErrors[2]))),
        options,
      );
    } catch (error) {
      finish(reject, problem(...(error.name === 'SecurityError' ? deviceErrors[1] : deviceErrors[2])));
    }
  });
}

function kilometres(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * rad / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lon2 - lon1) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** The closest bundled city within 25 km, found on the device. */
export function nearbyCity(lat, lon) {
  let best = null;
  for (const row of cityRows) {
    const distance = kilometres(lat, lon, row[5], row[6]);
    if (distance <= 25 && (!best || distance < best.distance)) best = { name: row[1], distance };
  }
  return best?.name || null;
}

/** A device fix, named from the bundled city index. No coordinates leave the device. */
export async function requestDeviceLocation({ signal } = {}) {
  if (signal?.aborted) throw aborted();
  if (globalThis.isSecureContext === false) {
    throw problem('insecure', 'Open the app using HTTPS to use device location, or choose a location.');
  }
  const geo = globalThis.navigator?.geolocation;
  if (!geo) throw problem('unsupported', 'This browser has no device location service. Choose a location.');
  const policy = globalThis.document?.permissionsPolicy || globalThis.document?.featurePolicy;
  if (policy?.allowsFeature && !policy.allowsFeature('geolocation')) {
    throw problem('policy', 'This view blocks device location. Open the app in its own tab or choose a location.');
  }
  let position;
  for (const [index, options] of attempts.entries()) {
    try {
      position = await currentPosition(geo, options, signal);
      break;
    } catch (error) {
      // A refusal or cancellation is final. Only a slow or missing fix gets a second try.
      if (error.name === 'AbortError' || error.code === 'denied' || index === attempts.length - 1) throw error;
    }
  }
  const { latitude: lat, longitude: lon, accuracy, altitude } = position?.coords || {};
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    throw problem(...deviceErrors[2]);
  }
  const city = nearbyCity(lat, lon);
  return {
    name: city ? 'Near ' + city : 'Device location', country: '', region: '', lat, lon,
    timeZone: geographicZone(lat, lon),
    source: 'device', accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null,
    elevation: optionalNumber(altitude), measuredAt: optionalNumber(position.timestamp),
  };
}

function normalized(value) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/[’'.]/g, '');
}

let regionNames;
try { regionNames = new Intl.DisplayNames(['en'], { type: 'region' }); } catch { /* Use ISO codes. */ }
const countryName = code => regionNames?.of(code) || code;

const cityAliases = {
  5128581: ['New York', 'NYC'], 5368361: ['LA'], 5391959: ['SF'], 4140963: ['Washington DC', 'Washington D.C.'],
  1185241: ['ঢাকা', 'Dacca'], 1205733: ['চট্টগ্রাম', 'Chittagong'], 1275339: ['Bombay'], 1275004: ['Calcutta'],
  1277333: ['Bangalore'], 1264527: ['Madras'], 1850147: ['東京', 'Tokyo'], 1815286: ['成都'], 1816670: ['北京', 'Peking'],
  1796236: ['上海'], 1835848: ['서울'], 1609350: ['กรุงเทพมหานคร'], 1566083: ['Saigon'], 184745: ['Nairobi'],
  993800: ['Jozi'], 3435910: ['Buenos Aires'], 104515: ['Mecca'], 2867714: ['München'], 2761369: ['Wien'],
  264371: ['Αθήνα', 'Athina'], 2759794: ['Amsterdam'], 2988507: ['巴黎'], 3432043: ['Asunción'],
  3143244: ['Oslo'], 2657896: ['Zurich'], 292223: ['دبي'], 108410: ['الرياض'], 360630: ['القاهرة'],
};

const defaultCities = [2643743, 5128581, 1185241, 1850147, 2147714, 3448439];
let offlineIndex;
function getOfflineIndex() {
  if (offlineIndex) return offlineIndex;
  offlineIndex = cityRows.map(row => {
    const [id, name, region, regionCode, countryCode] = row;
    const aliases = [name, ...(cityAliases[id] || [])].map(normalized);
    const country = countryName(countryCode);
    const areas = [region, countryCode, country];
    if (countryCode === 'US') areas.push(regionCode, 'USA', 'United States of America');
    if (countryCode === 'GB') areas.push('UK', 'Britain', 'Great Britain');
    return { row, aliases, areas: areas.map(normalized), country };
  });
  return offlineIndex;
}

function localCity(entry) {
  const [id, name, region, , , lat, lon, timeZone, elevation] = entry.row;
  return { id, name, region, country: entry.country, lat, lon, timeZone, source: 'city', accuracy: null, elevation };
}

/** A local set of capitals, large cities, and selected smaller observing locations. */
export function offlineCities(query = '') {
  const [city, area] = normalized(String(query || '')).split(',').map(s => s.trim());
  const index = getOfflineIndex();
  if (!city) {
    return defaultCities.map(id => index.find(entry => entry.row[0] === id)).filter(Boolean).map(localCity);
  }
  if (city.length < 2) return [];
  const buckets = [[], []];
  for (const entry of index) {
    if (area && !entry.areas.some(value => value.startsWith(area))) continue;
    if (entry.aliases.includes(city)) buckets[0].push(entry);
    else if (entry.aliases.some(name => name.startsWith(city))) buckets[1].push(entry);
  }
  return buckets.flat().slice(0, RESULT_LIMIT).map(localCity);
}

function remoteCity(result) {
  if (!result || !cleanLabel(result.name)) return null;
  const { latitude: lat, longitude: lon } = result;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return {
    id: result.id, name: cleanLabel(result.name), region: cleanLabel(result.admin1),
    country: cleanLabel(result.country || result.country_code), lat, lon,
    timeZone: validZone(result.timezone) ? result.timezone : geographicZone(lat, lon),
    source: 'city', accuracy: null, elevation: optionalNumber(result.elevation),
  };
}

function cityFailure(fallback) {
  if (fallback.length) return fallback;
  throw problem('search-unavailable', 'City search is unavailable. Try again or enter coordinates.');
}

/** Only a city name is sent to Open-Meteo. Each request can be canceled as the user types. */
export async function searchCities(query, { signal } = {}) {
  if (signal?.aborted) throw aborted();
  const name = String(query || '').trim().slice(0, 120);
  const fallback = offlineCities(name);
  if (name.length < 2) return fallback;
  if (globalThis.navigator?.onLine === false) return cityFailure(fallback);
  const url = new URL(SEARCH_ENDPOINT);
  url.search = new URLSearchParams({ name, count: String(RESULT_LIMIT), language: 'en', format: 'json' });
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timeout = setTimeout(cancel, 5000);
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const response = await fetch(url, { signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) return cityFailure(fallback);
    const data = await response.json();
    if (!data || data.error || (data.results !== undefined && !Array.isArray(data.results))) return cityFailure(fallback);
    const results = (data.results || []).map(remoteCity).filter(Boolean);
    const ids = new Set(results.map(city => city.id));
    return [...results, ...fallback.filter(city => !ids.has(city.id))].slice(0, RESULT_LIMIT);
  } catch (error) {
    if (signal?.aborted) throw aborted();
    return cityFailure(fallback);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', cancel);
  }
}

// GeoNames gazetteer, CC BY 4.0, https://www.geonames.org/ and https://creativecommons.org/licenses/by/4.0/.
// Adapted from cities15000 and admin1CodesASCII. Rows are ordered by population for local search.
// Fields: GeoNames ID, name, admin1, admin1 code, country code, latitude, longitude, IANA zone, elevation in metres.
const cityRows = [
  [1796236, "Shanghai", "Shanghai", "23", "CN", 31.22222, 121.45806, "Asia/Shanghai", 12],
  [1814906, "Chongqing", "Chongqing", "33", "CN", 29.56026, 106.55771, "Asia/Shanghai", 289],
  [1815286, "Chengdu", "Sichuan", "32", "CN", 30.66667, 104.06667, "Asia/Shanghai", 499],
  [1816670, "Beijing", "Beijing", "22", "CN", 39.9075, 116.39723, "Asia/Shanghai", 49],
  [1809858, "Guangzhou", "Guangdong", "30", "CN", 23.11667, 113.25, "Asia/Shanghai", 15],
  [1795565, "Shenzhen", "Guangdong", "30", "CN", 22.54554, 114.0683, "Asia/Shanghai", 4],
  [2314302, "Kinshasa", "Kinshasa", "06", "CD", -4.32758, 15.31357, "Africa/Kinshasa", 281],
  [745044, "Istanbul", "Istanbul", "34", "TR", 41.01384, 28.94966, "Europe/Istanbul", 39],
  [2332459, "Lagos", "Lagos", "05", "NG", 6.45407, 3.39467, "Africa/Lagos", 11],
  [1566083, "Ho Chi Minh City", "Ho Chi Minh City (HCMC)", "79", "VN", 10.82302, 106.62965, "Asia/Ho_Chi_Minh", 7],
  [1792947, "Tianjin", "Tianjin", "28", "CN", 39.14222, 117.17667, "Asia/Shanghai", 11],
  [1791247, "Wuhan", "Hubei", "12", "CN", 30.58333, 114.26667, "Asia/Shanghai", 20],
  [1172451, "Lahore", "Punjab", "04", "PK", 31.558, 74.35071, "Asia/Karachi", 216],
  [1790630, "Xi’an", "Shaanxi", "26", "CN", 34.25833, 108.92861, "Asia/Shanghai", 416],
  [1275339, "Mumbai", "Maharashtra", "16", "IN", 19.07283, 72.88261, "Asia/Kolkata", 8],
  [3448439, "São Paulo", "São Paulo", "27", "BR", -23.5475, -46.63611, "America/Sao_Paulo", 769],
  [3530597, "Mexico City", "Mexico City", "09", "MX", 19.42847, -99.12766, "America/Mexico_City", 2240],
  [1808926, "Hangzhou", "Zhejiang", "02", "CN", 30.29365, 120.16142, "Asia/Shanghai", 12],
  [1174872, "Karachi", "Sindh", "05", "PK", 24.8608, 67.0104, "Asia/Karachi", 8],
  [1273294, "Delhi", "Delhi", "07", "IN", 28.65195, 77.23149, "Asia/Kolkata", 227],
  [524901, "Moscow", "Moscow", "48", "RU", 55.75204, 37.61781, "Europe/Moscow", 155],
  [1185241, "Dhaka", "Dhaka Division", "81", "BD", 23.7104, 90.40744, "Asia/Dhaka", 23],
  [1835848, "Seoul", "Seoul", "11", "KR", 37.566, 126.9784, "Asia/Seoul", 38],
  [2037013, "Harbin", "Heilongjiang", "08", "CN", 45.75, 126.65, "Asia/Shanghai", 140],
  [1850147, "Tokyo", "Tokyo", "40", "JP", 35.6895, 139.69171, "Asia/Tokyo", 44],
  [1812545, "Dongguan", "Guangdong", "30", "CN", 23.01797, 113.74866, "Asia/Shanghai", 1],
  [360630, "Cairo", "Cairo", "11", "EG", 30.06263, 31.24967, "Africa/Cairo", 23],
  [1808722, "Hefei", "Anhui", "01", "CN", 31.86389, 117.28083, "Asia/Shanghai", 24],
  [993800, "Johannesburg", "Gauteng", "06", "ZA", -26.20227, 28.04363, "Africa/Johannesburg", 1767],
  [1791681, "Weifang", "Shandong", "25", "CN", 36.71, 119.10194, "Asia/Shanghai", 30],
  [1799962, "Nanjing", "Jiangsu", "04", "CN", 32.06167, 118.77778, "Asia/Shanghai", 22],
  [2034937, "Shenyang", "Liaoning", "19", "CN", 41.79222, 123.43278, "Asia/Shanghai", 53],
  [1811103, "Foshan", "Guangdong", "30", "CN", 23.02677, 113.13148, "Asia/Shanghai", 5],
  [2643743, "London", "England", "ENG", "GB", 51.50853, -0.12574, "Europe/London", 25],
  [5128581, "New York City", "New York", "NY", "US", 40.71427, -74.00597, "America/New_York", 10],
  [1642911, "Jakarta", "Jakarta", "04", "ID", -6.21462, 106.84513, "Asia/Jakarta", 16],
  [1277333, "Bengaluru", "Karnataka", "19", "IN", 12.97194, 77.59369, "Asia/Kolkata", 920],
  [1805753, "Jinan", "Shandong", "25", "CN", 36.66833, 116.99722, "Asia/Shanghai", 32],
  [1581130, "Hanoi", "Hanoi", "01", "VN", 21.0245, 105.84117, "Asia/Bangkok", 10],
  [1668341, "Taipei", "Taiwan", "04", "TW", 25.05306, 121.52639, "Asia/Taipei", 5],
  [3936456, "Lima", "Lima Province", "LMA", "PE", -12.04318, -77.02824, "America/Lima", 152],
  [3688689, "Bogotá", "Bogota D.C.", "34", "CO", 4.60971, -74.08175, "America/Bogota", 2582],
  [1814087, "Dalian", "Liaoning", "19", "CN", 38.91222, 121.60222, "Asia/Shanghai", 33],
  [1819729, "Hong Kong", "", "", "HK", 22.27832, 114.17469, "Asia/Hong_Kong", 60],
  [98182, "Baghdad", "Baghdad", "07", "IQ", 33.34058, 44.40088, "Asia/Baghdad", 41],
  [1790842, "Wuzhong", "Ningxia", "21", "CN", 37.9867, 106.201, "Asia/Shanghai", 1133],
  [1797929, "Qingdao", "Shandong", "25", "CN", 36.06488, 120.38042, "Asia/Shanghai", 16],
  [112931, "Tehran", "Tehran", "26", "IR", 35.69439, 51.42151, "Asia/Tehran", 1178],
  [1787093, "Yantai", "Shandong", "25", "CN", 37.47649, 121.44081, "Asia/Shanghai", 22],
  [1269843, "Hyderabad", "Telangana", "40", "IN", 17.38405, 78.45636, "Asia/Kolkata", 515],
  [3451190, "Rio de Janeiro", "Rio de Janeiro", "21", "BR", -22.90642, -43.18223, "America/Sao_Paulo", 12],
  [1886760, "Suzhou", "Jiangsu", "04", "CN", 31.30408, 120.59538, "Asia/Shanghai", 10],
  [1784658, "Zhengzhou", "Henan", "09", "CN", 34.75778, 113.64861, "Asia/Shanghai", 104],
  [1279233, "Ahmedabad", "Gujarat", "09", "IN", 23.02579, 72.58727, "Asia/Kolkata", 56],
  [2293538, "Abidjan", "Abidjan Autonomous District", "93", "CI", 5.35444, -4.00167, "Africa/Abidjan", 50],
  [1799869, "Nanning", "Guangxi", "16", "CN", 22.81667, 108.31667, "Asia/Shanghai", 91],
  [1804651, "Kunming", "Yunnan", "29", "CN", 25.03889, 102.71833, "Asia/Shanghai", 1895],
  [1795270, "Shijiazhuang", "Hebei", "10", "CN", 38.04139, 114.47861, "Asia/Shanghai", 77],
  [2038180, "Changchun", "Jilin", "05", "CN", 43.88, 125.32278, "Asia/Shanghai", 206],
  [1798524, "Pudong", "Shanghai", "23", "CN", 31.23995, 121.50094, "Asia/Shanghai", 9],
  [2147714, "Sydney", "New South Wales", "02", "AU", -33.86785, 151.20732, "Australia/Sydney", 58],
  [1880252, "Singapore", "", "", "SG", 1.28967, 103.85007, "Asia/Singapore", 23],
  [2158177, "Melbourne", "Victoria", "07", "AU", -37.814, 144.96332, "Australia/Melbourne", 25],
  [160263, "Dar es Salaam", "Dar es Salaam Region", "23", "TZ", -6.82349, 39.26951, "Africa/Dar_es_Salaam", 24],
  [498817, "Saint Petersburg", "St. Petersburg", "66", "RU", 59.93863, 30.31413, "Europe/Moscow", 11],
  [1793511, "Taiyuan", "Shanxi", "24", "CN", 37.86944, 112.56028, "Asia/Shanghai", 795],
  [361058, "Alexandria", "Alexandria", "06", "EG", 31.20176, 29.91582, "Africa/Cairo", 9],
  [1609350, "Bangkok", "Bangkok", "40", "TH", 13.75398, 100.50144, "Asia/Bangkok", 12],
  [2335204, "Kano", "Kano State", "29", "NG", 12.00012, 8.51672, "Africa/Lagos", 484],
  [3871336, "Santiago", "Santiago Metropolitan", "12", "CL", -33.45694, -70.64827, "America/Santiago", 556],
  [3369157, "Cape Town", "Western Cape", "11", "ZA", -33.92584, 18.42322, "Africa/Johannesburg", 25],
  [1168197, "Peshawar", "Khyber Pakhtunkhwa", "03", "PK", 34.008, 71.57849, "Asia/Karachi", 340],
  [1785286, "Zibo", "Shandong", "25", "CN", 36.79056, 118.06333, "Asia/Shanghai", 51],
  [105343, "Jeddah", "Mecca Region", "14", "SA", 21.49012, 39.18624, "Asia/Riyadh", 7],
  [1264527, "Chennai", "Tamil Nadu", "25", "IN", 13.08784, 80.27847, "Asia/Kolkata", 14],
  [1275004, "Kolkata", "West Bengal", "28", "IN", 22.56263, 88.36304, "Asia/Kolkata", 11],
  [1790645, "Xiamen", "Fujian", "07", "CN", 24.47979, 118.08187, "Asia/Shanghai", 12],
  [1255364, "Surat", "Gujarat", "09", "IN", 21.19594, 72.83023, "Asia/Kolkata", 20],
  [1787227, "Yangzhou", "Jiangsu", "04", "CN", 32.39722, 119.43583, "Asia/Shanghai", 14],
  [1797873, "Huai'an", "Jiangsu", "04", "CN", 33.58861, 119.01917, "Asia/Shanghai", 14],
  [1809461, "Guiyang", "Guizhou", "18", "CN", 26.58333, 106.71667, "Asia/Shanghai", 1087],
  [1298824, "Yangon", "Yangon", "17", "MM", 16.80528, 96.15611, "Asia/Yangon", 30],
  [13308620, "Bao'an", "Guangdong", "30", "CN", 22.55213, 113.88288, "Asia/Shanghai", null],
  [1138958, "Kabul", "Kabul", "13", "AF", 34.52813, 69.17233, "Asia/Kabul", 1798],
  [184745, "Nairobi", "Nairobi County", "05", "KE", -1.28333, 36.81667, "Africa/Nairobi", 1684],
  [1790923, "Wuxi", "Jiangsu", "04", "CN", 31.56887, 120.28857, "Asia/Shanghai", 10],
  [360995, "Giza", "Giza", "08", "EG", 30.00944, 31.20861, "Africa/Cairo", 19],
  [1804430, "Lanzhou", "Gansu", "15", "CN", 36.05701, 103.83987, "Asia/Shanghai", 1521],
  [2460596, "Bamako", "Bamako", "01", "ML", 12.60915, -7.97522, "Africa/Bamako", 374],
  [108410, "Riyadh", "Riyadh Region", "10", "SA", 24.68773, 46.72185, "Asia/Riyadh", 612],
  [1810821, "Fuzhou", "Fujian", "07", "CN", 26.06139, 119.30611, "Asia/Shanghai", 14],
  [1529102, "Ürümqi", "Xinjiang", "13", "CN", 43.80096, 87.60046, "Asia/Shanghai", 862],
  [12908892, "New Taipei City", "Taipei", "03", "TW", 25.06199, 121.45703, "Asia/Taipei", 4],
  [1205733, "Chattogram", "Chittagong", "84", "BD", 22.3384, 91.83168, "Asia/Dhaka", 15],
  [344979, "Addis Ababa", "Addis Ababa", "44", "ET", 9.02497, 38.74689, "Africa/Addis_Ababa", 2405],
  [1785453, "Zaozhuang", "Shandong", "25", "CN", 34.86472, 117.55417, "Asia/Shanghai", 79],
  [6986104, "Zhongshan", "Guangdong", "30", "CN", 22.52306, 113.37912, "Asia/Shanghai", 9],
  [1795940, "Shantou", "Guangdong", "30", "CN", 23.35489, 116.67876, "Asia/Shanghai", 3],
  [5368361, "Los Angeles", "California", "CA", "US", 34.05223, -118.24368, "America/Los_Angeles", 89],
  [1179400, "Faisalabad", "Punjab", "04", "PK", 31.41554, 73.08969, "Asia/Karachi", 186],
  [292223, "Dubai", "Dubai", "03", "AE", 25.07725, 55.30927, "Asia/Dubai", 24],
  [1848354, "Yokohama", "Kanagawa", "19", "JP", 35.43333, 139.65, "Asia/Tokyo", 21],
  [1799397, "Ningbo", "Zhejiang", "02", "CN", 29.87819, 121.54945, "Asia/Shanghai", 15],
  [2553604, "Casablanca", "Casablanca-Settat", "06", "MA", 33.58831, -7.61138, "Africa/Casablanca", 27],
  [2339354, "Ibadan", "Oyo State", "32", "NG", 7.37756, 3.90591, "Africa/Lagos", 181],
  [1798425, "Puyang", "Zhejiang", "02", "CN", 29.45679, 119.88872, "Asia/Shanghai", 76],
  [323786, "Ankara", "Ankara", "68", "TR", 39.91987, 32.85427, "Europe/Istanbul", 850],
  [1794903, "Shiyan", "Hubei", "12", "CN", 32.6475, 110.77806, "Asia/Shanghai", 247],
  [2036892, "Hohhot", "Inner Mongolia", "20", "CN", 40.81056, 111.65222, "Asia/Shanghai", 1051],
  [2950159, "Berlin", "State of Berlin", "16", "DE", 52.52437, 13.41053, "Europe/Berlin", 74],
  [1793346, "Tangshan", "Hebei", "10", "CN", 39.64381, 118.18319, "Asia/Shanghai", 7],
  [1166993, "Rawalpindi", "Punjab", "04", "PK", 33.59733, 73.0479, "Asia/Karachi", 501],
  [13512505, "Lüliang", "Shanxi", "24", "CN", 37.5192, 111.14436, "Asia/Shanghai", 959],
  [1007311, "Durban", "KwaZulu-Natal", "02", "ZA", -29.8579, 31.0292, "Africa/Johannesburg", 21],
  [2038632, "Anshan", "Liaoning", "19", "CN", 41.12361, 122.99, "Asia/Shanghai", 55],
  [1815456, "Changzhou", "Jiangsu", "04", "CN", 31.77359, 119.95401, "Asia/Shanghai", 9],
  [1838524, "Busan", "Busan", "10", "KR", 35.10168, 129.03004, "Asia/Seoul", 15],
  [3117735, "Madrid", "Madrid", "29", "ES", 40.4165, -3.70256, "Europe/Madrid", 665],
  [1871859, "Pyongyang", "Pyongyang", "12", "KP", 39.03385, 125.75432, "Asia/Pyongyang", 43],
  [1259229, "Pune", "Maharashtra", "16", "IN", 18.51957, 73.85535, "Asia/Kolkata", 554],
  [2037799, "Datong", "Shanxi", "24", "CN", 40.09361, 113.29139, "Asia/Shanghai", 1054],
  [750269, "Bursa", "Bursa Province", "16", "TR", 40.19559, 29.06013, "Europe/Istanbul", 155],
  [1815577, "Changsha", "Hunan", "11", "CN", 28.19874, 112.97087, "Asia/Shanghai", 67],
  [1692192, "Quezon City", "National Capital Region", "NCR", "PH", 14.6488, 121.0509, "Asia/Manila", 49],
  [1269515, "Jaipur", "Rajasthan", "24", "IN", 26.91962, 75.78781, "Asia/Kolkata", 435],
  [1807681, "Huainan", "Anhui", "01", "CN", 32.62639, 116.99694, "Asia/Shanghai", 47],
  [1625822, "Surabaya", "East Java", "08", "ID", -7.24917, 112.75083, "Asia/Jakarta", 8],
  [1843564, "Incheon", "Incheon", "12", "KR", 37.45646, 126.70515, "Asia/Seoul", 43],
  [1809078, "Haikou", "Hainan", "31", "CN", 20.03421, 110.34651, "Asia/Shanghai", 9],
  [3646738, "Caracas", "Distrito Federal", "25", "VE", 10.48801, -66.87919, "America/Caracas", 887],
  [703448, "Kyiv", "Kyiv City", "12", "UA", 50.45466, 30.5238, "Europe/Kyiv", 187],
  [311046, "İzmir", "İzmir Province", "35", "TR", 38.41273, 27.13838, "Europe/Istanbul", 122],
  [1806776, "Huizhou", "Guangdong", "30", "CN", 23.11147, 114.41523, "Asia/Shanghai", 25],
  [3435910, "Buenos Aires", "Buenos Aires F.D.", "07", "AR", -34.61315, -58.37723, "America/Argentina/Buenos_Aires", 31],
  [1786657, "Yinchuan", "Ningxia", "21", "CN", 38.46806, 106.27306, "Asia/Shanghai", 1117],
  [1668399, "Taichung", "Taiwan", "04", "TW", 24.1469, 120.6839, "Asia/Taipei", 91],
  [1267995, "Kanpur", "Uttar Pradesh", "36", "IN", 26.46523, 80.34975, "Asia/Kolkata", 137],
  [6167865, "Toronto", "Ontario", "08", "CA", 43.65333, -79.38389, "America/Toronto", 92],
  [3652462, "Quito", "Pichincha", "18", "EC", -0.22985, -78.52495, "America/Guayaquil", 2854],
  [2174003, "Brisbane", "Queensland", "04", "AU", -27.46794, 153.02809, "Australia/Brisbane", 27],
  [2240449, "Luanda", "Luanda", "20", "AO", -8.83682, 13.23432, "Africa/Luanda", 73],
  [2038432, "Baotou", "Inner Mongolia", "20", "CN", 40.6516, 109.84389, "Asia/Shanghai", 1064],
  [1853909, "Osaka", "Osaka", "32", "JP", 34.69379, 135.50107, "Asia/Tokyo", 4],
  [1803318, "Linyi", "Shandong", "25", "CN", 35.06306, 118.34278, "Asia/Shanghai", 69],
  [1816971, "Baoding", "Hebei", "10", "CN", 38.87288, 115.46246, "Asia/Shanghai", 15],
  [1673820, "Kaohsiung", "Takao", "02", "TW", 22.61626, 120.31333, "Asia/Taipei", 9],
  [5110302, "Brooklyn", "New York", "NY", "US", 40.6501, -73.94958, "America/New_York", 15],
  [3657509, "Guayaquil", "Guayas", "10", "EC", -2.19616, -79.88621, "America/Guayaquil", 14],
  [3470127, "Belo Horizonte", "Minas Gerais", "15", "BR", -19.92083, -43.93778, "America/Sao_Paulo", 888],
  [1800480, "Minhang", "Shanghai", "23", "CN", 31.10881, 121.37471, "Asia/Shanghai", 12],
  [11995100, "Bazhong", "Sichuan", "32", "CN", 31.8694, 106.74432, "Asia/Shanghai", 393],
  [3450554, "Salvador", "Bahia", "05", "BR", -12.97563, -38.49096, "America/Bahia", 4],
  [2352778, "Abuja", "FCT", "11", "NG", 9.05785, 7.49508, "Africa/Lagos", 476],
  [1200109, "Gazipur", "Dhaka Division", "81", "BD", 23.99844, 90.42234, "Asia/Dhaka", 12],
  [4887398, "Chicago", "Illinois", "IL", "US", 41.85003, -87.65005, "America/Chicago", 179],
  [1791388, "Wenzhou", "Zhejiang", "02", "CN", 27.99942, 120.66682, "Asia/Shanghai", 10],
  [1649378, "Bekasi", "West Java", "30", "ID", -6.2349, 106.9896, "Asia/Jakarta", 18],
  [2253354, "Dakar", "Dakar", "01", "SN", 14.6937, -17.44406, "Africa/Dakar", 12],
  [1581298, "Haiphong", "Hai Phong", "31", "VN", 20.86481, 106.68345, "Asia/Bangkok", 12],
  [1785725, "Yunfu", "Guangdong", "30", "CN", 22.92787, 112.03809, "Asia/Shanghai", 67],
  [53654, "Mogadishu", "Banaadir", "02", "SO", 2.03711, 45.34375, "Africa/Mogadishu", 12],
  [2298890, "Kumasi", "Ashanti", "02", "GH", 6.68848, -1.62443, "Africa/Accra", 270],
  [1650357, "Bandung", "West Java", "30", "ID", -6.92222, 107.60694, "Asia/Jakarta", 714],
  [1177662, "Gujranwala", "Punjab", "04", "PK", 32.15567, 74.18705, "Asia/Karachi", 230],
  [1214520, "Medan", "North Sumatra", "26", "ID", 3.58333, 98.66667, "Asia/Jakarta", 26],
  [1264733, "Lucknow", "Uttar Pradesh", "36", "IN", 26.83928, 80.92313, "Asia/Kolkata", 126],
  [1788852, "Xining", "Qinghai", "06", "CN", 36.62554, 101.75739, "Asia/Shanghai", 2275],
  [2357048, "Ouagadougou", "Centre", "03", "BF", 12.36566, -1.53388, "Africa/Ouagadougou", 299],
  [1262180, "Nagpur", "Maharashtra", "16", "IN", 21.14631, 79.08491, "Asia/Kolkata", 319],
  [3399415, "Fortaleza", "Ceará", "06", "BR", -3.71722, -38.54306, "America/Fortaleza", 18],
  [3687925, "Cali", "Valle del Cauca Department", "29", "CO", 3.43054, -76.5199, "America/Bogota", 758],
  [2063523, "Perth", "Western Australia", "08", "AU", -31.95224, 115.8614, "Australia/Perth", 34],
  [1835329, "Daegu", "Daegu", "15", "KR", 35.87102, 128.60121, "Asia/Seoul", 40],
  [2507480, "Algiers", "Algiers", "01", "DZ", 36.73225, 3.08746, "Africa/Algiers", 113],
  [1800163, "Nanchang", "Jiangxi", "03", "CN", 28.68396, 115.85306, "Asia/Shanghai", 20],
  [587084, "Baku", "Baki", "09", "AZ", 40.37767, 49.89201, "Asia/Baku", -23],
  [1856057, "Nagoya", "Aichi", "01", "JP", 35.18147, 136.90641, "Asia/Tokyo", 23],
  [3169070, "Rome", "Lazio", "07", "IT", 41.89193, 12.51133, "Europe/Rome", 20],
  [5133273, "Queens", "New York", "NY", "US", 40.68149, -73.83652, "America/New_York", 12],
  [4699066, "Houston", "Texas", "TX", "US", 29.76328, -95.36327, "America/Chicago", 12],
  [124665, "Mashhad", "Razavi Khorasan", "42", "IR", 36.29807, 59.60567, "Asia/Tehran", 980],
  [1795855, "Shaoxing", "Zhejiang", "02", "CN", 30.00237, 120.57864, "Asia/Shanghai", 21],
  [1799722, "Nantong", "Jiangsu", "04", "CN", 32.03028, 120.87472, "Asia/Shanghai", 6],
  [1816917, "Baoshan", "Shanghai", "23", "CN", 31.40845, 121.48956, "Asia/Shanghai", 5],
  [314830, "Gaziantep", "Gaziantep", "83", "TR", 37.05944, 37.3825, "Europe/Istanbul", 842],
  [922704, "Lubumbashi", "Haut-Katanga", "14", "CD", -11.66089, 27.47938, "Africa/Lubumbashi", 1260],
  [3663517, "Manaus", "Amazonas", "04", "BR", -3.10194, -60.025, "America/Manaus", 20],
  [909137, "Lusaka", "Lusaka Province", "09", "ZM", -15.40669, 28.28713, "Africa/Lusaka", 1277],
  [3469058, "Brasília", "Federal District", "07", "BR", -15.77972, -47.92972, "America/Sao_Paulo", 1136],
  [1790437, "Zhuhai", "Guangdong", "30", "CN", 22.27694, 113.56778, "Asia/Shanghai", 35],
  [3492908, "Santo Domingo", "Nacional", "34", "DO", 18.47186, -69.89232, "America/Santo_Domingo", 24],
  [2365267, "Lomé", "Maritime", "24", "TG", 6.12874, 1.22154, "Africa/Lome", 13],
  [1169825, "Multan", "Punjab", "04", "PK", 30.19679, 71.47824, "Asia/Karachi", 126],
  [3553478, "Havana", "Havana", "02", "CU", 23.13302, -82.38304, "America/Havana", 41],
  [1645524, "Depok", "West Java", "30", "ID", -6.4, 106.81861, "Asia/Jakarta", 92],
  [8347664, "Ordos", "Inner Mongolia", "20", "CN", 39.6086, 109.78157, "Asia/Shanghai", 2149],
  [2988507, "Paris", "Île-de-France", "11", "FR", 48.85341, 2.3488, "Europe/Paris", 42],
  [1273865, "Coimbatore", "Tamil Nadu", "25", "IN", 11.00555, 76.96612, "Asia/Kolkata", 411],
  [12359313, "Qingyang", "Gansu", "15", "CN", 35.70976, 107.64455, "Asia/Shanghai", 1427],
  [2324774, "Port Harcourt", "Rivers State", "50", "NG", 4.77742, 7.0134, "Africa/Lagos", 16],
  [964137, "Pretoria", "Gauteng", "06", "ZA", -25.74486, 28.18783, "Africa/Johannesburg", 1332],
  [3860259, "Córdoba", "Cordoba", "05", "AR", -31.40648, -64.18853, "America/Argentina/Cordoba", 378],
  [209228, "Mbuji-Mayi", "East Kasai", "04", "CD", -6.13603, 23.58979, "Africa/Lubumbashi", 621],
  [170063, "Aleppo", "Aleppo", "09", "SY", 36.20124, 37.16117, "Asia/Damascus", 401],
  [1785623, "Kunshan", "Jiangsu", "04", "CN", 31.37762, 120.95431, "Asia/Shanghai", 10],
  [1783621, "Zunyi", "Guizhou", "18", "CN", 27.68667, 106.90722, "Asia/Shanghai", 867],
  [3911925, "La Paz", "La Paz Department", "04", "BO", -16.5, -68.15, "America/La_Paz", 3782],
  [10859300, "Lianyungang", "Jiangsu", "04", "CN", 34.59845, 119.21556, "Asia/Shanghai", 1],
  [3674962, "Medellín", "Antioquia", "02", "CO", 6.245, -75.57151, "America/Bogota", 1405],
  [1802940, "Puning", "Guangdong", "30", "CN", 23.31072, 116.16869, "Asia/Shanghai", 12],
  [1269743, "Indore", "Madhya Pradesh", "35", "IN", 22.71792, 75.8333, "Asia/Kolkata", 550],
  [2260535, "Brazzaville", "Brazzaville", "12", "CG", -4.26613, 15.28318, "Africa/Brazzaville", 284],
  [1512569, "Tashkent", "Tashkent", "13", "UZ", 41.26465, 69.21627, "Asia/Tashkent", 424],
  [1810638, "Ganzhou", "Jiangxi", "03", "CN", 25.84664, 114.9326, "Asia/Shanghai", 117],
  [1526384, "Almaty", "Almaty", "02", "KZ", 43.25249, 76.9115, "Asia/Almaty", 783],
  [379252, "Khartoum", "Khartoum", "29", "SD", 15.55177, 32.53241, "Africa/Khartoum", 381],
  [2911298, "Hamburg", "Hamburg", "04", "DE", 53.55073, 9.99302, "Europe/Berlin", 9],
  [2128295, "Sapporo", "Hokkaido", "12", "JP", 43.06667, 141.35, "Asia/Tokyo", 26],
  [1794035, "Songjiang", "Shanghai", "23", "CN", 31.03443, 121.22326, "Asia/Shanghai", 3],
  [2306104, "Accra", "Greater Accra", "01", "GH", 5.55602, -0.1969, "Africa/Accra", 33],
  [3464975, "Curitiba", "Paraná", "18", "BR", -25.42778, -49.27306, "America/Sao_Paulo", 924],
  [71137, "Sanaa", "Amanat Alasimah", "26", "YE", 15.35452, 44.20646, "Asia/Aden", 2253],
  [2422465, "Conakry", "Conakry", "04", "GN", 9.53795, -13.67729, "Africa/Conakry", 13],
  [1625084, "Tangerang", "Banten", "33", "ID", -6.17806, 106.63, "Asia/Jakarta", 18],
  [3981609, "Tijuana", "Baja California", "02", "MX", 32.5027, -117.00371, "America/Tijuana", 97],
  [1176734, "Hyderabad", "Sindh", "05", "PK", 25.39689, 68.37718, "Asia/Karachi", 14],
  [276781, "Beirut", "Beirut", "04", "LB", 33.89332, 35.50157, "Asia/Beirut", 40],
  [1797121, "Jieyang", "Guangdong", "30", "CN", 23.5418, 116.36581, "Asia/Shanghai", 7],
  [2036502, "Jilin", "Jilin", "05", "CN", 43.84652, 126.5608, "Asia/Shanghai", 188],
  [1806508, "Jiading", "Shanghai", "23", "CN", 31.38575, 121.24465, "Asia/Shanghai", 9],
  [683506, "Bucharest", "Bucharest", "10", "RO", 44.43225, 26.10626, "Europe/Bucharest", 83],
  [2422488, "Camayenne", "Conakry", "04", "GN", 9.535, -13.68778, "Africa/Conakry", 6],
  [195272, "Kakamega", "Kakamega County", "20", "KE", 0.28422, 34.75229, "Africa/Nairobi", 1563],
  [1796134, "Shangqiu", "Henan", "09", "CN", 34.4143, 115.65613, "Asia/Shanghai", 52],
  [1800146, "Nanchong", "Sichuan", "32", "CN", 30.79508, 106.08473, "Asia/Shanghai", 287],
  [1668355, "Tainan", "Taiwan", "04", "TW", 22.99259, 120.20507, "Asia/Taipei", 16],
  [2335727, "Kaduna", "Kaduna State", "23", "NG", 10.52641, 7.43879, "Africa/Lagos", 626],
  [365137, "Omdurman", "Khartoum", "29", "SD", 15.64453, 32.47773, "Africa/Khartoum", 391],
  [1715348, "Davao", "Davao Region", "11", "PH", 7.07306, 125.61278, "Asia/Manila", 13],
  [1254661, "Thāne", "Maharashtra", "16", "IN", 19.19704, 72.96355, "Asia/Kolkata", 23],
  [3526683, "Iztapalapa", "Mexico City", "09", "MX", 19.35529, -99.06224, "America/Mexico_City", 2238],
  [316541, "Diyarbakır", "Diyarbakır Province", "21", "TR", 37.91363, 40.21721, "Europe/Istanbul", 674],
  [3904906, "Santa Cruz de la Sierra", "Santa Cruz Department", "08", "BO", -17.78629, -63.18117, "America/La_Paz", 433],
  [1253573, "Vadodara", "Gujarat", "09", "IN", 22.29941, 73.20812, "Asia/Kolkata", 46],
  [325363, "Adana", "Adana", "81", "TR", 36.98615, 35.32531, "Europe/Istanbul", 30],
  [1799629, "Nanyang", "Henan", "09", "CN", 33.00524, 112.54659, "Asia/Shanghai", 126],
  [292968, "Abu Dhabi", "Abu Dhabi", "01", "AE", 24.45118, 54.39696, "Asia/Dubai", 6],
  [1633070, "Palembang", "South Sumatra", "32", "ID", -2.91673, 104.7458, "Asia/Jakarta", 5],
  [292672, "Sharjah", "Sharjah", "06", "AE", 25.3342, 55.41221, "Asia/Dubai", 15],
  [1275841, "Bhopal", "Madhya Pradesh", "35", "IN", 23.25469, 77.40289, "Asia/Kolkata", 523],
  [1806299, "Jiangmen", "Guangdong", "30", "CN", 22.58333, 113.08333, "Asia/Shanghai", 11],
  [2347283, "Benin City", "Edo State", "37", "NG", 6.33815, 5.62575, "Africa/Lagos", 88],
  [1815251, "Jiangyin", "Jiangsu", "04", "CN", 31.91102, 120.26302, "Asia/Shanghai", 7],
  [1810845, "Fuyang", "Anhui", "01", "CN", 32.9, 115.81667, "Asia/Shanghai", 31],
  [6077243, "Montréal", "Quebec", "10", "CA", 45.50884, -73.58781, "America/Toronto", 216],
  [11838258, "Bayan Nur", "Inner Mongolia", "20", "CN", 40.74143, 107.38599, "Asia/Shanghai", 1050],
  [1793036, "Chengtangcun", "Shandong", "25", "CN", 35.08357, 117.19071, "Asia/Shanghai", 83],
  [3633009, "Maracaibo", "Zulia", "23", "VE", 10.64232, -71.61089, "America/Caracas", null],
  [1815395, "Chaozhou", "Guangdong", "30", "CN", 23.65396, 116.62262, "Asia/Shanghai", 23],
  [625144, "Minsk", "Minsk City", "04", "BY", 53.90019, 27.56653, "Europe/Minsk", 222],
  [3054643, "Budapest", "Budapest", "05", "HU", 47.49835, 19.04045, "Europe/Budapest", 104],
  [1797945, "Qingyuan", "Guangdong", "30", "CN", 23.7, 113.03333, "Asia/Shanghai", 11],
  [1793724, "Tai’an", "Shandong", "25", "CN", 36.18528, 117.12, "Asia/Shanghai", 143],
  [1258393, "Rasapūdipalem", "Andhra Pradesh", "02", "IN", 17.73308, 83.31622, "Asia/Kolkata", 45],
  [7626690, "Pimpri-Chinchwad", "Maharashtra", "16", "IN", 18.61867, 73.80375, "Asia/Kolkata", 568],
  [1720151, "Caloocan", "National Capital Region", "NCR", "PH", 14.64953, 120.96788, "Asia/Manila", 6],
  [756135, "Warsaw", "Mazovia", "78", "PL", 52.22977, 21.01178, "Europe/Warsaw", 113],
  [953781, "Soweto", "Gauteng", "06", "ZA", -26.26781, 27.85849, "Africa/Johannesburg", 1632],
  [1627896, "Semarang", "Central Java", "07", "ID", -6.99306, 110.42083, "Asia/Jakarta", 18],
  [3521081, "Puebla", "Puebla", "21", "MX", 19.04778, -98.20723, "America/Mexico_City", 2166],
  [2761369, "Vienna", "Vienna", "09", "AT", 48.20849, 16.37208, "Europe/Vienna", 171],
  [3128760, "Barcelona", "Catalonia", "56", "ES", 41.38879, 2.15899, "Europe/Madrid", 15],
  [1260086, "Patna", "Bihar", "34", "IN", 25.59408, 85.13563, "Asia/Kolkata", 53],
  [99072, "Mosul", "Nineveh", "15", "IQ", 36.335, 43.11889, "Asia/Baghdad", 228],
  [12165956, "Kallakurichi", "Tamil Nadu", "25", "IN", 11.73379, 78.95925, "Asia/Kolkata", 124],
  [232422, "Kampala", "Central Region", "C", "UG", 0.31628, 32.58219, "Africa/Kampala", 1223],
  [7283386, "Changshu", "Jiangsu", "04", "CN", 31.64615, 120.74221, "Asia/Shanghai", 9],
  [2538475, "Rabat", "Rabat-Salé-Kénitra", "04", "MA", 34.01325, -6.83255, "Africa/Casablanca", 46],
  [3390760, "Recife", "Pernambuco", "30", "BR", -8.05389, -34.88111, "America/Recife", 8],
  [5308655, "Phoenix", "Arizona", "AZ", "US", 33.44838, -112.07404, "America/Phoenix", 331],
  [1793743, "Suzhou", "Anhui", "01", "CN", 33.63611, 116.97889, "Asia/Shanghai", 34],
  [3529612, "Ecatepec de Morelos", "México", "15", "MX", 19.60006, -99.04855, "America/Mexico_City", 2242],
  [1802206, "Lu’an", "Anhui", "01", "CN", 31.73561, 116.51688, "Asia/Shanghai", 81],
  [3625549, "Valencia", "Carabobo", "07", "VE", 10.16153, -68.00044, "America/Caracas", 547],
  [1264728, "Ludhiana", "Punjab", "23", "IN", 30.91204, 75.85379, "Asia/Kolkata", 256],
  [1787746, "Yancheng", "Jiangsu", "04", "CN", 33.3575, 120.1573, "Asia/Shanghai", 3],
  [1496747, "Novosibirsk", "Novosibirsk Oblast", "53", "RU", 55.02259, 82.93175, "Asia/Novosibirsk", 113],
  [95446, "Erbil", "Erbil", "11", "IQ", 36.19117, 44.00943, "Asia/Baghdad", 429],
  [1863967, "Fukuoka", "Fukuoka", "07", "JP", 33.6, 130.41667, "Asia/Tokyo", 3],
  [1793505, "Taizhou", "Jiangsu", "04", "CN", 32.49069, 119.90812, "Asia/Shanghai", 10],
  [2037860, "Daqing", "Heilongjiang", "08", "CN", 46.58333, 125.0, "Asia/Shanghai", 146],
  [212730, "Kisangani", "Tshopo", "30", "CD", 0.51528, 25.19099, "Africa/Lubumbashi", 400],
  [1701668, "Manila", "National Capital Region", "NCR", "PH", 14.6042, 120.9822, "Asia/Manila", 13],
  [1791236, "Wuhu", "Anhui", "01", "CN", 31.35259, 118.42947, "Asia/Shanghai", 9],
  [3991164, "Santiago de Querétaro", "Querétaro", "22", "MX", 20.58806, -100.38806, "America/Mexico_City", 1826],
  [1813325, "Dazhou", "Sichuan", "32", "CN", 31.2106, 107.46308, "Asia/Shanghai", 292],
  [3998655, "León de los Aldama", "Guanajuato", "11", "MX", 21.12183, -101.68253, "America/Mexico_City", 1803],
  [104515, "Makkah", "Mecca Region", "14", "SA", 21.42664, 39.82563, "Asia/Riyadh", 333],
  [4560349, "Philadelphia", "Pennsylvania", "PA", "US", 39.95238, -75.16362, "America/New_York", 12],
  [1821306, "Phnom Penh", "Phnom Penh", "22", "KH", 11.56245, 104.91601, "Asia/Phnom_Penh", 20],
  [1809498, "Guilin", "Guangxi", "16", "CN", 25.28022, 110.29639, "Asia/Shanghai", 141],
  [170654, "Damascus", "Damascus Governorate", "13", "SY", 33.5102, 36.29128, "Asia/Damascus", 701],
  [1167528, "Quetta", "Balochistan", "02", "PK", 30.18414, 67.00141, "Asia/Karachi", 1683],
  [1784853, "Zhaoqing", "Guangdong", "30", "CN", 23.04893, 112.46091, "Asia/Shanghai", 16],
  [2326016, "Onitsha", "Anambra", "25", "NG", 6.14978, 6.78569, "Africa/Lagos", 57],
  [1800627, "Mianyang", "Sichuan", "32", "CN", 31.46784, 104.68168, "Asia/Shanghai", 471],
  [2193733, "Auckland", "Auckland", "E7", "NZ", -36.84853, 174.76349, "Pacific/Auckland", 43],
  [418863, "Isfahan", "Isfahan", "28", "IR", 32.65246, 51.67462, "Asia/Tehran", 1578],
  [12358576, "Wanzhou", "Chongqing", "33", "CN", 30.76451, 108.39586, "Asia/Shanghai", 205],
  [1526273, "Astana", "Astana", "05", "KZ", 51.1801, 71.44598, "Asia/Almaty", 358],
  [890299, "Harare", "Harare", "10", "ZW", -17.82772, 31.05337, "Africa/Harare", 1494],
  [2274895, "Monrovia", "Montserrado County", "14", "LR", 6.30054, -10.7969, "Africa/Monrovia", 32],
  [1798449, "Putian", "Fujian", "07", "CN", 25.43944, 119.01028, "Asia/Shanghai", 23],
  [1859642, "Kawasaki", "Kanagawa", "19", "JP", 35.52056, 139.71722, "Asia/Tokyo", 1],
  [3462377, "Goiânia", "Goiás", "29", "BR", -16.67861, -49.25389, "America/Sao_Paulo", 766],
  [4726206, "San Antonio", "Texas", "TX", "US", 29.42412, -98.49363, "America/Chicago", 198],
  [1859171, "Kobe", "Hyōgo", "13", "JP", 34.6913, 135.183, "Asia/Tokyo", 35],
  [2036427, "Jinzhou", "Liaoning", "19", "CN", 41.10778, 121.14167, "Asia/Shanghai", 26],
  [2673730, "Stockholm", "Stockholm", "26", "SE", 59.32938, 18.06871, "Europe/Stockholm", 17],
  [4013708, "Ciudad Juárez", "Chihuahua", "06", "MX", 31.72024, -106.46084, "America/Ciudad_Juarez", 1124],
  [1586203, "Cần Thơ", "Can Tho City", "92", "VN", 10.03711, 105.78825, "Asia/Ho_Chi_Minh", 3],
  [2867714, "Munich", "Bavaria", "02", "DE", 48.13743, 11.57549, "Europe/Berlin", 524],
  [1336135, "Khulna", "Khulna Division", "82", "BD", 22.80979, 89.56439, "Asia/Dhaka", 8],
  [3452925, "Porto Alegre", "Rio Grande do Sul", "23", "BR", -30.03283, -51.23019, "America/Sao_Paulo", 46],
  [3439389, "Asunción", "Asuncion", "22", "PY", -25.28646, -57.647, "America/Asuncion", 113],
  [2078025, "Adelaide", "South Australia", "05", "AU", -34.92866, 138.59863, "Australia/Adelaide", 59],
  [1857910, "Kyoto", "Kyoto", "22", "JP", 35.02107, 135.75385, "Asia/Tokyo", 50],
  [1735161, "Kuala Lumpur", "Kuala Lumpur", "14", "MY", 3.1412, 101.68653, "Asia/Kuala_Lumpur", 56],
  [1283240, "Kathmandu", "Bagmati Province", "3", "NP", 27.70169, 85.3206, "Asia/Kathmandu", 1317],
  [5391811, "San Diego", "California", "CA", "US", 32.71571, -117.16472, "America/Los_Angeles", 20],
  [4005539, "Guadalajara", "Jalisco", "14", "MX", 20.67738, -103.34749, "America/Mexico_City", 1546],
  [3173435, "Milan", "Lombardy", "09", "IT", 45.46427, 9.18951, "Europe/Rome", 122],
  [2427123, "N'Djamena", "N’Djaména", "21", "TD", 12.10672, 15.0444, "Africa/Ndjamena", 299],
  [1070940, "Antananarivo", "Analamanga", "11", "MG", -18.91368, 47.53613, "Indian/Antananarivo", 1274],
  [4684888, "Dallas", "Texas", "TX", "US", 32.78306, -96.80667, "America/Chicago", 128],
  [2440485, "Niamey", "Niamey", "08", "NE", 13.51366, 2.1098, "Africa/Niamey", 206],
  [5913490, "Calgary", "Alberta", "01", "CA", 51.05011, -114.08529, "America/Edmonton", 1048],
  [2210247, "Tripoli", "Tripoli", "77", "LY", 32.88743, 13.18733, "Africa/Tripoli", 15],
  [2220957, "Yaoundé", "Centre", "11", "CM", 3.86667, 11.51667, "Africa/Douala", 726],
  [250441, "Amman", "Amman", "16", "JO", 31.95522, 35.94503, "Asia/Amman", 757],
  [792680, "Belgrade", "Central Serbia", "SE", "RS", 44.80401, 20.46513, "Europe/Belgrade", 120],
  [3441575, "Montevideo", "Montevideo Department", "10", "UY", -34.90328, -56.18816, "America/Montevideo", 34],
  [1040652, "Maputo", "Maputo City", "11", "MZ", -25.96553, 32.58322, "Africa/Maputo", 70],
  [3718426, "Port-au-Prince", "Ouest", "11", "HT", 18.54349, -72.33881, "America/Port-au-Prince", 27],
  [3523349, "Mérida", "Yucatán", "31", "MX", 20.967, -89.62318, "America/Merida", 10],
  [1862415, "Hiroshima", "Hiroshima", "11", "JP", 34.4, 132.45, "Asia/Tokyo", 16],
  [2377450, "Nouakchott", "", "", "MR", 18.08581, -15.9785, "Africa/Nouakchott", 10],
  [3067696, "Prague", "Prague", "52", "CZ", 50.08804, 14.42076, "Europe/Prague", 202],
  [2655603, "Birmingham", "England", "ENG", "GB", 52.48142, -1.89983, "Europe/London", 149],
  [2618425, "Copenhagen", "Capital Region", "17", "DK", 55.67594, 12.56553, "Europe/Copenhagen", 14],
  [727011, "Sofia", "Sofia-Capital", "42", "BG", 42.69751, 23.32415, "Europe/Sofia", 562],
  [616052, "Yerevan", "Yerevan", "11", "AM", 40.17765, 44.5126, "Asia/Yerevan", 1002],
  [3995465, "Monterrey", "Nuevo León", "19", "MX", 25.68435, -100.31721, "America/Monterrey", 560],
  [202061, "Kigali", "Kigali", "12", "RW", -1.94995, 30.05885, "Africa/Kigali", 1542],
  [927967, "Lilongwe", "Central Region", "C", "MW", -13.96692, 33.78725, "Africa/Blantyre", 1056],
  [3143244, "Oslo", "Oslo", "12", "NO", 59.91273, 10.74609, "Europe/Oslo", 26],
  [611717, "Tbilisi", "Tbilisi", "51", "GE", 41.69143, 44.83412, "Asia/Tbilisi", 433],
  [1185188, "Rangpur", "Rangpur Division", "87", "BD", 25.74664, 89.25166, "Asia/Dhaka", 36],
  [162183, "Ashgabat", "Ashgabat", "S", "TM", 37.95, 58.38333, "Asia/Ashgabat", 219],
  [2964574, "Dublin", "Leinster", "L", "IE", 53.33306, -6.24889, "Europe/Dublin", 17],
  [2800866, "Brussels", "Brussels Capital", "BRU", "BE", 50.85045, 4.34878, "Europe/Brussels", 28],
  [6094817, "Ottawa", "Ontario", "08", "CA", 45.41117, -75.69812, "America/Toronto", 71],
  [5946768, "Edmonton", "Alberta", "01", "CA", 53.55014, -113.46871, "America/Edmonton", 668],
  [5392171, "San Jose", "California", "CA", "US", 37.33939, -121.89496, "America/Los_Angeles", 26],
  [3598132, "Guatemala City", "Guatemala", "07", "GT", 14.64072, -90.51327, "America/Guatemala", 1508],
  [4671654, "Austin", "Texas", "TX", "US", 30.26715, -97.74306, "America/Chicago", 149],
  [3617763, "Managua", "Managua Department", "10", "NI", 12.13282, -86.2504, "America/Managua", 108],
  [3489854, "Kingston", "Kingston", "17", "JM", 17.99702, -76.79358, "America/Jamaica", 65],
  [6611854, "Nay Pyi Taw", "Nay Pyi Taw", "18", "MM", 19.745, 96.12972, "Asia/Yangon", 122],
  [4509177, "Columbus", "Ohio", "OH", "US", 39.96118, -82.99879, "America/New_York", 235],
  [4460243, "Charlotte", "North Carolina", "NC", "US", 35.22709, -80.84313, "America/New_York", 229],
  [3172394, "Naples", "Campania", "04", "IT", 40.85216, 14.26811, "Europe/Rome", 17],
  [1528675, "Bishkek", "Bishkek", "01", "KG", 42.87, 74.59, "Asia/Bishkek", 767],
  [4259418, "Indianapolis", "Indiana", "IN", "US", 39.76838, -86.15804, "America/Indiana/Indianapolis", 218],
  [2995469, "Marseille", "Provence-Alpes-Côte d'Azur", "93", "FR", 43.29695, 5.38107, "Europe/Paris", 28],
  [2747891, "Rotterdam", "South Holland", "11", "NL", 51.9225, 4.47917, "Europe/Amsterdam", 9],
  [3600949, "Tegucigalpa", "Francisco Morazán Department", "08", "HN", 14.0818, -87.20681, "America/Tegucigalpa", 944],
  [2399697, "Libreville", "Estuaire", "01", "GA", 0.39241, 9.45356, "Africa/Libreville", 8],
  [2028462, "Ulan Bator", "Ulaanbaatar", "20", "MN", 47.90771, 106.88324, "Asia/Ulaanbaatar", 1284],
  [1651944, "Vientiane", "Vientiane Prefecture", "24", "LA", 17.96667, 102.6, "Asia/Vientiane", 174],
  [5391959, "San Francisco", "California", "CA", "US", 37.77493, -122.41942, "America/Los_Angeles", 16],
  [2509954, "Valencia", "Valencia", "60", "ES", 39.47391, -0.37966, "Europe/Madrid", 15],
  [2389853, "Bangui", "Bangui", "18", "CF", 4.36122, 18.55496, "Africa/Bangui", 351],
  [2409306, "Freetown", "Western Area", "04", "SL", 8.48714, -13.2356, "Africa/Freetown", 38],
  [287286, "Muscat", "Muscat", "06", "OM", 23.58413, 58.40778, "Asia/Muscat", 14],
  [5809844, "Seattle", "Washington", "WA", "US", 47.60621, -122.33207, "America/Los_Angeles", 56],
  [160196, "Dodoma", "Dodoma", "03", "TZ", -6.17221, 35.73947, "Africa/Dar_es_Salaam", 1125],
  [1185128, "Rajshahi", "Rajshahi Division", "83", "BD", 24.374, 88.60114, "Asia/Dhaka", 23],
  [6183235, "Winnipeg", "Manitoba", "03", "CA", 49.8844, -97.14704, "America/Winnipeg", 245],
  [456172, "Riga", "Riga", "25", "LV", 56.946, 24.10589, "Europe/Riga", 6],
  [2759794, "Amsterdam", "North Holland", "07", "NL", 52.37403, 4.88969, "Europe/Amsterdam", 13],
  [5419384, "Denver", "Colorado", "CO", "US", 39.73915, -104.9847, "America/Denver", 1609],
  [3191281, "Sarajevo", "Federation of B&H", "01", "BA", 43.84864, 18.35644, "Europe/Sarajevo", 509],
  [2464470, "Tunis", "Tunis Governorate", "36", "TN", 36.81897, 10.16579, "Africa/Tunis", 23],
  [4140963, "Washington", "District of Columbia", "DC", "US", 38.89511, -77.03637, "America/New_York", 7],
  [4644585, "Nashville", "Tennessee", "TN", "US", 36.16589, -86.78444, "America/Chicago", 170],
  [2510911, "Sevilla", "Andalusia", "51", "ES", 37.38283, -5.97317, "Europe/Madrid", 16],
  [4544349, "Oklahoma City", "Oklahoma", "OK", "US", 35.46756, -97.51643, "America/Chicago", 366],
  [1221874, "Dushanbe", "Dushanbe", "04", "TJ", 38.53575, 68.77905, "Asia/Dushanbe", 767],
  [1645528, "Denpasar", "Bali", "02", "ID", -8.65, 115.21667, "Asia/Makassar", 33],
  [264371, "Athens", "Attica", "ESYE31", "GR", 37.98376, 23.72784, "Europe/Athens", 70],
  [3186886, "Zagreb", "Zagreb", "21", "HR", 45.81444, 15.97798, "Europe/Zagreb", 135],
  [6173331, "Vancouver", "British Columbia", "02", "CA", 49.24966, -123.11934, "America/Vancouver", 70],
  [658225, "Helsinki", "Uusimaa", "01", "FI", 60.16952, 24.93545, "Europe/Helsinki", 26],
  [4930956, "Boston", "Massachusetts", "MA", "US", 42.35843, -71.05977, "America/New_York", 14],
  [5746545, "Portland", "Oregon", "OR", "US", 45.52345, -122.67621, "America/Los_Angeles", 12],
  [2925533, "Frankfurt am Main", "Hesse", "05", "DE", 50.11552, 8.68417, "Europe/Berlin", 113],
  [1821274, "Macau", "", "02", "MO", 22.20056, 113.54611, "Asia/Macau", 28],
  [1248991, "Colombo", "Western Province", "36", "LK", 6.93548, 79.84868, "Asia/Colombo", 7],
  [5506956, "Las Vegas", "Nevada", "NV", "US", 36.17497, -115.13722, "America/Los_Angeles", 610],
  [618426, "Chisinau", "Chișinău Municipality", "57", "MD", 47.00902, 28.85938, "Europe/Chisinau", 24],
  [1185186, "Comilla", "Chittagong", "84", "BD", 23.46186, 91.18503, "Asia/Dhaka", 17],
  [223817, "Djibouti", "Djibouti", "07", "DJ", 11.58901, 43.14503, "Africa/Djibouti", 6],
  [2648579, "Glasgow", "Scotland", "SCT", "GB", 55.86515, -4.25763, "Europe/London", 40],
  [2711537, "Gothenburg", "Västra Götaland", "28", "SE", 57.70716, 11.96679, "Europe/Stockholm", 10],
  [1176615, "Islamabad", "Islamabad", "08", "PK", 33.72148, 73.04329, "Asia/Karachi", 579],
  [1282898, "Pokhara", "Gandaki Pradesh", "4", "NP", 28.26689, 83.96851, "Asia/Kathmandu", 1008],
  [2643123, "Manchester", "England", "ENG", "GB", 53.48095, -2.23743, "Europe/London", 51],
  [343300, "Asmara", "Maekel", "05", "ER", 15.33805, 38.93184, "Africa/Asmara", 2334],
  [786714, "Pristina", "Pristina", "10097360", "XK", 42.67272, 21.16688, "Europe/Belgrade", 597],
  [593116, "Vilnius", "Vilnius", "65", "LT", 54.68916, 25.2798, "Europe/Vilnius", 98],
  [2644688, "Leeds", "England", "ENG", "GB", 53.79648, -1.54785, "Europe/London", 50],
  [3583361, "San Salvador", "San Salvador Department", "10", "SV", 13.68935, -89.18718, "America/El_Salvador", 653],
  [5389489, "Sacramento", "California", "CA", "US", 38.58157, -121.4944, "America/Los_Angeles", 9],
  [2996944, "Lyon", "Auvergne-Rhône-Alpes", "84", "FR", 45.74906, 4.84789, "Europe/Paris", 173],
  [2267057, "Lisbon", "Lisbon", "14", "PT", 38.72509, -9.1498, "Europe/Lisbon", 68],
  [2650225, "Edinburgh", "Scotland", "SCT", "GB", 55.95206, -3.19648, "Europe/London", 66],
  [2972315, "Toulouse", "Occitanie", "76", "FR", 43.60426, 1.44367, "Europe/Paris", 150],
  [4180439, "Atlanta", "Georgia", "GA", "US", 33.749, -84.38798, "America/New_York", 320],
  [2644210, "Liverpool", "England", "ENG", "GB", 53.41058, -2.97794, "Europe/London", 30],
  [4164138, "Miami", "Florida", "FL", "US", 25.77427, -80.19366, "America/New_York", 2],
  [4487042, "Raleigh", "North Carolina", "NC", "US", 35.7721, -78.63861, "America/New_York", 96],
  [4393217, "Kansas City", "Missouri", "MO", "US", 39.09973, -94.57857, "America/Chicago", 274],
  [785842, "Skopje", "Grad Skopje", "F6", "MK", 41.99646, 21.43141, "Europe/Skopje", 247],
  [6324729, "Halifax", "Nova Scotia", "07", "CA", 44.64269, -63.57688, "America/Halifax", 60],
  [373303, "Juba", "Central Equatoria", "01", "SS", 4.85165, 31.58247, "Africa/Juba", 518],
  [2374775, "Bissau", "Bissau", "11", "GW", 11.86357, -15.59767, "Africa/Bissau", 13],
  [3060972, "Bratislava", "Bratislava Region", "02", "SK", 48.14816, 17.10674, "Europe/Bratislava", 157],
  [2192362, "Christchurch", "Canterbury", "E9", "NZ", -43.53333, 172.63333, "Pacific/Auckland", 14],
  [3183875, "Tirana", "Tirana", "50", "AL", 41.32744, 19.81866, "Europe/Tirane", 113],
  [4568127, "San Juan", "San Juan", "127", "PR", 18.46633, -66.10572, "America/Puerto_Rico", 7],
  [2657896, "Zürich", "Zurich", "ZH", "CH", 47.36667, 8.55, "Europe/Zurich", 429],
  [4174757, "Tampa", "Florida", "FL", "US", 27.94752, -82.45843, "America/New_York", 1],
  [5037649, "Minneapolis", "Minnesota", "MN", "US", 44.97997, -93.26384, "America/Chicago", 253],
  [3703443, "Panama City", "Panamá", "08", "PA", 8.9936, -79.51973, "America/Panama", 17],
  [3899539, "Antofagasta", "Antofagasta", "03", "CL", -23.65094, -70.39752, "America/Santiago", 276],
  [588409, "Tallinn", "Harjumaa", "01", "EE", 59.43696, 24.75353, "Europe/Tallinn", 12],
  [3352136, "Windhoek", "Khomas Region", "21", "NA", -22.55941, 17.08323, "Africa/Windhoek", 1700],
  [2179537, "Wellington", "Wellington Region", "G2", "NZ", -41.28664, 174.77557, "Pacific/Auckland", 31],
  [2653822, "Cardiff", "Wales", "WLS", "GB", 51.48, -3.18, "Europe/London", 17],
  [2172517, "Canberra", "Australian Capital Territory", "01", "AU", -35.28346, 149.12807, "Australia/Sydney", 571],
  [3176959, "Florence", "Tuscany", "16", "IT", 43.77925, 11.24626, "Europe/Rome", 50],
  [4335045, "New Orleans", "Louisiana", "LA", "US", 29.95465, -90.07507, "America/Chicago", 0],
  [932505, "Maseru", "Maseru District", "14", "LS", -29.31667, 27.48333, "Africa/Maseru", 1552],
  [5856195, "Honolulu", "Hawaii", "HI", "US", 21.30694, -157.85833, "Pacific/Honolulu", 5],
  [2655984, "Belfast", "Northern Ireland", "NIR", "GB", 54.59682, -5.92541, "Europe/London", 7],
  [290030, "Doha", "Baladiyat ad Dawhah", "01", "QA", 25.28545, 51.53096, "Asia/Qatar", 11],
  [3621849, "San José", "San José", "08", "CR", 9.93388, -84.08489, "America/Costa_Rica", 1133],
  [4167147, "Orlando", "Florida", "FL", "US", 28.53834, -81.37924, "America/New_York", 30],
  [1261481, "New Delhi", "Delhi", "07", "IN", 28.62137, 77.2148, "Asia/Kolkata", 211],
  [734077, "Thessaloníki", "Central Macedonia", "ESYE12", "GR", 40.64072, 22.93493, "Europe/Athens", null],
  [5206379, "Pittsburgh", "Pennsylvania", "PA", "US", 40.44062, -79.99589, "America/New_York", 233],
  [5045360, "Saint Paul", "Minnesota", "MN", "US", 44.94441, -93.09327, "America/Chicago", 242],
  [5072006, "Lincoln", "Nebraska", "NE", "US", 40.8, -96.66696, "America/Chicago", 367],
  [3161732, "Bergen", "Vestland", "46", "NO", 60.39299, 5.32415, "Europe/Oslo", 20],
  [5879400, "Anchorage", "Alaska", "AK", "US", 61.21806, -149.90028, "America/Anchorage", 31],
  [2088122, "Port Moresby", "National Capital", "20", "PG", -9.47723, 147.15089, "Pacific/Port_Moresby", 25],
  [5261457, "Madison", "Wisconsin", "WI", "US", 43.07305, -89.40123, "America/Chicago", 267],
  [2279755, "Yamoussoukro", "Lacs District", "81", "CI", 6.82055, -5.27674, "Africa/Abidjan", 214],
  [3196359, "Ljubljana", "Ljubljana", "61", "SI", 46.05108, 14.50513, "Europe/Ljubljana", 295],
  [3031582, "Bordeaux", "New Aquitaine", "75", "FR", 44.84124, -0.58046, "Europe/Paris", 20],
  [2392087, "Porto-Novo", "Ouémé", "16", "BJ", 6.49646, 2.60359, "Africa/Porto-Novo", 20],
  [2163355, "Hobart", "Tasmania", "06", "AU", -42.87936, 147.32941, "Australia/Hobart", 19],
  [1336134, "Cox’s Bāzār", "Chittagong", "84", "BD", 21.43973, 92.00955, "Asia/Dhaka", 2],
  [933773, "Gaborone", "Gaborone", "14", "BW", -24.65451, 25.90859, "Africa/Gaborone", 1011],
  [2998324, "Lille", "Hauts-de-France", "32", "FR", 50.63391, 3.05512, "Europe/Paris", 20],
  [1185099, "Sylhet", "Sylhet Division", "86", "BD", 24.89904, 91.87198, "Asia/Dhaka", 26],
  [3193044, "Podgorica", "Podgorica", "16", "ME", 42.44124, 19.26309, "Europe/Podgorica", 49],
  [5586437, "Boise", "Idaho", "ID", "US", 43.6135, -116.20345, "America/Boise", 823],
  [3378644, "Georgetown", "Demerara-Mahaica", "12", "GY", 6.80448, -58.15527, "America/Guyana", 3],
  [3571824, "Nassau", "New Providence", "23", "BS", 25.05823, -77.34306, "America/Nassau", 5],
  [4315588, "Baton Rouge", "Louisiana", "LA", "US", 30.44332, -91.18747, "America/Chicago", 14],
  [4781708, "Richmond", "Virginia", "VA", "US", 37.55376, -77.46026, "America/New_York", 64],
  [3903987, "Sucre", "Chuquisaca Department", "01", "BO", -19.03332, -65.26274, "America/La_Paz", 2798],
  [3383330, "Paramaribo", "Paramaribo District", "16", "SR", 5.86638, -55.16682, "America/Paramaribo", 5],
  [5780993, "Salt Lake City", "Utah", "UT", "US", 40.76078, -111.89105, "America/Denver", 1299],
  [4853828, "Des Moines", "Iowa", "IA", "US", 41.60054, -93.60911, "America/Chicago", 266],
  [4119403, "Little Rock", "Arkansas", "AR", "US", 34.74648, -92.28959, "America/Chicago", 102],
  [1336137, "Barishal", "Barisal Division", "85", "BD", 22.70497, 90.37013, "Asia/Dhaka", 10],
  [2660646, "Geneva", "Geneva", "GE", "CH", 46.20222, 6.14569, "Europe/Zurich", 400],
  [4174715, "Tallahassee", "Florida", "FL", "US", 30.43826, -84.28073, "America/New_York", 62],
  [146268, "Nicosia", "Nicosia", "04", "CY", 35.17284, 33.35397, "Asia/Nicosia", 155],
  [4076784, "Montgomery", "Alabama", "AL", "US", 32.36681, -86.29997, "America/Chicago", 73],
  [5224151, "Providence", "Rhode Island", "RI", "US", 41.82399, -71.41283, "America/New_York", 2],
  [4341513, "Shreveport", "Louisiana", "LA", "US", 32.52515, -93.75018, "America/Chicago", 44],
  [5750162, "Salem", "Oregon", "OR", "US", 44.9429, -123.0351, "America/Los_Angeles", 49],
  [2640729, "Oxford", "England", "ENG", "GB", 51.75222, -1.25596, "Europe/London", 72],
  [934154, "Port Louis", "Port Louis", "18", "MU", -20.16194, 57.49889, "Indian/Mauritius", 3],
  [935264, "Saint-Denis", "Reunion", "RE", "RE", -20.88231, 55.4504, "Indian/Reunion", 44],
  [3884373, "La Serena", "Coquimbo Region", "07", "CL", -29.90591, -71.25014, "America/Santiago", 30],
  [4431410, "Jackson", "Mississippi", "MS", "US", 32.29876, -90.18481, "America/Chicago", 85],
  [4273837, "Kansas City", "Kansas", "KS", "US", 39.11417, -94.62746, "America/Chicago", 266],
  [1645457, "Dili", "Dili Municipality", "DI", "TL", -8.55861, 125.57361, "Asia/Dili", 3],
  [290340, "Manama", "Manama", "16", "BH", 26.22787, 50.58565, "Asia/Bahrain", 12],
  [2653941, "Cambridge", "England", "ENG", "GB", 52.2, 0.11667, "Europe/London", 12],
  [4575352, "Columbia", "South Carolina", "SC", "US", 34.00071, -81.03481, "America/New_York", 89],
  [2073124, "Darwin", "Northern Territory", "03", "AU", -12.46113, 130.84185, "Australia/Darwin", 31],
  [3374333, "Praia", "Praia", "14", "CV", 14.93152, -23.51254, "Atlantic/Cape_Verde", 0],
  [4180386, "Athens", "Georgia", "GA", "US", 33.96095, -83.37794, "America/New_York", 228],
  [1153671, "Chiang Mai", "Chiang Mai", "02", "TH", 18.79038, 98.98468, "Asia/Bangkok", 313],
  [4280539, "Topeka", "Kansas", "KS", "US", 39.04833, -95.67804, "America/Chicago", 288],
  [3513090, "Willemstad", "", "", "CW", 12.12246, -68.88641, "America/Curacao", 1],
  [2661552, "Bern", "Bern", "BE", "CH", 46.94809, 7.44744, "Europe/Zurich", 549],
  [4835797, "Hartford", "Connecticut", "CT", "US", 41.76371, -72.68509, "America/New_York", 18],
  [3413829, "Reykjavík", "Capital Region", "39", "IS", 64.13548, -21.89541, "Atlantic/Reykjavik", 37],
  [4151316, "Clearwater", "Florida", "FL", "US", 27.96585, -82.8001, "America/New_York", 9],
  [3844421, "Mendoza", "Mendoza", "13", "AR", -32.88946, -68.84582, "America/Argentina/Mendoza", 853],
  [4250542, "Springfield", "Illinois", "IL", "US", 39.80172, -89.64371, "America/Chicago", 182],
  [4998830, "Lansing", "Michigan", "MI", "US", 42.73253, -84.55553, "America/Detroit", 260],
  [1282027, "Male", "Kaafu Atoll", "38", "MV", 4.17521, 73.50916, "Indian/Maldives", 8],
  [5106834, "Albany", "New York", "NY", "US", 42.65258, -73.75623, "America/New_York", 45],
  [1252416, "Thimphu", "Thimphu District", "20", "BT", 27.46609, 89.64191, "Asia/Thimphu", 2320],
  [3374036, "Bridgetown", "Saint Michael", "08", "BB", 13.10732, -59.62021, "America/Barbados", 10],
  [2139521, "Nouméa", "South Province", "02", "NC", -22.27407, 166.44884, "Pacific/Noumea", 26],
  [3570675, "Fort-de-France", "Martinique", "MQ", "MQ", 14.60365, -61.07418, "America/Martinique", 5],
  [5105496, "Trenton", "New Jersey", "NJ", "US", 40.21705, -74.74294, "America/New_York", 17],
  [5490263, "Santa Fe", "New Mexico", "NM", "US", 35.68698, -105.9378, "America/Denver", 2132],
  [1151254, "Phuket", "Phuket", "62", "TH", 7.89059, 98.3981, "Asia/Bangkok", 28],
  [2198148, "Suva", "Central", "01", "FJ", -18.13683, 178.42531, "Pacific/Fiji", null],
  [2960316, "Luxembourg", "Luxembourg", "LU", "LU", 49.60982, 6.13268, "Europe/Luxembourg", 259],
  [934985, "Mbabane", "Hhohho Region", "01", "SZ", -26.31667, 31.13333, "Africa/Mbabane", 1209],
  [5688025, "Bismarck", "North Dakota", "ND", "US", 46.80833, -100.78374, "America/Chicago", 514],
  [921772, "Moroni", "Grande Comore", "02", "KM", -11.70216, 43.25506, "Indian/Comoro", 27],
  [4975802, "Portland", "Maine", "ME", "US", 43.65737, -70.2589, "America/New_York", 19],
  [5821086, "Cheyenne", "Wyoming", "WY", "US", 41.13998, -104.82025, "America/Denver", 1856],
  [426272, "Gitega", "Gitega", "13", "BI", -3.42708, 29.92463, "Africa/Bujumbura", 1684],
  [1820906, "Bandar Seri Begawan", "Brunei-Muara District", "02", "BN", 4.89035, 114.94006, "Asia/Brunei", 10],
  [3382160, "Cayenne", "Guyane", "GF", "GF", 4.9381, -52.33455, "America/Cayenne", 7],
  [285787, "Kuwait City", "Al Asimah", "02", "KW", 29.367, 47.97429, "Asia/Kuwait", 11],
  [5501344, "Carson City", "Nevada", "NV", "US", 39.1638, -119.7674, "America/Los_Angeles", 1427],
  [2108502, "Honiara", "Honiara", "14", "SB", -9.43333, 159.95, "Pacific/Guadalcanal", 49],
  [5805687, "Olympia", "Washington", "WA", "US", 47.04491, -122.90169, "America/Los_Angeles", 29],
  [921815, "Mamoudzou", "Mamoudzou", "97611", "YT", -12.78234, 45.22878, "Indian/Mayotte", 23],
  [2410763, "São Tomé", "São Tomé Island", "02", "ST", 0.33756, 6.7299, "Africa/Sao_Tome", 140],
  [3576022, "Saint John’s", "Saint John Parish", "04", "AG", 17.12096, -61.84329, "America/Antigua", 12],
  [3164603, "Venice", "Veneto", "20", "IT", 45.43713, 12.33265, "Europe/Rome", 2],
  [5192726, "Harrisburg", "Pennsylvania", "PA", "US", 40.2737, -76.88442, "America/New_York", 101],
  [3573890, "Port of Spain", "Port of Spain", "05", "TT", 10.66668, -61.51889, "America/Port_of_Spain", 21],
  [7828758, "Saipan", "Saipan", "110", "MP", 15.21233, 145.7545, "Pacific/Saipan", 5],
  [4801859, "Charleston", "West Virginia", "WV", "US", 38.34982, -81.63262, "America/New_York", 182],
  [5084868, "Concord", "New Hampshire", "NH", "US", 43.20814, -71.53757, "America/New_York", 83],
  [4392388, "Jefferson City", "Missouri", "MO", "US", 38.5767, -92.17352, "America/Chicago", 192],
  [3133895, "Tromsø", "Troms", "18", "NO", 69.6489, 18.95508, "Europe/Oslo", null],
  [4347242, "Annapolis", "Maryland", "MD", "US", 38.97859, -76.49184, "America/New_York", 12],
  [4035413, "Apia", "Tuamasaga", "10", "WS", -13.83333, -171.76666, "Pacific/Apia", 9],
  [2110257, "Tarawa", "Gilbert Islands", "01", "KI", 1.3278, 172.97696, "Pacific/Tarawa", 6],
  [4142290, "Dover", "Delaware", "DE", "US", 39.15817, -75.52437, "America/New_York", 9],
  [2413876, "Banjul", "Banjul", "01", "GM", 13.45274, -16.57803, "Africa/Banjul", 5],
  [2135171, "Port-Vila", "Shefa", "18", "VU", -17.73648, 168.31366, "Pacific/Efate", 10],
  [2993458, "Monaco", "Municipality of Monaco", "00", "MC", 43.73718, 7.42145, "Europe/Monaco", null],
  [5656882, "Helena", "Montana", "MT", "US", 46.59271, -112.03611, "America/Denver", 1237],
  [5554072, "Juneau", "Alaska", "AK", "US", 58.30194, -134.41972, "America/Juneau", 17],
  [2647937, "Greenwich", "England", "ENG", "GB", 51.47785, -0.01176, "Europe/London", 12],
  [3577154, "Oranjestad", "", "00", "AW", 12.52398, -70.02703, "America/Aruba", 5],
  [3580661, "George Town", "George Town", "10346796", "KY", 19.2866, -81.37436, "America/Cayman", 3],
  [4292188, "Frankfort", "Kentucky", "KY", "US", 38.20091, -84.87328, "America/New_York", 155],
  [3042091, "Saint Helier", "St Helier", "3237864", "JE", 49.18804, -2.10491, "Europe/Jersey", 11],
  [2411585, "Gibraltar", "", "00", "GI", 36.14474, -5.35257, "Europe/Gibraltar", 11],
  [4033936, "Papeete", "Îles du Vent", "01", "PF", -17.5347, -149.56843, "Pacific/Tahiti", 42],
  [3042237, "Douglas", "Douglas", "9782170", "IM", 54.15, -4.48333, "Europe/Isle_of_Man", 31],
  [2113779, "Majuro", "Majuro Atoll", "190", "MH", 7.08971, 171.38027, "Pacific/Majuro", 6],
  [4505542, "Athens", "Ohio", "OH", "US", 39.32924, -82.10126, "America/New_York", 219],
  [4830668, "Athens", "Alabama", "AL", "US", 34.80243, -86.97219, "America/Chicago", 220],
  [5016884, "Austin", "Minnesota", "MN", "US", 43.66663, -92.97464, "America/Chicago", 367],
  [3577887, "Kingstown", "Saint George Parish", "04", "VC", 13.15527, -61.22742, "America/St_Vincent", 9],
  [5549222, "Washington", "Utah", "UT", "US", 37.13054, -113.50829, "America/Denver", 851],
  [241131, "Victoria", "La Rivière Anglaise", "26", "SC", -4.62001, 55.45501, "Indian/Mahe", 4],
  [4032402, "Nuku‘alofa", "Tongatapu", "02", "TO", -21.13683, -175.20114, "Pacific/Tongatapu", 1],
  [3041563, "Andorra la Vella", "Andorra la Vella", "07", "AD", 42.50779, 1.52109, "Europe/Andorra", 1037],
  [3576812, "Castries", "Castries", "03", "LC", 13.9957, -61.00614, "America/St_Lucia", 119],
  [4795467, "Charlotte Amalie", "Saint Thomas Island", "030", "VI", 18.3419, -64.9307, "America/St_Thomas", 6],
  [2633274, "Akureyri", "Northeast", "40", "IS", 65.68353, -18.0878, "Atlantic/Reykjavik", null],
  [4957003, "Augusta", "Maine", "ME", "US", 44.31062, -69.77949, "America/New_York", 38],
  [4915545, "Washington", "Illinois", "IL", "US", 40.70365, -89.40731, "America/Chicago", 232],
  [3575635, "Roseau", "Saint George Parish", "04", "DM", 15.30174, -61.38808, "America/Dominica", 11],
  [3042287, "Saint Peter Port", "St Peter Port", "6417228", "GG", 49.45981, -2.53527, "Europe/Guernsey", 10],
  [4720131, "Portland", "Texas", "TX", "US", 27.87725, -97.32388, "America/Chicago", 13],
  [5722064, "Dallas", "Oregon", "OR", "US", 44.91928, -123.31705, "America/Los_Angeles", 99],
  [3421319, "Nuuk", "Sermersooq", "07", "GL", 64.18347, -51.72157, "America/Nuuk", 5],
  [3582672, "Belmopan", "Cayo District", "02", "BZ", 17.25376, -88.76401, "America/Belize", 56],
  [4035715, "Avarua", "Rarotonga", "11695425", "CK", -21.2075, -159.77546, "Pacific/Rarotonga", 7],
  [2611396, "Tórshavn", "Streymoy", "ST", "FO", 62.00973, -6.77164, "Atlantic/Faroe", 1],
  [3575551, "Basseterre", "Saint George Basseterre", "03", "KN", 17.2955, -62.72499, "America/St_Kitts", -22],
  [5881576, "Pago Pago", "Eastern District", "010", "AS", -14.27806, -170.7025, "Pacific/Pago_Pago", 2],
  [3579732, "Basse-Terre", "Guadeloupe", "GP", "GP", 15.99714, -61.73214, "America/Guadeloupe", 11],
  [3041732, "Mariehamn", "Mariehamn", "211", "AX", 60.09726, 19.93481, "Europe/Mariehamn", 11],
  [3513563, "Kralendijk", "Bonaire", "BO", "BQ", 12.15, -68.26667, "America/Kralendijk", 4],
  [3577430, "Road Town", "", "00", "VG", 18.42693, -64.62079, "America/Tortola", 9],
  [3579925, "Saint George's", "Saint George Parish", "03", "GD", 12.05288, -61.75226, "America/Grenada", 6],
  [2081986, "Palikir", "Pohnpei State", "02", "FM", 6.92477, 158.16109, "Pacific/Pohnpei", 90],
  [2562305, "Valletta", "Valletta", "60", "MT", 35.89968, 14.5148, "Europe/Malta", 44],
  [2110394, "Funafuti", "Funafuti", "FUN", "TV", -8.52425, 179.19417, "Pacific/Funafuti", 7],
  [3424934, "Saint-Pierre", "Saint-Pierre", "97502", "PM", 46.77914, -56.1773, "America/Miquelon", 30],
  [3579132, "Gustavia", "", "00", "BL", 17.89618, -62.84978, "America/St_Barthelemy", 6],
  [3578851, "Marigot", "", "00", "MF", 18.06819, -63.08302, "America/Marigot", 9],
  [3042030, "Vaduz", "Vaduz", "11", "LI", 47.14151, 9.52154, "Europe/Vaduz", 465],
  [3168070, "San Marino", "San Marino", "07", "SM", 43.93667, 12.44639, "Europe/San_Marino", 683],
  [3576994, "Cockburn Town", "", "00", "TC", 21.46122, -71.14188, "America/Grand_Turk", 7],
  [2729907, "Longyearbyen", "Svalbard", "21", "SJ", 78.22334, 15.64689, "Arctic/Longyearbyen", 1],
  [3426691, "Stanley", "", "00", "FK", -51.69382, -57.85701, "Atlantic/Stanley", 28],
  [3573374, "The Valley", "The Valley", "11205396", "AI", 18.21704, -63.05783, "America/Anguilla", 7],
  [12226438, "Ciudad de la Paz", "Djibloho", "10", "GQ", 1.5925, 10.82361, "Africa/Malabo", 454],
  [3513392, "Philipsburg", "", "", "SX", 18.026, -63.04582, "America/Lower_Princes", 0],
  [2078127, "Flying Fish Cove", "", "00", "CX", -10.42172, 105.67912, "Indian/Christmas", 135],
  [4034821, "Mata-Utu", "Uvea", "98613", "WF", -13.28163, -176.17453, "Pacific/Wallis", 15],
  [7626461, "Yaren", "Yaren District", "14", "NR", -0.55085, 166.9252, "Pacific/Nauru", 5],
  [4044012, "Hagåtña", "Hagatna", "AN", "GU", 13.47567, 144.74886, "Pacific/Guam", 3],
  [3573197, "Hamilton", "Hamilton city", "03", "BM", 32.2949, -64.78303, "Atlantic/Bermuda", 22],
  [2161314, "Kingston", "", "00", "NF", -29.05459, 167.96628, "Pacific/Norfolk", 71],
  [6691831, "Vatican City", "", "", "VA", 41.90268, 12.45414, "Europe/Vatican", 55],
  [3370903, "Jamestown", "Saint Helena", "02", "SH", -15.92488, -5.71816, "Atlantic/St_Helena", 10],
  [4036284, "Alofi", "", "00", "NU", -19.05294, -169.91957, "Pacific/Niue", 51],
  [7304591, "West Island", "", "", "CC", -12.15681, 96.82251, "Indian/Cocos", 12],
  [4030723, "Adamstown", "", "", "PN", -25.06597, -130.10147, "Pacific/Pitcairn", 67],
  [1546102, "Port-aux-Français", "Kerguelen", "03", "TF", -49.34916, 70.21937, "Indian/Kerguelen", 11],
  [3426466, "Grytviken", "", "00", "GS", -54.28111, -36.5092, "Atlantic/South_Georgia", 4],
  [3578069, "Plymouth", "Saint Anthony", "01", "MS", 16.70555, -62.21292, "America/Montserrat", 77],
  [8063361, "Ngerulmud", "Melekeok", "07", "PW", 7.50077, 134.6238, "Pacific/Palau", 72],
];
