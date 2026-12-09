import { JUMPSEAT_ENABLED } from '../core/config';

// ACARS Drama Jumpseat lookup: what the wider ACARS Drama network heard
// from one aircraft, asked for when that aircraft is selected.
//
// Requests go through the nginx `/jumpseat/aircraft` proxy, which holds
// the operator's own Jumpseat key (JUMPSEAT_API_KEY), fixes the query to
// "human-typed messages for this registration", caches each answer and
// caps how often the upstream is asked. The browser never sees the key
// and can only name a registration and a start hour.
//
// Jumpseat knows aircraft by registration, not ICAO hex, and carries no
// positions, so this is a per-aircraft text lookup and nothing on the map.
// An aircraft without a registration in the feed is never asked about.

/** The categories ACARS Drama files a message under. */
export const JUMPSEAT_CATEGORIES = [
  'animals',
  'badpax',
  'crewing_ops',
  'emergencies_failures',
  'excreta',
  'medical',
  'ride_reports',
  'top_shelf',
  'wtf',
  'wx',
] as const;
export type JumpseatCategory = (typeof JUMPSEAT_CATEGORIES)[number];

export interface JumpseatMessage {
  id: number;
  /** ISO timestamp from Jumpseat. */
  time: string;
  flight: string | null;
  /** Whether the aircraft sent it or received it. */
  direction: 'from' | 'to' | null;
  categories: JumpseatCategory[];
  /** ACARS Drama's cleaned message body. */
  text: string;
}

const LOOKUP_URL = '/jumpseat/aircraft';
/** How far back a lookup reaches. */
export const JUMPSEAT_WINDOW_H = 24;
/** Rows kept per aircraft, newest first. */
export const JUMPSEAT_MAX_ROWS = 12;
// How long an answer is reused before the aircraft is asked about again.
// The proxy caches for the same time, so a re-ask is rarely an upstream call.
const FRESH_MS = 5 * 60 * 1000;
// After a failed request nothing is asked for this long.
const BACKOFF_MS = 60 * 1000;
const MAX_CACHED = 200;

interface Entry {
  at: number;
  messages: readonly JumpseatMessage[];
}

const cache = new Map<string, Entry>();
const inFlight = new Set<string>();
const listeners = new Set<(reg: string) => void>();
let backoffUntil = 0;
// A rejected key or a lapsed membership will not fix itself while the page
// is open, so the feature goes quiet until the next load, and the card
// says why (getJumpseatProblem).
export type JumpseatProblem = 'key' | 'membership';
let problem: JumpseatProblem | null = null;

/**
 * A registration as the proxy accepts it: upper case, letters, digits and
 * dashes. Anything else (a blank, a placeholder) is not asked about.
 */
export function jumpseatReg(registration: string | null | undefined): string | null {
  if (!registration) return null;
  const reg = registration.trim().toUpperCase();
  return /^[A-Z0-9-]{2,10}$/.test(reg) ? reg : null;
}

/**
 * The spellings Jumpseat may have filed a registration under. It keeps
 * the tail as each message carried it, and matches it exactly: the same
 * aircraft is `C-FRQK` from one airline's avionics and `CFRQK` from
 * another's. A dashed registration is asked for both ways.
 */
export function jumpseatVariants(reg: string): string[] {
  const bare = reg.replace(/-/g, '');
  return bare !== reg && bare.length >= 2 ? [reg, bare] : [reg];
}

/**
 * Start of the lookup window: JUMPSEAT_WINDOW_H ago, cut to the hour in
 * UTC. Whole hours keep the proxy's cache key the same for every viewer
 * and every click within the hour.
 */
export function jumpseatFrom(nowMs: number): string {
  const hourMs = 3600 * 1000;
  const start = Math.floor(nowMs / hourMs) * hourMs - JUMPSEAT_WINDOW_H * hourMs;
  return new Date(start).toISOString().slice(0, 19);
}

function isCategory(v: unknown): v is JumpseatCategory {
  return typeof v === 'string' && (JUMPSEAT_CATEGORIES as readonly string[]).includes(v);
}

/**
 * Jumpseat's `{ items: [...] }` answer as rows for the card: human-typed
 * messages with a body, newest first, at most JUMPSEAT_MAX_ROWS. Tolerant
 * of missing fields and of categories this build does not know.
 */
