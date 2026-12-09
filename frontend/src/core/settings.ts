// User-facing settings store. One module-level singleton, persisted per tab
// (sessionStorage, seeded from localStorage), with a subscribe API so consumers (reconciler, world,
// detail panel, etc.) can react to changes without coupling to the UI.
//
// To add a setting:
//   1. Add the key to Settings + DEFAULTS below.
//   2. Add a row to SETTINGS_SCHEMA in ui/settings-panel.ts (label + UI hint).
//   3. Subscribe wherever it matters via `subscribeSettings()`.
//
// Settings are tab-scoped (issue #12: two tabs side by side with different
// views). Each tab keeps its own copy in sessionStorage, which survives the
// reloads some settings trigger. localStorage holds the most recent change
// from any tab and only seeds tabs that have no copy yet. Nothing here is
// feed-specific.

import type { ThemeSelection } from './theme';

export type DistanceUnit = 'nm' | 'km';
export type SpeedUnit = 'kt' | 'mph' | 'kmh';
export type AltitudeUnit = 'ft' | 'm';
/**
 * Immersive-VR render quality. Maps to a WebXR framebuffer scale factor in
 * main.ts: higher supersamples the headset's eye buffers so distant aircraft
 * stay sharp, at a GPU cost. 'balanced' is the runtime's native recommended
 * resolution (factor 1.0).
 */
export type VrQuality = 'low' | 'balanced' | 'high' | 'ultra';
/**
 * Vertical exaggeration of altitude against ground distance. Stored as
 * the panel's choice-row string; core/coords.ts reads it as a number.
 * '1' is true scale (a 45,000 ft column is ~7.4 NM tall, which fits a
 * diorama box); '12' is the readable desktop default the scene has
 * always used.
 */
export type AltitudeExaggeration = '1' | '4' | '12';
/**
 * VR movement model (issue #6): 'scope' = world moves around a stationary
 * observer (left stick scales); 'freefly' = user flies through the
 * airspace (left stick strafes/flies, grip+stick scales, right stick Y
 * changes height).
 */
export type XrMoveMode = 'scope' | 'freefly';
/** VR turn style: 30° snap steps (comfort default) vs continuous rotation. */
export type XrTurnStyle = 'snap' | 'smooth';
/**
 * UI language selection. Lives here (not core/i18n.ts) so settings stays
 * import-cycle-free; i18n.ts consumes settings, never the reverse.
 */
export type LanguageSelection = 'auto' | 'en' | 'de' | 'es';
/**
 * Chrome layout. 'glass' = floating translucent cards inset from the
 * viewport edges (the original look); 'docked' = opaque panels attached
 * to the edges: sidebar flush right, footer full-width along the bottom
 * with the map attribution inside it. Pure CSS: main.ts mirrors the value
 * onto <html data-panel-style>.
 */
export type PanelStyle = 'glass' | 'docked';
/** Desktop camera: OrbitControls around a pivot, or a free-flying eye (world/free-camera.ts). */
export type CameraMode = 'orbit' | 'free';
/**
 * In-air aircraft marker style. 'cone' = classic heading cone; 'sphere' =
 * undirected orb (trails carry the heading); 'silhouette' = the aircraft's
 * tar1090 type silhouette extruded into a flat 3D shape (see
 * aircraft/shape-geometry.ts). Ground sprites are unaffected.
 */
export type AircraftShapeStyle = 'cone' | 'sphere' | 'silhouette';
/**
 * Canonical basemap list, in display order. The settings panel dropdown
 * and the VR wrist-menu cycler both render from this array (each with
 * its own Record<Basemap, label> map, so a new entry is a compile error
 * until both UIs label it) — previously the two hardcoded diverging
 * copies.
 */
export const BASEMAP_VALUES = [
  'dark',
  'carto_voyager',
  'osm',
  'topo',
  'hillshade',
  'satellite',
  // US-only aeronautical charts (FAA, served via VFRMap).
  'sectional',
  'sectional_hybrid',
  'helicopter',
  'ifr_low',
  'ifr_high',
] as const;
export type Basemap = (typeof BASEMAP_VALUES)[number];

