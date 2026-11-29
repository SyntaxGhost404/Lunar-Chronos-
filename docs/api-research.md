# Lunar Chronos: API research and integration plan

Prepared 29 November 2026. Every endpoint in this document was requested live on that date. Browser behaviour was checked in Chromium. "CORS" means the response carried an `Access-Control-Allow-Origin` value that a page on another origin can use. Requests came from a datacenter network, so a few government hosts that reset such connections are marked as unverified rather than down.

## 1. Summary

The app already answers "what does the Moon look like now, and where is it in my sky". The strongest additions answer the next questions a visitor has, using the same location and instant:

1. **Can I see it from here tonight?** Hourly cloud cover from Open-Meteo, drawn under the existing altitude curve with twilight shading.
2. **What am I looking at?** NASA's own hourly label overlay for the Dial-A-Moon frame. It names the craters along the current terminator and the Apollo sites, matched to the exact hour and libration.
3. **What is coming up, from here?** Eclipses with local circumstances, the closest full moon, the Moon near planets, and visible ISS passes. Most of this needs no API: the astronomy library the app already ships can compute it on the device for about 7 KB more code.

Three findings shape everything else:

- **The Dial-A-Moon JSON API cannot be read by browsers.** It answers every origin with `Access-Control-Allow-Origin: https://tempo.multiverse.music`. Chromium blocks the app's request on every visit. Images still work because `<img>` needs no CORS, but the app's assumption that the API will reveal future editions does not hold (section 7).
- **Privacy can be preserved for several features.** ISS passes and aurora chance can be computed from globally published data, so no coordinates leave the device. Only cloud cover needs the observer's coordinates, and those can be rounded.
- **Many popular "space APIs" are not usable from a static site.** JPL SSD, Horizons, 7Timer and N2YO send no CORS header. USNO did not respond reliably from two networks.

### Ranked recommendations

| # | Service | Owner | Key | CORS | What leaves the device | What it adds | Effort |
|---|---|---|---|---|---|---|---|
| 1 | Open-Meteo Forecast and Archive | Open-Meteo | None | Yes | Coordinates (round to 2 decimals) | Cloud cover per hour for the observing site, 92 days back to 16 days ahead, older dates from the archive | M |
| 2 | SVS hourly label overlay | NASA | None | Not needed (`<img>`) | Nothing | NASA feature labels for the exact frame | S |
| 3 | Astronomy Engine, extended subset | Library (MIT) | None | Not needed | Nothing | Twilight bands, eclipses with local circumstances, closest full moon, Moon near planets, libration, apparent size | M |
| 4 | wheretheiss.at elements with satellite.js | Community API, library (MIT) | None | Yes | Nothing | Visible ISS passes and passes near the Moon | M |
| 5 | SWPC planetary K index and OVATION | NOAA | None | Yes | Nothing | Aurora chance for the observer's grid cell, shown only when relevant | S |
| 6 | DSN Now | NASA | None | Yes | Nothing | Live line when a Deep Space Network antenna is talking to a spacecraft at the Moon | S |
| 7 | GIBS geostationary infrared | NASA | None | Yes | Coarse map tile only | Clouds right now around the observer (Americas, East Asia, Oceania only) | M |
| 8 | Image and Video Library | NASA | None | Yes | Nothing | Archive photos of Apollo sites, with lit or dark status computed on device | S to M |
| 9 | Launch Library 2 | The Space Devs | None (15 requests per hour) | Yes | Nothing | Next launches to the Moon | S |
| 10 | BigDataCloud reverse geocoding | BigDataCloud | None | Yes | Precise device fix | Place name for a device fix, opt in only | S |
| 11 | Open-Meteo Elevation | Open-Meteo | None | Yes | Coordinates around the observer | Moonrise and moonset over real terrain | L |

Effort: S is up to a day, M is one to three days, L is longer. Two no-network improvements belong with item 3: a time-zone based default city when location is refused, and a "Near Dhaka" style label for device fixes.

## 2. Codebase analysis

### 2.1 Architecture

- Static, dependency-free ES modules. No framework, bundler or package dependencies. `scripts/build.mjs` copies `public/`, `src/` and `index.html` into `dist/` and writes a fingerprinted service worker. Hosting is static: Cloudflare Workers static assets serve `dist` (`wrangler.jsonc`).
- All six tests pass (`npm test`).