export function normalizeJumpseat(raw: unknown): JumpseatMessage[] {
  const items = (raw as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return [];
  const out: JumpseatMessage[] = [];
  const seen = new Set<number>();
  for (const item of items as Array<Record<string, unknown> | null>) {
    if (!item || typeof item !== 'object') continue;
    // The card draws the body with `white-space: pre-wrap`, so a CRLF left
    // in would show as two line breaks.
    const text = typeof item.cleanedText === 'string' ? item.cleanedText.replace(/\r\n?/g, '\n').trim() : '';
    const time = typeof item.timestamp === 'string' ? item.timestamp : '';
    const id = typeof item.id === 'number' ? item.id : NaN;
    if (!text || Number.isNaN(Date.parse(time)) || !Number.isFinite(id)) continue;
    if (item.isAutomated === true || seen.has(id)) continue;
    seen.add(id);
    const dir = typeof item.direction === 'string' ? item.direction.toLowerCase() : '';
    // Jumpseat sends the string "null" for a message without a flight number.
    const flight = typeof item.flightNumber === 'string' ? item.flightNumber.trim() : '';
    out.push({
      id,
      time,
      flight: flight && flight.toLowerCase() !== 'null' ? flight : null,
      direction: dir === 'from' || dir === 'to' ? dir : null,
      categories: Array.isArray(item.categories) ? item.categories.filter(isCategory) : [],
      text,
    });
  }
  out.sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
  if (out.length > JUMPSEAT_MAX_ROWS) out.length = JUMPSEAT_MAX_ROWS;
  return out;
}

function store(reg: string, messages: readonly JumpseatMessage[], now: number): void {
  cache.delete(reg);
  cache.set(reg, { at: now, messages });
  // Map keeps insertion order, so the first key is the stalest.
  while (cache.size > MAX_CACHED) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  for (const fn of listeners) fn(reg);
}

async function fetchJumpseat(reg: string, now: number): Promise<void> {
  inFlight.add(reg);
  try {
    // Neither value needs escaping (see jumpseatReg and jumpseatFrom), and
    // the proxy matches them as sent: nginx does not decode `$arg_`.
    const from = jumpseatFrom(now);
    const answers = await Promise.all(
      jumpseatVariants(reg).map((v) =>
        fetch(`${LOOKUP_URL}?reg=${v}&from=${from}`, { headers: { Accept: 'application/json' } })
      )
    );
    const refused = answers.find((res) => res.status === 401 || res.status === 402);
    if (refused) {
      problem = refused.status === 401 ? 'key' : 'membership';
      console.warn(
        `[jumpseat] ACARS Drama answered ${refused.status}: ${refused.status === 401 ? 'the API key was not accepted' : 'the Jumpseat membership is not active'}. Lookups are off until the page reloads.`
      );
      for (const fn of listeners) fn(reg);
      return;
    }
    if (answers.some((res) => !res.ok)) {
      backoffUntil = Date.now() + BACKOFF_MS;
      return;
    }
    const items: unknown[] = [];
    for (const res of answers) {
      const body = (await res.json()) as { items?: unknown } | null;
      if (Array.isArray(body?.items)) items.push(...(body.items as unknown[]));
    }
    store(reg, normalizeJumpseat({ items }), Date.now());
  } catch {
    backoffUntil = Date.now() + BACKOFF_MS;
  } finally {
    inFlight.delete(reg);
  }
}

/**
 * Make sure this registration has a recent answer, asking the proxy when
 * it does not. Cheap enough to call on every render of the detail card.
 */
export function ensureJumpseat(registration: string | null | undefined): void {
  if (!JUMPSEAT_ENABLED || problem) return;
  const reg = jumpseatReg(registration);
  if (!reg || inFlight.has(reg)) return;
  const now = Date.now();
  if (now < backoffUntil) return;
  const entry = cache.get(reg);
  if (entry && now - entry.at < FRESH_MS) return;
  void fetchJumpseat(reg, now);
}

/** The messages on hand for a registration: empty until an answer arrives. */
export function getJumpseat(registration: string | null | undefined): readonly JumpseatMessage[] {
  const reg = jumpseatReg(registration);
  return (reg && cache.get(reg)?.messages) || [];
}

/**
 * Why lookups stopped for this page: ACARS Drama refused the key (401) or
 * the membership behind it is not active (402). Null while all is well.
 */
export function getJumpseatProblem(): JumpseatProblem | null {
  return problem;
}

/** Told the registration whose messages changed, or whose lookup was refused. */
export function subscribeJumpseat(fn: (reg: string) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Test hook: forget every answer and any backoff. */
export function resetJumpseat(): void {
  cache.clear();
  inFlight.clear();
  backoffUntil = 0;
  problem = null;
}
