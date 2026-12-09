import type { HomeLocation } from './types';
import { getActiveFeed } from '../feed/feeds';

// HOME is the active feed's location, picked at boot by feed/feeds.ts.
// Phase 2b makes it mutable: switching feeds calls setHome() which mutates
// HOME's fields *in place* (same object reference) so consumers that
// `import { HOME }` and read `HOME.lat` keep seeing the current value
// without re-importing or re-binding. Modules that derive cached scalars
// from HOME (e.g. coords.ts caches cos(HOME.lat)) should subscribe via
// subscribeHome() and recompute on the callback.

const initialHome: HomeLocation = getActiveFeed().home;

export const HOME: HomeLocation = {
  lat: initialHome.lat,
  lon: initialHome.lon,
  altFt: initialHome.altFt,
  name: initialHome.name,
};

const homeListeners = new Set<(h: HomeLocation) => void>();

export function setHome(next: HomeLocation): void {
  HOME.lat = next.lat;
  HOME.lon = next.lon;
  HOME.altFt = next.altFt;
  HOME.name = next.name;
  for (const fn of homeListeners) fn(HOME);
}

export function subscribeHome(fn: (h: HomeLocation) => void): () => void {
  homeListeners.add(fn);
  return () => {
    homeListeners.delete(fn);
  };
}

// Visible range from home. Aircraft outside this radius are dropped.
export const RANGE_NM = 250;

// Deploy-level 3D-terrain kill switch rendered into config.js by
// entrypoint.sh (ENABLE_TERRAIN, default true). The per-user settings
// toggle (`terrain3d`) is ANDed with this at the use sites.
export const TERRAIN_ENABLED: boolean =
  (typeof window !== 'undefined' &&
    (window as { TERRAIN_CONFIG?: { enabled?: boolean } }).TERRAIN_CONFIG?.enabled) !== false;

// 3D storms need weather-service (ENABLE_WEATHER3D); off unless the deploy
// says so, and then still behind the weatherStorms3d user setting.
export const WEATHER3D_ENABLED: boolean =
  typeof window !== 'undefined' &&
  (window as { WEATHER3D_CONFIG?: { enabled?: boolean } }).WEATHER3D_CONFIG?.enabled === true;

// Winds aloft come from Open-Meteo through the /wx/winds proxy
// (ENABLE_WINDS_ALOFT); off unless the deploy turned them on.
export const WINDS_ENABLED: boolean =
  typeof window !== 'undefined' &&
  (window as { WINDS_CONFIG?: { enabled?: boolean } }).WINDS_CONFIG?.enabled === true;

// ACARS Drama Jumpseat lookups for the selected aircraft, through the
// /jumpseat/aircraft proxy; on when the deploy has a JUMPSEAT_API_KEY.
export const JUMPSEAT_ENABLED: boolean =
  typeof window !== 'undefined' &&
  (window as { JUMPSEAT_CONFIG?: { enabled?: boolean } }).JUMPSEAT_CONFIG?.enabled === true;

// Scene scale: 1 unit = 1 nautical mile horizontally. Vertical exaggeration
// (4x by default: enough to read, not enough to turn terrain into cliffs) is the altitudeExaggeration
// setting, applied in core/coords.ts.

// Polling cadence (ms). readsb publishes ~1 Hz.
export const POLL_INTERVAL_MS = 1000;