| Module | Role |
|---|---|
| `src/app.js` | Single `state` object, action map, routing between Observatory and Phase calendar, one-second ticker, visibility handling |
| `src/astronomy.js` | Phase, illumination, age, distance, topocentric altitude and azimuth, parallactic rotation, rise, transit and set, 30 minute altitude samples per civil day, next quarters, month grid |
| `src/imagery.js`, `src/lunar-archive.js` | Dial-A-Moon frame pipeline, bundled stills and clips, eclipse minute frames, labelled phase references |
| `src/location.js` | Device fix, city search, coordinates with optional IANA zone, Greenwich reference, 628-city offline GeoNames index, local storage |
| `src/observation.js` | Stage markup and rotation, phase panel, Local sky chart, upcoming phases |
| `src/calendar.js`, `src/sheets.js` | Month grid with keyboard and swipe; dialogs for location, time, sources and frame details |
| `src/gestures.js`, `src/graphics.js`, `src/format.js` | Swipe and pinch, inline SVG icons and phase glyphs, formatting helpers |
| `public/vendor/astronomy-engine.js` | Astronomy Engine 2.1.19, a 58 KB subset with 12 exports |
| `src/vendor/tz-lookup.js` | Offline coordinate to time zone lookup |

### 2.2 Location

- On load the app restores a saved location, or starts at the Greenwich reference. It requests a fresh high accuracy fix (`maximumAge: 0`, 12 second timeout) unless the user chose a city or coordinates. It requests again after the page has been hidden for 15 minutes.
- The time zone comes from tz-lookup, checked against the browser's IANA data, with a manual override for border areas.
- **Privacy stance:** coordinates never leave the device. Only city search text is sent to Open-Meteo (`location.js:117`, `location.js:231`, README, Data sources sheet). Any new service that needs coordinates changes this promise and must say so.
- Errors are already translated into actionable messages, such as "Location access is blocked. Allow it in site settings or choose a location."

### 2.3 Time

- One instant (`state.date`) plus the observer's IANA zone. Everything is formatted through `Intl` in that zone, and civil days are computed between real local midnights, so 23 and 25 hour days work.
- Live mode ticks every second and recomputes once a minute. Review mode is entered from hour steps, swipes, the date sheet, the calendar or an upcoming row; "Go live" returns.
- Consequence for new data: evaluate it at `state.date`, not at the device clock, and hide it when the selected time is outside the data's window.

### 2.4 Imagery

Order of attempts: 36 bundled hourly stills (28 Nov 12:00 to 29 Nov 23:00 UTC, the build window), then the NASA frame URL, then bundled five-day clips for 2026 and 2027 (decoded to canvas), then the Wikimedia annual transcodes for 2024 to 2027, then a labelled phase reference. Minute frames are promoted for three NASA eclipse editions. Local horizon mode rotates the north-up frame by the topocentric parallactic angle.

### 2.5 Visual and copy rules as implemented

- Tokens: background `#0e0f0d`, panels `#171916`, one accent (lime `#c3ee84`), olive greys for everything else. Geist for text, IBM Plex Mono for data.
- Squircles through `corner-shape: squircle` with a sampled superellipse `clip-path` fallback. Radii 19, 10 and 6 px. No shadows, gradients or glows.
- Icons are 24 px stroke drawings in `graphics.js`. The Moon image is forced to grayscale.
- Copy is short and functional. `cleanLabel()` (`location.js:18`) strips emoji, bidirectional controls and dashes from remote place names. That is the precedent for any third-party text.

### 2.6 Requirements for any new service

1. Callable from a browser: HTTPS, CORS, and no secret keys, because there is no backend.
2. Says what leaves the device. Prefer designs that send nothing.
3. Never blocks first paint. Every request is abortable, time limited and cached as last good data. Offline is quiet.
4. Follows the time model above.
5. Uses only lime and greys. Imagery is shown in grayscale. Icons are vector drawings.
6. Third-party strings pass through `cleanLabel()`. Prefer numbers the app formats itself over prose.
7. Credits appear in the Data sources sheet, including any non-commercial limits.

