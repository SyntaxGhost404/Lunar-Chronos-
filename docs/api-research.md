# Lunar Chronos: API research and integration plan

Second edition, 29 November 2026, written after the move to Cloudflare Workers. Every endpoint below was requested live that day. Browser behaviour was checked in Chromium. "CORS" means the response carried an `Access-Control-Allow-Origin` value a page on another origin can use. Requests came from a datacenter network, so hosts that reset such connections are marked unverified rather than down.

## 1. Summary

The move to Workers changes what is possible. The site was a set of static files; it can now also run a small Worker script on `/api/*`. That Worker can call services that browsers cannot reach (no CORS), keep API keys secret, send the identifying headers some services require, cache upstream data in KV, and read the visitor's approximate location from Cloudflare itself. Pages and media stay static, and Cloudflare serves static requests free and without limit.

The strongest additions, in order:

1. **A localized first paint.** Cloudflare attaches the visitor's approximate city, coordinates and time zone to every request (`request.cf`, all plans). The page can open near the visitor instead of at Greenwich before any permission prompt, with no third-party service involved.
2. **Can I see it from here tonight?** Hourly cloud cover from Open-Meteo under the altitude chart, with twilight shading.
3. **NASA's own numbers, every year.** Through the Worker, the Dial-A-Moon JSON becomes readable. It supplies NASA's hourly libration, apparent size and distance, and resolves new annual editions automatically, which removes the 2028 problem.
4. **Tides for coastal visitors.** The Moon's most tangible effect on Earth. Open-Meteo Marine returns tide heights for coastal points and nothing for inland points, so the feature appears only where it applies.
5. **What is coming up, from here.** Eclipses with local circumstances, the full moon of 24 December near perigee, the Moon near planets, visible ISS passes and asteroid flybys measured in lunar distances.

Already done in this round: the phase panel shows the distance from the visitor's own location to the Moon whenever a location is known, and the centre-to-centre figure only for the Greenwich reference (section 3).

### Ranked recommendations

| # | Service | Owner | Path | What leaves the device | What it adds | Effort |
|---|---|---|---|---|---|---|
| 1 | `request.cf` | Cloudflare | Worker | Nothing new (Cloudflare already terminates the connection) | City, coordinates and time zone for the first paint | S |
| 2 | Open-Meteo Forecast and Archive | Open-Meteo | Direct | Coordinates rounded to 2 decimals | Hourly cloud cover, 92 days back to 16 days ahead, older dates from the archive | M |
| 3 | Dial-A-Moon JSON | NASA SVS | Worker | Nothing | NASA hourly values, automatic future editions; pairs with the SVS label overlay | S |
| 4 | Astronomy Engine, extended subset | Library (MIT) | On device | Nothing | Twilight, eclipses with local circumstances, perigee full moons, conjunctions, libration fallback | M |
| 5 | Open-Meteo Marine, NOAA CO-OPS | Open-Meteo, NOAA | Direct | Rounded coordinates | Tide times and range near the coast; spring and neap tides tied to the phase | M |
| 6 | ISS elements and satellite.js | wheretheiss.at, NASA-listed TLE API, CelesTrak | Direct, or Worker with a schedule | Nothing | Visible ISS passes and passes near the Moon | M |
| 7 | SWPC K index and OVATION | NOAA | Direct | Nothing | Aurora chance for the observer's grid cell, only when plausible | S |
| 8 | JPL Close Approach Data | NASA JPL | Worker | Nothing | Asteroid flybys in lunar distances, next to the distance figure | S |
| 9 | DSN Now | NASA | Direct | Nothing | Live line when an antenna is talking to a spacecraft at the Moon | S |
| 10 | APOD (new endpoint) | NASA | Direct | Nothing | Picture for a calendar date | S |
| 11 | 7Timer ASTRO | 7Timer | Worker | Rounded coordinates | Seeing and transparency for telescope users | S |
| 12 | MET Norway Locationforecast | MET Norway | Worker | Rounded coordinates | Cloud layers and fog with a commercial-use licence | M |
| 13 | NASA Image and Video Library | NASA | Direct | Nothing | Archive photos of Apollo sites | S |
| 14 | Launch Library 2 | The Space Devs | Worker | Nothing | Next launches to the Moon | S |
| 15 | GIBS geostationary infrared | NASA | Direct | Coarse map tile | Clouds now (Americas, East Asia, Oceania only) | M |
| 16 | Open-Meteo Elevation | Open-Meteo | Direct | Coordinates around the observer | Moonrise over real terrain | L |