export interface Settings {
  /** In-air marker style — see AircraftShapeStyle. */
  aircraftShape: AircraftShapeStyle;
  /** Render the per-aircraft tar1090 ground icon at the foot of the altitude line. */
  groundSprites: boolean;
  /** Vertical line connecting each aircraft to its projection on the ground. */
  altitudeLines: boolean;
  /** Render per-aircraft position history trails. */
  historyTrails: boolean;
  /**
   * Glide aircraft between feed updates (delayed interpolation between the
   * last two real fixes) instead of stepping once per update. Displays
   * each aircraft roughly one update-interval in the past. Live mode only.
   */
  smoothMotion: boolean;
  /**
   * Approximate minutes of trail rendered per aircraft, truncated by
   * sample timestamp. -1 = full (whatever the feed's own cap collected —
   * unlimited on the local feed); 0 = none. Render-side only: history
   * keeps being collected at the feed cap, so raising this back restores
   * the longer trail instantly. The selected aircraft always renders
   * full. (Pre-0.8.4 payloads stored a point count, 0 = full — migrated
   * in load().)
   */
  trailLength: number;
  /** Concentric range rings every 50 NM out to RANGE_NM. */
  rangeRings: boolean;
  /** CSS labels above aircraft cones (callsign / reg / hex). */
  aircraftLabels: boolean;
  /**
   * 0 = all labels always visible (no distance culling).
   * Higher values tighten the visibility radius around the camera so
   * close-zoom views show fewer competing labels. Operated as a 0–100
   * slider so users can dial in their own clutter tolerance.
   */
  labelDensity: number;
  /** Subscribe to the ACARS message stream + render its UI. */
  acarsMessages: boolean;
  /** Ask ACARS Drama Jumpseat about the selected aircraft (feed/jumpseat.ts). */
  jumpseatMessages: boolean;
  /** Drop a fading ping on the map where a positioned ACARS message reports. */
  acarsPings: boolean;
  /**
   * XR "desk ornament" clipping: clip the airspace to an open-top box
   * around the placed scope so it reads as a bounded diorama in
   * passthrough AR (issue #6). No effect outside an XR session.
   */
  dioramaClip: boolean;
  /** Diorama box width in metres (wall to wall). */
  dioramaSize: number;
  /**
   * XR follow mode: while presenting with an aircraft selected, the
   * world slides horizontally so the aircraft stays over the scope
   * center (or the diorama box center when clipping is on).
   */
  xrFollow: boolean;
  /**
   * With `xrFollow` on: if the followed aircraft disappears from the
   * feed (goes out of range, signal lost), automatically pick another
   * visible aircraft to follow instead of just sitting on a stale
   * selection (issue #6). No effect without xrFollow.
   */
  followRandomAircraft: boolean;
  /**
   * Auto-orbit speed in degrees/second around the followed aircraft
   * (xrFollow on), the diorama box center, or the scope center. 0 = off;
   * the UI offers AUTO_ORBIT_SPEEDS (issue #6: "starting with slow orbit
   * speeds might be the most effective", round 4: "Maybe 2 speeds?").
   * Any locomotion input pauses it for that frame (xr-locomotion.ts).
   * Also drives desktop OrbitControls' built-in autoRotate around the
   * same target — cheap enough on desktop to enable there too rather
   * than XR-gating it.
   */
  autoOrbit: number;
  /** Which way the auto-orbit turns. */
  autoOrbitDirection: 'right' | 'left';
  /** Orbit around a pivot (default) or fly the camera freely. */
  cameraMode: CameraMode;
  /**
   * Basemap tile zoom +1 over the default (world/tiles.ts DEFAULT_ZOOM):
   * 4x the tile count for the same ground coverage, sharper imagery at
   * the cost of ~4x the tile fetches/textures. Applies everywhere
   * (desktop and XR) — there's no XR-specific reason to gate it, sharper
   * basemap detail is equally desirable zoomed in on a monitor.
   */
  hiResTiles: boolean;
  /** A patch of finer map tiles under the camera when it is near the ground (world/detail-tiles.ts). */
  detailTiles: boolean;
  /**
   * Side-by-side stereo rendering (left/right eye halves) for Google
   * Cardboard or a phone VR headset. CSS2D labels are hidden while on —
   * a single DOM layer can't be split per-eye.
   */
  stereo: boolean;
  /**
   * Stereo eye separation as a 1–100 slider. Eye offset scales with
   * viewing distance; higher values give stronger depth but more eye
   * strain. Only applies while `stereo` is on.
   */
  stereoStrength: number;
  /**
   * Immersive-VR world scale. 1.0 = 1 scene unit (= 1 NM) per real
   * metre — the user stands inside the radar volume at 1:1. 0.01 =
   * tabletop scale (250 NM scope fits as a 5 m disc). Persists across
   * sessions so a user who likes "room scale" doesn't have to thumb
   * back up to it every time they put the headset on. Modified by the
   * left thumbstick in VR (Phase 4) and applied to xrRoot.scale.
   */
  vrScale: number;
  /**
   * Immersive-AR world scale — the passthrough sibling of vrScale, kept
   * separate because the comfortable sizes differ by an order of
   * magnitude: VR fills an empty void, AR shares a furnished room
   * (issue #6: the diorama should start desk-sized, not room-sized).
   * Driven by the same left-thumbstick gesture while an AR session is
   * active; persisted independently.
   */
  arScale: number;
  /**
   * Immersive-VR render quality (framebuffer supersampling). Applied via
   * renderer.xr.setFramebufferScaleFactor; takes effect on the next VR
   * entry, not mid-session. See VrQuality.
   */
  vrQuality: VrQuality;
  /** VR movement model — see XrMoveMode. Read per-frame by xr-locomotion. */
  xrMoveMode: XrMoveMode;
  /** VR turn style — see XrTurnStyle. Read per-frame by xr-locomotion. */
  xrTurnStyle: XrTurnStyle;
  /** Slippy-map basemap provider proxied by nginx /tiles/{provider}/... */
  basemap: Basemap;
  distanceUnit: DistanceUnit;
  speedUnit: SpeedUnit;
  altitudeUnit: AltitudeUnit;
  /**
   * Color theme. 'auto' follows the system prefers-color-scheme; named
   * themes (e.g. 'midnight-glass', 'daylight') pin the palette regardless.
   * See core/theme.ts for the registry and authoring guide.
   */
  theme: ThemeSelection;
  /** Floating glass cards or opaque panels docked to the viewport edges. */
  panelStyle: PanelStyle;
  /** RainViewer precipitation radar drawn translucently over the basemap. */
  weatherRadar: boolean;
  /**
   * Raymarched NOAA MRMS storm volume at true altitude (world/storms.ts).
   * ANDed with the deploy-level WEATHER3D_ENABLED flag; US feeds only
   * (the service crops around whichever feed is active). While on, it
   * replaces the flat weather radar overlay.
   */
  weatherStorms3d: boolean;
  /** Translucent sheet at the 0 °C height from MRMS (weather-service only). */
  weatherFreezingLevel: boolean;
  /** Hail markers from MRMS MESH (weather-service only). */
  weatherSevere: boolean;
  /** Cloud-to-ground lightning flashes from MRMS NLDN density (weather-service only). */
  weatherLightning: boolean;
  /** US Class B, C and D airspace as 3D volumes (world/airspace.ts). */
  airspaceControlled: boolean;
  /** US special use airspace (MOA, restricted, prohibited, warning, alert) as 3D volumes. */
  airspaceSpecial: boolean;
  /** Active US temporary flight restrictions as 3D volumes (world/tfr.ts, live from the FAA). */
  airspaceTfr: boolean;
  /** Name labels on the airspace volumes (also the click target for framing and the info card). */
  airspaceLabels: boolean;
  /** Outlines of the US air route traffic control centres (world/artcc.ts). */
  airspaceCenters: boolean;
  /** Pilot reports of turbulence, icing and weather as markers at the height they were made (world/pireps.ts). */
  pireps: boolean;
  /** Two short tones when an aircraft declares an emergency (ui/alerts.ts). */
  alertSound: boolean;
  /** Also alert when a military aircraft comes onto the scope. */
  alertMilitary: boolean;
  /** Callsigns, registrations or hex codes to alert on; see parseWatchlist in core/alerts.ts. */
  alertWatchlist: string;
  /** Taxiways, aprons, terminals and gates of the airport the camera is close to (world/airport-ground.ts; OpenStreetMap). */
  airportGround: boolean;
  /** Runways drawn where they lie (world/airports.ts; OurAirports data). */
  airportRunways: boolean;
  /** A 3 degree approach path to each lit hard-surface runway end. */
  airportApproaches: boolean;
  /** ICAO labels on airports (also the click target for framing one). */
  airportLabels: boolean;
  /** Current weather at airports: label tint by flight category, METAR and TAF in the card. */
  airportWeather: boolean;
  /** Low (Victor, T) and high (Jet, Q) airways (world/navdata.ts; FAA CIFP, US). */
  airwaysLow: boolean;
  airwaysHigh: boolean;
  /** US air refueling tracks, drawn on the ground (world/refueling-layer.ts). */
  refuelTracks: boolean;
  /** VORs and NDBs, and the named fixes along the airways. */
  navaids: boolean;
  fixes: boolean;
  /** Forecast winds aloft: arrows at one level and a wind row on the aircraft card (world/winds.ts). */
  windsAloft: boolean;
  /** Pressure level the arrows are drawn at, hPa. */
  windsLevel: '850' | '700' | '500' | '300' | '250';
  /** Great-circle line along the selected aircraft's scheduled route (world/route-line.ts). */
  routeLine: boolean;
  /**
   * UI language. 'auto' resolves navigator.language against the locales
   * registered in core/i18n.ts, falling back to English. Changing this
   * reloads the page (strings are baked into the DOM at panel build time).
   */
  language: LanguageSelection;
  /**
   * Vertical-scale bias for altitude → scene height, -100..100 (see
   * core/altitude-curve.ts). 0 = linear; negative spreads low altitudes
   * apart, positive spreads the flight levels. Changing it reloads the
   * page (debounced) — trails, heatmap voxels, and other baked geometry
   * embed the mapping.
   */
  altitudeCurveBias: number;
  /**
   * Vertical exaggeration factor (issue #6 round 5 — tyzbit asked for a
   * "true altitude scale" separate from the emphasis curve above).
   * Reloads the page like the curve; the same baked geometry applies.
   * Default 4x (was 12x until the Explore feed: with real terrain under
   * a hub, 12x turned every approach into a cliff).
   */
  altitudeExaggeration: AltitudeExaggeration;
  /**
   * Render the basemap at real ground elevation (world/elevation.ts).
   * ANDed with the deploy-level TERRAIN_ENABLED kill switch. Changing it
   * reloads the page — tile geometry bakes the displacement in.
   */
  terrain3d: boolean;
}

