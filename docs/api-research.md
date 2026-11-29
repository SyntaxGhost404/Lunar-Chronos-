# Lunar Chronos: API research and integration plan

Third edition, 29 November 2026. Lunar Chronos is a personal website with one user, opened mostly on an Android phone in Chrome or Edge, and hosted on Cloudflare Workers. That framing decides everything below:

- **Terms:** services limited to non-commercial use are fine.
- **Keys:** free personal API keys are fine. They live in Worker secrets, because the `workers.dev` address is publicly reachable even if only you use it.
- **Quotas:** small daily allowances are fine. One person never reaches them.

Every endpoint was requested live on 29 November 2026. "CORS" means a page on another origin may read the response; services without it are called through the site's own Worker.

## 1. Summary

The site answers what the Moon looks like and where it is in your sky. The best additions answer what you would ask next, standing outside with your phone:

1. **Can I see it right now?** Cloud cover by the hour (Open-Meteo) and a live infrared satellite view over your location (Meteosat through EUMETSAT, or Himawari and GOES through NASA).
2. **Where exactly is it?** A compass mode that turns the phone toward the Moon, with the screen kept awake.
3. **What am I looking at?** NASA's own hourly values and crater labels, and the spacecraft orbiting the Moon drawn on the disc. LRO, whose data built the Dial-A-Moon images, circles it every two hours.
4. **What is coming, from here?** Eclipses as seen from your location, the full moon near perigee on 24 December, visible ISS passes, tides if you are near a coast, asteroid flybys measured in lunar distances, and lunar calendar dates.
5. **Tell me when.** Push alerts from your Worker to your phone: a visible ISS pass, a clear sky while the Moon is up, an eclipse.

Already done: the phase panel shows the distance from your location to the Moon whenever a location is known, and the centre-to-centre distance only for the Greenwich reference (section 3).

Implemented on 29 November 2026, data only, with no new image or video feeds: hourly cloud cover (5.1), NASA's hourly values through the Worker (5.3, without crater labels), eclipses, planet meetings and the full moon near perigee as seen from your location (5.5), tides (5.9), asteroid flybys and the Deep Space Network (5.10), and the NOAA aurora chance (section 4). Sunset and twilight now shade the altitude chart. The infrared views, crater labels and spacecraft overlays are imagery and stay out, so NASA's Moon remains the only picture.

### Ranked for personal use

| # | Addition | Source | Path | Key | Effort |
|---|---|---|---|---|---|
| 1 | Cloud cover tonight, 92 days back to 16 ahead | Open-Meteo | Direct | None | M |
| 2 | Live infrared clouds over you | EUMETSAT EUMETView (Meteosat), NASA GIBS (Himawari, GOES) | Direct | None | S |
| 3 | NASA hourly values, future editions resolved automatically, crater labels | NASA SVS Dial-A-Moon | Worker (JSON), direct (labels) | None | S |
| 4 | Lunar spacecraft on the disc (LRO, Danuri) | NASA JPL Horizons | Worker | None | M |
| 5 | Sky events from your location; lunar calendars | Astronomy Engine; `Intl` calendars | On device | None | M |
| 6 | Find the Moon with the compass; screen kept awake | Device orientation, Screen Wake Lock | On device | None | S |
| 7 | Visible ISS passes and what is overhead now | N2YO, or elements plus satellite.js | Worker, or direct | Free N2YO key | S |
| 8 | Push alerts | Web Push from a Worker Cron Trigger | Worker | VAPID keys (self-made) | M |
| 9 | Tides near a coast | Open-Meteo Marine; Stormglass; NOAA in the US | Direct; Worker for Stormglass | Free Stormglass key | M |
| 10 | Asteroid flybys in lunar distances | NASA JPL Close Approach Data | Worker | None | S |
| 11 | Live Moon link from the Deep Space Network | NASA DSN Now | Direct | None | S |
| 12 | Sky brightness at your location | Lorenz 2024 light pollution atlas tiles | Direct | None | S |
| 13 | Moonrise over real terrain | Open Topo Data | Worker | None | L |
| 14 | Installable app; site locked to you | Web app manifest; Cloudflare Access | Config | None | S |

Effort: S is up to a day, M is one to three days, L is longer.

### What changed from the second edition

The second edition weighed licences for commercial use, traffic limits and per-IP quotas. None of those apply to one person, so these return as candidates:

- N2YO, with a free personal key.
- Stormglass, free at 10 calls a day for non-commercial use.
- EUMETSAT's viewer, now that personal non-commercial use is the case.
- Open Topo Data, at 1,000 calls a day.
- The Lorenz light pollution atlas, for personal use.

Advice about request budgets, KV write budgets and disclosing data flows to other visitors is gone.

## 2. Hosting facts that still matter

From the Cloudflare Workers documentation:

- **Routing:** `"run_worker_first": ["/api/*"]` runs the Worker only for API calls. Pages and media stay plain static files.
- **Visitor location:** every request carries `request.cf` with Cloudflare's estimate of your city, coordinates and time zone, on all plans. That is a useful first guess while GPS warms up.
- **CPU:** 10 ms per request. Parse large files in the browser, not in the Worker; the SWPC aurora grid is one example.
- **Locking the site:** Cloudflare Access can lock the `workers.dev` address to your email; its free plan covers up to 50 users. Behind Access the Cache API is unavailable, so store cached data in KV.
- **Push alerts:** Cron Triggers (up to 5 on the free plan) can run the alert checks.

## 3. Distance from you (implemented)

- **With a location:** when it comes from you (device fix, chosen city or coordinates), the panel shows **Distance from you**, from that location to the Moon's centre.
- **Without one:** the Greenwich reference shows **Earth distance**, centre to centre.
- **Accuracy:** checked against JPL Horizons for Dhaka and Greenwich. The part that depends on your position agrees to about 1 km (Dhaka, 00:00 UTC: −5,711 km app, −5,710 km JPL). Both figures carry a constant 23 to 28 km offset from JPL's lunar ephemeris, about 0.007%, which NASA's hourly distance could remove (5.3).
- **Live:** with a Dhaka fix the panel read 372,313 km while the Moon was 37.7° below that horizon; centre to centre was 368,402 km.

## 4. Endpoints verified on 29 November 2026

| Service | Result | Path |
|---|---|---|
| Open-Meteo Forecast, Archive, Marine | 200, CORS `*`; Marine returns nulls inland | Direct |
| EUMETView WMS `view.eumetsat.int/geoserver/ows`, layer `msg_iodc:ir108` | 200 PNG, CORS `*`; image over Bangladesh entirely grayscale | Direct |
| NASA GIBS geostationary infrared (GOES-East, GOES-West, Himawari) | 200 PNG, CORS `*`; 40 to 50 minutes behind real time | Direct |
| NICT Himawari `himawari8.nict.go.jp/img/D531106/latest.json` | 200, no CORS | Worker |
| Dial-A-Moon JSON | 200 in 0.38 to 0.59 s; CORS fixed to an unrelated origin; 2028 not published | Worker |
| SVS label overlay `label.NNNN.png` (2026, 2027) | 200 RGBA PNG | Direct |
| JPL Horizons (observer tables, lookup) | 200, no CORS; LRO `-85`, Danuri `-155`, CAPSTONE `-1176` | Worker |
| JPL Close Approach Data | 200, no CORS | Worker |
| DSN Now `eyes.nasa.gov/dsn/data/dsn.xml` | 200, CORS `*` | Direct |
| N2YO `api.n2yo.com/rest/v1/satellite/...` | Reachable; key required; no CORS | Worker |
| wheretheiss.at; NASA-listed TLE API | 200, CORS `*` | Direct |
| CelesTrak GP | Unreachable from the research network; worked from a second network | Worker |
| Stormglass `api.stormglass.io/v2/tide/extremes/point` | Reachable; key required; CORS reflects the caller | Worker (keeps the key private) |
| WorldTides | Reachable; key required; CORS `*` | Not recommended (paid after 100 credits) |
| NOAA CO-OPS | 200, CORS `*`; 3,502 tide stations (US) | Direct |
| SWPC K index forecast, OVATION | 200, CORS `*` | Direct |
| Lorenz atlas tiles `djlorenz.github.io/astronomy/image_tiles/tiles2024/tile_{z}_{x}_{y}.png` | 200 PNG, CORS `*` | Direct |
| Open Topo Data `api.opentopodata.org/v1/srtm90m` | 200, no CORS | Worker |
| USGS Moon WMS `planetarymaps.usgs.gov` | 200, CORS `*`; LROC WAC, LOLA, Kaguya layers | Direct |
| NASA Moon Trek WMTS | 200, CORS `*` | Direct |
| APOD `science.nasa.gov/wp-json/wp/v2/apod-basic` | 200, no key, CORS reflects the caller | Direct |
| NASA articles `science.nasa.gov/wp-json/wp/v2/posts?search=moon` | 200, CORS reflects the caller | Direct |
| NASA Image and Video Library | 200, CORS `*` | Direct |
| Aladhan Hijri calendar `api.aladhan.com/v1/gToH/{date}` | 200, CORS `*` | Direct |
| COBS comets `cobs.si/api/comet_list.api` | 200, no CORS | Worker |
| Launch Library 2 | 200, CORS `*` (15 calls an hour without a key) | Direct |
| 7Timer ASTRO; MET Norway | 200; 7Timer has no CORS; MET Norway asks for identification | Worker |