## 3. Existing endpoints, verified

| Endpoint | Result | Notes |
|---|---|---|
| `svs.gsfc.nasa.gov/api/dialamoon/{YYYY-MM-DDTHH:MM}` | 200 JSON, CORS header fixed to `https://tempo.multiverse.music` for every origin, including preflight | Blocked in Chromium on every visit. 2028 is not published yet: requests clamp to `2027-12-31T23:00`, which the app correctly rejects. |
| SVS frame JPEGs, `.../frames/730x730_1x1_30p/moon.NNNN.jpg` | 200 `image/jpeg` | Same fixed CORS header. Fine for `<img>`, unusable for canvas. |
| Wikimedia annual transcodes (2024 to 2027) | 206 with CORS `*` for 2024, 2026 and 2027 | Repeated requests from one IP got `429` with `retry-after: 10`. 2025 was rate limited on all three attempts, so it is unconfirmed. |
| Open-Meteo Geocoding | 200, CORS `*` | Working as coded. |

**Unused Dial-A-Moon fields.** The JSON also carries `subearth_lon` and `subearth_lat` (libration), `subsolar_lon` and `subsolar_lat` (terminator position), `diameter` (arcseconds), `posangle`, `obscuration` and a south-up image. The browser cannot read them, but the same values can be computed on the device (section 4.3).

**Other SVS assets for the 2026 edition (5587).** The square Moon frames exist only at 730 and 216 px. Larger renders, the hourly orbit diagram (1080 px) and the subsolar and sub-Earth diagram (960 px) are TIFF only, which most browsers cannot display. The exception is the label overlay in section 4.2, which is PNG. The 2027 edition (5691) has the same label set.

## 4. Recommendations

### 4.1 Cloud cover at the observing site (Open-Meteo)

**Why:** it turns "Above horizon" into "worth going outside". It is the most location and time specific data available, and the vendor is already a dependency.

**Request (verified 200, CORS `*`, 2.3 KB for two days):**

```
https://api.open-meteo.com/v1/forecast?latitude=51.48&longitude=0.00
  &hourly=cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility
  &timeformat=unixtime&past_days=1&forecast_days=3
```

- `past_days` up to 92 and `forecast_days` up to 16 work in one call (verified: 29 August to 14 December 2026).
- For older review dates: `https://archive-api.open-meteo.com/v1/archive?...&start_date=2011-06-15&end_date=2011-06-15&hourly=cloud_cover&timeformat=unixtime` (verified 200, CORS `*`).
- Rate headers: 600 per minute. Terms: the free API is for non-commercial use, under 10,000 calls a day, 5,000 an hour and 600 a minute. Data is CC BY 4.0 with attribution.

**Privacy:** coordinates must be sent. Round to two decimals (about 1.1 km), state it in Data sources, and consider a switch in the location sheet. City selections are public places already.

**Time:** use `timeformat=unixtime`. The default ISO strings, such as `2026-11-29T00:00`, carry no zone, and `new Date()` would read them as device local time.

**UI, in `drawPlot()` (`observation.js:77`):**

- A cloud strip under the altitude curve: 24 hourly cells, each a grey whose lightness follows total cover. No new colour.
- Twilight shading behind the curve from the Sun's altitude, computed on the device. The bundled subset already handles the Sun.
- The chart readout gains one value: `Altitude 34.2° · Clouds 20%`.
- Calendar day detail, within 16 days: `Clouds at moonrise 20%`.
- Outside the data window or on failure, the strip is simply absent.

### 4.2 NASA SVS hourly label overlay

**Why:** it is the most direct extension of Dial-A-Moon. NASA's Scientific Visualization Studio publishes a transparent label layer for every hourly frame. It names the craters near the current terminator, fading them in and out as the terminator moves, and marks Apollo 11 to 17.

**URL pattern (verified 200, RGBA PNG 1920×1080, 57 to 78 KB):**

```
2026: https://svs.gsfc.nasa.gov/vis/a000000/a005500/a005587/frames/1920x1080_16x9_30p/labels/label.NNNN.png
2027: https://svs.gsfc.nasa.gov/vis/a000000/a005600/a005691/frames/1920x1080_16x9_30p/labels/label.NNNN.png
```

