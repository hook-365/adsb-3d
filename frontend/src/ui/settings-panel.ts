import {
  BASEMAP_VALUES,
  getSettings,
  getDefaultSettings,
  subscribeSettings,
  updateSettings,
  type Basemap,
  type Settings,
} from '../core/settings';
import { t } from '../core/i18n';
import { MOBILE_BREAKPOINT_PX, setAircraftListExpanded } from './panel-toggle';
import { JUMPSEAT_ENABLED, WEATHER3D_ENABLED, WINDS_ENABLED } from '../core/config';
import { subscribeUpdateInfo } from '../core/update-check';
import { routesEnabled } from '../feed/routes';
import { isBasemapAvailable } from '../core/basemaps';
import { THEME_OPTIONS } from '../core/theme';
import { enterAR, enterVR, exitVR, getXrState, subscribeXr } from '../core/xr';
import { DIORAMA_SIZE_MAX_M, DIORAMA_SIZE_MIN_M } from '../world/diorama-clip';

// Gear button + popover panel. Mounted into a slot the host page provides
// in the header (#settings-slot) and a panel container appended to <body>
// (so it can overlay everything, including the aircraft list panel).
//
// Adding a setting: extend SETTINGS_SCHEMA. The panel renders directly
// from this list, so a new entry shows up automatically.

interface ToggleRow {
  kind: 'toggle';
  key: keyof Settings;
  label: string;
  description?: string;
  /**
   * Set when this deployment cannot do what the toggle turns on. The
   * switch then shows off and cannot be moved (the stored setting is left
   * alone, so it comes back as it was once the deployment is fixed), and
   * the description should say why.
   */
  unavailable?: boolean;
}
interface ChoiceRow {
  kind: 'choice';
  key: keyof Settings;
  label: string;
  description?: string;
  options: { value: string; label: string }[];
  /**
   * Optional, mirrors ButtonRow.subscribe: lets the description react to
   * external state (e.g. VR quality showing the measured resolution of
   * the last headset session).
   */
  subscribe?: (update: (s: { description?: string }) => void) => () => void;
}
interface RangeRow {
  kind: 'range';
  key: keyof Settings;
  label: string;
  description?: string;
  min: number;
  max: number;
  step: number;
  /**
   * Nonlinear stop list. When present the slider moves through these
   * values left-to-right (min/max/step are ignored) — used where the
   * useful scale isn't linear, e.g. trail length's minutes-to-infinity.
   */
  values?: readonly number[];
  /** Render the numeric value beside the slider. Defaults to a plain integer. */
  format?: (value: number) => string;
}
/**
 * Action row. Renders the button on the right with the same row chrome as
 * the other inputs. `subscribe` is optional — supply it if the button's
 * label/description/disabled state needs to change with external state
 * (e.g. Enter VR reacts to whether a session is presenting).
 */
interface ButtonRow {
  kind: 'button';
  /** Stable id, used as a React-style key-ish hint. Not a Settings key. */
  id: string;
  label: string;
  description?: string;
  onClick: () => void | Promise<void>;
  subscribe?: (
    update: (s: { label?: string; description?: string; disabled?: boolean }) => void,
  ) => () => void;
}
/** Free text, saved when the field is left or Enter is pressed. */
interface TextRow {
  kind: 'text';
  key: keyof Settings;
  label: string;
  description?: string;
  placeholder?: string;
}
type SettingsRow = ToggleRow | ChoiceRow | RangeRow | ButtonRow | TextRow;

// Full display labels per basemap. Record<Basemap, …> so extending
// BASEMAP_VALUES without labelling the new entry here fails to compile
// (the wrist menu keeps its own terse map the same way).

const BASEMAP_LABELS: Record<Basemap, string> = {
  dark: t('settings.basemap_carto_dark'),
  carto_voyager: t('settings.basemap_carto_voyager'),
  osm: t('settings.basemap_osm'),
  topo: t('settings.basemap_topo'),
  hillshade: t('settings.basemap_hillshade'),
  satellite: t('settings.basemap_satellite'),
  sectional: t('settings.basemap_sectional'),
  sectional_hybrid: t('settings.basemap_sectional_hybrid'),
  helicopter: t('settings.basemap_helicopter'),
  ifr_low: t('settings.basemap_ifr_low'),
  ifr_high: t('settings.basemap_ifr_high'),
};

export interface SettingsSection {
  /** Stable id — keys the persisted collapse state, never user-visible. */
  id: string;
  heading: string;
  rows: SettingsRow[];
}

// Settings keys that intentionally have no panel row. Mirrors the wrist
// menu's WRIST_MENU_EXCLUDED convention; the drift-guard test
// (tests-unit/settings-panel.test.ts) fails if a Settings key is neither
// in the schema nor documented here.
export const PANEL_EXCLUDED_KEYS: Record<string, string> = {
  vrScale: 'written by VR thumbstick locomotion every frame; not a form control',
  arScale: 'written by AR thumbstick locomotion every frame; not a form control',
  // The row exists only on deployments running weather-service; elsewhere
  // the key stays at its default and has nothing to show.
  ...(WEATHER3D_ENABLED
    ? {}
    : {
        weatherStorms3d: 'row is gated on ENABLE_WEATHER3D (weather-service)',
        weatherFreezingLevel: 'row is gated on ENABLE_WEATHER3D (weather-service)',
        weatherSevere: 'row is gated on ENABLE_WEATHER3D (weather-service)',
        weatherLightning: 'row is gated on ENABLE_WEATHER3D (weather-service)',
      }),
  ...(WINDS_ENABLED
    ? {}
    : {
        windsAloft: 'row is gated on ENABLE_WINDS_ALOFT',
        windsLevel: 'row is gated on ENABLE_WINDS_ALOFT',
      }),
  ...(JUMPSEAT_ENABLED ? {} : { jumpseatMessages: 'row is gated on JUMPSEAT_API_KEY' }),
};