The legacy APOD API at api.nasa.gov goes offline on 1 December 2026, according to NASA's own catalogue. Mars Rover Photos is no longer listed.

## 5. Recommendations

### 5.1 Cloud cover tonight (Open-Meteo)

- **Request:** `https://api.open-meteo.com/v1/forecast?latitude=..&longitude=..&hourly=cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility&timeformat=unixtime&past_days=1&forecast_days=3`
- **Range:** up to 92 days back and 16 ahead in one call; older dates from `archive-api.open-meteo.com`. Free for non-commercial use.
- **UI:** grey cloud cells under the altitude curve, twilight shading computed on the device, and `Altitude 34.2° · Clouds 20%` in the readout.

### 5.2 Live infrared clouds over you

- **Europe, Africa, the Middle East and South Asia:** EUMETView's Meteosat Indian Ocean layer (`msg_iodc:ir108`), or `msg_fes:ir108` for the 0° disc.
  - A WMS `GetMap` for an 11° box around Dhaka returned a real cloud image: bright Bay of Bengal storms and Himalayan cloud on a dark background.
  - Every pixel was gray, so the image fits the colour rules with no filter.
- **Americas, East Asia and Oceania:** NASA GIBS Band 13. It is partly colour-enhanced, so apply `grayscale(1)`.
- **UI:** a small square image with its capture time, opened from Local sky. The two sources together cover the whole populated world.

### 5.3 NASA's hourly values through the Worker

- **Route:** `GET /api/moon?hour=` calls `svs.gsfc.nasa.gov/api/dialamoon/{hour}` and stores the answer in KV; an hour never changes.
- **Future editions:** the JSON names each new annual edition's frames, so the hand-kept list in `src/imagery.js` and the coming 2028 gap disappear.
- **NASA's figures:** sub-Earth point (libration), subsolar point, apparent diameter, position angle, eclipse obscuration.
- **Distance:** NASA's geocentric distance matches JPL. Adding the on-device location term removes the 23 to 28 km offset from Distance from you.
- **Labels:** the SVS label overlay (direct `<img>`, 2026 and 2027) names the craters along the terminator and the Apollo sites for the exact hour. It aligns with the 730 px frame when scaled by 730/1080 and centred.

### 5.4 Lunar spacecraft on the disc (JPL Horizons)

- **Verified from Dhaka, 29 November, 12:00 to 14:00 UTC, at 20-minute steps:**
  - LRO went around the Moon once in that window, cycling through hidden behind the Moon, beside the limb and in front of the disc. Offsets reached about 1,000″ from the centre, against a disc radius of about 970″.
  - Danuri followed the same pattern on its own orbit.
- **Route:** `GET /api/orbiters` asks Horizons for LRO (`-85`) and Danuri (`-155`) relative to the Moon from your location, for the next two hours at two-minute steps.
- **UI:** two small dots on the image, turned with Local horizon like the image itself, and hidden while behind the Moon. One line in the frame sheet: `LRO is behind the Moon. Back in 14 min.`
- **Why it fits:** LRO's terrain and imagery are what NASA used to render every Dial-A-Moon frame.

### 5.5 Sky events and lunar calendars (on device)

- **Library cost:** the extended Astronomy Engine subset (58.4 KB grows to 65.8 KB) adds libration, eclipses with local circumstances, perigee and apogee, twilight and planet separations.
- **Results for this week:**
  - Full moon 24 December 01:28 UTC, seven hours before perigee at 356,641 km.
  - Moon 1.75° from Jupiter on 30 November.
  - 2 August 2027 solar eclipse: 41.9% of the Sun covered from Greenwich, 94.7% from Cairo.