`NNNN` is the same four-digit hourly frame number the app already computes.

**Alignment (verified by compositing over `moon.7975.jpg`):** the 730 px frame is the centre 1080 px of the 1920×1080 render. Give the overlay the Moon box's height and 16/9 of it as width, centre it, and apply the same rotation. Posidonius, Theophilus, Cyrillus and Catharina landed on their craters along the terminator.

**Constraints:**

- The labels are raster text in NASA's typeface and rotate with Local horizon.
- Apply `grayscale(1)`: the Apollo labels are cream.
- Only hourly frames of years with a label set. Not for minute frames or phase references.

**UI:** a `Labels` toggle in the expanded view's bottom bar, remembered with `writePref`. Put the layer in `.scope-field`, not in the circular `.moon-holder` clip, so names just past the limb are not cut off.

### 4.3 Sky events computed on the device (no API)

**Why:** these are the location and time features visitors expect, and the library already in the app can produce them offline, with nothing sent anywhere.

**Cost (measured):** regenerating the vendored subset from astronomy-engine 2.1.19 (still the latest release) with `Libration`, `SearchLunarEclipse`, `NextLunarEclipse`, `SearchLocalSolarEclipse`, `NextLocalSolarEclipse`, `SearchLunarApsis`, `NextLunarApsis`, `SearchAltitude`, `GeoVector`, `AngleBetween` and `Elongation` grows the file from 58.4 KB to 65.8 KB (25.8 to 28.5 KB gzipped). Rebuilding the current 12 exports with esbuild reproduced today's file size, which confirms how it was made.

**Results for 29 November 2026, computed with the full library:**

| Event | Result |
|---|---|
| Lunar eclipses | Penumbral 20 Feb 2027 23:12 UTC, 18 Jul 2027, 17 Aug 2027. Partial 12 Jan 2028. |
| Next local solar eclipse | Greenwich 2 Aug 2027, 41.9% covered. Cairo 94.7%. Dhaka 3.2%. New York 26 Jan 2028, 2.9%. Sydney 22 Jul 2028, total. |
| Full moon near perigee | Full moon 24 Dec 2026 01:28 UTC, seven hours before perigee at 356,641 km |
| Moon near planets | Jupiter 1.75° on 30 Nov 2026 around 06:00 UTC, Mars 3.1° that evening, Mercury 0.56° on 8 Jan 2027 |
| Libration now | Sub-Earth point 5.411° longitude, −1.419° latitude, diameter 1947.7″. Dial-A-Moon reports 5.412°, −1.446° and 1947.9″ for the same hour. |
| Twilight, Greenwich tonight | Civil 16:34, nautical 17:16, astronomical 17:56 UTC |

**UI:**

- "Upcoming phases" becomes "Upcoming", mixing quarter phases with these events in the same row style. Tapping a row already sets the time (`phase-event` action), so the Dial-A-Moon frame and the Local sky chart show that instant. Eclipse rows land on the minute frames the app already supports.
- Example rows: `Partial solar eclipse · 2 Aug · 42%`, `Moon near Jupiter · 30 Nov 06:00`, `Full moon near perigee · 24 Dec`.
- The calendar marks event days with the existing `has-event` treatment.
- Libration and apparent size belong in the frame sheet or expanded view, not on the main dashboard.

**No-network location improvements:**

- **Time-zone default.** When location is refused, use `Intl.DateTimeFormat().resolvedOptions().timeZone` to pick the most populous offline city in that zone (the index is ordered by population). Label it `Estimated from your time zone`. This is closer than Greenwich for most visitors.
- **Nearest city.** For a device fix, show `Near Dhaka` when an offline city is within about 25 km. Otherwise keep `Device location`.

### 4.4 Visible ISS passes

**Data:**

- `https://api.wheretheiss.at/v1/satellites/25544/tles` (verified 200, CORS `*`, 270 bytes, elements 1.35 days old).
- Alternative: CelesTrak `https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=json`. It returned the ISS record (epoch 2026-11-28T21:05) from a second network, but the research network's connection was reset, so browser CORS is unverified. CelesTrak's policy (updated 16 November 2026): data updates every two hours, download once per update, and stop on any non-200 response. It ran out of five-digit catalog numbers on 11 July 2026 and now answers `FORMAT=tle` with 404, so use OMM or CSV for anything beyond the ISS.