export const SETTINGS_SCHEMA: SettingsSection[] = [
  {
    id: 'appearance',
    heading: t('settings.section_appearance'),
    rows: [
      {
        kind: 'choice',
        key: 'theme',
        label: t('settings.color_theme'),
        description: t('settings.color_theme_desc'),
        options: THEME_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
      },
      {
        kind: 'choice',
        key: 'panelStyle',
        label: t('settings.panel_style'),
        description: t('settings.panel_style_desc'),
        options: [
          { value: 'glass', label: t('settings.panel_style_glass') },
          { value: 'docked', label: t('settings.panel_style_docked') },
        ],
      },
      {
        kind: 'choice',
        key: 'language',
        label: t('settings.language'),
        description: t('settings.language_desc'),
        options: [
          { value: 'auto', label: t('settings.language_auto') },
          { value: 'en', label: 'English' },
          // Native names on purpose: a user stuck in the wrong language
          // must be able to find their own.
          { value: 'de', label: 'Deutsch' },
          { value: 'es', label: 'Español' },
        ],
      },
    ],
  },
  {
    id: 'aircraft',
    heading: t('settings.section_aircraft'),
    rows: [
      {
        kind: 'choice',
        key: 'aircraftShape',
        label: t('settings.aircraft_shape'),
        description: t('settings.aircraft_shape_desc'),
        options: [
          { value: 'cone', label: t('settings.shape_cone') },
          { value: 'sphere', label: t('settings.shape_sphere') },
          { value: 'silhouette', label: t('settings.shape_silhouette') },
        ],
      },
      {
        kind: 'toggle',
        key: 'smoothMotion',
        label: t('settings.smooth_motion'),
        description: t('settings.smooth_motion_desc'),
      },
      {
        kind: 'toggle',
        key: 'historyTrails',
        label: t('settings.history_trails'),
        description: t('settings.history_trails_desc'),
      },
      {
        kind: 'range',
        key: 'trailLength',
        label: t('settings.trail_length'),
        description: t('settings.trail_length_desc'),
        min: 0,
        max: 8,
        step: 1,
        // Approximate minutes of history; -1 = everything collected.
        values: [0, 1, 2, 5, 10, 15, 30, 60, -1],
        format: (v) =>
          v < 0
            ? t('settings.trail_length_full')
            : v === 0
              ? '0'
              : t('settings.trail_length_min', { n: v }),
      },
      {
        kind: 'toggle',
        key: 'groundSprites',
        label: t('settings.ground_sprites'),
        description: t('settings.ground_sprites_desc'),
      },
      {
        kind: 'toggle',
        key: 'altitudeLines',
        label: t('settings.altitude_lines'),
        description: t('settings.altitude_lines_desc'),
      },
      {
        kind: 'toggle',
        key: 'aircraftLabels',
        label: t('settings.aircraft_labels'),
        description: t('settings.aircraft_labels_desc'),
      },
      {
        kind: 'range',
        key: 'labelDensity',
        label: t('settings.label_density'),
        description: t('settings.label_density_desc'),
        min: 0,
        max: 100,
        step: 1,
        format: (v) => (v === 0 ? t('settings.label_density_all') : `${v}`),
      },
      {
        kind: 'toggle',
        key: 'acarsMessages',
        label: t('settings.acars_messages'),
        description: t('settings.acars_messages_desc'),
      },
      ...(JUMPSEAT_ENABLED
        ? [
            {
              kind: 'toggle' as const,
              key: 'jumpseatMessages' as const,
              label: t('settings.jumpseat_messages'),
              description: t('settings.jumpseat_messages_desc'),
            },
          ]
        : []),
      {
        kind: 'text',
        key: 'alertWatchlist',
        label: t('settings.alert_watchlist'),
        description: t('settings.alert_watchlist_desc'),
        placeholder: 'N123AB, RCH*, a1b2c3',
      },
      {
        kind: 'toggle',
        key: 'alertMilitary',
        label: t('settings.alert_military'),
        description: t('settings.alert_military_desc'),
      },
      {
        kind: 'toggle',
        key: 'alertSound',
        label: t('settings.alert_sound'),
        description: t('settings.alert_sound_desc'),
      },
    ],
  },
  {
    id: 'map',
    heading: t('settings.section_map'),
    rows: [
      {
        kind: 'choice',
        key: 'basemap',
        label: t('settings.basemap'),
        description: t('settings.basemap_desc'),
        // Canonical order from BASEMAP_VALUES. The FAA charts at the tail
        // (sectional onward) are US-only; coverage outside CONUS/AK/HI is
        // blank.
        // CARTO basemaps drop out of the list when the deployment has no
        // CARTO_API_KEY (their terms need a per-deployment key).
        options: BASEMAP_VALUES.filter(isBasemapAvailable).map((v) => ({ value: v, label: BASEMAP_LABELS[v] })),
      },
      {
        kind: 'toggle',
        key: 'terrain3d',
        label: t('settings.terrain_3d'),
        description: t('settings.terrain_3d_desc'),
      },
      {
        kind: 'toggle',
        key: 'hiResTiles',
        label: t('settings.hi_res_tiles'),
        description: t('settings.hi_res_tiles_desc'),
      },
      {
        kind: 'toggle',
        key: 'detailTiles',
        label: t('settings.detail_tiles'),
        description: t('settings.detail_tiles_desc'),
      },
      {
        kind: 'toggle',
        key: 'weatherRadar',
        label: t('settings.weather_radar'),
        description: t('settings.weather_radar_desc'),
      },
      // Only deployments running weather-service (ENABLE_WEATHER3D) get the
      // 3D storms toggle; MRMS is a US-only product.
      ...(WEATHER3D_ENABLED
        ? [
            {
              kind: 'toggle' as const,
              key: 'weatherStorms3d' as const,
              label: t('settings.weather_storms_3d'),
              description: t('settings.weather_storms_3d_desc'),
            },
            {
              kind: 'toggle' as const,
              key: 'weatherFreezingLevel' as const,
              label: t('settings.weather_freezing'),
              description: t('settings.weather_freezing_desc'),
            },
            {
              kind: 'toggle' as const,
              key: 'weatherSevere' as const,
              label: t('settings.weather_severe'),
              description: t('settings.weather_severe_desc'),
            },
            {
              kind: 'toggle' as const,
              key: 'weatherLightning' as const,
              label: t('settings.weather_lightning'),
              description: t('settings.weather_lightning_desc'),
            },
          ]
        : []),
      {
        kind: 'toggle',
        key: 'rangeRings',
        label: t('settings.range_rings'),
        description: t('settings.range_rings_desc'),
      },
      ...(WINDS_ENABLED
        ? [
            {
              kind: 'toggle' as const,
              key: 'windsAloft' as const,
              label: t('settings.winds_aloft'),
              description: t('settings.winds_aloft_desc'),
            },
            {
              kind: 'choice' as const,
              key: 'windsLevel' as const,
              label: t('settings.winds_level'),
              description: t('settings.winds_level_desc'),
              options: [
                { value: '850', label: '5,000 ft' },
                { value: '700', label: '10,000 ft' },
                { value: '500', label: 'FL180' },
                { value: '300', label: 'FL300' },
                { value: '250', label: 'FL340' },
              ],
            },
          ]
        : []),
      {
        kind: 'toggle',
        key: 'acarsPings',
        label: t('settings.acars_pings'),
        description: t('settings.acars_pings_desc'),
      },
      {
        kind: 'toggle',
        key: 'routeLine',
        label: t('settings.route_line'),
        // No route contact on the server, no routes (issue #16): the row
        // stays visible so the reason can be read, but cannot be turned on.
        ...(routesEnabled()
          ? { description: t('settings.route_line_desc') }
          : { description: t('settings.route_line_needs_contact'), unavailable: true }),
      },
      {
        kind: 'toggle',
        key: 'airportRunways',
        label: t('settings.airport_runways'),
        description: t('settings.airport_runways_desc'),
      },
      {
        kind: 'toggle',
        key: 'airportGround',
        label: t('settings.airport_ground'),
        description: t('settings.airport_ground_desc'),
      },
      {
        kind: 'toggle',
        key: 'pireps',
        label: t('settings.pireps'),
        description: t('settings.pireps_desc'),
      },
      {
        kind: 'toggle',
        key: 'airspaceCenters',
        label: t('settings.airspace_centers'),
        description: t('settings.airspace_centers_desc'),
      },
      {
        kind: 'toggle',
        key: 'airportApproaches',
        label: t('settings.airport_approaches'),
        description: t('settings.airport_approaches_desc'),
      },
      {
        kind: 'toggle',
        key: 'airportLabels',
        label: t('settings.airport_labels'),
        description: t('settings.airport_labels_desc'),
      },
      {
        kind: 'toggle',
        key: 'airportWeather',
        label: t('settings.airport_weather'),
        description: t('settings.airport_weather_desc'),
      },
      {
        kind: 'toggle',
        key: 'airwaysLow',
        label: t('settings.airways_low'),
        description: t('settings.airways_low_desc'),
      },
      {
        kind: 'toggle',
        key: 'airwaysHigh',
        label: t('settings.airways_high'),
        description: t('settings.airways_high_desc'),
      },
      {
        kind: 'toggle',
        key: 'navaids',
        label: t('settings.navaids'),
        description: t('settings.navaids_desc'),
      },
      {
        kind: 'toggle',
        key: 'fixes',
        label: t('settings.fixes'),
        description: t('settings.fixes_desc'),
      },
      {
        kind: 'toggle',
        key: 'refuelTracks',
        label: t('settings.refuel_tracks'),
        description: t('settings.refuel_tracks_desc'),
      },
      {
        kind: 'toggle',
        key: 'airspaceControlled',
        label: t('settings.airspace_controlled'),
        description: t('settings.airspace_controlled_desc'),
      },
      {
        kind: 'toggle',
        key: 'airspaceSpecial',
        label: t('settings.airspace_special'),
        description: t('settings.airspace_special_desc'),
      },
      {
        kind: 'toggle',
        key: 'airspaceTfr',
        label: t('settings.airspace_tfr'),
        description: t('settings.airspace_tfr_desc'),
      },
      {
        kind: 'toggle',
        key: 'airspaceLabels',
        label: t('settings.airspace_labels'),
        description: t('settings.airspace_labels_desc'),
      },
      {
        kind: 'choice',
        key: 'altitudeExaggeration',
        label: t('settings.alt_exaggeration'),
        description: t('settings.alt_exaggeration_desc'),
        options: [
          { value: '1', label: t('settings.alt_exaggeration_true') },
          { value: '4', label: t('settings.alt_exaggeration_4') },
          { value: '12', label: t('settings.alt_exaggeration_12') },
        ],
      },
      {
        kind: 'range',
        key: 'altitudeCurveBias',
        label: t('settings.altitude_curve'),
        description: t('settings.altitude_curve_desc'),
        min: -100,
        max: 100,
        step: 5,
        format: (v) =>
          v === 0
            ? t('settings.altitude_curve_fmt_linear')
            : v < 0
              ? t('settings.altitude_curve_fmt_low', { n: -v })
              : t('settings.altitude_curve_fmt_high', { n: v }),
      },
    ],
  },
  {
    id: 'xr',
    heading: t('settings.section_stereo_vr'),
    rows: [
      {
        kind: 'button',
        id: 'enter-vr',
        label: t('settings.enter_vr'),
        description: t('settings.enter_vr_desc'),
        onClick: async () => {
          const s = getXrState();
          // A refused session is already on screen (lastError, below) and
          // in the console; nothing more to do with the rejection here.
          if (s.presenting) await exitVR();
          else await enterVR().catch(() => undefined);
        },
        subscribe: (update) =>
          subscribeXr((s) => {
            if (s.presenting && s.presentingMode === 'vr') {
              update({ label: t('settings.exit_vr'), description: t('settings.exit_vr_desc'), disabled: false });
            } else if (s.presenting) {
              // An AR session is active — VR button is disabled until it ends.
              update({
                label: t('settings.enter_vr'),
                description: t('settings.exit_ar_first'),
                disabled: true,
              });
            } else if (s.vrSupported) {
              update({
                label: t('settings.enter_vr'),
                description: s.lastError ?? t('settings.enter_vr_desc'),
                disabled: false,
              });
            } else {
              update({
                label: t('settings.vr_unavailable'),
                description: s.unavailableReason ?? t('settings.webxr_unavailable'),
                disabled: true,
              });
            }
          }),
      },
      {
        kind: 'button',
        id: 'enter-ar',
        label: t('settings.enter_ar'),
        description: t('settings.enter_ar_desc'),
        onClick: async () => {
          const s = getXrState();
          // A refused session is already on screen (lastError, below) and
          // in the console; nothing more to do with the rejection here.
          if (s.presenting) await exitVR();
          else await enterAR().catch(() => undefined);
        },
        subscribe: (update) =>
          subscribeXr((s) => {
            if (s.presenting && s.presentingMode === 'ar') {
              update({ label: t('settings.exit_ar'), description: t('settings.exit_ar_desc'), disabled: false });
            } else if (s.presenting) {
              update({
                label: t('settings.enter_ar'),
                description: t('settings.exit_vr_first'),
                disabled: true,
              });
            } else if (s.arSupported) {
              update({
                label: t('settings.enter_ar'),
                description: s.lastError ?? t('settings.enter_ar_desc'),
                disabled: false,
              });
            } else {
              update({
                label: t('settings.ar_unavailable'),
                description: t('settings.ar_unsupported'),
                disabled: true,
              });
            }
          }),
      },
      {
        kind: 'choice',
        key: 'vrQuality',
        label: t('settings.vr_quality'),
        description: t('settings.vr_quality_desc'),
        options: [
          { value: 'low', label: t('settings.vr_quality_low') },
          { value: 'balanced', label: t('settings.vr_quality_balanced') },
          { value: 'high', label: t('settings.vr_quality_high') },
          { value: 'ultra', label: t('settings.vr_quality_ultra') },
        ],
        // Append the measured per-eye resolution once a session has run —
        // the runtime may clamp the scale we ask for, so this is the only
        // way to see whether a higher preset actually changes anything.
        subscribe: (update) =>
          subscribeXr((s) => {
            update({
              description: s.layerResolution
                ? `${t('settings.vr_quality_desc')} ${t('settings.vr_quality_measured', {
                    w: s.layerResolution.perEyeWidth,
                    h: s.layerResolution.height,
                  })}`
                : t('settings.vr_quality_desc'),
            });
          }),
      },
      {
        kind: 'choice',
        key: 'xrMoveMode',
        label: t('settings.xr_move_mode'),
        description: t('settings.xr_move_mode_desc'),
        options: [
          { value: 'scope', label: t('settings.xr_move_scope') },
          { value: 'freefly', label: t('settings.xr_move_freefly') },
        ],
      },
      {
        kind: 'choice',
        key: 'xrTurnStyle',
        label: t('settings.xr_turn_style'),
        description: t('settings.xr_turn_style_desc'),
        options: [
          { value: 'snap', label: t('settings.xr_turn_snap') },
          { value: 'smooth', label: t('settings.xr_turn_smooth') },
        ],
      },
      {
        kind: 'toggle',
        key: 'dioramaClip',
        label: t('settings.diorama_clip'),
        description: t('settings.diorama_clip_desc'),
      },
      {
        kind: 'range',
        key: 'dioramaSize',
        label: t('settings.diorama_size'),
        description: t('settings.diorama_size_desc'),
        min: DIORAMA_SIZE_MIN_M,
        max: DIORAMA_SIZE_MAX_M,
        step: 0.1,
        // 2 decimals (issue #6 round 3 — tyzbit): toFixed(1) rounded the
        // 0.03 m floor down to "0.0 m", reading as broken/zero.
        format: (v) => `${v.toFixed(2)} m`,
      },
      {
        kind: 'toggle',
        key: 'xrFollow',
        label: t('settings.xr_follow'),
        description: t('settings.xr_follow_desc'),
      },
      {
        kind: 'toggle',
        key: 'followRandomAircraft',
        label: t('settings.follow_random'),
        description: t('settings.follow_random_desc'),
      },
      {
        kind: 'choice',
        key: 'cameraMode',
        label: t('settings.camera_mode'),
        description: t('settings.camera_mode_desc'),
        options: [
          { value: 'orbit', label: t('settings.camera_mode_orbit') },
          { value: 'free', label: t('settings.camera_mode_free') },
        ],
      },
      {
        kind: 'range',
        key: 'autoOrbit',
        label: t('settings.auto_orbit'),
        description: t('settings.auto_orbit_desc'),
        min: 0,
        max: 12,
        step: 1,
        format: (v) => (v === 0 ? t('settings.auto_orbit_off') : `${v}°/s`),
      },
      {
        kind: 'choice',
        key: 'autoOrbitDirection',
        label: t('settings.auto_orbit_direction'),
        description: t('settings.auto_orbit_direction_desc'),
        options: [
          { value: 'right', label: t('settings.auto_orbit_right') },
          { value: 'left', label: t('settings.auto_orbit_left') },
        ],
      },
      {
        kind: 'toggle',
        key: 'stereo',
        label: t('settings.stereo'),
        description: t('settings.stereo_desc'),
      },
      {
        kind: 'range',
        key: 'stereoStrength',
        label: t('settings.stereo_strength'),
        description: t('settings.stereo_strength_desc'),
        min: 1,
        max: 100,
        step: 1,
      },
    ],
  },
  {
    id: 'units',
    heading: t('settings.section_units'),
    rows: [
      {
        kind: 'choice',
        key: 'altitudeUnit',
        label: t('settings.altitude_unit'),
        options: [
          { value: 'ft', label: t('settings.unit_feet') },
          { value: 'm', label: t('settings.unit_meters') },
        ],
      },
      {
        kind: 'choice',
        key: 'speedUnit',
        label: t('settings.speed_unit'),
        options: [
          { value: 'kt', label: t('settings.unit_knots') },
          { value: 'mph', label: t('settings.unit_mph') },
          { value: 'kmh', label: t('settings.unit_kmh') },
        ],
      },
      {
        kind: 'choice',
        key: 'distanceUnit',
        label: t('settings.distance_unit'),
        options: [
          { value: 'nm', label: t('settings.unit_nm') },
          { value: 'km', label: t('settings.unit_km') },
        ],
      },
    ],
  },
];