Effort: S is up to a day, M is one to three days, L is longer. "Direct" means the browser can call the service itself (HTTPS and CORS verified). "Worker" means it goes through the site's own `/api/*` route.

## 2. What Cloudflare Workers adds, and what it costs

From the Cloudflare Workers documentation (current edition) and live checks.

### 2.1 Capabilities

- **Visitor location without a third party.** Every inbound request carries `request.cf` with `city`, `region`, `regionCode`, `country`, `continent`, `latitude`, `longitude`, `postalCode`, `metroCode` and `timezone`. The documentation lists these under "All plans have access to". Cloudflare publishes the same object at `workers.cloudflare.com/cf.json`; for the research network it returned Columbus, Ohio, 39.96, −83.00, `America/New_York`. It is IP-based and city level: right for a first guess, never a replacement for the device fix.
- **Calls browsers cannot make.** A Worker's `fetch` ignores CORS, so JPL, 7Timer and the Dial-A-Moon JSON become usable.
- **Secrets and headers.** Keys live in Worker secrets, never in the page. The Worker can send the identifying `User-Agent` that MET Norway and others require.
- **Static stays static.** With `"run_worker_first": ["/api/*"]`, only API calls invoke the Worker. Every page, script, image and clip is still served as a static asset.
- **Storage and schedules.** KV stores small cached responses. Cron Triggers refresh data on a schedule, for example CelesTrak's two-hour cycle.

### 2.2 Free plan limits that shape the design

| Limit | Workers Free |
|---|---|
| Worker requests | 100,000 a day, then Error 1027. Static asset requests are free and unlimited. |
| CPU time | 10 ms per request, and per Cron Trigger run |
| Subrequests | 50 per request |
| Memory | 128 MB |
| Cron Triggers | 5 per account |
| KV | 100,000 reads, 1,000 writes, 1,000 deletes a day; 1 GB stored |
| Static assets | 20,000 files, 25 MiB each (the site uses 238 files) |

Consequences:

- Keep Worker code to fetch, cache and small JSON transforms. Never parse SWPC's 924 KB OVATION grid in the Worker; the browser can fetch it directly.
- The documentation promises working Cache API operations on custom domains. On `*.workers.dev` it is not clearly documented, so cache in KV, or add a custom domain.
- KV writes are the scarcest resource. Cache by hour or by rounded cell, never per visitor.

### 2.3 Privacy effect

A Worker proxy hides the visitor's IP address and referrer from the upstream service, and it can round coordinates before they leave Cloudflare. For services the browser could call directly, that is optional; going direct spreads requests across visitors' IPs, which keeps per-IP limits such as Open-Meteo's comfortable.

## 3. Distance from the visitor (implemented)

The phase panel's distance figure now follows the rule you set.

- When the observing location comes from the visitor (device fix, city or coordinates), it shows **Distance from you**: from that location to the Moon's centre (`observerDistance` in `astronomy.js`).
- For the Greenwich reference, it shows **Earth distance**, centre to centre.
- The Data sources sheet and README say which is which.

Accuracy, checked against JPL Horizons for Dhaka and Greenwich every six hours on 29 and 30 November:

| Quantity | Agreement with JPL |
|---|---|
| Altitude, Moon above the horizon | Within 0.05° |
| Location term (topocentric minus centre to centre) | Within about 1 km (Dhaka 00:00 UTC: −5,711 km app, −5,710 km JPL) |
| Both distances | A constant 23 to 28 km offset from JPL's lunar ephemeris, about 0.007% |

The location term is what changes as the Moon crosses the sky: up to about 6,400 km between the Moon overhead and on the horizon. Deployed live: with a Dhaka fix the panel read "Distance from you: 372,313 km" while the Moon was 37.7° below the horizon, against "Earth distance: 368,402 km" for Greenwich. The offset can be removed later with NASA's hourly distance (section 5.3).