**Library:** satellite.js 7.2.0 (MIT). A browser subset (element parsing, propagation, transforms, Sun position, shadow) measured 23.4 KB (11.2 KB gzipped). Import those modules directly: the package index pulls an optional WASM module with Node-only imports. Load it only when the feature is shown.

**Verified pipeline:**

- The propagated position matched the position wheretheiss.at reported for the same second: 34.62° S, 9.47° E, 431.3 km.
- Predicted visible passes for Greenwich: 29 Nov 17:39 UTC (23° high) and 30 Nov 16:51 UTC (31° high). The Moon is below the horizon during this week's visible passes.

**Privacy:** nothing is sent. The elements are global and the passes are computed locally.

**UI:**

- An Upcoming row, `ISS · 17:39 · 23° · WSW to E`, with details in a sheet.
- When the station passes within a few degrees of the Moon, add `Passes 2.1° from the Moon`. Precise location (already requested) makes that meaningful.
- Show passes only within three days of the element epoch, and refresh every 12 hours.

### 4.5 Aurora chance (NOAA SWPC)

**Data:**

- `https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json` (6.9 KB, CORS `*`, cached 60 s).
- `https://services.swpc.noaa.gov/json/ovation_aurora_latest.json` (924 KB, 158 KB gzipped, CORS `*`). It is a 360 by 181 grid of `[longitude 0 to 359, latitude −90 to 90, probability %]`, updated every five minutes for the next 30 to 90 minutes.
- SWPC restructured the K index JSON on about 31 March 2026 and retired the old products on 30 April 2026 (SCN 26-21). The live files are now arrays of objects. The observed file uses `Kp` and the forecast file uses `kp`.

**Gating:** fetch OVATION only in live mode, and only when the observer's geomagnetic latitude or the forecast K index makes aurora plausible. Show a line only at 5% or more. Most visitors never see it, so it adds no clutter.

**Connection to the Moon:** moonlight hides faint aurora. When illumination is high and the Moon is up, add `Bright moonlight`.

**Privacy and license:** nothing is sent; the grid is global and the cell is picked locally. NOAA data is a US government work.

### 4.6 Live Moon link (NASA DSN Now)

**Data:** `https://eyes.nasa.gov/dsn/data/dsn.xml` (7 KB, CORS `*`, live) and `https://eyes.nasa.gov/dsn/config.xml` for spacecraft names.

**Verified:**

- At 06:21 UTC, Madrid antenna DSS-54 was tracking KPLO (Danuri, in lunar orbit) at 364,000 km, round-trip light time 2.43 s, pointed at azimuth 231°, elevation 58°.
- Astronomy Engine put the Moon at azimuth 231.6°, elevation 58.7° from Madrid at that second, so the dish really was aimed at the Moon.
- The config lists LRO, KPLO, CAPSTONE, the Chandrayaan-2 orbiter, Artemis I to III, Astrobotic Griffin, Lunar Trailblazer and others.

**Caveat:** this is an undocumented feed built for the DSN Now site, so it can change without notice. Parse it defensively and hide the line on any failure.

**UI:** one conditional line under Earth distance, in live mode only: `Madrid antenna DSS-54 is tracking Danuri at the Moon. Round trip 2.43 s.` Poll at most every few minutes while the page is visible.

### 4.7 Clouds now from geostationary satellites (NASA GIBS)

**Layers:** `GOES-East_ABI_Band13_Clean_Infrared`, `GOES-West_ABI_Band13_Clean_Infrared` and `Himawari_AHI_Band13_Clean_Infrared`. They are 2 km resolution in 10 minute steps. At 06:20 UTC the newest images were from 05:30 to 05:40 UTC, so 40 to 50 minutes old.

**Tile (verified 200, CORS `*`, about 420 KB per 512 px tile):**

```
https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/{Layer}/default/{YYYY-MM-DDTHH:MM:SSZ}/2km/{z}/{row}/{col}.png
```

**Limits:**

