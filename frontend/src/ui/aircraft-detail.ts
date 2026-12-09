import type { Aircraft } from '../core/types';
import type { AircraftStore } from '../aircraft/store';
import { distanceFromHomeNm } from '../core/coords';
import { HOME, JUMPSEAT_ENABLED } from '../core/config';
import { fetchPhoto, type PhotoInfo } from './aircraft-photo';
import { ensureRoute, getRoute, type RouteInfo } from '../feed/routes';
import { fmtAltitude, fmtDistance, fmtSpeed, fmtVerticalRate } from '../core/units';
import { getAcarsMessages, getAcarsSummary, subscribeAcars, type AcarsPhase, type AcarsSummary } from '../aircraft/acars-store';
import { getSettings, subscribeSettings } from '../core/settings';
import { t, type StringKey } from '../core/i18n';
import { elevationFtAt } from '../world/elevation';
import { stormsActive } from '../world/storms';
import { getField, subscribeField } from '../world/weather-fields';
import { lightningActive, lightningNear } from '../world/lightning';
import { airspaceFor, airspaceSummary } from '../world/airspace';
import { airspeed, getWinds, windAt, windComponents, windsActive } from '../world/winds';
import { centreAt, centresActive, getCentres, subscribeCentres } from '../world/artcc';
import { activityOf, subscribeActivity, type Activity } from '../world/activity';
import type { AcarsMessage } from '../feed/acars';
import {
  ensureJumpseat,
  getJumpseat,
  getJumpseatProblem,
  JUMPSEAT_WINDOW_H,
  jumpseatReg,
  subscribeJumpseat,
  type JumpseatCategory,
  type JumpseatMessage,
} from '../feed/jumpseat';
import { getTimeContext } from '../core/time-context';
import { escapeHtml } from './html';

// Detail card pinned under the aircraft list. Re-renders every store
// snapshot (~1 Hz) so the selected aircraft's altitude/speed/etc. stay
// live. Route data comes from the shared cache in feed/routes.ts, which
// is warmed by a batched prefetcher so by the time the user clicks an
// aircraft, the route is usually already resolved.

// ADS-B emitter category → human label. From DO-260B Table 2-69 / readsb's
// category field. Anything not on this list (or null) falls back to
// suppressing the row entirely.
const CATEGORY_LABELS: Record<string, StringKey> = {
  A1: 'detail.category_light',
  A2: 'detail.category_small',
  A3: 'detail.category_large',
  A4: 'detail.category_high_vortex',
  A5: 'detail.category_heavy',
  A6: 'detail.category_high_performance',
  A7: 'detail.category_rotorcraft',
  B1: 'detail.category_glider',
  B2: 'detail.category_lighter_than_air',
  B3: 'detail.category_parachutist',
  B4: 'detail.category_ultralight',
  B6: 'detail.category_uav',
  B7: 'detail.category_spacecraft',
  C0: 'detail.category_surface_unknown',
  C1: 'detail.category_surface_emergency',
  C2: 'detail.category_surface_service',
  C3: 'detail.category_surface_obstacle',
};
function categoryLabel(cat: string | null): string | null {
  if (!cat) return null;
  const key = CATEGORY_LABELS[cat];
  return key ? t(key) : null;
}

const COMPASS: readonly StringKey[] = [
  'detail.compass_n',
  'detail.compass_ne',
  'detail.compass_e',
  'detail.compass_se',
  'detail.compass_s',
  'detail.compass_sw',
  'detail.compass_w',
  'detail.compass_nw',
];
function compass(deg: number): string {
  const idx = Math.round(((deg % 360) + 360) / 45) % 8;
  return t(COMPASS[idx]!);
}

