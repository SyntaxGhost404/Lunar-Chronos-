# Lunar Chronos

A mobile and desktop lunar observatory. The browser opens at the current instant and requests a high-accuracy location. If no precise fix arrives within 15 seconds, it accepts a network position. A device fix is named after the nearest bundled city within 25 km, found on the device, and no coordinates are sent anywhere. If permission is unavailable, the app identifies Greenwich as the reference location. City search, decimal coordinates, and an optional time zone override are available in the location menu. A manual selection is remembered on the device.

## Run

Use Node.js 22 or later. The source includes its fonts, astronomy library, city index, and lunar media.

```sh
npm run dev
```

Open `http://localhost:4173`. For a production build, run `npm run build` and serve the contents of `dist/` using HTTPS. `npm start` builds and serves a local production preview. No API keys or dependency installation are required.

## Deploy to Cloudflare Workers

The site is served as [Workers static assets](https://developers.cloudflare.com/workers/static-assets/). `wrangler.jsonc` builds `dist/` before each deploy. Deploying needs Node.js 22.12 or later and an API token that can edit Workers scripts.

```sh
CLOUDFLARE_API_TOKEN=... npm run deploy
```

Set `CLOUDFLARE_ACCOUNT_ID` as well if the token can reach more than one account. With Workers Builds, use `npx wrangler deploy` as the deploy command; no separate build command is needed.

Cloudflare answers `/index.html` with a redirect to `/`. The service worker stores the page under `/`, loads the page and its code from the network whenever it can, and keeps the stored copy for offline use. A browser that installed the earlier worker recovers on its second visit after this release is deployed.

## Observation

- The clock follows the current instant. The hour controls, date chooser, calendar, and upcoming phase rows can select another instant. **Go live** resumes the device clock.
- **Local horizon** rotates the celestial-north-up frame using the Moon’s topocentric parallactic angle. The reticle marks celestial north, east, south, and west. The image is a geocentric rendering. It does not simulate observer-specific changes in libration, local terrain, clouds, or atmospheric distortion.
- **Distance from you** runs from the observing location to the centre of the Moon, so it shrinks as the Moon climbs. The Greenwich reference shows the distance between the centres of Earth and the Moon instead.
- The chart shows apparent lunar altitude for one civil day at the observing site. The solid curve is above the horizon. Use the pointer or the keyboard slider to inspect the samples. Azimuth is measured clockwise from true north. Rise and set account for the lunar limb and standard refraction.
- NASA normally publishes hourly frames. Near a lunar eclipse, the app also checks for a timestamp-matched minute frame and displays it when available. The source control shows the UTC frame time and archive number. For 2026 and 2027 the application also carries each year’s complete sequence in small seekable clips. Each clip holds 120 frames. Only the selected five-day segment is requested. Exact cached frames and phase references have distinct labels.
- The service worker can reopen the app offline after its first visit. Online, pages and code always come from the host. Calculations, the bundled city index, and the phase reference atlas work offline. Previously cached clips provide hour-specific images. The browser can evict stored files when storage is limited.

## Data and credits

- [NASA Dial-A-Moon](https://svs.gsfc.nasa.gov/help/#dial-a-moon-api) and the [Moon Phase and Libration gallery](https://svs.gsfc.nasa.gov/gallery/moonphase/). Visualizations by Ernie Wright, NASA’s Scientific Visualization Studio, using Lunar Reconnaissance Orbiter terrain and imagery. Local stills, lower-resolution offline copies, and seekable clips are grayscale crops of the [2026](https://svs.gsfc.nasa.gov/5587/) and [2027](https://svs.gsfc.nasa.gov/5691/) north-up editions. The public annual movies are also available through Wikimedia Commons.
- [Astronomy Engine](https://github.com/cosinekitty/astronomy) 2.1.19, Don Cross, MIT. The local ES module includes its license.
- [Open-Meteo Geocoding](https://open-meteo.com/en/docs/geocoding-api) for city searches. Its free hosted service is for noncommercial use. [GeoNames](https://www.geonames.org/) provides place data under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The local index selects and reformats 628 cities and their administrative regions.
- [@photostructure/tz-lookup](https://github.com/photostructure/tz-lookup) 11.8.0, CC0, supplies the local time zone lookup. Browsers supply IANA civil time and daylight saving rules. Geographic time zones near a boundary can be overridden under Coordinates.
- Geist and IBM Plex Mono are bundled with their font licenses under `public/assets/fonts/`.