## 4. Endpoints verified on 29 November 2026

| Endpoint | Result | Path |
|---|---|---|
| Dial-A-Moon JSON `svs.gsfc.nasa.gov/api/dialamoon/{time}` | 200; CORS fixed to `https://tempo.multiverse.music`; 0.38 to 0.59 s; 2028 still clamps to `2027-12-31T23:00` | Worker |
| SVS label overlay `.../frames/1920x1080_16x9_30p/labels/label.NNNN.png` | 200 PNG | Direct (`<img>`) |
| Open-Meteo Forecast, Archive | 200, CORS `*` | Direct |
| Open-Meteo Marine `sea_level_height_msl` | 200, CORS `*`; nulls for inland points | Direct |
| NOAA CO-OPS predictions and station list | 200, CORS `*`; 3,502 tide prediction stations | Direct |
| SWPC K index forecast, OVATION | 200, CORS `*` | Direct |
| DSN Now `eyes.nasa.gov/dsn/data/dsn.xml` | 200, CORS `*` | Direct |
| NASA Image and Video Library | 200, CORS `*` | Direct |
| APOD, new: `science.nasa.gov/wp-json/wp/v2/apod-basic` | 200, no key, CORS reflects the caller's origin; latest 25 entries or `?date=` | Direct |
| APOD, legacy: `api.nasa.gov/planetary/apod` | 200 today; NASA's catalogue says it goes offline on 1 December 2026 | Avoid |
| NeoWs, DONKI via api.nasa.gov | 200, CORS `*` with `DEMO_KEY` (30 an hour, 50 a day per IP) | Worker with a key |
| JPL Close Approach Data, Horizons | 200, no CORS header | Worker |
| 7Timer ASTRO | 200, no CORS header | Worker |
| MET Norway Locationforecast `complete` | 200, CORS `*`; terms prefer a proxy and require identification | Worker |
| wheretheiss.at elements; NASA-listed TLE API | 200, CORS `*` | Direct |
| CelesTrak GP | Unreachable from the research network; returned data from a second network earlier today | Worker with a schedule |
| Moon Trek WMTS tiles | 200, CORS `*` | Direct |
| Cloudflare `workers.cloudflare.com/cf.json` | 200 | Reference only |

NASA's API catalogue (`api.nasa.gov/assets/json/apis.json`) currently lists APOD, NeoWs, DONKI, EONET, EPIC, Exoplanet, GIBS, InSight, Image and Video Library, Open Science Data Repository, Satellite Situation Center, SSD/CNEOS, Techport, TechTransfer, TLE API and the Moon, Mars and Vesta Trek WMTS. The Mars Rover Photos API is no longer listed.

## 5. Recommendations

### Tier 1

#### 5.1 Open near the visitor (`request.cf`)

- **Route:** `GET /api/where` returns `{ city, region, country, latitude, longitude, timezone }`, coordinates rounded to two decimals.
- **Use:** only when there is no saved location and no device fix yet. The header reads `Estimated from your network` above the city name. The device fix replaces it as soon as it arrives.
- **Cross-check:** if `request.cf.timezone` differs from the browser's own time zone (a VPN or a distant carrier gateway), fall back to the time-zone default city (section 5.4).
- **Distance figure:** an estimate is a known location, so the panel shows Distance from you. Even 100 km of error moves that figure by at most about 100 km.
- **Cost:** one Worker request per visit without a saved location.

#### 5.2 Cloud cover at the observing site (Open-Meteo)

- **Request:** `https://api.open-meteo.com/v1/forecast?latitude=51.48&longitude=0.00&hourly=cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility&timeformat=unixtime&past_days=1&forecast_days=3`
- **Range:** `past_days` up to 92 and `forecast_days` up to 16 in one call. Older review dates come from `archive-api.open-meteo.com/v1/archive`.
- **Terms:** free for non-commercial use under 10,000 calls a day; data CC BY 4.0. The same limit already covers the city search.
- **Time:** use `timeformat=unixtime`. Default ISO strings carry no zone.
- **UI:** a cloud strip under the altitude curve (grey cells, no new colour), twilight shading from the Sun's altitude computed on the device, and `Altitude 34.2° · Clouds 20%` in the chart readout.
- **Privacy:** round coordinates to two decimals and say so in Data sources.