- GIBS has no Meteosat layers (checked in the capabilities document). Most of Europe east of Greenwich, Africa, the Middle East and western and central Asia have no coverage. That is why this ranks below the forecast.
- 18 to 36% of pixels use an enhancement palette with blue and green, so apply `grayscale(1)`.

**UI:** a small `Clouds now` image with its capture time, in the location sheet or behind a button in Local sky.

### 4.8 Apollo sites with NASA archive photos

**Data:** `https://images-api.nasa.gov/search?q=...&media_type=image` (verified 200, CORS `*`). Coverage is thin for minor craters: "Theophilus crater" returned one Apollo 11 photo. Coverage is good for Apollo sites.

**Idea:**

- Keep a fixed list of the six landing sites with coordinates. Compute on the device whether each is in sunlight at the selected time.
- Show `Apollo 15 · In sunlight` with two or three NASA photos.
- This pairs with the label overlay, which marks the same sites.

**Rules:**

- NASA media may be used factually with credit and without implying endorsement. The NASA insignia and logotype need permission.
- Some library images are third-party copyrighted, so check the credit fields.
- Show photos in grayscale, and pass titles through `cleanLabel()`.

### 4.9 Launches to the Moon (Launch Library 2)

**Request (verified 200, CORS `*`):**

```
https://ll.thespacedevs.com/2.3.0/launches/upcoming/?mission__orbit__name__icontains=lunar&limit=5&mode=list
```

It returned 18 launches, including Griffin Mission One (no earlier than January 2027), Nova-C IM-3, Chang'e 7, Chandrayaan-4 and Luna 26.

**Limits:**

- Anonymous use is limited to 15 requests per hour per IP, so cache for 12 to 24 hours.
- Many dates are year-precision placeholders that appear as 31 December. Display the precision from `net_precision`, for example `NET 2027`.
- If a crew-in-space count is ever wanted, `astronauts/?in_space=true` works (200, CORS `*`). Open Notify's list is stale (section 5).

### 4.10 Place names for device fixes (BigDataCloud, opt in)

**Request:** `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=..&longitude=..&localityLanguage=en` (verified 200, CORS `*`, returned Greenwich, London).

**Policy (updated 15 April 2026):**

- Only the calling device's current geolocation fix may be sent, and the call must come from the client.
- Stored coordinates are explicitly not allowed. Violations can ban the IP from all of BigDataCloud's free APIs.
- So never use it for saved fixes, typed coordinates or cities.

**Recommendation:** it sends precise coordinates, against the current privacy stance, so use the offline nearest-city label (4.3) by default. Offer this only as an opt in.

### 4.11 Moonrise over real terrain (Open-Meteo Elevation)

**Request:** `https://api.open-meteo.com/v1/elevation?latitude=51.48,46.5&longitude=0.00,8.0` (verified 200, CORS `*`, several points per call).

**Idea:** sample terrain along 36 bearings around the observer to build a horizon profile. Moonrise and moonset can then account for mountains. Today's sources sheet says rise and set "assume a clear, level horizon".

**Caveat:** this sends many points around the observer, which reveals the location. Advanced and optional.

### 4.12 If the app becomes commercial: MET Norway

Locationforecast 2.0 works (200, CORS `*`), and its data is CC BY 4.0 including commercial use. Its terms, revised 5 November 2026, say:

- Browsers should normally go through a proxy. Low-volume sites may make simple CORS requests, identified by `Origin`. CORS conditions are "still under review".
- Coordinates are capped at four decimals.
- Honour `Expires` and `If-Modified-Since`.
- IP addresses and coordinates are logged.

Use it behind a small caching proxy only if the Open-Meteo free tier's non-commercial limit applies. That limit already covers the existing city search.

## 5. Considered and not recommended