- **Lunar calendars, offline through `Intl`:** for 29 November 2026 the phone gives 19 Jumada II 1448 (Islamic, Umm al-Qura), 19 Kislev 5787 (Hebrew) and the 21st day of the Tenth Month (Chinese).
  - The Islamic date matches Aladhan exactly. Aladhan (keyless, CORS) is worth adding only for local moon-sighting adjustments.
  - A natural line in the calendar's day detail.
- **Meteor showers:** no meteor network publishes a JSON API. A bundled yearly list, with the Moon's interference computed on the device, covers it.

### 5.6 Find the Moon (compass) and keep the screen on

- **Compass:** Chrome on Android fires `deviceorientationabsolute`.
  - The compass heading is 360° minus `alpha`, corrected for screen orientation.
  - With the Moon's azimuth and altitude already computed, the phone can show `Turn 40° right · Raise 25°`, then a lime ring when it points at the Moon.
- **Wake lock:** the Screen Wake Lock API (`navigator.wakeLock.request('screen')`, Chrome for Android 84 and later) keeps the display on while you observe.
- **Cost:** neither needs a network or a key.

### 5.7 ISS passes and what is overhead

- **N2YO, with a free personal key** (1,000 calls an hour per its API page), called through the Worker:
  - `visualpasses/25544/{lat}/{lon}/{alt}/{days}/{minVisibility}` gives visible passes.
  - `above/{lat}/{lon}/{alt}/{radius}/{category}` lists what is overhead now.
- **Without a key:** elements from wheretheiss.at or the NASA-listed TLE API (both CORS `*`) with satellite.js 7.2.0 on the device. This was verified earlier: the propagated ISS position matched to 0.01°.
- **Near the Moon:** flag passes close to the Moon, which the app already locates.

### 5.8 Push alerts to your phone

- **How:** a Worker Cron Trigger checks conditions and sends Web Push to your subscribed phone, using a library built on Web Crypto that runs in Workers (PushForge). Chrome on Android shows the notification even with the browser closed.
- **Examples:** `ISS visible at 17:39, 23° high` · `Clear sky and the Moon is up` · `Partial eclipse starts in 30 min`.
- **Setup:** generate VAPID keys once, store the one subscription in KV, keep the private key as a Worker secret.
- **Caveat:** one report notes Chrome's push service rejects the older authorization header format. Use a library that sends the current one.

### 5.9 Tides near a coast

- **Open-Meteo Marine** (`sea_level_height_msl`, keyless, CORS):
  - Inland points return nulls, so the feature hides itself away from coasts.
  - Coastal points return a curve: Chittagong 2.86 m range, Lisbon 2.43 m, Sydney 1.51 m.
  - It is a model at about 8 km resolution, referenced to mean sea level.
- **Stormglass:** gives tide extremes with a free personal key, 10 calls a day for non-commercial use. Plenty if the Worker caches a week of extremes. Its free plan lists all parameters; confirm the extremes endpoint once you have the key.
- **United States:** NOAA CO-OPS station predictions, keyless.
- **UI:** one line in Local sky when data exists: `High tide 14:00 · Range 2.4 m`. Spring tides follow new and full moons, neap tides the quarters, so the phase and the tide line explain each other.

### 5.10 Asteroid flybys and the Deep Space Network

- **JPL Close Approach Data** through the Worker, refreshed daily:
  - 16 objects within 0.05 au in the next 30 days. The nearest is 2019 XF2, at 3.1 lunar distances on 4 December.
  - The unit is the Moon's own distance, which sits next to Distance from you.
- **DSN Now** (direct, CORS):
  - Shows when an antenna is talking to a spacecraft at the Moon. Earlier today Madrid's DSS-54 was tracking Danuri, aimed at azimuth 231°, elevation 58°, where the Moon was from Madrid.
  - An undocumented feed, so hide the line on any failure.

### 5.11 Sky brightness at your location

- **Source:** David Lorenz's 2024 atlas is published as map tiles with CORS `*`.
- **Method:** reading the pixel under your coordinates gives the atlas class, which maps to zenith sky brightness. Show it as a number or class name; the atlas colours never reach the screen.
- **Licence:** not stated on the atlas pages. For personal use, credit the atlas; ask the author before anything wider.
- **Relevance:** it matters more for stars than for the Moon, so it belongs in the location sheet rather than the dashboard.