#### 5.3 NASA's hourly values through the Worker (Dial-A-Moon JSON)

- **Route:** `GET /api/moon?hour=2026-11-29T08` calls `svs.gsfc.nasa.gov/api/dialamoon/{hour}` and caches the answer in KV under that hour.
- **What it unlocks:**
  - **Future editions without code edits.** When NASA publishes 2028, the JSON names the new frame URL. Today the browser builds URLs from a hand-kept list.
  - **NASA's figures:** sub-Earth point (libration), subsolar point (terminator), apparent diameter, position angle, eclipse obscuration.
  - **JPL-grade distance.** NASA's 06:00 UTC figure (367,955 km) equals JPL Horizons. Adding the on-device location term to it would remove the 23 to 28 km offset from Distance from you.
- **Pairs with:** the hourly SVS label overlay for 2026 and 2027 (`label.NNNN.png`), which names the craters along the terminator and the Apollo sites. It needs no Worker.
- **Caching:** an hour never changes, so a cached hour can be kept indefinitely. Visitors cluster near the present, so KV writes stay low.

#### 5.4 On-device sky events (no API)

- **Library cost:** add `Libration`, the lunar and local solar eclipse searches, `SearchLunarApsis`, `SearchAltitude`, `GeoVector`, `AngleBetween` and `Elongation` to the vendored Astronomy Engine subset: 58.4 KB grows to 65.8 KB.
- **Results for this week:**
  - Full moon 24 December 01:28 UTC, seven hours before perigee at 356,641 km.
  - Moon 1.75° from Jupiter on 30 November.
  - 2 August 2027 solar eclipse: 41.9% of the Sun covered from Greenwich, 94.7% from Cairo.
  - Penumbral lunar eclipse on 20 February 2027.
- **Meteor showers:** no meteor network publishes a documented JSON API, so bundle the yearly shower list at build time. Compute the radiant altitude and the Moon's interference on the device: `Geminids · peak 14 Dec · Moon 25% lit`.
- **Clock check:** compare the device clock with the `Date` header of any same-origin response. Live mode depends on the device clock, so warn when they differ by more than a minute.
- **Time-zone default:** with no other location, pick the most populous bundled city in the browser's time zone.

### Tier 2

#### 5.5 Tides near the coast

- **Global:** `marine-api.open-meteo.com/v1/marine?...&hourly=sea_level_height_msl&timeformat=unixtime`. Verified results:
  - Inland points return nulls (Dhaka, Madrid).
  - Coastal points return a full curve (Chittagong 2.86 m range, Lisbon 2.43 m, Sydney 1.51 m).
  - Near Dover, highs came 13 hours apart, about one tidal cycle.
- **Model caveats (from Open-Meteo):** 0.08° (about 8 km) resolution, referenced to mean sea level, "not suitable for coastal navigation".
- **United States:** NOAA CO-OPS gives station predictions to the minute, for example The Battery, New York: high 04:38 UTC, 1.38 m. Find the nearest of 3,502 stations on the device, and pass `application=` as NOAA asks.
- **Connection to the Moon:** spring tides follow new and full moons, neap tides fall near the quarters. The phase panel and the tide line explain each other.
- **UI:** one line in Local sky, shown only when data exists: `High tide 14:00 · Range 2.4 m`.

#### 5.6 Visible ISS passes

- **Elements:** wheretheiss.at (`/v1/satellites/25544/tles`) or the NASA-listed TLE API (`tle.ivanstanojevic.me/api/tle/25544`). Both have CORS `*`.
- **Through the Worker:** CelesTrak on a two-hour Cron Trigger into KV. Its policy: data updates every two hours, download once per update, stop on any non-200. CelesTrak ran out of five-digit catalogue numbers on 11 July 2026, so anything beyond the ISS should use OMM.
- **Computation:** satellite.js 7.2.0 on the device (23.4 KB subset). Passes are computed locally; no coordinates are sent.
- **UI:** an Upcoming row, `ISS · 17:39 · 23° · WSW to E`, flagged when the station passes near the Moon.