| Service | Live result | Reason |
|---|---|---|
| 7Timer ASTRO (seeing, transparency) | 200 over HTTPS, no CORS header | A browser cannot read it. No free, keyless, CORS-enabled seeing source was found; Astrospheric needs a paid key. |
| JPL SSD APIs (close approaches, fireballs, Sentry) and Horizons | 200, no CORS header | Needs a proxy. Close approaches measured in lunar distances would suit the Earth distance readout if a proxy is ever added. |
| USNO Astronomical Applications API | TLS reset from the research network, 503 from a second network | Unreliable now, and duplicates on-device results. |
| Dial-A-Moon JSON | CORS fixed to another site | Compute the same values on the device (4.3). |
| Open Notify | HTTPS reset; plain HTTP works; crew list frozen at mid-2024 crews | Mixed content on an HTTPS site, and stale. |
| visibleplanets.dev | 200, CORS `*` | Returned longitude −80.62 when asked for 0.00, and runs the same Astronomy Engine the app ships. |
| sunrise-sunset.org, MET Norway Sunrise 3.0 | 200, CORS `*` | Duplicate on-device results. |
| N2YO | No CORS header, key in URL | Would expose the key. Needs a proxy. |
| Light Pollution Map (lightpollutionmap.info) | Requires a key | Terms not public, and light pollution barely affects Moon viewing. GIBS has `VIIRS_Black_Marble` (2016) if ever wanted. |
| NASA APOD | 429 with `DEMO_KEY` here, CORS `*` | Not local. `DEMO_KEY` allows 30 requests an hour and 50 a day per IP, so a personal key would sit in the page. Prose with dashes. |
| NASA DONKI | Direct endpoint reset; api.nasa.gov needs a key | SWPC gives location-relevant aurora data without a key. |
| NASA EONET | 200, CORS `*` | Global natural events, weak tie to the Moon. Revisit for smoke or dust near the observer. |
| NASA EPIC | 200, CORS `*` for metadata; images have no CORS | Earth images two to three days old, weak tie. |
| Spaceflight News API | 200, CORS `*` | Prose news, not local, and would need rewriting for the copy rules. |
| worldtimeapi.org, timeapi.io | Reset, 200 | Not needed. The device clock plus a same-origin `Date` header can detect clock skew. |
| IP geolocation services | Not tested | The time-zone default (4.3) is a better fallback and needs no network. |
| SVS orbit and libration diagram frames | TIFF only | Draw them natively from on-device values. |
| SVS Moon renders above 730 px | TIFF only | Zoom stays limited by the 730 px JPEG. |

## 6. Implementation notes

- **One network helper.** Move `within()` out of `imagery.js` into a shared module. Every request uses an `AbortController`, a timeout, `credentials: 'omit'` and `referrerPolicy: 'no-referrer'`.
- **Caching.** Keep last good responses in memory and `localStorage` with a fetch time. The service worker ignores cross-origin requests (`scripts/service-worker.js` returns early for other origins), so offline views show cached values or hide.
- **Scheduling.** Fetch on location change or civil date change, not on the one-second tick. Stop polling while `document.hidden`, as the ticker already does.
- **Time parsing.** Prefer Unix times. SWPC `time_tag` values have no `Z` and are UTC. OVATION and Launch Library include a zone.
- **Text.** Pass every third-party string through `cleanLabel()`.
- **Visuals.** New graphics use existing tokens only. Imagery gets `grayscale(1)`. New icons go into `drawings` in `graphics.js` at the same stroke width (1.6) on the 24 px grid.
- **Disclosure.** Add a row per provider to the Data sources sheet (`sheets.js:148`), saying what is sent. For example: `Cloud forecasts send your coordinates rounded to about 1 km.`
- **Tests.** Add Node tests for each parser using saved fixture files, with no live calls.
- **Weight.** Load satellite.js on demand. Fetch OVATION only when gated.

## 7. Issues found in the current code

Items 1, 3 and 4 were fixed on 29 November 2026, together with a service worker defect found afterwards: it cached the redirected `/index.html` response and then served it to page loads, which browsers reject, so the site stopped opening after the first visit.

