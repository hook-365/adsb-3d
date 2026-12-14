# Changelog

All notable changes to ADS-B 3D are documented here.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

---

## [Unreleased]

### Fixed

- **The aircraft shape button fades with the rest of the UI.** It stayed lit in the top corner while the spin hid everything around it (#22).
- **Procedure data moves to a new FAA edition on the day it takes effect.** The FAA's "current" edition can lag the changeover by days, which left the airport card saying the data was out of date. The daily refresh now also asks for the "next" edition and uses it once its date has arrived.

---

## [0.16.1] - 2026-12-11

### Fixed

- **The map credit no longer floats mid-screen.** On a narrow or heavily zoomed window the credit sits above the footer, and it stayed up there after the spin faded the rest of the UI. It now drops to the bottom corner while the UI is hidden and comes back up when it wakes. It also wraps instead of running off the left edge (#22).

### Security

- **`/stats/database` no longer lists the database's tables.** The endpoint is reachable through the viewer's `/api/` proxy without a login, and it returned the name and size of every table in the `public` schema. It now returns only the total size, the compression state and the two row counts. Nothing in the viewer used the list. Found by a network scan of a live install.
- **The docs now say what a public install exposes.** The reverse proxy section of the configuration guide lists the backend APIs that anyone who can load the viewer can call without a login, and where to put a login if you want one. The `docker run` example for `track-service` binds its port to `127.0.0.1` instead of every interface.
- **Python services on a current base image.** `track-service`, `acars-service` and `weather-service` now build from `python:3.11.18-slim` (was `python:3.11.13-slim`, last rebuilt August 2025), picking up five rounds of Python security fixes and the current Debian packages. No code changes.

---

## [0.16.0] - 2026-12-09

### Added

- **Air refueling tracks.** There's a new `Refueling tracks` toggle (Settings, Map, Navigation; off by default, US only) that draws the published military refueling tracks on the ground with their names. When a military aircraft is flying along one, its card says so ("On refueling track AR-321") and names whoever is in formation with it.
- **ACARS Drama messages on the aircraft card** (`JUMPSEAT_API_KEY`, off without one). Select an aircraft and its card lists what crew and dispatch typed to or from it in the last 24 hours, as heard by the [ACARS Drama](https://acarsdrama.com) network. It needs no ACARS receiver of your own, so it works on Explore too. Most aircraft have nothing typed to them in a day, so the section only shows up when there's something to read. You bring your own Jumpseat key (free if you feed them); the container keeps it out of the browser and asks ACARS Drama at most 10 times a minute (#20).
- **A key for the airport label colours.** The dot on an airport label is the weather there (green VFR, blue MVFR, red IFR, magenta LIFR), and nothing said so. The airport card now lists all four with what they mean and lights up the current one, and hovering a label shows its category.

### Changed

- **Planes fly into the storms now.** An aircraft used to be drawn on top of a 3D storm no matter where it was. Now it goes into and behind the weather: a storm hides what's behind it and is hidden by what's in front of it.
- **Routes need your contact.** Origin and destination lookups stay off until `ROUTE_API_CONTACT` is your email or a site, on adsb-3d and on track-service. Routes come from adsb.im, which one person runs for free, and they ask every install to say who runs it (#16). **If your routes disappear after this update, set `ROUTE_API_CONTACT` and restart.** The container log tells you the same thing at start, and nothing else is affected.
- **The Route line toggle tells you when it can't work.** If the server has no route contact, the toggle shows off, won't switch on, and says why. Your own setting is kept for when it comes back.
- **Explore polls every 10 seconds at the fastest.** The aggregators behind Explore are free community services, so let's be polite to them. `EXPLORE_POLL_S` below 10 is raised to 10 (the container log says so). You can still make it slower.
- **Docs.** The README is a lot shorter, and `docker-compose.example.yml` is now the one example with every setting in it: what's required at the top, everything optional below. It defaults `FEEDER_URL` to an IP and no longer publishes the track-service and database ports.

### Fixed

- **A giant, flat E-2 or C-2.** The Hawkeye and the Greyhound were drawn about sixty times too big, lying flat across the map, on the ground and in the air. Their drawing is traced at a different scale from every other one and we ignored the note that says so. They're the right size now (#21).
- **3D storms hidden by 3D terrain.** Over ground higher than about 500 m (Denver, the mountains around Los Angeles) the terrain was drawn right over the storms above it, on a monitor and in a headset. A storm is now only hidden by a mountain that's actually in front of it (#19).
- **Centre boundaries under the terrain.** With 3D terrain on, the control centre outlines could end up at sea level after a page load or a feed switch. They now rebuild once the terrain has loaded, like the other ground layers.

---

## [0.15.1] - 2026-11-18

### Security

- **nginx updated to 1.30.7**, patched against NGINX2Root (CVE-2026-123007, CVE-2026-123633, CVE-2026-123634, CVE-2026-121810, CVE-2026-113425), five remote code execution flaws in nginx disclosed on 2026-11-18. The image was on nginx 1.29, which gets no fix. It serves plain HTTP without HTTP/2, HTTP/3 or the mail proxy, so the main HTTP/2 flaw was not reachable in the image itself, but it does use the nginx resolver, which one of the five is in. Update now. If a reverse proxy in front of it runs nginx (Nginx Proxy Manager, NPMplus, SWAG), update that too: it is the one facing the internet.

### Fixed

- **VR/AR airspace names** stay upright and only turn to face you, like the aircraft card, instead of tilting with your head (#19).
- **VR hand menu** is no longer drawn over by airspace names or the aircraft card (#19).
- **Ground vehicles** no longer log an extrusion error, and their flat ground icon is drawn (#19).
- The browser console no longer shows a 404 for `/cifp/manifest.json` while the bundled procedure data is current (#19).
- **3D storms in VR/AR** are drawn at half resolution each way and scaled up, so they cost about a quarter of what they did in a headset (#19). Both eyes are marched in one pass before the frame is drawn, instead of interrupting each eye's drawing.
- **Entering VR/AR** is retried once when the headset refuses the first request, as the Steam Frame does right after leaving a session (#19).
- **Explore motion**: aircraft no longer pause and then catch up. Every second poll was answered from the proxy's cache with the same data, so positions changed every 20 s on a 10 s setting; each poll now gets fresh data.

---

## [0.15.0] - 2026-11-16

Airports, published procedures and a busy scope at about twice the frame rate. Click an airport label for its card; click an aircraft to see what it is doing.

### Added

- **Airports**: runways drawn where they lie and ICAO labels coloured by flight category (VFR, MVFR, IFR, LIFR). Click a label for the airport card: runways with the wind on each (which end it favours, headwind and crosswind), the METAR decoded and raw, the TAF, radio frequencies, and the traffic at the field. The card minimizes to a pill. Runways and labels are on by default; approach paths are a toggle under Settings, Map.
- **Airport ground detail**: zoom in on any of 420 major airports for its taxiways, aprons, terminals and gate numbers (OpenStreetMap). On by default.
- **Published procedures** (US): each runway end draws the real final of its instrument approach in place of a generic three-degree path, and the ones traffic is flying are brighter. The airport card lists every approach, arrival (STAR) and departure (SID); click one to draw it with its fixes and altitudes. It stays drawn while the card is minimized. From the FAA's CIFP, cycle shown in the card. Not for navigation.
- **Runways in use worldwide**: outside the US, approach paths brighten from traffic lined up on the runway.
- **What an aircraft is doing**: the aircraft card's first row says it in words, such as "Final for runway 12R at KMSP · 5 NM out", "KKILR4 arrival into KMSP · next GREAK", "Taxiing at KMSP" or "Holding or circling". Inferred from its track, the runways and the published procedures.
- **Alerts**: emergency toasts are now kept in a log behind a small pill at the top of the screen, so one you missed is still there; click an entry to select the aircraft. New triggers: squawks 7400 (unmanned, lost link) and 7777 (military intercept), a watchlist of callsigns, registrations or hex codes (`RCH*` matches any ending), and optionally military aircraft coming onto the scope. An emergency sound is available, off by default. Settings, Aircraft, Alerts.
- **Route line**: the selected aircraft's scheduled route is drawn from its origin to its destination.
- **Airways, navaids and fixes** (US): low and high airways at the heights they are flown, VORs and NDBs with frequencies, and the named fixes along the airways. Toggles under Settings, Map, Navigation.
- **Centre boundaries** (US): outlines of the control centres as a toggle, and a Centre row on the aircraft card saying whose airspace it is in.
- **Winds aloft** (`ENABLE_WINDS_ALOFT`, off by default): forecast wind as filled arrows at a chosen height with the speed on each. The aircraft card gains a wind row with the head or tail wind, and an estimate of true airspeed and Mach. From Open-Meteo, proxied and cached hourly.
- **Pilot reports** (toggle): turbulence and icing reports from the last two hours as markers at the height they were made; click one for the report as filed. Mostly a US product.
- **Airspace in the headset**: a wrist-menu page for airspace, TFRs, runways and approaches, and airspace names drawn in VR and AR.
- **Loading toast**: a note at the top of the screen names what is still loading (3D storms, weather radar, airspace, TFRs).

### Changed

- **Busy scopes are about twice as fast**: aircraft bodies are drawn in one batch per shape and all trails in one, instead of a draw per aircraft ([#18](https://github.com/hook-365/adsb-3d/issues/18)). With about 800 aircraft on a desktop, draw calls fell from 742 to 83 and the frame rate went from 20 to 39 fps.
- **New defaults for new installs**: 3D terrain is on, the altitude scale is 1x (true scale) instead of 4x, and airspace labels are off. Existing browsers keep their settings.
- **Sharper map by default**: high-res tiles are now on for new installs, and a new patch of finer tiles follows the camera when it is near the ground. Both are toggles under Settings, Map.
- **Special use airspace follows its published hours**: MOAs and restricted areas outside their times of use are drawn fainter, and the info card says where the clock stands. Areas activated only by NOTAM are left as they were.
- **Labels are cheaper to move**: the camera turning over a busy scope no longer repaints every label.
- **`?perf=1`** logs frame time and draw calls to the console every five seconds.

### Fixed

- **Aircraft on the ground sit on the ground** with 3D terrain on. Parked and taxiing aircraft, low traffic, trails, approach paths and the selection ring no longer hover over the map up close.
- **Smooth motion** no longer pauses and jumps, or steps backward, when position updates arrive unevenly; aircraft speed up or slow down slightly instead.
- **Ground labels** (airports, navaids, fixes, airspace) fade while an aircraft passes in front of them, instead of covering it.
- **Labels** no longer flicker at the view edge or the label-density fade while the camera moves.
- **3D storms**: finer sampling inside the storm reduces the grain seen in a headset ([#18](https://github.com/hook-365/adsb-3d/issues/18)); clear air around and above it is skipped. In a headset the storm no longer paints over the selected aircraft's card.

### For self-hosters

- **Procedure data stays current**: the container rebuilds approaches, airways and navaids from each new 28-day FAA edition by itself (`ENABLE_DATA_REFRESH`, default on), so they no longer wait for a new image. Set it to `false` to keep the data the image shipped with.
- **Larger image**: about 120 MB, up from about 75 MB. It now carries Python for the data refresh and the airport data.
- **New outbound requests from the container**, all cached and none from browsers: aviationweather.gov (METAR, TAF, pilot reports), the FAA (one check a day for a new data edition), and Open-Meteo only when winds aloft are enabled.

---

## [0.14.2] - 2026-11-15

### Changed

- **Shared aircraft links** zoom in on the aircraft instead of opening on the whole scope.

---

## [0.14.1] - 2026-11-15

### Added

- **Temporary flight restrictions** (US): active and upcoming TFRs as 3D volumes, live from the FAA. Click a label for the NOTAM. Toggle under Settings, Map.

### Fixed

- **Ground icons** no longer turn jagged at a distance, most visible in a headset ([#18](https://github.com/hook-365/adsb-3d/issues/18)).

---

## [0.14.0] - 2026-11-15

### Added

- **3D airspace** (US only): Class B, C, D and special use airspace drawn as volumes. Toggles under Settings, Map. Not for navigation.
- **Airspace info card**: click an airspace label to frame it and see its limits, shelves and who is inside.
- **US city search** in Explore: about 3,100 cities.
- **Airport search** in Explore: ICAO or IATA code or name ("KMSP", "ATW").
- **Minneapolis** in Explore; curated cities match their airport codes ("msp").
- **`EXPLORE_FALLBACK_PROVIDER`**: a second Explore provider that takes over while the first fails.
- **Data scripts**: `scripts/build-airspace.py`, `build-cities.py` and `build-airports.py` regenerate the bundled data.

### Changed

- **One feed picker**: receivers and Explore places in a single searchable list.
- **Closer camera**: zoom to near ground level, wheel zooms to the cursor, free camera slows near the ground.
- **Spin** switches back to orbit; the free camera stops a spin.
- **Phones**: settings and the aircraft list no longer open on top of each other.
- The docked title card is only as wide as its content.

### Fixed

- **Lightning**: no more white square flickering at the centre of the scope.
- **Weather**: 3D storms no longer drag the frame rate down up close, and clear skies cost nothing.

---

## [0.13.4] - 2026-11-14

### Added

- **VR/AR reset**: hold A/X for a second, or use Reset view in the wrist menu, to bring a lost map back in front of you at default size.
- **Controls page** in the wrist menu: what each stick and button does in the current movement mode.

### Changed

- **Settings panel reworked**: tabs instead of collapsing sections, short group headings, and buttons for either/or choices. Explanations are hidden until you press "?".

### Fixed

- Recentering in AR no longer leaves the diorama box behind with nothing in it.
- Place scope gives up on headsets that cannot detect surfaces, so it no longer blocks trigger presses.

---

## [0.13.3] - 2026-11-13

### Added

- **ACARS history**: browse and search 30 days of messages in the ACARS panel.
- **Chatter filter**: show only messages typed by crew or dispatch.

### Fixed

- Clicking an ACARS message from an aircraft out of range no longer opens another aircraft.
- The ACARS panel's minimize button is easier to hit on phones.

---

## [0.13.2] - 2026-11-09

### Changed

- Severe cells show hail only. Rotation markers are gone.
- Weather refresh has a 2 minute floor.
- weather-service image is `amd64` and `arm64` only.

### Fixed

- Map credit no longer overlaps the altitude legend.

---

## [0.13.1] - 2026-11-09

### Fixed

- First published images with 3D weather, Explore and the free camera.

---

## [0.13.0] - 2026-11-06

### Added

- **3D storms** from NOAA radar. US only.
- **More weather layers**: precipitation, freezing level, hail, lightning.
- **Weather radar** overlay from RainViewer.
- **Explore**: watch traffic over about 85 cities.
- **Free camera**: fly anywhere.
- **Docked panels** by default. Glass is still there.
- **Emergency alerts** on 7500 / 7600 / 7700.
- **What's new**: this note, once per version.
- Reduced motion follows the OS setting.
- Deselecting returns to your previous view.

### Changed

- Vertical scale defaults to 4x.
- Aircraft markers keep a constant on-screen size.
- Ground icons sit on the drawn terrain.
- Route cache keeps answers for 24 h.
- Trails end at the marker with smooth motion on.

### Fixed

- Footer no longer covers the map credit.
- 3D storms drew as flat curtains on phones.

---

## [0.12.2] - 2026-11-05

### Added

- **Update check.** Self-hosted installs had no way to learn a release
  existed, which is why months-old instances were still hammering adsb.im
  with the pre-0.12 route batching
  ([#16](https://github.com/hook-365/adsb-3d/issues/16)). The container
  (never the browser) now asks the GitHub releases API once a day and
  writes `/update.json`; the settings panel shows an "Update available"
  link beside the version and a dot on the gear when a newer release
  exists. One request per deployment per day, no viewer IPs, no CSP
  change. `ENABLE_UPDATE_CHECK=false` turns it off.

---

## [0.12.1] - 2026-10-28

### Fixed

- **One version number, everywhere.** adsb.im's maintainer noticed our
  requests arriving as `adsb-3d/1.0`, `adsb-3d/0.11` and `adsb-3d/0.12` on
  the same day ([#16](https://github.com/hook-365/adsb-3d/issues/16)). The
  `1.0` had been a placeholder in the nginx config since the first commit
  and in both Python services' metadata; the real version lived only in
  `package.json`. A repo-root `VERSION` file is now the single source of
  truth: every image copies it at build time, and the settings panel, the
  `/api` and `/acars-api` root endpoints, the nginx `User-Agent` (adsb.im,
  tile providers, tile pre-cache) and track-service's
  `adsb-3d/<version> track-service` agent all report it. Non-release builds
  carry build metadata (`0.12.1+a1b2c3d`, `+local`). `scripts/release.sh`
  cuts releases and CI refuses to publish when `VERSION`, `package.json`
  and the tag disagree.
- **Your contact, not ours.** The nginx route and tile proxies had the
  project author's email hardcoded in the `User-Agent`, so every install
  identified itself to adsb.im as the author. The viewer now reads
  `ROUTE_API_CONTACT` (same variable track-service already used) and sends
  no contact when it is unset, with a warning at start. Please set it.

### Changed

- track-service and acars-service images build from the repository root
  (`context: .` + `dockerfile: <service>/Dockerfile`) so they can share
  `VERSION`. Only matters if you build from source; published images are
  unchanged in use.
- The settings panel header shows the running version.

---

## [0.12.0] - 2026-10-28

Lighter on adsb.im. Routes in this project come from
[adsb.im](https://adsb.im), a one-person hobby service, and its
maintainer asked route API callers to batch, use http and identify
themselves ([#16](https://github.com/hook-365/adsb-3d/issues/16)).
Thanks to [@dirkhh](https://github.com/dirkhh) for running it and for
the clear, friendly ask.

### Added

- **Shared route cache.** track-service now serves `/routeset`: a
  cache shared by every open viewer, so adsb.im is asked about a
  callsign at most once per 4 hours no matter how many browsers are
  open, and unknown callsigns from all viewers are collected for 60 s
  and sent in one request. nginx sends `/routeset` there and falls back
  to the direct adsb.im proxy on live-only installs. `/api/routeset/stats`
  shows viewer requests vs upstream calls. Set `ROUTE_API_CONTACT` on
  track-service to put your contact in the User-Agent.

### Changed

- **Route lookups batch for a minute.** The first unknown callsign starts
  a 60 s window and everything seen before it fires goes out together,
  instead of a request per new flight after 300 ms. Selecting an aircraft
  no longer sends its own request; it waits on the batch.
- **Route requests go over plain http** and identify the project with a
  contact in the User-Agent, as adsb.im asked.

---

## [0.11.2] - 2026-09-30

Routes you can trust a little more. Thanks to
[@rknobbe](https://github.com/rknobbe) for the report (#15).

### Fixed

- **No routes for registration callsigns.** adsb.im maps a callsign to
  the route that flight number normally flies, so a private or GA
  aircraft flying under its registration (N484EM) got an old trip from
  its history. Route lookups now only run for airline-style callsigns
  (three-letter airline code, then a digit), and other aircraft show no
  route. (#15)
- **Doubtful routes are easier to spot.** The small "?" beside a route
  adsb.im can't square with the aircraft's position is now an
  "Unverified" label, in the detail panel and the stereo panel. (#15)

---

## [0.11.1] - 2026-09-30

Flight routes for everyone. Thanks to [@rknobbe](https://github.com/rknobbe)
for asking (#15).

### Fixed

- **Routes show up on live-only installs.** Origin and destination in
  the detail panel used to come from track-service, so installs without
  historical playback never showed them. Lookups now go straight to
  adsb.im through the main container's nginx (a new `/routeset` proxy,
  POST-only and rate-limited), no track-service needed. (#15)
- **Doubtful routes are marked as doubtful.** Each lookup now sends the
  aircraft's real position, so adsb.im can check the route against it.
  Routes that don't fit (stale schedules, reused callsigns) are dimmed
  with a "?" and a tooltip instead of shown as fact. (#15)
- **Multi-stop flights show the leg being flown.** A flight number that
  covers several legs (e.g. DAL-PHX-LAS) shows the current leg, with
  the full chain on hover. (#15)

### Removed

- **track-service `/route/{callsign}` and `/route/batch`.** Nothing
  calls them anymore; route lookups live in the frontend and nginx.

---

## [0.11.0] - 2026-09-28

Aircraft glide now. Big thanks to [@auggiesoft](https://github.com/auggiesoft)
for contributing smooth motion (#14).
Thanks as well to [@rknobbe](https://github.com/rknobbe) for the
reports behind the settings and airship fixes (#12, #13).

### Added

- **Smooth motion.** (#14, thanks @auggiesoft) Aircraft glide between position updates instead of
  stepping once per feed tick. Each aircraft is shown about one update
  interval in the past (1.2x its own cadence, 1-12 s) and interpolated
  between its last two real fixes; late data freezes at the newest fix
  rather than extrapolating, and a gap far beyond the aircraft's usual
  cadence snaps instead of gliding across unobserved sky (a sustained
  slower cadence is re-learned after three such gaps). Live mode only;
  historical playback is unchanged. `Settings -> Smooth motion`
  and the wrist menu toggle it, default on.
- **Per-tab settings and feed.** Each browser tab keeps its own settings
  and active feed, so two tabs can show different views side by side,
  and a reload keeps that tab's choices. New tabs start from the most
  recent change made in any tab. (#12)

### Fixed

- **Balloons stand up, and blimps are blimps.** tar1090's balloon is a
  side-view drawing, so the extruded marker lay on its side. Balloons
  are now an upright envelope with a basket, and airships get a finned
  hull with a gondola that follows the track. Airships reporting emitter
  category B2 (the Goodyear blimps, anything described as an airship, or
  any type code other than `BALL`) no longer render as balloons. (#13)

- **Live-only installs stop calling a track-service that isn't there.**
  With `ENABLE_HISTORICAL` off, the local feed no longer tries the
  `/api/ws/live` socket, trail backfill or route lookups (each was a 502
  and an nginx "could not be resolved" log line), and the Live/Historical
  strip is hidden since there is nothing to play back. A shared
  historical link opened on such an install stays live. Remote feeds
  with their own track-service are unaffected. (#12)
- **Settings no longer switch themselves back between tabs.** Every tab
  saved its whole settings object whenever it was hidden or closed, so
  an older tab could silently revert a change made in another one (3D
  terrain turning itself off after it had worked). Tabs now write only
  the keys they changed. (#12)

---

## [0.10.0] - 2026-09-22

Closes out the VR/AR work in issue #6. Another big thanks to
[@tyzbit](https://github.com/tyzbit), who hardware-tested every VR/AR
release and fix on a Quest 3, from the first stereo view through this
one.

### Fixed

- **Follow-mode zoom moves the right way.** Zooming while following an
  aircraft used to scale the world about the map origin, which shoved
  the aircraft sideways; inside the diorama box, follow then dragged it
  back over about a second. Zoom now pins to the box center in the
  diorama, so the aircraft grows in place, and to the headset otherwise,
  so the aircraft moves along your line of sight.

### Changed

- **3D performance pass.** Aimed at XR sessions that ran poorly at every
  quality setting.
  - The basemap draws as 4x4-tile chunks with canvas atlases instead of
    one mesh per tile, and tiles in the far corners of the scope are
    culled, so there are far fewer draw calls.
  - Terrain meshes use fewer segments at high-res zoom and beyond 120 NM,
    with edge pinning so neighbouring tiles meet without cracks. High-res
    terrain no longer fetches elevation tiles it never uses.
  - Aircraft markers use a Lambert material instead of a physically based
    one.
  - XR controllers, the wrist menu, locomotion and AR placement load
    lazily, only on devices that report WebXR support.
  - nginx serves the hashed `/assets/` build output with a one-year
    immutable cache.

---

## [0.9.3] - 2026-09-14

Issue #6 round 5, from tyzbit's Quest 3 re-test of the desk diorama.

### Added

- **Vertical scale setting.** A new "Vertical scale" choice in the Map
  section picks the altitude exaggeration: True (1x), 4x, or 12x (the
  value the scene always used). True scale fits a proportioned altitude
  column into an AR diorama. Changing it reloads the page, like the curve
  slider, because trails, terrain and heatmap geometry bake the mapping
  in. The footer legend reads "true scale" at 1x with a balanced curve.

### Changed

- **"Altitude scale" slider renamed "Altitude emphasis".** It only skews
  vertical space toward low or high altitudes under a fixed ceiling and
  never changed the scale, which the old name implied.
- **XR info card is upright and sits clear of the aircraft.** The card is
  now a plane instead of a screen-aligned sprite: inside a headset it only
  turns to face you and never tilts or rolls with the head. It is anchored
  at its bottom edge and lifted above the marker by a gap that grows with
  the card when it scales up for distance, so it no longer parks on top of
  the selected model. In desktop side-by-side stereo the card also pitches
  toward the camera so a top-down view never sees it edge-on.
- **Deselecting disarms "Follow random aircraft".** Clearing the selection
  used to be undone a moment later by the next random pick. The toggle now
  switches off on deselect and re-arms in one press. An aircraft dropping
  off the feed still triggers a new pick.

---

## [0.9.2] - 2026-09-07

### Added

- **ACARS position pings on the map.** When a message carries a GPS
  position — from its own position field or a decoded position report — a
  fading ring now pings that spot on the map, independent of whether the
  aircraft is on ADS-B. Datalink traffic lights up across the whole region,
  well beyond receiver range. Rendered from a small recycled pool, themed
  with the ACARS colour, diorama-clipped, and toggled by a new "ACARS
  position pings" setting (Map section, default on; gated by the ACARS
  feature toggle).

- **ACARS message decoding.** acars-service now decodes message content into
  a human-readable summary shown above the raw text in the detail card and
  the docked panel. Tier 1 (our own parsers): FANS/ARINC-618 position
  reports (`#M1x POS…` and the common `#DFB…` route+position form),
  in-range/arrival messages, and weather requests — rendered as e.g.
  "over ROBBY at 02:19:48Z, 44.077°N 89.963°W, FL320, next KBULL ETA
  02:23:23Z, SAT −38°C, wind 259°/39kt". Tier 2 (ATS datalink): CPDLC,
  ADS-C and AFN messages are recognized and labelled with their ground
  facility; when vdlm2dec attaches a libacars decode it is passed through
  and summarized. Decodes are computed at ingest, stored in a new `decoded`
  JSONB column, and returned by every REST endpoint and the WS stream, so
  history and bootstrap show them too. The ATS accent colour distinguishes
  controller-pilot messages from ops/position decodes.

- **Docked ACARS panel replaces the full-page browser modal.** A round
  📡 button in the top-right cluster (with a live message-count badge)
  opens a scrolling live-message panel docked under the HUD card, with
  search, label filter, clickable rows that select the aircraft, and a
  `–` minimize button — the same restore-button-and-minimize grammar as
  the aircraft list. The HUD `acars` chip is now a status indicator only.
  Open/closed persists per browser (desktop only). The panel and its
  button follow ACARS health, so both hide during historical playback
  and on feeds without ACARS and return when live ACARS does.

- **ACARS badge on the 3D label, plus summaries on every selected-
  aircraft surface.** Aircraft with buffered datalink messages wear a
  small `A` badge on their scene label (same predicate as the list
  tag). The detail card's ACARS header shows the newest label and age;
  the desktop-stereo panel and XR billboard draw an
  `ACARS · N · label age` line so headset users see it too. An ACARS
  arrival now forces a label refresh even when the aircraft's position
  hasn't changed, and toggling the ACARS setting re-derives labels.

- **`CARTO_API_KEY` and on-screen basemap attribution.** CARTO now
  requires a (free) API key on its raster basemaps and its terms
  forbid server-side proxying or caching and require one key per
  deployment, so the Carto Dark / Voyager layers are fetched by the
  browser directly from CARTO's CDN with the key (rendered into
  `config.js` as `MAP_CONFIG.cartoApiKey`, never into nginx). A
  permanent bottom-right attribution line credits the active
  provider (OpenStreetMap + CARTO on CARTO layers, as their terms
  require; OSM / OpenTopoMap / Esri / VFRMap otherwise). Without a
  key the two CARTO entries disappear from the settings picker and the
  wrist menu and a persisted CARTO choice degrades to OpenStreetMap.

- **Aircraft photo on the XR billboard and stereo panel (issue #6 round
  4).** The in-headset label and the desktop-stereo card now show the
  selected aircraft's planespotters photo with photographer credit,
  cover-cropped into a corner box. Canvas textures need same-origin
  images (cross-origin taints the canvas and the WebGL upload throws),
  so photo URLs are rewritten onto the existing nginx `/photos/` proxy;
  the loader and the drawing treatment are shared between both surfaces
  (`CanvasPhoto`, `drawCoverPhoto`) so they can't drift.

- **Auto-orbit speed steps and a footer orbit button.** `autoOrbit` is
  now a speed in deg/s (off / 3 / 6 — issue #6 round 4: "Maybe 2
  speeds?") instead of a boolean, with a localStorage migration; the
  wrist row cycles the steps and the desktop panel got a stop-list
  slider. Desktop also gained a labeled "orbit" button next to
  share/recenter that toggles the same setting and stays lit while
  orbiting — a first cut lived in the detail panel header, which
  disappears on deselect and left the camera "stuck orbiting" with no
  control in sight. Clearing the selection on desktop now stops the
  orbit outright (XR's selection-independent desk-ornament orbit is
  exempt).

- **Aircraft-list minimize button (sidebar consistency).** The list
  header now has the same minimize (–) control as the detail panel;
  the floating top-right button no longer morphs into an ✕ while the
  panel is open — it hides entirely and returns as the live-count chip
  when collapsed, so both sidebars share one grammar: header button to
  shrink, compact chip to restore.

- **`DNS_RESOLVER` environment variable.** Overrides the nginx
  `resolver` address (default `127.0.0.11`, Docker's embedded DNS) for
  runtimes like Kubernetes where hand-edits to the generated config were
  being clobbered by the template re-render on every boot (issue #6
  feedback).

- **High-resolution basemap tiles and XR auto-orbit (issue #6 round 3,
  Quest 3 hardware feedback).** New `hiResTiles` setting fetches the
  basemap one zoom level sharper (4x the tiles for the same coverage,
  desktop and XR alike — no reason to gate a sharper map to headsets
  only); the tile grid's coverage math is now parametrized on the actual
  zoom requested instead of a `DEFAULT_ZOOM`-only constant, so the bump
  doesn't silently under-cover `RANGE_NM`. New `autoOrbit` setting slowly
  yaws the view around the followed aircraft (or the scope center) in
  XR — reusing the existing pivot-preserving turn math, paused by any
  stick input for that frame — and drives desktop OrbitControls' own
  `autoRotate` around the same follow-cam target for near-free desktop
  parity. New `followRandomAircraft` companion setting: with XR follow
  on, if the followed aircraft drops off the feed, automatically pick
  another visible one instead of sitting on a stale selection. All three
  have wrist-menu rows and desktop panel rows; i18n in en/de/es.

- **Diorama-size control on the wrist menu (issue #6 hardware
  feedback).** The diorama box's width was previously desktop-panel-only;
  page 4 of the wrist menu now has an AR-only row next to the clip
  toggle, writing through the same `dioramaSize` setting the panel and
  the live box already read. (The follow-mode zoom fix that originally
  shipped alongside this row turned out to be a no-op — see the round-3
  entry under Fixed for the real one.)

### Changed

- **The ACARS panel and the aircraft detail card no longer overlap.** Both
  dock to the left column, so selecting an aircraft now auto-collapses the
  ACARS panel to its button (the detail card already lists that plane's
  ACARS); deselecting restores it to whatever the user had. Clicking the
  ACARS button while a plane is selected still reopens it explicitly. The
  suppression is separate from the user's open/closed preference, so it
  isn't remembered as a manual close.

- **CARTO tiles are no longer proxied or pre-cached.** The three nginx
  CARTO proxy blocks and the CARTO entries of the boot-time tile
  pre-cache are gone; the entrypoint deletes any leftover
  `/tiles/dark`, `/tiles/carto_voyager`, `/tiles/carto_light` cache
  directories from older images on every start. All other basemaps,
  the FAA charts and terrain keep going through the nginx tile proxy.

- **One-time `acarsMessages` reset.** The setting spent months
  meaningless while no ACARS backend existed, and a stored `false`
  could silently hide the chip forever; it now also gates the badge,
  panel and summaries. The settings loader re-applies the default once
  per browser (marker `adsb3d_acars_reset_v1`); the next toggle
  persists normally. Self-hosters who had deliberately turned ACARS
  off will see it come back on once.

### Fixed

- **Selecting an aircraft with ACARS messages showed a count but no
  messages.** The detail card's ACARS list rendered `escapeHtml(freq)`,
  but the feed delivers `freq` as a JSON number; calling `.replace` on a
  number threw mid-render, so the count was set (e.g. "12") while the
  message list stayed empty. `freq` is now coerced to a string at the
  normalize boundary (and displayed to 3 decimal places), so the
  messages render. The bug was latent until the VDL Mode 2 hex fix made
  messages actually attach to on-screen aircraft.

- **ACARS ↔ aircraft correlation for the VDL Mode 2 lane.** `vdlm2dec`
  emits the aircraft address as a decimal integer (`11379998`), which
  acars-service stored verbatim and the frontend then treated as hex,
  so no VDLM2 message ever matched an ADS-B aircraft by address (only
  the flight/registration fallback worked). acars-service now
  normalizes every `icao` to lowercase 6-char hex on ingest and on
  read (int, hex string, or 7-8 digit decimal string), repairs legacy
  decimal rows at startup, and lowercases the identifier in
  `/messages/aircraft/{identifier}` so hex lookups hit.

- **Diorama auto-orbit, placement vs follow, clipped-label linger, and
  follow-random ergonomics (issue #6 round 4, Quest 3 hardware feedback,
  tyzbit).** Auto-orbit now works inside the diorama box, spinning the
  map turntable-style about the box center (round 3 suppressed it as
  "rotating the world inside stationary walls" — which is exactly the
  desk-ornament effect the feedback asked for); manual right-stick
  turning in diorama free-fly is re-enabled the same way, height still
  locked. Arming AR scope placement force-disables follow so the freshly
  placed map isn't immediately dragged away re-centering the aircraft.
  The XR billboard now hides when the diorama walls clip its aircraft
  out of view (selection kept, so it pops back on re-entry). Toggling
  "follow random aircraft" (renamed from "Follow random") with follow
  off now enables follow and picks a target immediately instead of
  waiting for an already-followed plane to drop off the feed.

- **Stereo-panel text squish.** Long operator names were horizontally
  compressed by canvas `fillText` maxWidth; they now truncate with an
  ellipsis.

- **Diorama pan height drift and the follow-mode zoom rubber-band, round
  3 of issue #6 hardware feedback (Quest 3, tyzbit).** Diorama pan-only
  free-fly (added last round) still let the headset's pitch leak into
  panning — looking down while moving the left stick tilted the
  translation vector downward, raising and lowering the map through the
  box's fixed floor. Panning now flattens the forward vector to yaw only
  before moving, so height stays constant regardless of head tilt.
  Separately, the round-2 follow-zoom fix (anchor null-on-scale-change)
  turned out to be a no-op: zoom's own pivot-pin compensation already
  held the followed aircraft's world position bit-for-bit constant across
  every scale tick — there was nothing for the anchor re-seed to catch,
  since the position never moved in the first place. Zoom while following
  now skips that pin and scales the aircraft (and the follow anchor, kept
  in lockstep) around the world root instead, so the stick produces a
  real, lasting change in viewing distance. Also: the wrist-menu
  diorama-size row switched from a fixed 0.05 m step (~40 presses to
  sweep the range) to a 10-value list for a quick full sweep, and the
  desktop panel's slider readout switched from 1 to 2 decimals — it was
  rounding the 0.03 m floor down to a misleading "0.0 m".

- **VR/AR diorama interaction, from issue #6 hardware feedback (Quest 3,
  tyzbit).** Free-fly locomotion is pan-only while the diorama clip box
  is active — left-stick X/Y still slides the world under the fixed box,
  but right-stick height and turning are suppressed so the box floor and
  walls can't visibly move. Diorama clipping is now AR-only: it no
  longer activates in immersive-vr sessions, and the wrist-menu toggle
  is hidden there (desktop settings panel keeps the row, reworded to
  say AR). The diorama-size slider's floor dropped from 0.1 m to 0.03 m
  so the box can still be made smaller than the map at the lowest AR/VR
  zoom, where the old floor matched the map's minimum footprint exactly
  and clipping looked inert.

## [0.9.0] - 2026-08-11

### Added

- **`docker-publish` now gates image builds on frontend and backend
  checks.** `frontend-ci.yml` and `backend-integration.yml` gained
  `workflow_call:` triggers; `docker-publish.yml` calls both as
  `frontend-checks` / `backend-checks` jobs and every
  `build-and-push-*` job now `needs: [frontend-checks, backend-checks]`.
  Neither called workflow references secrets, so no `secrets: inherit`
  is needed.
- **CI: backend unit tests, lint jobs, container lint, Playwright e2e.**
  New `backend-ci.yml` runs pytest per-service (matrix over
  `track-service`/`acars-service`) plus a `ruff check` job.
  `frontend-ci.yml` gained parallel `lint` (eslint) and advisory `e2e`
  (Playwright, `continue-on-error`, cached browsers, uploads
  `test-results` on failure) jobs, plus a concurrency group. New advisory
  `container-lint.yml` runs shellcheck over the deploy scripts and
  hadolint over all three Dockerfiles.
- **eslint flat config (`frontend/eslint.config.js`) and `ruff.toml`.**
  ESLint: js/ts recommended (non-type-checked) across all frontend source
  and tests, plus a type-aware tier (`projectService`) over `src/**` only
  enabling `no-floating-promises` and `no-explicit-any`. `npm run lint`
  is clean with no rules downgraded — fixed the handful of trivial hits
  (two `prefer-const`, one unsafe non-null-asserted optional chain in a
  test). Ruff (default `E4,E7,E9,F` rule set, target py311) covers
  `track-service` and `acars-service`; fixed an unused `signal` import
  and two single-line `if:` statements in `track-service/main.py`. Both
  services' `requirements-dev.txt` gained `ruff~=0.7`.
- **Regenerated `tests/README.md`** with an accurate per-file unit-test
  table (jsdom files noted), Playwright e2e, backend pytest, and lint
  sections. Removed the legacy `tests/smoke-test.html` manual browser page,
  superseded by the Vitest/Playwright/pytest suites.
- **pytest suites for `track-service` and `acars-service`.** Pure-logic
  coverage: WS diff gating, resolution/downsample math, feeder-poll
  heuristics, the route cache + adsb.im circuit breaker, `ensure_utc`,
  and 4xx validation paths for `track-service`; ACARS message field
  mapping/coercion (including the `flight` whitespace/null fix), the
  `/labels` endpoint, and the WS hub-status payload for `acars-service`.
  Each service gets its own `requirements-dev.txt` + `pytest.ini`; both
  name their module `main.py`; run pytest from inside each service
  directory, never in one session across both.
- **Unit test coverage for `aircraft/reconciler`.** Real Three.js objects
  under jsdom (no WebGL) exercise entry build/remove/re-add, rev-gating
  (label refresh skipped on a `lastSeenMs`-only resync), the emergency
  ring, selection handoff — including the semantic that a removed
  *selected* aircraft keeps its selection mirror in the reconciler and
  gets `applySelection` re-applied through `syncFrame`'s re-entry branch
  when it reappears — filter-exempt selection, and `positionOf`.
- **Unit test coverage for `feed/feeds` and `feed/live`.** Covers feed-config
  normalization/validation, local-vs-remote trail-cap and backfill-window
  policy, initial-feed selection (URL param, stored id, stale-id cleanup,
  fallback), and the WS-first/HTTP-fallback live transport (connect
  timeout, reconnect/retry, feeder-age caching, snapshot/diff map
  mutation). `feed/live.ts` gained `applyWsMessage`, a pure export of the
  snapshot/diff mutation previously inlined in `ws.onmessage`.
- **Unit test coverage for `core/time-context`, `core/url-state`, and
  `feed/normalize`.** Replaces the Phase 0 smoke placeholder with real
  coverage of historical playback state transitions, URL deep-linking
  round-trips, and raw-aircraft normalization (drop rules, altitude
  ladder, dbFlags, emergency derivation).
- **Keyboard and screen-reader access for the aircraft list and ACARS
  browser.** The aircraft list (`#panel-list`) is now a proper
  `role="listbox"`: ArrowUp/ArrowDown move a virtual active row via
  `aria-activedescendant` (not roving tabindex — virtualized rows detach
  from the DOM as they scroll out and can't reliably hold browser focus),
  Enter/Space select through the same path as a click, and the active row
  is always scrolled into view first so it's actually mounted. Rows carry
  `role="option"`, a stable `id`, and `aria-selected`; virtualization
  spacers are `role="presentation"`. The ACARS browser dialog now saves
  and restores focus across open/close and traps Tab navigation within
  itself while open (`aria-modal="true"`). The aircraft-count HUD text
  gets a visually-hidden `aria-live="polite"` sibling, throttled to at
  most one announcement per 10s so a screen reader doesn't narrate every
  single in/out on a busy scope.

### Changed

- **`docker-compose.example.yml` aligned with `.env.example`.** The example
  `adsb-3d` service now loads an `.env` file (inline `environment:` still
  wins on a name collision), and mirrors `docker-compose.dev.yml`'s
  `security_opt: no-new-privileges:true` and `mem_limit: 192m`. Added a
  commented-out tiles volume for persisting the map tile cache / enabling
  boot-time pre-caching. `.env.example` now documents every deploy-relevant
  variable the entrypoint and both backend services actually read:
  `FEEDER_HOST` (legacy `FEEDER_URL` alias), `FEEDS_CONFIG` (raw-JSON
  alternative to `FEEDN_*`), `RETENTION_DAYS`, `FEEDER_POLL_SECONDS`, and
  `COLLECTION_INTERVAL`.
- **Frontend perf: settings persistence, detail panel, HUD, ground-chrome
  draping.** `core/settings.ts` debounces its localStorage write (~300ms,
  flushed immediately on `pagehide`/tab-hide) instead of writing on every
  call — `current` and listener fanout stay synchronous, only persistence
  trails behind. `ui/aircraft-detail.ts`'s settings subscriber now skips
  `render()` unless one of the four keys it actually reads (`acarsMessages`
  plus the three unit choices) changed. The per-frame aircraft-count HUD
  write in `main.ts` is now gated on the count actually changing.
  `world/scene.ts` coalesces bursts of elevation-tile decodes into one
  `drapeGroundChrome()` call per animation frame instead of one per tile.
- **Frontend perf: aircraft list sort and ACARS chip updates.**
  `ui/aircraft-list.ts`'s `recomputeSorted` now precomputes each row's sort
  key once (flight text, or a single `distanceFromHomeNm` call for the
  distance column) instead of re-deriving it inside every pairwise
  comparison of the sort. New ACARS messages no longer trigger a full
  list re-render — a mounted row's tag chips repaint directly from its
  recomputed mask, which also fixes ACARS chips previously appearing one
  data-tick late (the mask recompute was gated on the store's rev counter,
  which ACARS arrivals don't bump).
- **Frontend perf: reconciler pick layers, trail buffer disposal, windowed
  trails.** Pick proxies and the ground-icon `InstancedMesh` now live on a
  dedicated three.js render layer (`PICK_LAYER`), and both raycasters
  (`interaction/picking.ts`, `world/xr-controllers.ts`) scope to it — a
  click/tap/controller-select no longer triangle-tests every cone and
  silhouette mesh on scope, only the (few) pickable proxies. `growTrailBuffer`
  now allocates a fresh `LineSegmentsGeometry` on grow instead of rebinding
  attributes onto the live one, so the old interleaved buffers actually get
  disposed instead of orphaned. Trails under a length cap (settings.trailLength)
  now track a windowed start index into the store's trail array instead of
  slicing it down to the cap on every refresh — the tail-append fast path
  applies under a cap too, and the window only advances (forcing one rebuild)
  once enough head has actually expired (>64 points or >10% of the window).

### Fixed

- **`docker restart` no longer serves stale nginx config.** `nginx.conf`
  now ships as a pristine template (`/etc/nginx/templates/default.conf.template`)
  that entrypoint.sh renders fresh into `conf.d/default.conf` on every boot,
  instead of reading and overwriting `conf.d/default.conf` in place — the
  old approach consumed the `### DYNAMIC_FEED_DATA_BLOCKS ###` /
  `### DYNAMIC_FEED_API_BLOCKS ###` markers on first boot, so a plain
  `docker restart` silently kept whatever feed blocks (or lack thereof)
  happened to be rendered at image build time. The entrypoint now runs
  `nginx -t` before handing off to nginx, printing the last 50 lines of the
  rendered config and exiting 1 on failure instead of letting nginx itself
  fail with a buried error. The vfrmap.com chart-cycle scrape retries up to
  3 times (5s apart) before falling back to disabling sectional tiles for
  that boot.
- **Container healthcheck reflects viewer health, not feeder uptime.**
  `docker-healthcheck.sh` no longer probes `/data/aircraft.json`; it checks
  nginx liveness plus the presence of entrypoint-rendered `config.js`
  (`window.ENV_CONFIG`). A stale or rebooting feeder no longer flips the
  viewer container unhealthy and triggers an orchestrator restart of an
  otherwise-working viewer — feeder staleness is already surfaced in-app
  via `feeder_age_s` on WS frames.
- **track-service broadcast loop and collector no longer die silently.**
  `ws_broadcast_loop` tolerates a non-object feeder JSON body and non-dict
  aircraft entries instead of crashing the tick loop, and the whole
  fetch/diff/broadcast body is wrapped so one bad tick logs and continues
  instead of killing the loop for the container's lifetime. The collector's
  `run()` now restarts `collect_loop` with backoff (5s doubling to 300s)
  on an unhandled exception instead of exiting once. WS sends get a 2s
  per-socket timeout so a stalled browser tab can't hang the broadcast.
  `/health` now reports task liveness (`collector` and a new `broadcast`
  key) and returns 503 if either background task has actually died.
  Military-database JSON parsing (~15 MB) moved off the event loop via
  `asyncio.to_thread`.
- **Bounded DB pool acquisition.** `asyncpg.Pool.acquire()` has no default
  timeout at all (it waits forever, not the 30s a stale comment in
  track-service claimed) — every `acquire()` call in both track-service
  and acars-service now passes an explicit `DB_ACQUIRE_TIMEOUT` (10s;
  3s on `/health` so the 5s Docker healthcheck curl gets a real 503
  instead of hanging), which is what actually makes the existing
  `except asyncio.TimeoutError -> 503` handlers reachable.
- **Bounded expensive track-service queries.** `/tracks/bulk/timelapse`
  caps at `BULK_MAX_POSITIONS` (200k) rows via a deterministic
  `ORDER BY icao, time` + `LIMIT`, and reports `truncated` in the
  response stats when it hits the cap. `/heatmap` now rejects windows
  over 7 days outright, and over 24h when no `bbox` is given, instead of
  scanning the whole hypertable. `/stats/database` uses TimescaleDB's
  `approximate_row_count()` for the (large) `aircraft_positions` table
  instead of an exact `COUNT(*)`; the small `aircraft_metadata` table
  keeps its exact count.
- **Pydantic request models for track-service POST bodies.** `POST
  /aircraft/metadata/bulk` and `POST /route/batch` now validate their
  bodies against `MetadataBulkRequest`/`RouteBatchRequest` instead of a
  raw `dict` with manual `.get()`/`isinstance` checks. This also fixes a
  latent 500: a non-string entry in `callsigns` previously crashed
  `cs.strip()` inside the handler instead of failing request validation.
- **acars-service collector resilience.** Hub reconnects now back off
  exponentially with jitter (5s doubling to 300s) instead of hammering a
  down hub every 5s; the line-assembly buffer resets if it exceeds 1MiB
  with no newline in sight; messages flush on a 30s wall-clock timer as
  well as buffer-size, so a slow-arriving flight's messages don't sit
  stale; WS broadcast sends get a 1s per-client timeout so a stalled
  browser tab can't backpressure TCP ingest; and the collector's `run()`
  restarts `collect_loop` with backoff instead of exiting once on an
  unhandled exception. `/health` now reports collector status from task
  liveness rather than just the `running` flag.
- **acars-service type coercion + per-row insert fallback.** Hub JSON
  fields are now coerced through `_to_int`/`_to_float`/`_to_text` instead
  of stored raw, so a hub sending e.g. a string in a numeric field can't
  poison the batch insert. Fixes a latent crash on an explicit JSON
  `null` for `flight` (`data.get('flight', '').strip()` raises on `None`;
  now `(data.get('flight') or '').strip()`). A failed batch insert now
  retries row-by-row instead of dropping the whole batch, logging one
  summary line with per-row stored/dropped counts.
- **Frontend correctness batch.** Tile-layer disposal now flags the group
  before tearing it down, so a texture that finishes decoding after a feed
  switch or basemap change gets disposed instead of leaking onto the GPU
  (moved into `world/tiles.ts` as `disposeTileLayer`, shared by
  `world/scene.ts`). `feed/acars.ts` now tracks its settled transport the
  same way `feed/live.ts` does, fixing the 3s WS-connect-timeout HTTP
  fallback being dead code (it gated on the `ws` handle, which is already
  set while still `CONNECTING`). `feed/voice-calls.ts` now tears its
  socket, reconnect timer, and prune interval all the way down once every
  subscriber has gone away, and reconnects with exponential backoff +
  jitter instead of a flat 2s retry. The window resize handler no longer
  races `applyWindowSize()` for line-material resolution sync — it now
  runs as the last step of `applyWindowSize()` itself. Clipboard writes
  across `main.ts` and `ui/aircraft-detail.ts` no longer leave unhandled
  promise rejections, and the share button's original label is captured
  once at setup instead of risking a null/"Copied!" race on rapid clicks.

### Security

- **Env-driven CORS and trusted-proxy real IP.** The hardcoded wildcard
  `Access-Control-Allow-Origin: *` on `/data/`, `/api/`, `/voice/calls`, and
  `/acars-api/` (and the equivalent blocks generated per remote feed) is
  gone — CORS headers are now off by default (same-origin through nginx) and
  only sent when `CORS_ALLOW_ORIGIN` is set (validated against `*` or a
  single `http(s)://host` origin). `/api/` and `/acars-api/` now
  `proxy_hide_header` the FastAPI backends' own wildcard CORS headers so
  nginx's env-driven value is authoritative — a browser rejects a response
  with two `Access-Control-Allow-Origin` headers. New `TRUSTED_PROXY_CIDR`
  (comma-separated CIDRs, validated) configures `set_real_ip_from` +
  `real_ip_header X-Forwarded-For` + `real_ip_recursive on` so per-client
  rate limiting sees the real client IP when this container sits behind
  another reverse proxy; empty/off by default. The public tile/image proxy
  CORS headers (used for map imagery) are unchanged.
- **Security response headers on every route; constrained third-party image
  proxies.** nginx now sends `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: SAMEORIGIN`, `Content-Security-Policy: frame-ancestors
  'self'`, and `Referrer-Policy: strict-origin-when-cross-origin` on every
  response (new `nginx/security-headers.conf`, included from the server
  block and re-included in every location that sets its own `add_header`,
  since nginx's header inheritance is all-or-nothing per level). `nginx/http.conf`
  now sets `server_tokens off`. The legacy `/images/` and `/photos/` proxies
  (airport-data.com, planespotters.net) are now regex-constrained to actual
  image-file paths instead of proxying any path underneath them.
  `location = /images/sprites.png` still wins (nginx exact-match locations
  always take priority regardless of file order).
- **Docker base images pinned; frontend build uses `npm ci`.** `node:20-alpine`
  → `node:20.19-alpine`, `nginx:alpine` → `nginx:1.29-alpine`,
  `python:3.11-slim` → `python:3.11.13-slim` (track-service, acars-service).
  The frontend build stage now runs `npm ci` against the committed
  `package-lock.json` instead of `npm install`, so a build fails loudly on a
  missing/out-of-sync lockfile rather than silently drifting dependency
  versions. Alpine `apk` packages in the runtime image stay unpinned
  deliberately — Alpine repos drop superseded package builds, so pinning
  those breaks rebuilds within days.
- **Root-owned entrypoint and webroot.** The container no longer chowns
  `/entrypoint.sh`, the healthcheck script, or the served webroot to the
  nginx worker user — a compromised worker can no longer rewrite the
  root-executed entrypoint or persist injected JS in served assets. Only
  the tile proxy cache stays worker-writable.
- **`tests/` no longer ships in the image.** The test directory (smoke
  page, integration compose files, fixtures) was copied into the public
  webroot and fetchable by anyone.
- **`config.js` rendering is validated and escaped.** LATITUDE/LONGITUDE
  are validated numeric, FEED_MODE is a strict enum, BASE_PATH is
  shape-checked, booleans are normalized, and LOCATION_NAME/BASE_PATH are
  JS-escaped. Synthesized `FEEDN_*` feed JSON is now built with `jq`
  (proper escaping) and re-validated after synthesis, so a quote or
  script tag in a feed name can no longer break — or script — the page.
  Also fixes `FEED1_ALT` being ignored by `config.js` (it was computed
  before feed synthesis ran).
- **Remote strings escaped before `innerHTML`.** adsb.im route names,
  the feeder's verbatim `emergency` field, and voice-service call
  label/frequency now pass through a shared `escapeHtml` (new
  `ui/html.ts`); previously a hostile upstream could inject markup.

## [0.8.4] - 2026-08-11

### Changed

- **Trail length is now in minutes.** The slider steps through 0, 1, 2,
  5, 10, 15, 30, 60 minutes, and full, and truncation happens by sample
  timestamp instead of point count — "5 min" means five real minutes of
  history even for parked aircraft that sample sparsely. Stored
  point-based values from 0.8.0-0.8.3 migrate automatically.

## [0.8.3] - 2026-08-11

### Added

- **Diorama clipping (issue #6).** New "Diorama clipping" toggle + size
  slider (0.1-2.0 m): in VR/AR the airspace clips to an open-top box
  anchored where the scope is placed, so passthrough AR reads as a desk
  ornament. Zooming never moves the map vertically while the box is
  active, free-fly works in AR with the box on (the world slides under
  the fixed frame), and clipped-away aircraft can't be selected.
- **XR follow mode.** "Follow selected aircraft" toggle: the world
  slides horizontally so the selection holds position over the diorama
  (or wherever it was when follow engaged). Both new toggles also live
  on a new wrist-menu page 4.
- **Stereo info panel.** In desktop side-by-side stereo, selecting an
  aircraft shows a per-eye info card (callsign, type/operator, route,
  altitude with climb/descent, speed, heading, squawk, range) — DOM
  panels straddle the two halves and can't serve a phone viewer.

### Fixed

- The heatmap now mounts under the XR world root, so it moves and
  scales with the scene in VR/AR instead of floating in room space.
- The XR selection cone points down the laser instead of the controller
  body.
- Leaving VR/AR with diorama clipping enabled no longer leaves the
  desktop view clipped (appeared as a darkened, empty scope).

## [0.8.2] - 2026-08-10

### Fixed

- **C-5 Galaxy detail pass.** Four engine nacelles at the drawn pod
  positions (the drawn pods previously extruded as sawtooth teeth on
  the wing leading edges).
- **T-tail stabilizers are real planforms now.** The raised tailplane
  on the C-17, C-5, and Il-62 is a swept, tapered surface measured
  from each drawing instead of a rectangle, and the fins are shaped so
  the stab root seats fully on the fin tip chord (the C-17's met at a
  point weld; part of its stab hung behind the fin).
- **VR quality changes from the wrist menu now stick.** Mid-session
  changes are parked and applied when the session ends (the runtime
  allocates eye buffers at session start); previously they were
  silently dropped with a console warning.
- The "Can't change size while VR device is presenting" warning at
  session end is gone (window resize replay now waits for three's own
  session cleanup).

## [0.8.1] - 2026-08-10

### Fixed

- **C-5 and Il-62 T-tails were far too wide.** Both shapes' raised
  tailplanes were built from bad measurements of the drawn artwork
  (C-5: span 0.6 vs the drawn 0.26; Il-62: 0.56 vs 0.20, with the band
  placed past the drawing's edge), which made the tail read as a second
  main wing. Re-measured by rasterizing the silhouettes; the clip bands
  now remove the full drawn stabilizer and the raised tailplanes match
  the drawn footprint.

## [0.8.0] - 2026-08-10

### Added

- **History trails controls.** Trails can finally be turned off, and a
  new trail-length slider caps the rendered points per aircraft (50-600,
  or "full"). Render-side only — history keeps collecting, so re-enabling
  or lengthening restores instantly. The selected aircraft always shows
  its full trail. The trails toggle is also on wrist-menu page 3 in VR.

### Changed

- **Settings panel reorganized into collapsible sections.** The flat
  22-row scroll is now five groups — Appearance, Aircraft, Map,
  VR & Stereo, Units — each click-to-expand with the open/closed state
  remembered across sessions. Aircraft chrome (shape, trails, ground
  icons, altitude lines, labels) now lives together in one section, and
  map layers (basemap, 3D terrain, range rings, altitude curve) in
  another. A new drift-guard test ensures every setting has a panel row
  or a documented exclusion, so no future setting ships without UI.

### Fixed

- The WebXR e2e spec asserted `requiredFeatures` on session requests;
  the app has always requested `local-floor` as optional.

## [0.7.4] - 2026-08-10

### Changed

- **VR draw-call reduction (issue #6).** Quest profiling showed ~200
  aircraft producing ~3,000 draw calls at 17-19 fps regardless of the
  quality preset — the headset is draw-call bound, not fill-rate bound,
  and ground icons were the single biggest cost. Three changes, each
  benefiting desktop and stereo modes too:
  - **Instanced ground icons.** The per-aircraft silhouette sprite
    (one 72-triangle draped mesh + material each) is now an
    `InstancedMesh` pool with one draw call per active shape
    (~10-30 on a live scope instead of one per aircraft). Altitude
    tint + stale fade ride a per-instance RGBA attribute; terrain
    conformity is a planar tilt from a 3-sample surface normal
    instead of the old 49-sample per-vertex drape. Icon
    click-to-select still works via instanced raycast ids.
  - **Fleet-wide altitude lines.** All per-aircraft one-segment lines
    collapse into a single instanced `LineSegments2` (one draw call
    total).
  - **Invisible pick proxies no longer render.** The forgiving
    raycast spheres around each aircraft were fully transparent yet
    still drawn every frame in both eyes.
  Net: roughly 39% fewer draw calls on a 200-aircraft VR scene, with
  trails and marker bodies now the remaining candidates if more
  headroom is needed.

### Fixed

- Entering VR no longer spams "Can't change size while VR device is
  presenting" (window resizes are deferred until session end), and the
  CSS2D label LOD pass no longer burns CPU while presenting (labels
  are never rendered in-headset).

## [0.7.3] - 2026-08-10

### Fixed

- **Altitude colors rendered washed-out.** Three.js r152+ interprets
  `setHSL()` in the linear working color space by default, so every
  altitude-derived color (cones, trails, ground icons, labels, legend,
  heatmap) was gamma-encoded a second time on output and displayed
  paler than tar1090's CSS `hsl()` — high-altitude red-magenta came out
  pastel pink. All altitude ramp colors are now declared as sRGB, so
  the rendered palette matches tar1090 exactly. A round-trip test pins
  the sRGB behavior.

## [0.7.2] - 2026-08-10

### Changed

- **Exact tar1090 altitude palette.** The altitude color ramp was a
  3-stop approximation that pinned at magenta from 40,000 ft up; it now
  matches tar1090's `ColorByAlt` exactly: all nine hue stops (finer
  orange-to-yellow banding below 11,000 ft), 88% saturation, the
  per-hue lightness table, and the final magenta-to-red segment so
  50,000+ ft traffic reads red like it does on globe.adsb.fi. Applies
  to cones, trails, ground icons, labels, and the heatmap (which now
  shares the ramp instead of keeping its own copy). The footer legend
  extends to 50k+ ft, and ground aircraft are tar1090's dim grey
  instead of blue-grey. A drift-guard test asserts the published
  tar1090 values.

## [0.7.1] - 2026-08-10

### Added

- **Full-catalog feature audit.** Every applicable shape now carries
  all four passes (fuselage, wings, tail, vertical stabilizer): 26 more
  single fins across military, transport and delta types; twin-fin
  support (A-10 on its boom tips, F/A-18, F-15, F-35, Lancaster,
  Rutan winglets); real T-tails for the C-5 and Il-62; and the full
  fin-plus-four-turboprops treatment for the C-130.
- **Helicopters reimagined.** Drawn blades are clipped out of the slab
  so each type has a single chunky four-blade rotor riding a taller
  mast, plus a vertical tail rotor beside the boom tip. The Eurocopter
  Tiger, previously mis-filed as fixed-wing, is now a proper
  helicopter.
- **Inspection camera.** The orbit clamp is now ground-relative
  instead of target-relative, so a followed aircraft at altitude can
  be viewed from below while the camera still respects terrain; zoom
  minimum drops while following so a marker can fill the frame.

### Fixed

- A planform clip that legitimately empties the slab (Chinook) is no
  longer treated as a failure that restored the drawn blades.

## [0.7.0] - 2026-08-07

### Added

- **Procedural 3D aircraft detail.** Silhouette markers now build real
  bodies from the tar1090 drawings: a lofted fuselage tube following
  each silhouette's measured width profile (12 stations, generated from
  the artwork itself), engine nacelles with intake lips sitting on the
  drawn pods, swept tail fins, and helicopter rotor blades at each
  drawing's actual blade angles. 70 of the 92 catalog shapes are
  annotated; the rest keep the flat extrusion. Everything stays one
  shared geometry per shape, within the VR triangle budget.
- **A true T-tail for the C-17**: the drawn body-level stabilizer is
  clipped out of the planform and rebuilt atop the fin.
- **Camera follow polish.** Panning (drag or arrow keys) releases the
  follow while keeping the selection; orbit and zoom stay locked on the
  plane. Recenter with a plane selected resumes the chase instead of
  resetting home.
- **Minimizable aircraft card.** A minimize button collapses the detail
  card to a floating pill (callsign, altitude, speed) so the map stays
  usable while following; tap to restore. Localized in EN/DE/ES.

### Fixed

- **Late type data no longer leaves the wrong marker.** Shape
  resolution re-runs when enrichment arrives, so a helicopter appears
  as a helicopter without a page reload.
- **Phone HUD overlaps**: the voice chip drops to its own row below the
  header, and the new aircraft pill clears the bottom bar.

## [0.6.1] - 2026-08-05

### Fixed

- **AR free-fly no longer dislocates a placed scope.** In AR sessions
  that granted hit-test, movement is locked to scope style (scale and
  orbit); free-fly translation would slide the map off its real-world
  surface. Headsets without hit-test keep free-fly as their only
  manual-placement tool.
- **Headset performance in busy airspace.** Slowness at every quality
  preset means geometry-bound, not fill-bound: while presenting, trails
  now render at half point density capped to the most recent 300
  points. An `[xr] perf` console line (frame time, fps, draw calls)
  logs every 5 s in-session to guide further tuning.

## [0.6.0] - 2026-08-05

The VR/AR release, hardware-tested end to end on a Quest 3 by
[@tyzbit](https://github.com/tyzbit), who also recorded the demo video
now embedded in the README.

### Added

- **AR place mode.** AR sessions request WebXR hit-test; a wrist-menu
  "Place scope" row arms a gaze reticle that tracks real surfaces, and
  the next trigger pull parks the scope there (tables, beds, desks).
- **Paged, parity-guarded wrist menu.** Rows generate from a
  declarative spec (display / VR behavior / units, 14 settings) with a
  pager pinned to the bottom slot. A drift-guard test forces every
  Settings key onto the menu or into a documented exclusion list.
- **Per-eye stereo controls.** Side-by-side stereo now renders the
  selected-aircraft billboard in both eyes and adds an "Exit stereo"
  button per eye half for WayVR / crossed-eye viewing.
- **Fat lines.** Altitude lines and trails render as real thick lines
  (LineSegments2), width scaled to render resolution, killing the 1px
  shimmer on supersampled headset buffers.
- **Measured render-resolution readout.** The VR quality row shows the
  actual per-eye pixels the runtime granted last session, so "would a
  higher preset help" is answerable (spoiler: ultra outruns the panel).
- **Separate AR world scale.** AR spawns 10x smaller than VR (a
  diorama sharing a furnished room), persisted independently, driven by
  the same thumbstick gesture, shrinkable to about a foot across.
- **Mobile bottom sheet.** On phones the aircraft detail card is a
  fixed-height sheet over the footer: map always visible, content
  scrolls inside, photo docked beside the airframe grid at its natural
  aspect ratio, compacted spacing throughout.

### Fixed

- **Orbit rotation mirrored around the wrong point** (issue #6 VR#8):
  the turn math rotated position and yaw in opposite directions,
  composing into an orbit around the pivot's reflection. Free-fly
  turning was corrupted by the same bug.
- **Free-fly feel**: yaw sense flipped to first-person expectations,
  vertical needs a deliberate mostly-vertical push (no more height
  drift mid-turn), and thumbstick zoom anchors on the selection or
  scope center instead of dragging the world sideways.
- **AR left-thumbstick freeze**: a settings write recolored the sky AR
  removes; the event system now isolates subscriber failures so one
  bad listener can never kill the render loop.
- **Controller cone off-center**: the cone now tracks gripSpace (the
  physical hand) while the laser stays on the aim ray.
- **Wrist menu missing its AR-only row at session start** (it only
  redrew on hover), and the recenter button teleporting to the desktop
  camera's position instead of the headset's.

### Changed

- **Flat mode grounds at the home field, not sea level.** Without 3D
  terrain, aircraft altitudes now render relative to the home field's
  elevation (clamped at the map plane), so a jet rolling out at a
  4,200 ft-elevation airport sits on the map instead of floating
  field-elevation-high above it. With terrain on, geometry stays true
  MSL. Docs now state explicitly that `ALTITUDE` and every `FEEDN_ALT`
  are feet MSL.

## [0.5.2] - 2026-08-03

### Fixed

- **3D-terrain polish for ground chrome.** Ground icons now drape over
  the terrain like the range rings do (segmented, heading-aware,
  shadow-style) instead of being sliced by slopes; the emergency ring
  rides the terrain rather than sea level; and an elevation tile
  arriving now re-anchors every aircraft immediately instead of leaving
  ground chrome at sea level until each aircraft's next data tick.

## [0.5.1] - 2026-08-03

### Added

- **Full-stack integration test suite + CI** (#9, contributed by
  @ValkyrieUK). A deterministic public Docker Compose stack — readsb and
  ACARS fixtures, TimescaleDB, both backends, the production nginx image
  in live-only and multi-feed modes — verified end to end on every push,
  including a backend restart to catch non-idempotent schema startup.

### Changed

- **track-service polls remote feeders every 5 s instead of every 1 s.**
  Heuristic default: docker-internal hostnames and non-global IPs keep
  the 1 s cadence; anything on the public internet gets 5 s — hammering
  someone else's home connection once a second around the clock was
  impolite. `FEEDER_POLL_SECONDS` overrides in either direction (needed
  for feeders behind local proxy containers or tunnels, which look
  local to the heuristic). WS heartbeats tighten to every 3 ticks on
  slow cadences so the frontend's staleness gauge keeps its margin.

### Fixed

- **Fresh installs silently ended up with no retention policy** (#9,
  contributed by @ValkyrieUK). asyncpg requires a timedelta for the
  `::interval` parameter, so `add_retention_policy` failed on clean
  database init; the service then restarted healthy with retention
  permanently missing. Existing databases were unaffected. A startup
  migration now detects the missing policy and adds it automatically,
  so upgrading to this release repairs affected databases on restart.
- The integration stack's timescaledb healthcheck probed the unix
  socket, which the postgres image's init-phase temporary server also
  answers — the suite raced its own backend on fast machines. Forced
  through TCP.

## [0.5.0] - 2026-08-03

A community-issues release — everything in it traces to a GitHub issue
(#6, #7, #8, #10).

### Added

- **Localization.** Every UI string now routes through a typed `t()`
  helper backed by per-namespace string tables (`core/strings/`).
  English ships as the source of truth, with machine-drafted German and
  Spanish awaiting native-speaker review (#10). The language setting
  (`Auto` / English / Deutsch / Español) follows the browser locale by
  default, and a drift-guard test enforces key and `{placeholder}`
  parity across locales so translations can't silently rot.
- **Altitude scale slider** (#8). A continuous vertical-scale bias from
  low-altitude detail (square-root curve — pattern traffic spreads
  apart) through linear to high-altitude detail (squared — flight
  levels spread apart). Every position pins 45,000 ft to the same scene
  height, and the curve applies everywhere altitude becomes height:
  aircraft, trails, historical playback, heatmap, terrain, VR.
- **3D terrain** (#7, opt-in). The basemap displaces to real ground
  elevation from AWS Open Data terrarium tiles (proxied + disk-cached
  like other basemaps, no API key; SRTM voids and glitch needles are
  sanitized). Range rings, their labels, and the home marker drape over
  the ground; ground icons and altitude-line feet anchor to terrain;
  the camera stays above the surface; the detail card gains an AGL
  readout where ground rises ≥100 ft. `ENABLE_TERRAIN=false` disables
  it deploy-wide.
- **VR comfort options** (#6). Two orthogonal settings, in the panel
  and on the wrist menu: movement model (*scope* — the world scales and
  orbits around you — vs *free-fly* — fly along your gaze, strafe,
  change height, grip+stick to scale) and turn style (30° snap vs
  smooth). B/Y cycles the selection through aircraft nearest-first and
  swings the view to face each one.

### Fixed

- **AR froze on any settings change** — most visibly the left
  thumbstick (#6). The theme pipeline tried to recolor the sky that
  passthrough removes, and the throw killed the XR frame loop. The
  settings/theme subscriber fan-outs now isolate exceptions so one bad
  listener can never freeze rendering again.
- A/X recenter teleported the world to the desktop camera's position
  ("pressing A makes the screen go all black"); it now derives the pose
  from the actual headset.
- The wrist-menu Labels row was a no-op in headsets (it toggled the
  hidden DOM labels); it now governs the floating aircraft billboard,
  which also enforces a minimum angular size so it stays readable at
  distance. AR keeps the basemap visible as a floating diorama, and VR
  starts at table height instead of a distant disc.

## [0.4.0] - 2026-05-28

A frontend + backend performance and UX push. The headline goal was
to make the Europe / Hetzner feed (~1500 contacts) feel as snappy
as the local feed in both initial load and steady state, and to
let survey aircraft and loitering tankers keep their full in-scope
trails instead of being cut off at 10 minutes.

### Added

- **Click to extend trail.** Selecting any aircraft now lifts its
  per-hex trail cap and triggers a 24 h history backfill, so a
  single survey orbiting an airfield gets its full pattern even on
  a busy feed. The per-hex cap survives the aircraft dropping out
  and reappearing within the session.
- **URL deep-link isolation.** Loading a shared `#hex` link now
  also applies that hex as the search query, so the recipient
  lands on just that aircraft and its trail. Clearing the search
  box brings the rest of the fleet back.
- **Per-feed trail policy.** The local feed defaults to unlimited
  trail length with a 4 h history backfill window, so survey
  aircraft and loitering tankers keep their full in-scope history.
  Higher-density feeds keep the conservative 600-point cap and
  30 min backfill.
- **Stationary sample dedup.** Aircraft that haven't moved past the
  jitter threshold only sample once per minute instead of once per
  second, so a parked aircraft over 12 hours accumulates ~720
  trail points instead of ~43k.
- **Altitude inheritance.** The Aircraft record carries an
  `altFtKnown` flag and the store keeps a per-hex last-known
  altitude cache; transient frames that lack `alt_baro` and
  `alt_geom` substitute the prior good altitude instead of
  snapping the cone to ground. Historical backfill does the same
  forward-inheritance walk during `parsePoints`.

### Changed

- **Aircraft list is now virtualized.** Only rows inside the
  scroll viewport (plus a small overscan) get real DOM. Initial
  load on Europe is dramatically faster and scroll feels native
  at any fleet size. Filter / sort / search changes re-target
  scroll to keep the selected row in view; snapshot-only updates
  leave scrollTop alone.
- **Search filters the map.** Typing in the panel search box
  now hides non-matching aircraft from the scene as well as the
  list, matching the behavior of the MIL / GROUND / AIR / EMERG
  filter buttons. Selected aircraft are exempt.
- **Lazy-loaded feature modules.** The voice panel, historical
  playback, heatmap layer, and ACARS browser modal are dynamic
  imports now. They no longer ship in the cold-load bundle for
  deployments (or sessions) that don't use them.
- **Browser tab title** reads `ADS-B 3D · {feed location}` and
  updates on feed switch.
- **Backend `track-service`.** `/tracks/{hex}` and
  `/tracks/bulk/timelapse` auto-downsample when `resolution=full`
  is requested over a window wider than 4 hours; targets ~7200
  points across the window, so a 24 h selection-extension call
  returns ~700 kB instead of ~8.6 MB. asyncpg pool `max_size`
  raised from 20 to 40 so multi-tab and bursty backfill traffic
  no longer pushes the acquire timeout.

### Fixed

- **Invisible-aircraft clicks.** Three.js's raycaster doesn't
  honor `Group.visible = false`, so invisible pick proxies inside
  filtered-out aircraft were still registering hits. Clicking on
  empty sky in MIL-filter mode no longer surfaces civilian
  aircraft hiding underneath.
- **Trails dipping to ground.** Transient upstream frames with
  no altitude data used to snap the cone and trail to zero
  altitude. The new altitude inheritance keeps the cone at its
  last known altitude through the gap, both live and on backfill.

### Performance

The reconciler is the biggest contributor; together these changes
take the steady-state per-frame cost on Europe from "noticeably
laggy" to "indistinguishable from local".

- Reconciler `syncFrame` gates per-aircraft work on per-hex `rev`
  counters from the store. Most frames find every aircraft at the
  same rev as last frame and skip the full refresh block.
- `altitudeColorCached` / `altitudeColorStyleCached` return shared
  `Color` instances and interned CSS strings bucketed by 250 ft
  altitude steps. `refreshTrail`, `refreshColor`, `refreshLabel`
  switched over, saving ~450 k `Color` allocations per second on
  a busy feed.
- Yaw quaternion math is cached against `lastTrackDeg` and shared
  between the cone and the ground icon.
- `updateLabelLOD` skips its per-entry pass when the camera hasn't
  moved past a small epsilon since the last call.
- Settings subscriber only walks the entry map when one of the
  three visibility-relevant keys actually flipped.
- **Label frustum culling.** Labels whose anchor is outside the
  camera view are flipped to `visible = false` so
  `CSS2DRenderer` skips them; a panned-in view on Europe does
  ~150 DOM transform writes per render instead of ~1500.
- **Growable + incremental trail buffers.** Trail buffer
  allocations grow by doubling as needed. A fast path appends
  only the new tail segments to existing buffer slots when the
  trail's first sample is unchanged. A selected aircraft with a
  multi-hour trail goes from rewriting the entire buffer every
  refresh to writing one new segment.

### Tests

127 → 145 unit tests across reconciler / store / filter / altitude
color / `parsePoints` altitude inheritance.

## [0.3.0] — 2026-05-27

### Added

- **WebXR (Phase 5 — passthrough AR)** — a second action button,
  *Enter AR*, requests an `immersive-ar` session on devices that
  support it (Quest 3, Vision Pro). In passthrough mode the basemap,
  sky, and fog all disappear so the headset's camera feed shows
  through — aircraft float in your living room. `WebGLRenderer` now
  constructs with `alpha: true` so the framebuffer can carry per-pixel
  transparency; `world.setPassthrough()` swaps the scene's clear
  state on session entry / exit. `XrState` gains `arSupported` and
  `presentingMode`; the button auto-disables on devices without AR
  support or when a VR session is already running.

- **WebXR (Phase 4 — comfort locomotion)** —

  - **Left thumbstick Y** scales `xrRoot` up and down on an
    exponential curve, persisted via a new `Settings.vrScale` (range
    0.001 to 1.0 — continent-on-a-desk to room-scale walking through
    the airspace).
  - **Right thumbstick X** snap-turns the world 30° around a vertical
    axis through the user's head. Edge-triggered: one snap per push,
    re-arms when the stick returns to centre. Comfort-first; no smooth
    rotation.
  - **Right A/X button** recenters `xrRoot` 1.5 m in front of and
    0.5 m below the headset, rotation reset to zero. Useful after
    physically wandering or after a snap-turn run.

  Input reads from `XRSession.inputSources[].gamepad` directly each
  frame — Three.js's `WebXRManager` doesn't surface gamepad axes /
  buttons on the controller `Group`s, so the new `world/xr-locomotion`
  module walks the session itself.

- **WebXR (Phase 3 — in-VR wrist menu)** — a canvas-backed plane
  attached to the left controller, tilted toward the eye like
  checking a watch. Five rows — *Theme*, *Basemap*, *Range rings*,
  *Labels*, *Alt lines* — each cycling or toggling its setting
  through the existing `updateSettings` / `setTheme` singletons.
  Redraws on every settings or theme change so the displayed value
  always matches reality.

  The right controller's laser hovers menu rows and the trigger
  activates them. `world/xr-controllers.ts` gained an optional
  `onSelectIntercept` callback so a hit on the menu suppresses the
  aircraft pick that would otherwise fire on the same press, plus a
  `getControllerByHandedness('left' | 'right')` getter so the menu
  can attach to whichever physical controller the XR runtime reports
  as the left hand (the index passed to `getController()` is just
  connect order; handedness arrives lazily on the `connected`
  XRInputSource event).

- **WebXR (Phase 2 — controllers + picking + world billboard)** —
  builds on Phase 1's session pipeline:

  - **Controllers** appear as small accent-tinted cones with a laser
    pointer line extending forward. Materials retint with the active
    theme. Both hands work identically. No `XRControllerModelFactory`
    dependency (would have pulled a runtime CDN profile fetch) — the
    cones convey "you're holding something" without it.
  - **Aircraft picking** — squeezing the trigger raycasts from the
    controller against the same `aircraft-pick` proxies the mouse
    raycaster already uses. First aircraft hit becomes selected;
    triggering in empty space deselects. Routes through the existing
    `applySelection()` so the reconciler, follow-camera, URL state,
    and detail-panel state all stay in sync.
  - **World-space billboard** — Sprite + canvas hovering above the
    selected aircraft. Shows callsign / registration / type / altitude
    / speed / heading / emergency badge. Theme-aware (retints on
    theme change); only redraws when the underlying data actually
    changes, not per frame.
  - **Tabletop scale** — `xrRoot` is now scaled to 0.01 (1 NM = 1 cm)
    and positioned 1.5 m in front of the user at chest height when a
    session starts; restored to identity on exit. Without this Phase 2
    would have been unusable — controllers report poses in real
    metres while the scene is in NM. Phase 4 will turn this into an
    interactive slider with comfort options.

- **WebXR (Phase 1 — viewing only)** — an "Enter VR" button in the
  Stereo / VR section of the settings panel opens an immersive WebXR
  session (`immersive-vr`, `local-floor` reference space) for any
  connected headset (Meta Quest, Vision Pro, Index, …). Phase 1
  delivers head-tracked viewing only — no controller input, no in-VR
  UI. The button auto-disables with an explanation when WebXR isn't
  supported.

  Implementation notes:

  - `core/xr.ts` — subscribe-singleton (matching `core/settings.ts` /
    `core/theme.ts`) that probes `navigator.xr.isSessionSupported`
    once at boot and owns the session lifecycle. Renderer is injected
    so `core/` stays free of Three.js imports.
  - `main.ts` render loop converted from `requestAnimationFrame` to
    `renderer.setAnimationLoop`, required for WebXR (the headset
    runtime drives frame timing at 72/90/120 Hz instead of the page's
    fixed 60 Hz). Branches on `renderer.xr.isPresenting` to bypass
    OrbitControls + StereoEffect during a session.
  - `world/scene.ts` adds an `xrRoot` group that wraps tile layer,
    range rings, cardinals, home marker, and aircraft root. Lights
    stay outside the group so lighting is scale-independent.
  - Settings panel gains a reusable `kind: 'button'` row type with an
    optional `subscribe()` for live label / disabled-state updates.
  - `body.xr-on` CSS class hides every DOM overlay while presenting so
    the mirror canvas reads as the unobstructed scene.

## [0.2.0] — 2026-05-27

### Added

- **Color themes** — five palettes selectable from a new "Theme" section at
  the top of the settings panel:
  - **Midnight Glass** (default) — the original cyan-on-navy glass look.
  - **Daylight** — high-contrast light mode with deep cyan accents; good
    for projector / daytime use.
  - **Sectional Chart** — FAA VFR aesthetic with parchment background,
    Class B magenta and Class C/D blue. Pairs naturally with the new
    sectional basemaps below.
  - **Phosphor CRT** — green-on-black radar/scope look with amber warnings
    and CSS-driven phosphor bloom on text.
  - **High Contrast** — WCAG-AA palette, zero blur, opaque black panels,
    pure-saturation accents.

  `Auto` (the default) follows `prefers-color-scheme` and flips between
  Midnight Glass and Daylight live as your system theme changes. Theme
  choice persists per browser via the existing `Settings` store. Three.js
  materials (range rings, selection ring, emergency halo, ACARS ping) update
  in place — no scene rebuild — so switching is instant. The altitude color
  ramp (`core/altitude-color.ts`) is deliberately **not** themed; it's a
  data convention shared with the heatmap.

- **FAA aeronautical chart basemaps** — five US chart layers served via
  [vfrmap.com](https://vfrmap.com): Sectional, Sectional + OSM road overlay,
  Helicopter, IFR Low enroute, IFR High enroute. Pick from
  `Settings → Display → Basemap`. US coverage only.

  The container discovers the current FAA 56-day chart cycle date at boot
  by scraping vfrmap.com's frontend JS, exports it as `${VFRMAP_CYCLE}`,
  and bakes it into the nginx tile-proxy URLs via envsubst. Scrape failure
  is non-fatal (sectional tiles 404 cleanly while every other basemap keeps
  working). Restarting the container monthly keeps charts current; without
  a restart, tiles will start 404'ing after the upstream rotates (~8 weeks).

### Changed

- **`frontend/src/style.css` tokenized** — every color literal now reads
  from a `--token` CSS custom property, with opacity tints produced at
  use-site via `color-mix(in srgb, var(--token) NN%, transparent)`. Themes
  define ~25 base hex colors and every shade, border, and glow re-derives
  automatically. Zero visual change in Midnight Glass.

- **Theme tokens live in `core/theme.ts`** — singleton with `getTheme()` /
  `setTheme()` / `subscribeTheme()` matching the project's existing
  subscribe-pattern (see `core/settings.ts`, `core/filter.ts`). The token
  set is enforced across themes by a Vitest drift guard
  (`tests-unit/theme.test.ts`).

## [0.1.1] — 2026-05-22

### Fixed

- `HIDE_TOWER=true` now also hides the home-position marker on the map, not
  just the coordinate readout in the HUD — the receiver location is no longer
  pinpointed on the map when the flag is set.

## [0.1.0] — 2026-05-21

First public release of the rewrite. Replaces the original 14k-line
vanilla-JS monolith (`app.js`) with a typed, reconciler-driven architecture.

> **Upgrading from an earlier release?** There are breaking changes —
> `ENABLE_HISTORICAL` now defaults to `false`, `ENABLE_SATELLITES` is removed,
> and `ENABLE_VOICE=true` now requires `VOICE_STREAM_HOST` + `VOICE_EVENTS_HOST`.
> See the README's [Upgrading](README.md#upgrading) section for the full list.

### Added

- **TypeScript / Vite frontend** — ~30 modules under `frontend/src/`,
  replacing the pre-refactor `public/app.js` monolith. Strict TypeScript
  throughout; Vitest unit tests for core data-path logic.
- **Inverted dataflow + reconciler** — `AircraftStore` is now the single
  source of truth; a per-frame reconciler diffs it against the Three.js scene.
  Trail cleanup is deterministic and orphan-safe.
- **Historical playback** — time-controls strip with live / historical toggle,
  presets (last 1h / 24h / 7d), scrubber, play/pause, and 1× / 4× / 16× / 60×
  speed. Requires `track-service` + TimescaleDB (`ENABLE_HISTORICAL=true`).
- **3D airway-density heatmap** — every aircraft's recorded flight path rendered
  as altitude-colored `LineSegments` with additive blending over a user-selected
  time window. Highlights airways, approach corridors, and traffic patterns in 3D.
- **ACARS support** (`acars-service` bridge + frontend integration)
  - `acars-service` connects to an external acarshub TCP feed (port 15550),
    decodes labels, and stores messages in TimescaleDB.
  - Per-aircraft ACARS panel in the detail card, with OOOI flight-phase chip
    (taxi-out / airborne / taxi-in / at gate) derived from gate-out / wheels-off /
    wheels-on / gate-in timestamps.
  - Route override: ACARS-broadcast destination + ETA supersedes adsb.im when
    the datalink contradicts the public route database.
  - Full-page ACARS browser modal with search and label filter.
  - 3D ping ring in the scene when a message lands for an aircraft on scope.
  - Enabled with `ENABLE_ACARS=true`.
- **VHF voice scanner panel** — optional UI panel (top-right) for a companion
  rtl_airband + Icecast + voice-events stack. A *call feed*: every radio
  transmission is recorded as a discrete, channel-tagged audio clip. Scanner
  mode auto-plays calls as they land ("watch for the drop"); a live
  channel-activity strip shows per-channel transmissions; any past call is
  click-to-replay; the collapsed chip shows a green dot, pings on each
  transmission, and labels the playing channel + frequency. The web view keeps
  the last hour of calls. The panel is **local-feed-only** — it is not mounted
  on remote feeds, so it never implies ATC coverage you don't have. See
  `docs/VOICE.md`. Enabled with `ENABLE_VOICE=true`.
- **Camera panning controls** — arrow keys and right-mouse-drag pan the view
  across the map (`R` recenters); see the README Controls section.
- **Multi-feed switching** — flat `FEEDN_*` env vars; entrypoint synthesises
  per-feed nginx proxy blocks. In-place feed switch: HOME re-projects, basemap
  recenters, store clears, new WebSocket comes up — no page reload.
- **WebSocket diff stream** (`/ws/live`) — track-service pushes a snapshot on
  connect and per-tick `{added, updated, removed}` diffs. Frontend falls back
  transparently to direct readsb polling if the socket cannot connect.
- **Vitest unit tests** — `smoke.test.ts`, `build-trail-up-to.test.ts`,
  `store.test.ts`, `historical.test.ts` in `frontend/tests-unit/`.

### Changed

- Basemap tile layer now has six providers: dark, Carto Voyager, hillshade,
  topo, ESRI satellite imagery, and OSM.
- First-run defaults tuned for newcomers: the basemap now defaults to **dark**
  and per-aircraft ground icons are **on** out of the box — both still
  adjustable in Settings, and existing stored preferences are untouched.
- Detail card layout reorganised: planespotters photo, route row, autopilot/MCP
  data, ACARS chip, and click-to-copy callsign/hex all in a single card.
- Emergency squawks (7500 / 7600 / 7700) get a pulsing red ring and are pinned
  to the top of the aircraft list.
- URL state (`?mode=historical&from=…&to=…&t=…&rate=4`) captured by the share
  button; restored on page load.
- **`ENABLE_HISTORICAL` now defaults to `false`** (was `true`) — a fresh deploy
  with no `track-service` no longer shows a non-functional historical UI.
- `ENABLE_VOICE=true` now requires `VOICE_STREAM_HOST` + `VOICE_EVENTS_HOST`;
  the container fails fast with a clear error rather than generating an invalid
  nginx config.
- `track-service` and `acars-service` containers now run as a non-root user
  (uid `10001`); all images declare a `HEALTHCHECK`.

### Removed

- **Satellite tracking overlay** — CelesTrak TLE integration and
  `ENABLE_SATELLITES` env var removed from the frontend and entrypoint. No
  satellite code remains in the frontend source.
- Simplified terrain: OpenTopography 3D terrain loader (`terrain-loader.js`)
  from the legacy app is not present in the redesigned frontend; basemap tiles
  provide visual elevation context instead.
- Legacy monolith entry (`public/app.js`, `public/acars.js`,
  `public/tile-manager.js`, `public/theme-manager.js`) replaced by the Vite
  build output.

---

[Unreleased]: https://github.com/hook-365/adsb-3d/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/hook-365/adsb-3d/releases/tag/v0.1.0