function bearingFromHomeDeg(lat: number, lon: number): number {
  const dLon = ((lon - HOME.lon) * Math.PI) / 180;
  const lat1 = (HOME.lat * Math.PI) / 180;
  const lat2 = (lat * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function fmtAge(ms: number): string {
  const s = Math.max(0, ms / 1000);
  if (s < 60) return t('detail.seconds_ago', { n: s.toFixed(1) });
  return t('detail.minutes_ago', { n: Math.round(s / 60) });
}

export interface AircraftDetailHandle {
  setSelected(hex: string | null): void;
}

export interface AircraftDetailOptions {
  onClear: () => void;
}

export function createAircraftDetail(
  store: AircraftStore,
  options: AircraftDetailOptions
): AircraftDetailHandle {
  const root = document.getElementById('panel-detail') as HTMLElement;

  const callsignEl = document.getElementById('detail-callsign')!;
  const hexEl = document.getElementById('detail-hex')!;
  const closeBtn = document.getElementById('detail-close') as HTMLButtonElement;
  const shareBtn = document.getElementById('detail-share') as HTMLButtonElement;
  const minimizeBtn = document.getElementById('detail-minimize') as HTMLButtonElement;
  const pillEl = document.getElementById('detail-pill') as HTMLButtonElement;
  const pillCallsignEl = document.getElementById('detail-pill-callsign')!;
  const pillStatsEl = document.getElementById('detail-pill-stats')!;

  // Minimized state: the full card collapses to a floating pill so the map
  // stays visible and interactive while the aircraft remains selected (and
  // followed). Mobile is the motivating case — the card covers the map —
  // but the pill works everywhere. State resets on every selection change:
  // picking a new aircraft deserves the full card.
  let minimized = false;
  function applyMinimized(): void {
    root.classList.toggle('minimized', minimized);
    pillEl.hidden = !minimized || !selectedHex;
  }
  minimizeBtn.addEventListener('click', () => {
    minimized = true;
    applyMinimized();
  });
  pillEl.addEventListener('click', () => {
    minimized = false;
    applyMinimized();
  });
  const photoLink = document.getElementById('detail-photo') as HTMLAnchorElement;

  // On phones the photo docks inside the airframe section, filling the
  // dead column right of the label/value grid; desktop keeps it as the
  // full-width hero under the header. DOM moves with the breakpoint so
  // each layout styles a structure that actually matches it.
  const airframeSection = document.getElementById('detail-airframe');
  const photoDesktopAnchor = document.getElementById('detail-phase-row');
  const sheetQuery = window.matchMedia('(max-width: 600px)');
  function placePhoto(): void {
    if (!airframeSection || !photoDesktopAnchor) return;
    if (sheetQuery.matches) airframeSection.appendChild(photoLink);
    else if (photoLink.parentElement !== photoDesktopAnchor.parentElement) {
      photoDesktopAnchor.parentElement?.insertBefore(photoLink, photoDesktopAnchor);
    }
  }
  placePhoto();
  sheetQuery.addEventListener('change', placePhoto);
  const photoImg = document.getElementById('detail-photo-img') as HTMLImageElement;
  const photoCredit = document.getElementById('detail-photo-credit')!;
  const routeEl = document.getElementById('detail-route') as HTMLElement;
  const routeNamesEl = document.getElementById('detail-route-names') as HTMLElement;
  const routeSourceEl = document.getElementById('detail-route-source') as HTMLElement;
  const routeEtaEl = document.getElementById('detail-route-eta') as HTMLElement;
  const routeDoubtEl = document.getElementById('detail-route-doubt') as HTMLElement;
  const originEl = document.getElementById('detail-origin')!;
  const destEl = document.getElementById('detail-destination')!;
  const phaseRowEl = document.getElementById('detail-phase-row') as HTMLElement;
  const phaseEl = document.getElementById('detail-phase')!;
  const phaseAtEl = document.getElementById('detail-phase-at')!;
  const typeEl = document.getElementById('detail-type')!;
  const icaoEl = document.getElementById('detail-icao')!;
  const icaoLabelEl = document.getElementById('detail-icao-label')!;
  const regEl = document.getElementById('detail-reg')!;
  const operatorEl = document.getElementById('detail-operator')!;
  const operatorLabelEl = document.getElementById('detail-operator-label')!;
  const classEl = document.getElementById('detail-class')!;
  const classLabelEl = document.getElementById('detail-class-label')!;
  const chipsEl = document.getElementById('detail-chips') as HTMLElement;
  const altEl = document.getElementById('detail-alt')!;
  const stormTopLabelEl = document.getElementById('detail-stormtop-label')!;
  const stormTopEl = document.getElementById('detail-stormtop')!;
  const lightningLabelEl = document.getElementById('detail-lightning-label')!;
  const lightningEl = document.getElementById('detail-lightning')!;
  const airspaceLabelEl = document.getElementById('detail-airspace-label')!;
  const airspaceEl = document.getElementById('detail-airspace')!;
  const activityLabelEl = document.getElementById('detail-activity-label')!;
  const activityEl = document.getElementById('detail-activity')!;
  const windLabelEl = document.getElementById('detail-wind-label')!;
  const windEl = document.getElementById('detail-wind')!;
  const centerLabelEl = document.getElementById('detail-center-label')!;
  const centerEl = document.getElementById('detail-center')!;
  const tasLabelEl = document.getElementById('detail-tas-label')!;
  const tasEl = document.getElementById('detail-tas')!;
  const vrateEl = document.getElementById('detail-vrate')!;
  const spdEl = document.getElementById('detail-spd')!;
  const hdgEl = document.getElementById('detail-hdg')!;
  const squawkEl = document.getElementById('detail-squawk')!;
  const posEl = document.getElementById('detail-pos')!;
  const rangeEl = document.getElementById('detail-range')!;
  const seenEl = document.getElementById('detail-seen')!;
  const apEl = document.getElementById('detail-autopilot') as HTMLElement;
  const apAltEl = document.getElementById('detail-ap-alt')!;
  const apAltLabelEl = document.getElementById('detail-ap-alt-label')!;
  const apHdgEl = document.getElementById('detail-ap-hdg')!;
  const apHdgRowDt = document.getElementById('detail-ap-hdg-label')!;
  const apQnhEl = document.getElementById('detail-ap-qnh')!;
  const apQnhRowDt = document.getElementById('detail-ap-qnh-label')!;
  const apModesEl = document.getElementById('detail-ap-modes')!;
  const apModesRowDt = document.getElementById('detail-ap-modes-label')!;
  const acarsSection = document.getElementById('detail-acars') as HTMLElement;
  const acarsCountEl = document.getElementById('detail-acars-count')!;
  const acarsLastEl = document.getElementById('detail-acars-last')!;
  const acarsListEl = document.getElementById('detail-acars-list')!;
  const jumpseatSection = document.getElementById('detail-jumpseat') as HTMLElement;
  const jumpseatCountEl = document.getElementById('detail-jumpseat-count')!;
  const jumpseatListEl = document.getElementById('detail-jumpseat-list')!;
  const jumpseatErrorEl = document.getElementById('detail-jumpseat-error')!;
  const jumpseatCreditEl = document.getElementById('detail-jumpseat-credit')!;
  jumpseatCreditEl.textContent = t('detail.jumpseat_credit');
  jumpseatCreditEl.title = t('detail.jumpseat_credit_title', { hours: JUMPSEAT_WINDOW_H });

  let selectedHex: string | null = null;
  let pendingRoute: string | null = null;
  let pendingPhotoHex: string | null = null;

  closeBtn.addEventListener('click', () => options.onClear());

  // Click-to-copy on the callsign and hex header. Useful for pasting into
  // Flightradar/Flightaware/etc. Brief "copied" flash provides feedback.
  function attachCopy(el: HTMLElement, getText: () => string | null): void {
    el.classList.add('copyable');
    el.title = t('detail.click_to_copy');
    el.addEventListener('click', () => {
      const text = getText();
      if (!text) return;
      void navigator.clipboard
        ?.writeText(text)
        .then(() => {
          el.classList.add('copied');
          setTimeout(() => el.classList.remove('copied'), 800);
        })
        .catch(() => {
          // Clipboard write can reject (permissions, insecure context) —
          // nothing to recover; just don't leave an unhandled rejection.
        });
    });
  }
  attachCopy(callsignEl, () => callsignEl.textContent);
  attachCopy(hexEl, () => hexEl.textContent);

  // Share button — copy a deep link to the selected aircraft. The link
  // carries the active feed (?feed=) and the aircraft hash (#hex) so it
  // reopens on the same plane.
  shareBtn.addEventListener('click', () => {
    if (!selectedHex) return;
    const url =
      window.location.origin +
      window.location.pathname +
      window.location.search +
      '#' +
      selectedHex;
    void navigator.clipboard
      ?.writeText(url)
      .then(() => {
        shareBtn.classList.add('copied');
        setTimeout(() => shareBtn.classList.remove('copied'), 800);
      })
      .catch(() => {
        // Clipboard write can reject (permissions, insecure context) —
        // nothing to recover; just don't leave an unhandled rejection.
      });
  });

  function showPhoto(info: PhotoInfo | null): void {
    if (!info) {
      photoLink.hidden = true;
      photoImg.src = '';
      return;
    }
    photoImg.src = info.thumbUrl;
    photoLink.href = info.link || '#';
    photoCredit.textContent = info.photographer ? `© ${info.photographer} · planespotters.net` : 'planespotters.net';
    photoLink.hidden = false;
  }

  function updatePhoto(a: Aircraft): void {
    if (pendingPhotoHex === a.hex) return;
    pendingPhotoHex = a.hex;
    photoLink.hidden = true; // hide while loading; pops in when resolved
    const targetHex = a.hex;
    void fetchPhoto(a.hex, a.registration).then((info) => {
      if (selectedHex === targetHex) showPhoto(info);
    });
  }

  function updateRoute(a: Aircraft): void {
    const acars = getAcarsSummary(a.hex);
    if (!a.callsign) {
      // No callsign means no adsb.im lookup is possible. ACARS may still
      // have given us a destination via flight/reg pending resolution.
      applyCombinedRoute(null, acars);
      pendingRoute = null;
      return;
    }
    const cached = getRoute(a.callsign);
    if (cached === undefined) {
      if (pendingRoute !== a.callsign) {
        pendingRoute = a.callsign;
        const target = a.callsign;
        void ensureRoute({ callsign: target, lat: a.lat, lon: a.lon }).then(() => {
          if (selectedHex && store.snapshot.get(selectedHex)?.callsign === target) {
            // The whole card: the activity row reads the route too.
            render();
          }
        });
      }
      // Even before adsb.im responds, render what ACARS tells us so the
      // user gets the destination without waiting on the slow path.
      applyCombinedRoute(null, acars);
      return;
    }
    applyCombinedRoute(cached, acars);
  }

  function applyCombinedRoute(http: RouteInfo | null, acars: AcarsSummary | null): void {
    // Precedence: ACARS destination wins over adsb.im. Origin from
    // adsb.im (ACARS rarely carries it). ETA only from ACARS.
    const destination = acars?.destination ?? http?.destination ?? null;
    const origin = http?.origin ?? null;
    const acarsDestActive = !!(acars?.destination);

    if (!destination && !origin) {
      routeEl.hidden = true;
      routeNamesEl.hidden = true;
      routeEtaEl.hidden = true;
      return;
    }

    originEl.textContent = origin ?? '?';
    destEl.textContent = destination ?? '?';
    routeEl.hidden = false;
    // Multi-leg flight numbers: we show the current leg, tooltip the chain.
    routeEl.title = http?.stops && !acarsDestActive ? http.stops.join(' → ') : '';

    // adsb.im couldn't square the route with the aircraft's position:
    // likely stale or a reused callsign. Dim it and label it rather than
    // hide it. An
    // ACARS destination comes from the aircraft itself, so it's not in doubt.
    const doubtful = !!http && !http.plausible && !acarsDestActive;
    routeEl.classList.toggle('implausible', doubtful);
    routeDoubtEl.hidden = !doubtful;
    routeDoubtEl.title = doubtful ? t('detail.route_implausible_tooltip') : '';

    if (acarsDestActive) {
      routeSourceEl.textContent = t('detail.route_source_acars');
      routeSourceEl.hidden = false;
      routeSourceEl.title = t('detail.route_source_acars_tooltip');
    } else {
      routeSourceEl.hidden = true;
    }

    // Names line — only meaningful when adsb.im supplied them and its
    // destination isn't being overridden by ACARS (otherwise the names
    // wouldn't match the ACARS code).
    if (http && !acarsDestActive && (http.origin_name || http.destination_name)) {
      routeNamesEl.innerHTML = `<span>${escapeHtml(http.origin_name ?? '')}</span><span>${escapeHtml(http.destination_name ?? '')}</span>`;
      routeNamesEl.hidden = false;
    } else if (http && acarsDestActive && http.origin_name) {
      // Origin from adsb.im is still trustworthy; show it alone.
      routeNamesEl.innerHTML = `<span>${escapeHtml(http.origin_name)}</span><span></span>`;
      routeNamesEl.hidden = false;
    } else {
      routeNamesEl.hidden = true;
    }

    if (acars?.eta) {
      routeEtaEl.textContent = t('detail.eta', { time: formatAcarsTime(acars.eta) });
      routeEtaEl.hidden = false;
    } else {
      routeEtaEl.hidden = true;
    }
  }

  function formatAcarsTime(raw: string): string {
    // acarshub OOOI/ETA timestamps are typically HHMM or HHMMSS UTC.
    // Show "1842Z"; fall back to the raw string if it doesn't parse.
    const digits = raw.replace(/[^0-9]/g, '');
    if (digits.length >= 4) {
      return `${digits.slice(0, 2)}${digits.slice(2, 4)}Z`;
    }
    return raw;
  }

  const PHASE_LABELS: Record<AcarsPhase, StringKey> = {
    'at-gate': 'detail.phase_at_gate',
    'taxi-out': 'detail.phase_taxi_out',
    'airborne': 'detail.phase_airborne',
    'taxi-in': 'detail.phase_taxi_in',
    'at-gate-dest': 'detail.phase_arrival_gate',
  };

  function updatePhase(a: Aircraft): void {
    const summary = getAcarsSummary(a.hex);
    if (!summary || !summary.phase) {
      phaseRowEl.hidden = true;
      return;
    }
    phaseRowEl.hidden = false;
    phaseEl.textContent = t(PHASE_LABELS[summary.phase]);
    phaseEl.dataset.phase = summary.phase;
    if (summary.phaseAt) {
      const ageMs = Date.now() - Date.parse(summary.phaseAt);
      phaseAtEl.textContent = Number.isFinite(ageMs) ? fmtAge(ageMs) : '';
      phaseAtEl.hidden = !phaseAtEl.textContent;
    } else {
      phaseAtEl.hidden = true;
    }
  }

  function activityText(act: Activity): string {
    switch (act.kind) {
      case 'parked':
        return act.icao ? t('detail.act_parked_at', { apt: act.icao }) : t('detail.act_parked');
      case 'taxi':
        return act.icao ? t('detail.act_taxi_at', { apt: act.icao }) : t('detail.act_taxi');
      case 'runway':
        return t('detail.act_runway', { rw: act.runway, apt: act.icao });
      case 'landing':
        return t('detail.act_landing', { apt: act.icao });
      case 'final':
        return t('detail.act_final', { rw: act.runway, apt: act.icao, dist: fmtDistance(act.nm) });
      case 'star':
      case 'sid': {
        const text = t(act.kind === 'star' ? 'detail.act_star' : 'detail.act_sid', { id: act.id, apt: act.icao });
        return act.next ? `${text} · ${t('detail.act_next', { fix: act.next })}` : text;
      }
      case 'refuel': {
        const text = t('detail.act_refuel', { id: act.track });
        return act.with ? `${text} · ${t('detail.act_refuel_with', { flight: act.with })}` : text;
      }
      case 'holding':
        return t('detail.act_holding');
      case 'departing':
        return t('detail.act_departing', { apt: act.icao });
      case 'arriving':
        return t('detail.act_arriving', { apt: act.icao, dist: fmtDistance(act.nm) });
      case 'cruise':
        return t('detail.act_cruise');
      case 'climb':
        return t('detail.act_climb');
      case 'descent':
        return t('detail.act_descent');
      case 'level':
        return t('detail.act_level');
    }
  }

  function render(): void {
    if (!selectedHex) {
      root.hidden = true;
      pillEl.hidden = true;
      airspaceFor(null);
      return;
    }
    const a = store.snapshot.get(selectedHex);
    if (!a) {
      // Aircraft fell out of the feed. Keep the card visible briefly with stale data
      // so the user knows what happened — easier than blanking the panel.
      root.hidden = false;
      return;
    }
    root.hidden = false;

    callsignEl.textContent = a.callsign ?? a.registration ?? a.hex.toUpperCase();
    hexEl.textContent = a.hex.toUpperCase();
    pillCallsignEl.textContent = callsignEl.textContent;
    pillStatsEl.textContent = a.onGround
      ? t('detail.on_ground')
      : `${fmtAltitude(a.altFt)} · ${fmtSpeed(a.groundSpeedKt)}`;

    // Type: prefer the human description ("Boeing 737-800") and tuck the
    // ICAO designator on its own row when both are present. If we only have
    // the designator, show it as the primary type and skip the second row.
    if (a.description && a.typeCode) {
      typeEl.textContent = a.description;
      icaoEl.textContent = a.typeCode;
      icaoEl.hidden = false;
      icaoLabelEl.hidden = false;
    } else {
      typeEl.textContent = a.description ?? a.typeCode ?? '—';
      icaoEl.hidden = true;
      icaoLabelEl.hidden = true;
    }
    regEl.textContent = a.registration ?? '—';
    setRow(operatorLabelEl, operatorEl, t('detail.operator'), a.operator);
    setRow(classLabelEl, classEl, t('detail.class'), categoryLabel(a.category));
    renderChips(a);

    // With 3D terrain data present, append height above ground — only when
    // the ground is meaningfully elevated (≥100 ft) so sea-level
    // deployments don't show a redundant near-identical AGL.
    // Storm top (MRMS EchoTop_18, km MSL) within a couple of cells of the
    // aircraft while 3D storms are on: the number a pilot deviating around
    // a cell actually wants next to their own altitude.
    const tops = stormsActive() ? getField('echotop18') : null;
    const topKm = tops ? tops.maxNear(a.lat, a.lon, 2) : Number.NaN;
    setRow(stormTopLabelEl, stormTopEl, t('detail.storm_top'),
      Number.isFinite(topKm) && topKm >= 3 ? t('detail.storm_top_value', { alt: fmtAltitude(Math.round((topKm * 3280.84) / 100) * 100) }) : null);

    const strikes = lightningActive() ? lightningNear(a.lat, a.lon) : Number.NaN;
    setRow(lightningLabelEl, lightningEl, t('detail.lightning'),
      Number.isFinite(strikes) && strikes > 0 ? t('misc.lightning_nearby', { rate: strikes.toFixed(strikes < 1 ? 2 : 1) }) : null);

    // What it is doing, inferred from its track, the runways and the
    // published procedures (world/activity.ts).
    const route = a.callsign ? (getRoute(a.callsign) ?? null) : null;
    setRow(activityLabelEl, activityEl, t('detail.activity'), activityText(activityOf(a, store.trails(a.hex) ?? [], route, store.snapshot.values())));

    // Airspace the aircraft is inside while the 3D airspace layer is on
    // (one line per volume); the same call highlights those volumes.
    const inside = airspaceFor(a);
    setRow(airspaceLabelEl, airspaceEl, t('detail.airspace'), inside.length ? inside.map(airspaceSummary).join('\n') : null);

    // The control centre whose airspace it is in, while those are drawn. Where
    // it is, not who it is talking to.
    const centres = centresActive() ? getCentres() : null;
    const centre = centres ? centreAt(centres, a.lat, a.lon) : null;
    setRow(centerLabelEl, centerEl, t('detail.center'), centre ? t('detail.center_value', { name: centre.name, id: centre.id }) : null);

    // Forecast wind where the aircraft is (winds aloft layer), and how much
    // of it is on the nose or the tail.
    const windGrid = windsActive() && !a.onGround ? getWinds() : null;
    const wind = windGrid ? windAt(windGrid, a.lat, a.lon, a.altFt) : null;
    let windText: string | null = null;
    if (wind) {
      windText = t('detail.wind_value', { dir: String(Math.round(wind.dirDeg) % 360).padStart(3, '0'), kt: Math.round(wind.speedKt) });
      if (a.trackDeg !== null) {
        const head = Math.round(windComponents(wind, a.trackDeg).headKt);
        if (Math.abs(head) >= 3) windText += ` · ${t(head > 0 ? 'detail.wind_head' : 'detail.wind_tail', { kt: Math.abs(head) })}`;
      }
    }
    setRow(windLabelEl, windEl, t('detail.wind'), windText);
    // With the wind known, the speed through the air follows from the speed over the ground.
    let tasText: string | null = null;
    if (wind && a.trackDeg !== null && a.groundSpeedKt !== null && a.groundSpeedKt >= 60) {
      const air = airspeed(wind, a.trackDeg, a.groundSpeedKt, a.altFt);
      tasText = `≈ ${fmtSpeed(Math.round(air.tasKt))}`;
      if (air.mach >= 0.4) tasText += ` · ${t('detail.mach', { mach: air.mach.toFixed(2) })}`;
    }
    setRow(tasLabelEl, tasEl, t('detail.tas'), tasText);

    const groundFt = elevationFtAt(a.lat, a.lon);
    altEl.textContent = a.onGround
      ? t('detail.on_ground')
      : groundFt >= 100
        ? `${fmtAltitude(a.altFt)} · ${t('detail.agl', { agl: fmtAltitude(Math.max(0, a.altFt - groundFt)) })}`
        : fmtAltitude(a.altFt);

    if (a.verticalRateFpm === null) {
      vrateEl.innerHTML = '<span class="level">—</span>';
    } else if (Math.abs(a.verticalRateFpm) < 100) {
      vrateEl.innerHTML = `<span class="level">${t('detail.vertical_level')}</span>`;
    } else if (a.verticalRateFpm > 0) {
      vrateEl.innerHTML = `<span class="climb">↑ ${fmtVerticalRate(a.verticalRateFpm)}</span>`;
    } else {
      vrateEl.innerHTML = `<span class="descend">↓ ${fmtVerticalRate(a.verticalRateFpm)}</span>`;
    }

    spdEl.textContent = fmtSpeed(a.groundSpeedKt);

    if (a.trackDeg === null) {
      hdgEl.textContent = '—';
    } else {
      hdgEl.textContent = `${Math.round(a.trackDeg)}° ${compass(a.trackDeg)}`;
    }

    squawkEl.textContent = a.squawk ?? '—';

    posEl.textContent = `${a.lat.toFixed(3)}, ${a.lon.toFixed(3)}`;

    const dist = distanceFromHomeNm(a.lat, a.lon);
    const bearing = bearingFromHomeDeg(a.lat, a.lon);
    rangeEl.textContent = `${fmtDistance(dist)} · ${Math.round(bearing)}° ${compass(bearing)}`;

    seenEl.textContent = fmtAge(Date.now() - a.lastSeenMs);

    updateAutopilot(a);
    updateAcars(a);
    updateJumpseat(a);
    updatePhase(a);
    updateRoute(a);
    updatePhoto(a);
  }

  function fmtAcarsAge(timeIso: string): string {
    const ms = Date.now() - Date.parse(timeIso);
    if (Number.isNaN(ms) || ms < 0) return '';
    const s = Math.max(0, ms / 1000);
    if (s < 60) return t('detail.seconds_ago', { n: Math.round(s) });
    if (s < 3600) return t('detail.minutes_ago', { n: Math.round(s / 60) });
    return t('detail.hours_ago', { n: Math.round(s / 3600) });
  }

  function renderAcarsRow(m: AcarsMessage): string {
    const label = m.label ? `<span class="acars-label">${escapeHtml(m.label)}</span>` : '';
    const age = `<span class="acars-age">${fmtAcarsAge(m.time)}</span>`;
    // Compact ident line: msg sequence (with block id), freq, signal,
    // decode error count if non-zero. Only render parts we have.
    const idParts: string[] = [];
    if (m.msgNum) {
      idParts.push(m.blockId ? `${escapeHtml(m.blockId)}/${escapeHtml(m.msgNum)}` : escapeHtml(m.msgNum));
    } else if (m.blockId) {
      idParts.push(escapeHtml(m.blockId));
    }
    if (m.freq) {
      // freq arrives as a string that's usually a raw float ("136.975006…");
      // show 3 dp when numeric, else the escaped raw value.
      const f = Number(m.freq);
      idParts.push(`${Number.isFinite(f) ? f.toFixed(3) : escapeHtml(m.freq)} MHz`);
    }
    if (typeof m.level === 'number') idParts.push(`${m.level} dB`);
    if (typeof m.error === 'number' && m.error > 0) idParts.push(t('detail.acars_err', { n: m.error }));
    const meta = idParts.length ? `<div class="acars-meta">${idParts.join(' · ')}</div>` : '';
    // OOOI / route bits carried by THIS message — useful for debugging
    // and surfacing the timestamp when an event landed.
    const facts: string[] = [];
    if (m.destination) facts.push(`→ ${escapeHtml(m.destination)}`);
    if (m.eta) facts.push(t('detail.eta', { time: escapeHtml(m.eta) }));
    if (m.gtout) facts.push(t('detail.acars_out', { time: escapeHtml(m.gtout) }));
    if (m.wloff) facts.push(t('detail.acars_off', { time: escapeHtml(m.wloff) }));
    if (m.wlin) facts.push(t('detail.acars_on', { time: escapeHtml(m.wlin) }));
    if (m.gtin) facts.push(t('detail.acars_in', { time: escapeHtml(m.gtin) }));
    if (m.position) {
      facts.push(t('detail.acars_pos', { coords: `${m.position.lat.toFixed(2)},${m.position.lon.toFixed(2)}` }));
    }
    const factsHtml = facts.length ? `<div class="acars-facts">${facts.join(' · ')}</div>` : '';
    const text = m.text ? escapeHtml(m.text).replace(/\n/g, '<br>') : `<span class="acars-empty">${t('detail.acars_no_text')}</span>`;
    // Decoded summary (decoder.py) sits above the raw text — the readable
    // gist of a position report / arrival / CPDLC, with the raw kept below.
    const decoded = m.decoded
      ? `<div class="acars-decoded" data-kind="${escapeHtml(m.decoded.kind)}">${escapeHtml(m.decoded.summary)}</div>`
      : '';
    return `<li class="acars-msg">${label}${age}${meta}${factsHtml}${decoded}<div class="acars-text">${text}</div></li>`;
  }

  function updateAcars(a: Aircraft): void {
    if (!getSettings().acarsMessages) {
      acarsSection.hidden = true;
      return;
    }
    const messages = getAcarsMessages(a.hex);
    if (messages.length === 0) {
      acarsSection.hidden = true;
      return;
    }
    acarsSection.hidden = false;
    acarsCountEl.textContent = String(messages.length);
    // Newest-first, so [0] is the latest: surface its label + age in the
    // header so a glance answers "anything recent?" without reading rows.
    const newest = messages[0]!;
    acarsLastEl.textContent = t('detail.acars_last', {
      label: newest.label ?? '—',
      age: fmtAcarsAge(newest.time),
    });
    acarsListEl.innerHTML = messages.map(renderAcarsRow).join('');
  }

  const JUMPSEAT_CATEGORY_LABELS: Record<JumpseatCategory, StringKey> = {
    animals: 'detail.jumpseat_cat_animals',
    badpax: 'detail.jumpseat_cat_badpax',
    crewing_ops: 'detail.jumpseat_cat_crewing_ops',
    emergencies_failures: 'detail.jumpseat_cat_emergencies_failures',
    excreta: 'detail.jumpseat_cat_excreta',
    medical: 'detail.jumpseat_cat_medical',
    ride_reports: 'detail.jumpseat_cat_ride_reports',
    top_shelf: 'detail.jumpseat_cat_top_shelf',
    wtf: 'detail.jumpseat_cat_wtf',
    wx: 'detail.jumpseat_cat_wx',
  };

  function renderJumpseatRow(m: JumpseatMessage): string {
    const cats = m.categories
      .map((c) => `<span class="jumpseat-cat" data-cat="${c}">${escapeHtml(t(JUMPSEAT_CATEGORY_LABELS[c]))}</span>`)
      .join('');
    const idParts: string[] = [];
    if (m.flight) idParts.push(escapeHtml(m.flight));
    if (m.direction) idParts.push(t(m.direction === 'from' ? 'detail.jumpseat_from' : 'detail.jumpseat_to'));
    const meta = idParts.length ? `<div class="acars-meta">${idParts.join(' · ')}</div>` : '';
    const text = escapeHtml(m.text).replace(/\n/g, '<br>');
    return `<li class="acars-msg">${cats}<span class="acars-age">${fmtAcarsAge(m.time)}</span>${meta}<div class="acars-text">${text}</div></li>`;
  }

  // What the list last drew, so the 1 Hz refresh only touches the DOM when
  // the rows or their ages (to the minute) have changed.
  let jumpseatDrawn = '';
  // A lookup waits until the aircraft has stayed selected this long, so
  // clicking through a row of aircraft does not spend one on each.
  const JUMPSEAT_DWELL_MS = 800;
  let selectedAtMs = 0;

  // Messages the ACARS Drama network heard from this aircraft (feed/jumpseat.ts).
  // Live only: a lookup reaches back from now, which says nothing about the
  // moment a playback is showing.
  function updateJumpseat(a: Aircraft): void {
    const reg = jumpseatReg(a.registration);
    if (!JUMPSEAT_ENABLED || !reg || !getSettings().jumpseatMessages || getTimeContext().mode !== 'live') {
      jumpseatSection.hidden = true;
      return;
    }
    if (Date.now() - selectedAtMs >= JUMPSEAT_DWELL_MS) ensureJumpseat(reg);
    // A refused key is the one thing the card says without messages to
    // show: an empty answer stays hidden, a broken setup does not.
    const problem = getJumpseatProblem();
    if (problem) {
      jumpseatSection.hidden = false;
      if (jumpseatDrawn === problem) return;
      jumpseatDrawn = problem;
      jumpseatErrorEl.textContent = t(problem === 'key' ? 'detail.jumpseat_error_key' : 'detail.jumpseat_error_membership');
      jumpseatErrorEl.hidden = false;
      jumpseatCountEl.hidden = true;
      jumpseatListEl.innerHTML = '';
      return;
    }
    const messages = getJumpseat(reg);
    if (messages.length === 0) {
      jumpseatSection.hidden = true;
      return;
    }
    jumpseatSection.hidden = false;
    jumpseatErrorEl.hidden = true;
    jumpseatCountEl.hidden = false;
    const signature = `${reg}|${messages.map((m) => m.id).join(',')}|${Math.floor(Date.now() / 60000)}`;
    if (signature === jumpseatDrawn) return;
    jumpseatDrawn = signature;
    jumpseatCountEl.textContent = String(messages.length);
    jumpseatListEl.innerHTML = messages.map(renderJumpseatRow).join('');
  }

  function renderChips(a: Aircraft): void {
    const chips: Array<{ label: string; cls: string }> = [];
    if (a.emergency) chips.push({ label: a.emergency.toUpperCase(), cls: 'emergency' });
    if (a.military) chips.push({ label: t('detail.chip_military'), cls: 'military' });
    if (a.specialInterest) chips.push({ label: t('detail.chip_special_interest'), cls: 'special' });
    if (a.privacyIcao) chips.push({ label: t('detail.chip_pia'), cls: '' });
    if (a.ladd) chips.push({ label: t('detail.chip_ladd'), cls: '' });
    if (chips.length === 0) {
      chipsEl.hidden = true;
      chipsEl.textContent = '';
      return;
    }
    chipsEl.hidden = false;
    chipsEl.innerHTML = chips
      .map((c) => `<span class="chip${c.cls ? ` ${c.cls}` : ''}">${escapeHtml(c.label)}</span>`)
      .join('');
  }

  // Keep the echo-top grid warm; the per-second detail refresh reads it.
  subscribeField('echotop18', () => {
    /* grid arrival is picked up by the next render */
  });

  function setRow(dt: HTMLElement, dd: HTMLElement, label: string, value: string | null): boolean {
    if (value === null) {
      dt.hidden = true;
      dd.hidden = true;
      return false;
    }
    dt.hidden = false;
    dd.hidden = false;
    dt.textContent = label;
    dd.textContent = value;
    return true;
  }

  function updateAutopilot(a: Aircraft): void {
    let any = false;

    // Prefer MCP altitude (panel selector); fall back to FMS if that's all
    // we have. Label tracks which one we're showing.
    const hasMcp = a.apAltMcpFt !== null;
    const hasFms = a.apAltFmsFt !== null;
    if (hasMcp || hasFms) {
      const altFt = (hasMcp ? a.apAltMcpFt : a.apAltFmsFt) as number;
      apAltLabelEl.textContent = hasMcp ? t('detail.selected_altitude') : t('detail.fms_altitude');
      apAltEl.textContent = fmtAltitude(altFt);
      apAltLabelEl.hidden = false;
      apAltEl.hidden = false;
      any = true;
    } else {
      apAltLabelEl.hidden = true;
      apAltEl.hidden = true;
    }

    if (setRow(apHdgRowDt, apHdgEl, t('detail.selected_heading'),
               a.apHeadingDeg === null ? null : `${Math.round(a.apHeadingDeg)}° ${compass(a.apHeadingDeg)}`)) {
      any = true;
    }
    if (setRow(apQnhRowDt, apQnhEl, t('detail.qnh'),
               a.apQnhHpa === null ? null : `${a.apQnhHpa.toFixed(0)} hPa`)) {
      any = true;
    }
    if (setRow(apModesRowDt, apModesEl, t('detail.autopilot_modes'),
               a.apModes === null ? null : a.apModes.join(', '))) {
      any = true;
    }

    apEl.hidden = !any;
  }

  store.subscribe(render);
  subscribeCentres(() => {
    if (selectedHex) render();
  });
  subscribeActivity(() => {
    if (selectedHex) render();
  });

  // ACARS messages arrive out-of-band from the store, but the panel only
  // re-renders on store snapshots. Hook the acars store + the settings
  // toggle so a new message for the selected aircraft repaints the panel
  // immediately, and so toggling the setting hides/shows the section.
  // Unsubscribe handles intentionally discarded — page-lifetime singleton.
  subscribeAcars((hex) => {
    if (!selectedHex) return;
    if (hex === '' || hex === selectedHex) render();
  });
  // A Jumpseat answer lands some time after the selection that asked for it.
  subscribeJumpseat((reg) => {
    if (!selectedHex) return;
    if (jumpseatReg(store.snapshot.get(selectedHex)?.registration) === reg) render();
  });
  // render() only actually depends on five settings keys: acarsMessages
  // and jumpseatMessages (section visibility) and the three unit choices consumed by
  // fmtAltitude/fmtSpeed/fmtDistance/fmtVerticalRate. Every other settings
  // change (theme, basemap, VR quality, ...) fired a full innerHTML
  // rebuild for nothing at up to 1Hz store-driven churn already competing
  // for the frame. Skip render() unless one of those five actually moved.
  let lastAcarsMessages = getSettings().acarsMessages;
  let lastJumpseatMessages = getSettings().jumpseatMessages;
  let lastAltitudeUnit = getSettings().altitudeUnit;
  let lastSpeedUnit = getSettings().speedUnit;
  let lastDistanceUnit = getSettings().distanceUnit;
  subscribeSettings((s) => {
    const changed =
      s.acarsMessages !== lastAcarsMessages ||
      s.jumpseatMessages !== lastJumpseatMessages ||
      s.altitudeUnit !== lastAltitudeUnit ||
      s.speedUnit !== lastSpeedUnit ||
      s.distanceUnit !== lastDistanceUnit;
    lastAcarsMessages = s.acarsMessages;
    lastJumpseatMessages = s.jumpseatMessages;
    lastAltitudeUnit = s.altitudeUnit;
    lastSpeedUnit = s.speedUnit;
    lastDistanceUnit = s.distanceUnit;
    if (changed && selectedHex) render();
  });

  return {
    setSelected(hex) {
      selectedHex = hex;
      selectedAtMs = Date.now();
      pendingRoute = null;
      pendingPhotoHex = null;
      photoLink.hidden = true;
      photoImg.src = '';
      minimized = false;
      applyMinimized();
      render();
    }
  };
}