1. **Dial-A-Moon JSON is blocked** (`imagery.js:121`). Every hour change sends a request that fails CORS, and Chromium logs an error. The comment at `imagery.js:13` assumes the API will resolve years after the list, but the browser cannot read it. When NASA publishes the 2028 edition, 2028 dates will fall back to phase references until its ID is added to `editions` (`imagery.js:14`). Today the API still clamps 2028 requests to the last 2027 frame. Options: add the ID when it appears in the Moon Phase gallery; drop or gate the JSON call; ask SVS (contact through svs.gsfc.nasa.gov/help) to allow the production origin.
2. **The Wikimedia fallback is fragile** (`imagery.js:165`): repeated requests from one IP get 429. It is already the last resort, so keep it that way.
3. **Credit mismatch:** `README.md:28` credits darkskyapp/tz-lookup, but `src/vendor/tz-lookup.js:1` is @photostructure/tz-lookup 11.8.0 (CC0).
4. **Focus outline:** `[tabindex]:focus-visible` (`styles.css:13`) outranks `main:focus` (`styles.css:14`). After keyboard navigation between pages, the whole main area gets a lime outline.

## 8. Licensing and attribution checklist

| Source | Terms | Credit |
|---|---|---|
| Open-Meteo | CC BY 4.0 data. Free API for non-commercial use under 10,000 calls a day; paid plans otherwise. | Link to open-meteo.com |
| NOAA SWPC | US government work | NOAA Space Weather Prediction Center |
| NASA SVS, GIBS, DSN Now, Image and Video Library | NASA media guidelines: factual use with credit, no implied endorsement. Insignia and logotype need permission. Some library images are third-party copyrighted. | Name the specific NASA source |
| wheretheiss.at | Terms not reviewed. Low volume, cached. | Credit the service |
| CelesTrak | Usage policy (two hour update cycle, stop on errors) | CelesTrak |
| Launch Library 2 | Free with rate limits, The Space Devs terms | The Space Devs |
| BigDataCloud | Fair use policy for the client-side endpoint | Credit the service |
| MET Norway | CC BY 4.0 | Per MET Norway's crediting page |
| Astronomy Engine, satellite.js | MIT | Keep license headers in vendored files |
| USGS Gazetteer of Planetary Nomenclature (if feature names are bundled later) | US government data. Moon centre points are published as ZIP and KMZ. | IAU WGPSN and USGS |

## 9. Sources

- [NASA SVS Dial-A-Moon help](https://svs.gsfc.nasa.gov/help/#dial-a-moon-api), [Moon Phase and Libration 2026](https://svs.gsfc.nasa.gov/5587/), [2027](https://svs.gsfc.nasa.gov/5691/), [SVS API example](https://svs.gsfc.nasa.gov/api/5587)
- [Open-Meteo terms](https://open-meteo.com/en/terms), [license](https://open-meteo.com/en/license), [pricing](https://open-meteo.com/en/pricing)
- [MET Norway terms of service](https://docs.api.met.no/doc/TermsOfService), [FAQ](https://docs.api.met.no/doc/FAQ)
- [SWPC aurora 30 minute forecast](https://www.swpc.noaa.gov/products/aurora-30-minute-forecast), [JSON modifications notice](https://www.spaceweather.gov/news/scn-upcoming-json-modifications-and-changes), [SCN 26-21](https://www.weather.gov/media/notification/pdf_2026/scn26-21_Data_Format_Changes_Impacting_SWPC_Products.pdf)
- [CelesTrak usage policy](https://celestrak.org/usage-policy.php), [GP data formats](https://celestrak.org/NORAD/documentation/gp-data-formats.php)
- [satellite.js](https://github.com/shashwatak/satellite-js), [Astronomy Engine](https://github.com/cosinekitty/astronomy)
- [Earthdata: geostationary imagery every 10 minutes](https://earthdata.nasa.gov/news/blog/view-earth-every-10-minutes-geostationary-imagery)
- [BigDataCloud fair use policy](https://www.bigdatacloud.com/support/fair-use-policy-for-free-client-side-reverse-geocoding-api)
- [Launch Library 2](https://thespacedevs.com/llapi)
- [NASA images and media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/)
- [api.nasa.gov authentication and rate limits](https://api.nasa.gov/assets/html/authentication.html)
- [USNO API documentation](https://aa.usno.navy.mil/data/api)
- [USGS Gazetteer of Planetary Nomenclature: Moon](https://planetarynames.wr.usgs.gov/Page/MOON/target)
- [Astrospheric API](https://www.astrospheric.com/dynamiccontent/api_info.php)
- [Wikimedia API access policy](https://www.mediawiki.org/wiki/Wikimedia_APIs/Access_policy)