// Auto-orbit speed stops (deg/s), shared by the desktop slider
// (ui/settings-panel.ts) and the wrist-menu cycler (world/xr-wrist-menu.ts)
// so the two controls can't drift apart. Off → slow → double (issue #6
// round 4 — tyzbit: "Maybe 2 speeds? ... 3 deg/s is definitely a setting
// that should stay though").
export const AUTO_ORBIT_SPEEDS: readonly number[] = [0, 3, 6];

const DEFAULTS: Settings = {
  // Silhouette by default: the 3D type shapes are the product's best first
  // impression, and the top-right chip / settings row are the opt-out.
  aircraftShape: 'silhouette',
  groundSprites: true,
  altitudeLines: true,
  historyTrails: true,
  smoothMotion: true,
  trailLength: -1,
  rangeRings: true,
  aircraftLabels: true,
  labelDensity: 0,
  acarsMessages: true,
  jumpseatMessages: true,
  acarsPings: true,
  dioramaClip: false,
  dioramaSize: 0.9,
  xrFollow: false,
  followRandomAircraft: false,
  autoOrbit: 0,
  autoOrbitDirection: 'right',
  cameraMode: 'orbit',
  hiResTiles: true,
  detailTiles: true,
  stereo: false,
  stereoStrength: 50,
  vrScale: 0.01,
  // 10x smaller than the VR tabletop default — hardware feedback on
  // issue #6: at 0.01 the AR diorama dwarfs real furniture.
  arScale: 0.001,
  vrQuality: 'balanced',
  xrMoveMode: 'scope',
  xrTurnStyle: 'snap',
  basemap: 'carto_voyager',
  distanceUnit: 'nm',
  speedUnit: 'kt',
  altitudeUnit: 'ft',
  theme: 'auto',
  panelStyle: 'docked',
  weatherRadar: false,
  weatherStorms3d: false,
  weatherFreezingLevel: false,
  weatherSevere: false,
  weatherLightning: false,
  airspaceControlled: false,
  airspaceSpecial: false,
  airspaceTfr: false,
  airspaceLabels: false,
  airspaceCenters: false,
  pireps: false,
  airportGround: true,
  alertSound: false,
  alertMilitary: false,
  alertWatchlist: '',
  airportRunways: true,
  airportApproaches: false,
  airportLabels: true,
  airportWeather: true,
  airwaysLow: false,
  airwaysHigh: false,
  refuelTracks: false,
  navaids: false,
  fixes: false,
  windsAloft: false,
  windsLevel: '300',
  routeLine: true,
  language: 'auto',
  altitudeCurveBias: 0,
  altitudeExaggeration: '1',
  // On by default, at true scale (altitudeExaggeration '1'). The settings
  // toggle and ENABLE_TERRAIN are the opt-outs.
  terrain3d: true,
};