### 5.12 Moonrise over real terrain

- **Source:** Open Topo Data's public API (SRTM 90 m) allows 100 points per call, one call a second and 1,000 calls a day.
- **Method:** 36 bearings at about ten distances is four calls. That yields your horizon profile, so moonrise and moonset can account for hills.
- **Limit:** buildings are not in the elevation model.

### 5.13 Make it yours: install and lock

- **Install:** the site has a theme colour but no web app manifest. Adding one (name, icons, `display: standalone`, dark background) lets Chrome on Android install it on the home screen as an app.
- **Lock:** Cloudflare Access can restrict the `workers.dev` address to your email, free.

### 5.14 Optional extras

| Candidate | Notes |
|---|---|
| APOD, new endpoint | Picture for a calendar date, no key. Show its `copyright` and `credit`. |
| NASA Moon articles | `science.nasa.gov/wp-json/wp/v2/posts?search=moon`: latest NASA Moon stories. Titles pass through `cleanLabel()`. |
| NASA Image and Video Library | Archive photos of the Apollo sites, which the label overlay also marks. |
| Lunar maps for a zoom view | USGS Moon WMS (LROC WAC, LOLA relief, Kaguya) and NASA Moon Trek, both CORS `*`. |
| Launch Library 2 | 18 upcoming launches to the Moon (`mission__orbit__name__icontains=lunar`). |
| COBS comets | Comets currently observed and active, through the Worker. |
| 7Timer ASTRO | Seeing and transparency every three hours, through the Worker. |
| MET Norway | Low, medium and high cloud plus fog, through the Worker with an identifying header. |
| In-The-Sky.org | Location-aware iCal files of sky events; no JSON. |
| `request.cf` | Cloudflare's city estimate as a first guess while GPS warms up. |

## 6. Considered and not recommended

| Candidate | Reason |
|---|---|
| Legacy APOD API | Offline from 1 December 2026; use the new endpoint. |
| Mars Rover Photos | Archived. |
| American Meteor Society API | Keys only for paid members. |
| WorldTides | 100 free credits once, then paid. Stormglass covers personal use free. |
| meteoblue seeing | Free key exists, but whether the API includes its seeing forecast is not documented; user reports call that forecast unreliable. |
| Astrospheric | Paid membership. |
| AstronomyAPI.com | Terms and limits not public; generated star charts would not match the site's look. |
| Light Pollution Map (lightpollutionmap.info) | No documented API. The Lorenz atlas covers it. |
| Global Meteor Network | No documented JSON API. |
| JPL Fireball | Rare events, little local value. |
| USNO API | TLS reset here and 503 from a second network. |
| Open Notify | Crew list frozen at mid-2024. |
| visibleplanets.dev | Returned longitude −80.62 for 0.00; same engine the app ships. |
| sunrise-sunset.org, MET Norway Sunrise | Duplicate on-device results. |
| SatNOGS DB | Unreachable from the research network; other element sources work. |
| Artemis tracking | Artemis III is a crewed Earth-orbit test, targeted for summer 2027. |
| BigDataCloud, Nominatim | The bundled city index and `request.cf` already name your location. |

## 7. Worker plan

```jsonc
{
	"name": "lunar-chronos",
	"main": "worker/index.js",
	"compatibility_date": "2026-11-28",
	"assets": { "directory": "./dist", "binding": "ASSETS", "run_worker_first": ["/api/*"] },
	"kv_namespaces": [{ "binding": "CACHE", "id": "<from wrangler kv namespace create>" }],
	"triggers": { "crons": ["*/15 * * * *"] }
}
```

| Route | Upstream | Key |
|---|---|---|
| `/api/moon?hour=` | Dial-A-Moon JSON | None |
| `/api/orbiters` | JPL Horizons | None |
| `/api/flybys` | JPL CAD | None |
| `/api/passes`, `/api/above` | N2YO | `N2YO_KEY` secret |
| `/api/tides` | Stormglass | `STORMGLASS_KEY` secret |
| `/api/horizon` | Open Topo Data | None |
| `/api/push/subscribe` | KV | VAPID keys as secrets |
| Cron every 15 minutes | Alert checks, then Web Push | VAPID keys |

Rules:

- Return the last cached value with its age when an upstream fails.
- The service worker does not intercept `/api/*`, so these calls stay live.