// ── Layout ─────────────────────────────────────────────────────────────
// Sections are tabs; inside a tab, rows sit under short group headings so
// the organisation reads at a glance. Layout is kept apart from
// SETTINGS_SCHEMA on purpose: the schema says what exists (and feeds the
// drift-guard tests), this says where it is drawn.

function rowId(row: SettingsRow): string {
  return row.kind === 'button' ? row.id : row.key;
}

interface RowGroupSpec {
  heading?: string;
  ids: readonly string[];
}

const SECTION_LAYOUT: Record<string, readonly RowGroupSpec[]> = {
  aircraft: [
    { heading: t('settings.group_marker'), ids: ['aircraftShape', 'smoothMotion', 'groundSprites', 'altitudeLines'] },
    { heading: t('settings.group_trails'), ids: ['historyTrails', 'trailLength'] },
    { heading: t('settings.group_labels'), ids: ['aircraftLabels', 'labelDensity', 'acarsMessages', 'jumpseatMessages'] },
    { heading: t('settings.group_alerts'), ids: ['alertWatchlist', 'alertMilitary', 'alertSound'] },
  ],
  map: [
    { heading: t('settings.group_basemap'), ids: ['basemap', 'terrain3d', 'hiResTiles', 'detailTiles'] },
    {
      heading: t('settings.group_weather'),
      ids: ['weatherRadar', 'weatherStorms3d', 'weatherFreezingLevel', 'weatherSevere', 'weatherLightning', 'pireps', 'windsAloft', 'windsLevel'],
    },
    { heading: t('settings.group_overlays'), ids: ['rangeRings', 'acarsPings', 'routeLine'] },
    { heading: t('settings.group_airports'), ids: ['airportRunways', 'airportGround', 'airportApproaches', 'airportLabels', 'airportWeather'] },
    { heading: t('settings.group_navigation'), ids: ['airwaysLow', 'airwaysHigh', 'navaids', 'fixes', 'refuelTracks'] },
    { heading: t('settings.group_airspace'), ids: ['airspaceControlled', 'airspaceSpecial', 'airspaceTfr', 'airspaceCenters', 'airspaceLabels'] },
    { heading: t('settings.group_altitude'), ids: ['altitudeExaggeration', 'altitudeCurveBias'] },
  ],
  xr: [
    { heading: t('settings.group_camera'), ids: ['cameraMode', 'autoOrbit', 'autoOrbitDirection'] },
    { heading: t('settings.group_headset'), ids: ['enter-vr', 'enter-ar', 'vrQuality', 'xrMoveMode', 'xrTurnStyle'] },
    {
      heading: t('settings.group_diorama'),
      ids: ['dioramaClip', 'dioramaSize', 'xrFollow', 'followRandomAircraft'],
    },
    { heading: t('settings.group_stereo'), ids: ['stereo', 'stereoStrength'] },
  ],
};