#### 5.7 Aurora chance (NOAA SWPC)

- **Data:**
  - `services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json` (6.9 KB).
  - `services.swpc.noaa.gov/json/ovation_aurora_latest.json` (158 KB compressed): a 360 by 181 grid, refreshed every five minutes.
- **In the browser, not the Worker:** the CPU limit rules out parsing the grid there.
- **Format change:** SWPC switched the K index files to objects on about 31 March 2026.
- **UI:** shown only above about 5% at the visitor's cell, with `Bright moonlight` when the Moon is high and full.

#### 5.8 Asteroid flybys in lunar distances (JPL CAD)

- **Route:** `GET /api/flybys` calls `ssd-api.jpl.nasa.gov/cad.api?dist-max=0.05&date-min=now&date-max=%2B30&sort=dist`, refreshed daily into KV by a Cron Trigger.
- **Today's answer:** 16 objects within 0.05 au in the next 30 days. The nearest is 2019 XF2, at 3.1 lunar distances on 4 December.
- **Connection to the Moon:** the unit is the Moon's own distance, shown right beside Distance from you: `2019 XF2 · 4 Dec · 3.1 lunar distances`.
- **Alternative:** NeoWs has the same data with a key, kept in a Worker secret.

#### 5.9 Live Moon link (DSN Now)

- **Data:** `eyes.nasa.gov/dsn/data/dsn.xml` (7 KB, CORS `*`).
- **Verified earlier today:** Madrid's DSS-54 was tracking Danuri at 364,000 km, aimed at azimuth 231°, elevation 58°. The Moon's computed position from Madrid was 231.6°, 58.7°.
- **Caveat:** an undocumented feed. Parse it defensively and hide the line on any failure.

### Tier 3

| Candidate | Notes |
|---|---|
| APOD, new endpoint | `science.nasa.gov/wp-json/wp/v2/apod-basic?date=` needs no key. Fits the calendar day detail. Many images are third-party copyrighted, so always show `copyright` and `credit`. Not localized. |
| 7Timer ASTRO | Seeing (1 to 8), transparency (1 to 8) and cloud cover (1 to 9) every three hours for 72 hours. Through the Worker, cached per rounded cell. A small hobby service, so hide it on failure. |
| MET Norway | `complete` returns total, low, medium and high cloud plus fog. CC BY 4.0 including commercial use. The Worker must send an identifying `User-Agent`, honour `Expires` and `If-Modified-Since`, and truncate coordinates to four decimals. The licensing-safe replacement for Open-Meteo if the site becomes commercial. |
| NASA Image and Video Library | Archive photos for the six Apollo sites, with lit or dark status computed on the device. Show photos in grayscale. |
| Launch Library 2 | `mission__orbit__name__icontains=lunar` returned 18 upcoming Moon-bound launches. Anonymous use allows 15 requests an hour per IP; through a daily KV cache the Worker makes one call a day. Show date precision (`NET 2027`). |
| GIBS geostationary infrared | GOES-East, GOES-West and Himawari only, 40 to 50 minutes old. No coverage for most of Europe, Africa and the Middle East. Apply `grayscale(1)`. |
| Open-Meteo Elevation | A horizon profile from terrain samples, so moonrise can account for mountains. Sends points around the observer. |

## 6. Considered and not recommended

