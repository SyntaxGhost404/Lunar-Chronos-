// NASA data: Dial-A-Moon values and JPL close approaches through the site's Worker,
// and live Deep Space Network contacts read directly from DSN Now.

import { getJSON, getText, memo } from './net.js';

const DSN = 'https://eyes.nasa.gov/dsn/data/dsn.xml';
const HOUR = 3600000;
const remember = memo(48);
const api = path => new URL('../api/' + path, import.meta.url).href;

/** NASA's values for the UTC hour containing date, or null outside its published editions. */
export async function nasaHour(date, { signal } = {}) {
  const stamp = new Date(Math.floor(+date / HOUR) * HOUR).toISOString().slice(0, 16);
  try {
    const data = await remember('moon/' + stamp, 7 * 24 * HOUR, () => getJSON(api('moon?time=' + stamp), { timeout: 6000 }), { signal });
    return data?.available ? data : null;
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    return null;
  }
}

/** Asteroids and comets passing within about 19 lunar distances in the next 60 days. */
export async function loadFlybys({ signal } = {}) {
  const data = await remember('flybys', 6 * HOUR, () => getJSON(api('flybys'), { timeout: 8000 }), { signal });
  return (Array.isArray(data?.items) ? data.items : []).map(item => ({ ...item, time: new Date(item.time) }))
    .filter(item => Number.isFinite(+item.time) && Number.isFinite(item.lunarDistances));
}

// DSN Now names spacecraft by short codes. These orbit the Moon or travel near it.
const NAMES = {
  KPLO: 'Danuri', LRO: 'LRO', CAPS: 'CAPSTONE', CAPSTONE: 'CAPSTONE', CH2O: 'Chandrayaan-2',
  CH2: 'Chandrayaan-2', THB: 'ARTEMIS P1', THC: 'ARTEMIS P2', EM2: 'Orion', EM3: 'Orion',
};

/** Antennas holding a contact with a spacecraft at lunar distance (340,000 to 420,000 km). */
export function parseDsn(xml) {
  const links = [];
  let station = '', dish = null;
  const attributes = text => Object.fromEntries([...text.matchAll(/([A-Za-z]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
  for (const match of String(xml).matchAll(/<(station|dish|upSignal|downSignal|target)\b([^>]*)>/g)) {
    const a = attributes(match[2]);
    if (match[1] === 'station') station = a.friendlyName || a.name || '';
    else if (match[1] === 'dish') dish = { name: (a.name || '').replace(/^DSS(\d+)$/, 'DSS $1'), signals: [] };
    else if (match[1] !== 'target') dish?.signals.push({ active: a.active === 'true', craft: (a.spacecraft || '').toUpperCase() });
    else if (dish) {
      const range = Number(a.downlegRange), code = (a.name || '').toUpperCase();
      if (!(range >= 340000 && range <= 420000)) continue;
      links.push({
        station, dish: dish.name, code, name: NAMES[code] || code, range,
        roundTrip: Number(a.rtlt) > 0 ? Number(a.rtlt) : null,
        active: dish.signals.some(s => s.active && s.craft === code),
      });
    }
  }
  return links;
}

/** The first active contact with a spacecraft at the Moon, or null. */
export async function loadDeepSpaceLink({ signal } = {}) {
  const minute = Math.floor(Date.now() / 60000);
  const xml = await getText(DSN + '?r=' + minute, { signal, timeout: 8000 });
  return parseDsn(xml).find(link => link.active) || null;
}