/** Short tab captions; a section without one falls back to its heading. */
const TAB_LABELS: Record<string, string> = {
  appearance: t('settings.tab_look'),
  aircraft: t('settings.tab_aircraft'),
  map: t('settings.tab_map'),
  xr: t('settings.tab_view'),
  units: t('settings.tab_units'),
};

export interface RowGroup {
  heading?: string;
  rows: SettingsRow[];
}

/**
 * A section's rows in drawing order. Rows the layout doesn't mention
 * (a new setting nobody placed yet) land in a trailing unheaded group,
 * so nothing in the schema can go missing from the panel.
 */
export function groupRows(section: SettingsSection): RowGroup[] {
  const byId = new Map(section.rows.map((r) => [rowId(r), r]));
  const groups: RowGroup[] = [];
  for (const spec of SECTION_LAYOUT[section.id] ?? []) {
    const rows: SettingsRow[] = [];
    for (const id of spec.ids) {
      const row = byId.get(id);
      if (!row) continue;
      rows.push(row);
      byId.delete(id);
    }
    if (rows.length === 0) continue;
    const group: RowGroup = { rows };
    if (spec.heading) group.heading = spec.heading;
    groups.push(group);
  }
  if (byId.size > 0) groups.push({ rows: [...byId.values()] });
  return groups;
}