| Candidate | Finding | Reason |
|---|---|---|
| Legacy APOD (`api.nasa.gov/planetary/apod`) | NASA catalogue: offline 1 December 2026 | Use the WordPress endpoint instead. |
| Mars Rover Photos | Removed from NASA's catalogue | Archived. |
| American Meteor Society API | Keys only for paid members and invited organizations | Not free. |
| JPL Fireball | Free, no CORS | Rare events; little local value. |
| Global Meteor Network | No documented JSON API | Use a bundled yearly list (5.4). |
| Light pollution (lightpollutionmap.info and others) | No documented free keyed API found | Also barely affects Moon viewing. |
| meteoblue seeing | Free tier exists; seeing package inclusion not confirmed | Verify before use. |
| Astrospheric | Paid membership | Not free. |
| EUMETSAT EUMETView | Embedding terms unclear; site policy non-commercial | Would fill the GIBS gap only with confirmed terms. |
| Nominatim (OpenStreetMap) | Public server discourages periodic app use; one request a second | `request.cf` and the bundled city index cover naming. |
| BigDataCloud reverse geocoding | Policy forbids server-side calls | Redundant now. |
| N2YO | Key required; the Worker would send visitor coordinates | On-device passes are better. |
| USNO API | TLS reset here, 503 from a second network | Unreliable, and duplicates on-device results. |
| Open Notify | Crew list frozen at mid-2024 | Stale. |
| visibleplanets.dev | Returned longitude −80.62 for 0.00 | Bug; same engine the app ships. |
| sunrise-sunset.org, MET Norway Sunrise | Work | Duplicate on-device results. |
| SatNOGS DB | Unreachable from the research network | Unverified, and other element sources work. |
| SDO latest Sun image | 200, no CORS | Tangential, and colour imagery. |
| NASA What's Up | Monthly pages, no feed found | A static link would do. |
| Artemis tracking | Artemis III is now a crewed Earth-orbit test, targeted for summer 2027 | No lunar trajectory to show. |

## 7. Worker blueprint

```jsonc
{
	"name": "lunar-chronos",
	"main": "worker/index.js",
	"compatibility_date": "2026-11-28",
	"assets": { "directory": "./dist", "binding": "ASSETS", "run_worker_first": ["/api/*"] },
	"kv_namespaces": [{ "binding": "CACHE", "id": "<created with wrangler kv namespace create>" }],
	"triggers": { "crons": ["15 */2 * * *", "40 3 * * *"] }
}
```

| Route | Upstream | Cache | Notes |
|---|---|---|---|
| `/api/where` | `request.cf` | None | One per visit without a saved location |
| `/api/moon?hour=` | Dial-A-Moon JSON | KV, per hour, kept | 0.4 to 0.6 s upstream |
| `/api/flybys` | JPL CAD | KV, daily cron | Small JSON |
| `/api/iss` | CelesTrak OMM | KV, two-hour cron | Respect the usage policy |
| `/api/seeing?cell=` | 7Timer | KV, three hours per 0.5° cell | Optional |
| `/api/clouds?cell=` | MET Norway | KV, until `Expires` | Only if the site becomes commercial |

Rules:

- Answer `/api/*` with short JSON and `Cache-Control` headers.
- Return the last cached value with its age when an upstream fails.
- Never forward the visitor's IP or exact coordinates.
- The service worker does not intercept `/api/*`, so these calls stay live.

## 8. Implementation notes

- **Text:** third-party strings pass through `cleanLabel()` (`location.js`), which removes emoji and dashes. Prefer numbers the app formats over prose.
- **Visuals:** new graphics use the existing tokens (lime and olive greys); imagery gets `grayscale(1)`; icons join `graphics.js` at stroke width 1.6.
- **Time:** prefer Unix times. SWPC `time_tag` values carry no zone and are UTC.
- **Offline:** cache last good responses with a fetch time; hide sections quietly when data is missing.
- **Disclosure:** each provider gets a row in Data sources stating what is sent.
- **Tests:** Node tests per parser with saved fixtures, no live calls.

## 9. Open issues in the current code

1. **Future editions:** frame URLs come from a hand-kept list in `src/imagery.js`. When NASA publishes 2028, add its edition ID, or adopt `/api/moon` (5.3), which removes the list.
2. **Wikimedia fallback:** repeated requests from one IP get 429. It is already the last resort.
3. **Model offset:** both distance figures carry the 23 to 28 km offset described in section 3.

## 10. Licensing and attribution