## 8. Implementation notes

- **Text:** third-party strings pass through `cleanLabel()`, which removes emoji and dashes.
- **Visuals:** existing tokens only (lime and olive greys), grayscale imagery, new icons drawn in `graphics.js` at stroke width 1.6.
- **Time:** prefer Unix times. SWPC `time_tag` values carry no zone and are UTC.
- **Tests:** parsers get Node tests with saved fixtures, no live calls.

## 9. Open issues

1. **Future editions:** frame URLs still come from a hand-kept list. Add NASA's 2028 edition ID when published, or adopt `/api/moon` (5.3).
2. **Wikimedia fallback:** repeated requests from one IP get 429. It is already the last resort.

## 10. Credits for personal use

- **Open-Meteo:** CC BY 4.0; credit it.
- **NASA (SVS, JPL, GIBS, DSN, APOD, articles, images):** credit the source. NASA's insignia and logotype need permission. APOD and some library images belong to their photographers.
- **EUMETSAT:** credit it on the satellite image.
- **N2YO, Stormglass, the Lorenz atlas, Launch Library 2, CelesTrak, COBS, 7Timer, MET Norway:** credit each where its data appears.
- **Astronomy Engine and satellite.js:** MIT; keep their licence headers.

## 11. Sources

- Cloudflare: [request.cf](https://developers.cloudflare.com/workers/runtime-apis/request/#incomingrequestcfproperties), [limits](https://developers.cloudflare.com/workers/platform/limits/), [Cache API](https://developers.cloudflare.com/workers/runtime-apis/cache/), [Access for Workers](https://developers.cloudflare.com/workers/configuration/cloudflare-access/), [Zero Trust plans](https://www.cloudflare.com/plans/zero-trust-services/), [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
- NASA: [API catalogue](https://api.nasa.gov/), [APOD endpoint](https://science.nasa.gov/wp-json/wp/v2/apod-basic), [SVS Dial-A-Moon](https://svs.gsfc.nasa.gov/help/#dial-a-moon-api), [JPL Horizons](https://ssd-api.jpl.nasa.gov/doc/horizons.html), [JPL CAD](https://ssd-api.jpl.nasa.gov/doc/cad.html), [Earthdata geostationary imagery](https://earthdata.nasa.gov/news/blog/view-earth-every-10-minutes-geostationary-imagery), [media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/)
- EUMETSAT: [data policy](https://www-cdn.eumetsat.int/files/2026-01/45173%20-%20Data_Policy.pdf)
- Weather and tides: [Open-Meteo terms](https://open-meteo.com/en/terms), [Open-Meteo Marine](https://open-meteo.com/en/docs/marine-weather-api), [Stormglass](https://stormglass.io/), [NOAA CO-OPS API](https://tidesandcurrents.noaa.gov/api/), [MET Norway terms](https://docs.api.met.no/doc/TermsOfService)
- Satellites: [N2YO API](https://www.n2yo.com/api/), [CelesTrak usage policy](https://celestrak.org/usage-policy.php), [satellite.js](https://github.com/shashwatak/satellite-js)
- Sky and terrain: [Lorenz light pollution atlas](https://djlorenz.github.io/astronomy/lp/), [Open Topo Data](https://www.opentopodata.org/), [SWPC aurora](https://www.swpc.noaa.gov/products/aurora-30-minute-forecast), [In-The-Sky.org calendar](https://in-the-sky.org/newscal.php)
- Device features: [deviceorientationabsolute (Chrome)](https://developer.chrome.com/blog/device-orientation-changes), [Device Orientation spec](https://www.w3.org/TR/orientation-event/), [Screen Wake Lock](https://developer.mozilla.org/docs/Web/API/Screen_Wake_Lock_API), [PushForge](https://github.com/draphy/pushforge)
- Other: [Aladhan API](https://aladhan.com/islamic-calendar-api), [Launch Library 2](https://thespacedevs.com/llapi), [Astronomy Engine](https://github.com/cosinekitty/astronomy), [American Meteor Society API](https://www.amsmeteors.org/members/imo_api/), [meteoblue free API](https://docs.meteoblue.com/en/weather-apis/free-weather-api/overview), [Artemis III plans](https://www.nasa.gov/missions/artemis/artemis-iii/nasa-outlines-preliminary-artemis-iii-mission-plans/)