/** A choice short enough to show every option as a button side by side. */
export function isSegmented(row: ChoiceRow): boolean {
  if (row.options.length > 3) return false;
  return row.options.reduce((n, o) => n + o.label.length, 0) <= 18;
}

// Panel chrome state, persisted so the panel reopens the way the user left
// it. Deliberately NOT part of Settings: the wrist menu and URL state
// should never see which tab was open.
const TAB_KEY = 'adsb3d_settings_tab_v1';
const HELP_KEY = 'adsb3d_settings_help_v1';
function loadChrome(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function saveChrome(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private-mode storage failures just lose the memory.
  }
}

const GEAR_SVG = `
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <path fill="currentColor" d="M19.43 12.98c.04-.32.07-.64.07-.98s-.03-.66-.07-.98l2.11-1.65c.19-.15.24-.42.12-.64l-2-3.46c-.12-.22-.39-.3-.61-.22l-2.49 1c-.52-.4-1.08-.73-1.69-.98l-.38-2.65A.488.488 0 0 0 14 2h-4c-.25 0-.46.18-.49.42l-.38 2.65c-.61.25-1.17.59-1.69.98l-2.49-1c-.23-.09-.49 0-.61.22l-2 3.46c-.13.22-.07.49.12.64l2.11 1.65c-.04.32-.07.65-.07.98s.03.66.07.98l-2.11 1.65c-.19.15-.24.42-.12.64l2 3.46c.12.22.39.3.61.22l2.49-1c.52.4 1.08.73 1.69.98l.38 2.65c.03.24.24.42.49.42h4c.25 0 .46-.18.49-.42l.38-2.65c.61-.25 1.17-.59 1.69-.98l2.49 1c.23.09.49 0 .61-.22l2-3.46c.12-.22.07-.49-.12-.64l-2.11-1.65zM12 15.5A3.5 3.5 0 0 1 8.5 12 3.5 3.5 0 0 1 12 8.5a3.5 3.5 0 0 1 3.5 3.5 3.5 3.5 0 0 1-3.5 3.5z"/>
  </svg>
`;

