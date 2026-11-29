// NOAA Space Weather Prediction Center aurora forecast (OVATION), read for the observer's cell.

import { getJSON, memo } from './net.js';

const OVATION = 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json';
// Geomagnetic north pole of the IGRF-14 dipole for 2025.
const POLE_LAT = 80.8 * Math.PI / 180, POLE_LON = -72.7 * Math.PI / 180;
const remember = memo(1);

/** Dipole geomagnetic latitude in degrees. */
export function geomagneticLatitude(lat, lon) {
  const p = lat * Math.PI / 180, l = lon * Math.PI / 180;
  const s = Math.sin(p) * Math.sin(POLE_LAT) + Math.cos(p) * Math.cos(POLE_LAT) * Math.cos(l - POLE_LON);
  return Math.asin(Math.max(-1, Math.min(1, s))) * 180 / Math.PI;
}

/** The forecast probability of visible aurora, in percent, for the 1° cell containing the observer. */
export function auroraAt(data, lat, lon) {
  const cells = data?.coordinates;
  if (!Array.isArray(cells)) return null;
  const x = ((Math.round(lon) % 360) + 360) % 360, y = Math.max(-90, Math.min(90, Math.round(lat)));
  let cell = cells[x * 181 + y + 90];
  if (!cell || cell[0] !== x || cell[1] !== y) cell = cells.find(c => c[0] === x && c[1] === y);
  const forecast = new Date(data['Forecast Time']);
  return cell && Number.isFinite(cell[2]) ? { chance: cell[2], forecast: Number.isFinite(+forecast) ? forecast : null } : null;
}

/**
 * The forecast covers the next 30 to 90 minutes. It is fetched only where aurora can be seen at all,
 * 45° of geomagnetic latitude or more, so most locations never download the 160 KB grid.
 */
export async function loadAurora(location, { signal } = {}) {
  if (Math.abs(geomagneticLatitude(location.lat, location.lon)) < 45) return null;
  const data = await remember('ovation', 10 * 60000, () => getJSON(OVATION, { timeout: 20000 }), { signal });
  return auroraAt(data, location.lat, location.lon);
}