const STORAGE_KEY = 'adsb3d_settings_v1';
const ACARS_RESET_KEY = 'adsb3d_acars_reset_v1';

// This tab's own copy. Once present it wins over the shared localStorage
// template, so another tab's changes never reach this one.
function loadTabCopy(): Settings | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Settings>) };
  } catch {
    return null;
  }
}

function saveTabCopy(s: Settings): void {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // sessionStorage unavailable: settings stay in memory for this page.
  }
}

/**
 * Defaults for a browser with no stored settings. Honours the OS "reduce
 * motion" preference by starting with the two continuously-animating
 * options off; the user can switch them back on and that choice persists.
 * Only consulted on first run so an explicit choice is never overridden.
 */
export function firstRunDefaults(reduced?: boolean): Settings {
  const prefersReduced =
    reduced ??
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  if (!prefersReduced) return { ...DEFAULTS };
  return { ...DEFAULTS, smoothMotion: false, autoOrbit: 0 };
}

function load(): Settings {
  return loadTabCopy() ?? loadShared();
}

function loadShared(): Settings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return firstRunDefaults();
    const parsed = JSON.parse(raw) as Partial<Settings>;
    // trailLength migration (0.8.0-0.8.3 stored a POINT count with
    // 0 = full; now minutes with -1 = full, 0 = none). Points landed at
    // ~1/s, so points/60 ≈ minutes.
    if (typeof parsed.trailLength === 'number') {
      if (parsed.trailLength === 0) parsed.trailLength = -1;
      else if (parsed.trailLength >= 50) {
        parsed.trailLength = Math.max(1, Math.round(parsed.trailLength / 60));
      }
    }
    // autoOrbit migration (≤0.9.0 stored a boolean; now deg/s with
    // 0 = off). true maps to 3, the only speed the boolean era had.
    const legacyAutoOrbit: unknown = parsed.autoOrbit;
    if (typeof legacyAutoOrbit === 'boolean') {
      parsed.autoOrbit = legacyAutoOrbit ? 3 : 0;
    }
    // acarsMessages one-time reset (0.9.x → 0.10). The toggle spent months
    // meaningless (no ACARS backend anywhere), during which a stored
    // `false` could linger unnoticed; it now also gates the label badge,
    // the docked panel and the stereo/XR summary. Re-apply the default
    // exactly once per browser so an available feed shows its chip; the
    // user's next toggle persists normally.
    if (window.localStorage.getItem(ACARS_RESET_KEY) !== '1') {
      parsed.acarsMessages = DEFAULTS.acarsMessages;
      window.localStorage.setItem(ACARS_RESET_KEY, '1');
      // Persist now: the marker is set, so a later load would otherwise
      // re-read the stale value with no migration left to fix it.
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...DEFAULTS, ...parsed }));
    }
    // Merge against defaults so a stored payload from an older version
    // doesn't drop new keys to undefined.
    return { ...DEFAULTS, ...parsed };
  } catch {
    return { ...DEFAULTS };
  }
}