| Source | Terms | Credit |
|---|---|---|
| Open-Meteo (Forecast, Archive, Marine, Elevation, Geocoding) | CC BY 4.0 data; free API for non-commercial use under 10,000 calls a day | Link to open-meteo.com |
| NOAA SWPC, NOAA CO-OPS | US government works | Name the NOAA office |
| NASA SVS, GIBS, DSN Now, Image Library, APOD | NASA media guidelines: factual use with credit, no implied endorsement, insignia and logotype need permission. Many APOD and some library images are third-party copyrighted. | Name the specific source; show APOD `copyright` |
| NASA JPL (CAD, Horizons) | Public JPL data services | NASA/JPL |
| MET Norway | CC BY 4.0, commercial use allowed | Per MET Norway's crediting page |
| 7Timer | Free service; terms not published in detail | Credit 7Timer |
| CelesTrak, wheretheiss.at, TLE API | CelesTrak usage policy; the others not reviewed in detail | Credit each |
| Launch Library 2 | Free with rate limits, The Space Devs terms | The Space Devs |
| Cloudflare `request.cf` | Part of the Workers platform | None needed |
| Astronomy Engine, satellite.js | MIT | Keep licence headers |

## 11. Sources

- Cloudflare Workers documentation: [request.cf properties](https://developers.cloudflare.com/workers/runtime-apis/request/#incomingrequestcfproperties), [limits](https://developers.cloudflare.com/workers/platform/limits/), [pricing and KV](https://developers.cloudflare.com/workers/platform/pricing/), [Cache API](https://developers.cloudflare.com/workers/runtime-apis/cache/), [static assets routing](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/), [HTML handling](https://developers.cloudflare.com/workers/static-assets/routing/advanced/html-handling/)
- [NASA API catalogue](https://api.nasa.gov/), [APOD WordPress endpoint](https://science.nasa.gov/wp-json/wp/v2/apod-basic)
- [NASA SVS Dial-A-Moon](https://svs.gsfc.nasa.gov/help/#dial-a-moon-api), [Moon Phase and Libration 2026](https://svs.gsfc.nasa.gov/5587/), [2027](https://svs.gsfc.nasa.gov/5691/)
- [JPL Horizons API](https://ssd-api.jpl.nasa.gov/doc/horizons.html), [JPL Close Approach Data API](https://ssd-api.jpl.nasa.gov/doc/cad.html), [JPL Fireball API](https://ssd-api.jpl.nasa.gov/doc/fireball.html)
- [Open-Meteo terms](https://open-meteo.com/en/terms), [Marine API](https://open-meteo.com/en/docs/marine-weather-api)
- [NOAA CO-OPS Data API](https://tidesandcurrents.noaa.gov/api/), [metadata API](https://tidesandcurrents.noaa.gov/mdapi/latest/)
- [SWPC aurora forecast](https://www.swpc.noaa.gov/products/aurora-30-minute-forecast), [SWPC JSON changes](https://www.spaceweather.gov/news/scn-upcoming-json-modifications-and-changes)
- [MET Norway terms](https://docs.api.met.no/doc/TermsOfService), [FAQ](https://docs.api.met.no/doc/FAQ)
- [CelesTrak usage policy](https://celestrak.org/usage-policy.php), [satellite.js](https://github.com/shashwatak/satellite-js), [Astronomy Engine](https://github.com/cosinekitty/astronomy)
- [Launch Library 2](https://thespacedevs.com/llapi)
- [American Meteor Society API](https://www.amsmeteors.org/members/imo_api/), [Global Meteor Network data notes](https://aquarid.physics.uwo.ca/~pbrown/realtime-data.html)
- [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/), [BigDataCloud fair use](https://www.bigdatacloud.com/support/fair-use-policy-for-free-client-side-reverse-geocoding-api)
- [meteoblue free API](https://docs.meteoblue.com/en/weather-apis/free-weather-api/overview), [Astrospheric API](https://www.astrospheric.com/dynamiccontent/api_info.php), [EUMETSAT data policy](https://www-cdn.eumetsat.int/files/2026-01/45173%20-%20Data_Policy.pdf)
- [Artemis III plans](https://www.nasa.gov/missions/artemis/artemis-iii/nasa-outlines-preliminary-artemis-iii-mission-plans/), [NASA What's Up](https://science.nasa.gov/skywatching/whats-up)
- [NASA images and media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/)