export function mountSettingsPanel(): void {
  const slot = document.getElementById('settings-slot');
  if (!slot) return;

  const button = document.createElement('button');
  button.className = 'settings-button';
  button.type = 'button';
  button.innerHTML = GEAR_SVG;
  button.setAttribute('aria-label', t('settings.title'));
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-expanded', 'false');
  slot.replaceChildren(button);

  const panel = document.createElement('div');
  panel.className = 'settings-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', t('settings.title'));
  panel.hidden = true;

  // Dialog header: title + an explicit close button. The close button is
  // the only reliable dismiss affordance on phones — there the panel is a
  // full-width sheet that covers the gear button, and there is no Esc key.
  const header = document.createElement('div');
  header.className = 'settings-header';
  const title = document.createElement('h2');
  title.className = 'settings-title';
  title.textContent = t('settings.title');
  // Version badge: the number users should quote in bug reports. It comes
  // from config.js (window.APP_VERSION), which the container renders from
  // its /VERSION file — the same value every User-Agent and health
  // endpoint reports, so what is on screen is what the server says.
  const version = document.createElement('span');
  version.className = 'settings-version';
  version.textContent = window.APP_VERSION ? `v${window.APP_VERSION}` : 'dev';
  version.title = 'ADS-B 3D version';
  title.appendChild(version);
  // Update badge: fed by core/update-check.ts from /update.json, which the
  // container refreshes daily. Rendered only when the release is newer than
  // what this page is running, and mirrored as a dot on the gear button so
  // the hint is visible without opening the panel.
  const update = document.createElement('a');
  update.className = 'settings-update';
  update.target = '_blank';
  update.rel = 'noopener';
  update.hidden = true;
  title.appendChild(update);
  subscribeUpdateInfo((info) => {
    const show = info !== null && info.newer;
    update.hidden = !show;
    button.classList.toggle('has-update', show);
    if (info && show) {
      update.href = info.url;
      update.textContent = t('settings.update_available', { version: info.latest });
    }
  });
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'settings-close';
  closeBtn.setAttribute('aria-label', t('settings.close'));
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', () => setOpen(false));
  // Descriptions are tucked away by default so the panel reads as a list
  // of controls; this brings the explanations back for whoever wants them.
  const helpBtn = document.createElement('button');
  helpBtn.type = 'button';
  helpBtn.className = 'settings-help';
  helpBtn.textContent = '?';
  helpBtn.title = t('settings.help_toggle');
  helpBtn.setAttribute('aria-label', t('settings.help_toggle'));
  const setHelp = (on: boolean): void => {
    panel.classList.toggle('show-help', on);
    helpBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  };
  setHelp(loadChrome(HELP_KEY) === '1');
  helpBtn.addEventListener('click', () => {
    const on = !panel.classList.contains('show-help');
    setHelp(on);
    saveChrome(HELP_KEY, on ? '1' : '0');
  });
  const headerButtons = document.createElement('div');
  headerButtons.className = 'settings-header-buttons';
  headerButtons.append(helpBtn, closeBtn);
  header.append(title, headerButtons);

  // Header + tab strip stay put while a tab's rows scroll beneath.
  const top = document.createElement('div');
  top.className = 'settings-top';
  const tabs = document.createElement('div');
  tabs.className = 'settings-tabs';
  tabs.setAttribute('role', 'tablist');
  top.append(header, tabs);
  panel.appendChild(top);

  // Build sections + rows once. Re-render only the input states on each
  // settings change, not the whole DOM.
  //
  // Settings can change from outside this panel (shape chip, VR wrist
  // menu) — each input row registers a sync closure here, and one
  // subscriber below re-reads the store into the DOM so the panel never
  // shows stale values. Programmatic .value/.checked writes don't fire
  // change/input events, so this can't loop back into updateSettings.
  const inputSyncs: ((s: Readonly<Settings>) => void)[] = [];
  const tabEntries: { id: string; tab: HTMLButtonElement; body: HTMLElement }[] = [];
  const selectTab = (id: string): void => {
    for (const e of tabEntries) {
      const on = e.id === id;
      e.tab.classList.toggle('active', on);
      e.tab.setAttribute('aria-selected', on ? 'true' : 'false');
      e.tab.tabIndex = on ? 0 : -1;
      e.body.hidden = !on;
    }
    panel.scrollTop = 0;
  };
  for (const section of SETTINGS_SCHEMA) {
    const sectionEl = document.createElement('section');
    sectionEl.className = 'settings-section';
    sectionEl.setAttribute('role', 'tabpanel');
    sectionEl.setAttribute('aria-label', section.heading);

    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'settings-tab';
    tab.setAttribute('role', 'tab');
    // Stable hook for the e2e suite; the label is translated.
    tab.dataset.tab = section.id;
    tab.textContent = TAB_LABELS[section.id] ?? section.heading;
    tab.title = section.heading;
    tab.addEventListener('click', () => {
      selectTab(section.id);
      saveChrome(TAB_KEY, section.id);
    });
    tabs.appendChild(tab);
    tabEntries.push({ id: section.id, tab, body: sectionEl });

    for (const group of groupRows(section)) {
      const body = document.createElement('div');
      body.className = 'settings-group';
      if (group.heading) {
       const heading = document.createElement('h3');
       heading.className = 'settings-group-heading';
       heading.textContent = group.heading;
       body.appendChild(heading);
      }
      sectionEl.appendChild(body);
      for (const row of group.rows) {
        const rowEl = document.createElement('label');
        rowEl.className = 'settings-row';

        const text = document.createElement('div');
        text.className = 'settings-row-text';
        const lab = document.createElement('div');
        lab.className = 'settings-row-label';
        lab.textContent = row.label;
        text.appendChild(lab);
        if (row.description) {
          const desc = document.createElement('div');
          desc.className = 'settings-row-desc';
          desc.textContent = row.description;
          text.appendChild(desc);
          // Hover shows the explanation without turning help on. Skipped
          // where the text changes at runtime (Enter VR, VR quality).
          if (!('subscribe' in row && row.subscribe)) lab.title = row.description;
        }
        rowEl.appendChild(text);

        if (row.kind === 'toggle') {
          const switchWrap = document.createElement('span');
          switchWrap.className = 'settings-switch';
          const input = document.createElement('input');
          input.type = 'checkbox';
          const unavailable = row.unavailable === true;
          input.checked = !unavailable && Boolean(getSettings()[row.key]);
          input.disabled = unavailable;
          if (unavailable) rowEl.classList.add('is-unavailable');
          input.addEventListener('change', () => {
            if (unavailable) {
              input.checked = false;
              return;
            }
            updateSettings({ [row.key]: input.checked } as Partial<Settings>);
          });
          const slider = document.createElement('span');
          slider.className = 'settings-switch-slider';
          switchWrap.append(input, slider);
          rowEl.appendChild(switchWrap);
          inputSyncs.push((s) => {
            input.checked = !unavailable && Boolean(s[row.key]);
          });
        } else if (row.kind === 'choice' && isSegmented(row)) {
          // Few short options: show them all, one press instead of
          // open-scan-pick.
          const seg = document.createElement('span');
          seg.className = 'settings-segmented';
          seg.setAttribute('role', 'group');
          seg.setAttribute('aria-label', row.label);
          const buttons = row.options.map((opt) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = opt.label;
            b.addEventListener('click', (e) => {
              e.preventDefault();
              updateSettings({ [row.key]: opt.value } as Partial<Settings>);
            });
            seg.appendChild(b);
            return { value: opt.value, el: b };
          });
          const paint = (s: Readonly<Settings>): void => {
            const current = String(s[row.key]);
            for (const b of buttons) {
              const on = b.value === current;
              b.el.classList.toggle('active', on);
              b.el.setAttribute('aria-pressed', on ? 'true' : 'false');
            }
          };
          paint(getSettings());
          rowEl.appendChild(seg);
          inputSyncs.push(paint);
        } else if (row.kind === 'choice') {
          const select = document.createElement('select');
          select.className = 'settings-select';
          const current = String(getSettings()[row.key]);
          for (const opt of row.options) {
            const optEl = document.createElement('option');
            optEl.value = opt.value;
            optEl.textContent = opt.label;
            if (opt.value === current) optEl.selected = true;
            select.appendChild(optEl);
          }
          select.addEventListener('change', () => {
            updateSettings({ [row.key]: select.value } as Partial<Settings>);
          });
          rowEl.appendChild(select);
          inputSyncs.push((s) => {
            select.value = String(s[row.key]);
          });
          if (row.subscribe) {
            const descEl = text.querySelector('.settings-row-desc') as HTMLElement | null;
            row.subscribe((s) => {
              if (s.description !== undefined && descEl) descEl.textContent = s.description;
            });
          }
        } else if (row.kind === 'text') {
          const input = document.createElement('input');
          input.type = 'text';
          input.className = 'settings-text';
          input.spellcheck = false;
          input.autocomplete = 'off';
          input.maxLength = 400;
          if (row.placeholder) input.placeholder = row.placeholder;
          input.value = String(getSettings()[row.key] ?? '');
          input.addEventListener('change', () => {
            updateSettings({ [row.key]: input.value.trim() } as Partial<Settings>);
          });
          rowEl.appendChild(input);
          inputSyncs.push((s) => {
            if (document.activeElement !== input) input.value = String(s[row.key] ?? '');
          });
        } else if (row.kind === 'button') {
          // Action row — a button on the right, sized like the other inputs.
          // Initial state from the row config; subscribe() (if provided) can
          // mutate label/description/disabled live in response to outside
          // state. Used by Enter VR to react to WebXR availability + session
          // presenting state without re-rendering the panel.
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'settings-action';
          btn.textContent = row.label;
          btn.addEventListener('click', (e) => {
            e.preventDefault();
            void row.onClick();
          });
          if (row.subscribe) {
            const labelEl = lab;
            const descEl = text.querySelector('.settings-row-desc') as HTMLElement | null;
            row.subscribe((s) => {
              if (s.label !== undefined) {
                btn.textContent = s.label;
                labelEl.textContent = s.label;
              }
              if (s.description !== undefined && descEl) descEl.textContent = s.description;
              if (s.disabled !== undefined) btn.disabled = s.disabled;
            });
          }
          rowEl.appendChild(btn);
        } else {
          // Range slider with a live-updating numeric label beside it. With
          // row.values the slider runs in index space over the stop list
          // (nonlinear scales); otherwise it's the plain min/max/step range.
          const wrap = document.createElement('span');
          wrap.className = 'settings-range';
          const input = document.createElement('input');
          input.type = 'range';
          const stops = row.values ?? null;
          const toSlider = (v: number): number => {
            if (!stops) return v;
            const exact = stops.indexOf(v);
            if (exact >= 0) return exact;
            // Migrated / out-of-list value: snap to the closest stop,
            // treating the -1 "full" sentinel as larger than everything.
            let best = 0;
            let bestDist = Number.POSITIVE_INFINITY;
            for (let i = 0; i < stops.length; i++) {
              const sv = stops[i]!;
              if (sv < 0 || v < 0) continue;
              const d = Math.abs(sv - v);
              if (d < bestDist) {
                bestDist = d;
                best = i;
              }
            }
            return v < 0 ? stops.indexOf(-1) : best;
          };
          const fromSlider = (s: number): number => (stops ? (stops[s] ?? stops[0]!) : s);
          if (stops) {
            input.min = '0';
            input.max = String(stops.length - 1);
            input.step = '1';
          } else {
            input.min = String(row.min);
            input.max = String(row.max);
            input.step = String(row.step);
          }
          const initial = Number(getSettings()[row.key]);
          input.value = String(toSlider(initial));
          const valueEl = document.createElement('span');
          valueEl.className = 'settings-range-value';
          const fmt = row.format ?? ((v: number) => String(v));
          valueEl.textContent = fmt(initial);

          // Reset-to-default button. Disabled (not hidden) while the slider
          // already sits at its factory value, so the row width never jumps.
          const defaultVal = Number(getDefaultSettings()[row.key]);
          const resetBtn = document.createElement('button');
          resetBtn.type = 'button';
          resetBtn.className = 'settings-range-reset';
          resetBtn.textContent = '↺';
          resetBtn.title = t('settings.reset_to_default', { value: fmt(defaultVal) });
          resetBtn.setAttribute('aria-label', t('settings.reset_row_to_default', { label: row.label }));
          const syncReset = (v: number): void => {
            resetBtn.disabled = v === defaultVal;
          };
          syncReset(initial);

          input.addEventListener('input', () => {
            const v = fromSlider(Number(input.value));
            valueEl.textContent = fmt(v);
            syncReset(v);
            updateSettings({ [row.key]: v } as Partial<Settings>);
          });
          // The reset button lives inside the same <label> as the slider, so
          // stop the click from also retargeting the label to the input.
          resetBtn.addEventListener('click', (e) => {
            e.preventDefault();
            input.value = String(toSlider(defaultVal));
            valueEl.textContent = fmt(defaultVal);
            syncReset(defaultVal);
            updateSettings({ [row.key]: defaultVal } as Partial<Settings>);
          });
          wrap.append(input, valueEl, resetBtn);
          rowEl.appendChild(wrap);
          inputSyncs.push((s) => {
            const v = Number(s[row.key]);
            input.value = String(toSlider(v));
            valueEl.textContent = fmt(v);
            syncReset(v);
          });
        }

        body.appendChild(rowEl);
      }
    }
    panel.appendChild(sectionEl);
  }
  const savedTab = loadChrome(TAB_KEY);
  selectTab(tabEntries.some((e) => e.id === savedTab) ? savedTab! : 'aircraft');

  document.body.appendChild(panel);

  // Unsubscribe handle intentionally discarded — page-lifetime singleton.
  subscribeSettings((s) => {
    for (const fn of inputSyncs) fn(s);
  });

  // On a phone the aircraft list and this panel each fill the screen, so
  // only one is up at a time: opening either puts the other away.
  const isPhone = (): boolean => window.innerWidth < MOBILE_BREAKPOINT_PX;

  function setOpen(open: boolean): void {
    if (open && isPhone()) setAircraftListExpanded(false);
    panel.hidden = !open;
    button.setAttribute('aria-expanded', open ? 'true' : 'false');
    button.classList.toggle('open', open);
  }

  // Clicks on the sidebar hamburger should NOT dismiss the settings — we
  // want the popover to slide left/right with the sidebar state, not close
  // when the user toggles it. Look up the toggle once at mount time.
  const sidebarToggle = document.getElementById('panel-toggle');

  button.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(panel.hidden);
  });
  document.addEventListener('click', (e) => {
    if (panel.hidden) return;
    const target = e.target as Node;
    if (panel.contains(target)) return;
    if (button.contains(target)) return;
    // Desktop: the popover rides beside the sidebar, so its toggle leaves
    // it open. Phone: the list is about to take the screen.
    if (sidebarToggle?.contains(target) && !isPhone()) return;
    setOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) setOpen(false);
  });
}