let current: Settings = load();
// Pin this tab's copy at boot so a later write to the shared template (from
// any tab) can't leak in on this tab's next reload.
saveTabCopy(current);
const listeners = new Set<(s: Settings) => void>();

export function getSettings(): Readonly<Settings> {
  return current;
}

/** Factory defaults — used by the settings panel to offer per-row resets. */
export function getDefaultSettings(): Readonly<Settings> {
  return DEFAULTS;
}

// The localStorage write is debounced (below) — updateSettings can be called
// at high frequency (WebXR thumbstick scale, VR quality slider drag) and a
// synchronous write on every call is a needless main-thread stall. The
// singleton contract itself stays synchronous: `current` and the listener
// fanout happen immediately, only the persistence write trails behind.
let persistTimer: ReturnType<typeof setTimeout> | null = null;
const PERSIST_DEBOUNCE_MS = 300;

// Keys this tab has changed since its last write. Only these are merged
// into the shared localStorage template: writing the whole in-memory object
// let a stale second tab revert another tab's changes the moment it was
// hidden or closed (issue #12: 3D terrain switched itself back off).
const dirty = new Set<keyof Settings>();

function flushPersist(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  if (dirty.size === 0) return;
  saveTabCopy(current);
  try {
    let stored: Partial<Settings> = {};
    try {
      stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<Settings>;
    } catch {
      // Corrupt payload: rebuild from this tab's state.
    }
    const next: Record<string, unknown> = { ...DEFAULTS, ...stored };
    for (const k of dirty) next[k] = current[k];
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    dirty.clear();
  } catch {
    // localStorage may be unavailable (privacy mode); behave as session-only.
  }
}

function schedulePersist(): void {
  if (persistTimer !== null) clearTimeout(persistTimer);
  persistTimer = setTimeout(flushPersist, PERSIST_DEBOUNCE_MS);
}

// Registered once at module init: a pending debounced write must not be
// lost to a tab close or backgrounding (mobile Safari, in particular, never
// reliably fires 'unload').
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushPersist);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPersist();
  });
}

export function updateSettings(patch: Partial<Settings>): void {
  current = { ...current, ...patch };
  for (const k of Object.keys(patch) as (keyof Settings)[]) dirty.add(k);
  schedulePersist();
  // Isolate subscribers: one throwing listener must not starve the rest,
  // and updateSettings is called from inside the WebXR animation loop
  // (thumbstick scale), where an uncaught throw kills rendering outright
  // (issue #6, AR freeze).
  for (const fn of listeners) {
    try {
      fn(current);
    } catch (e) {
      console.error('[settings] subscriber failed:', e);
    }
  }
}

export function subscribeSettings(fn: (s: Settings) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
