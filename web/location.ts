// Location sharing (docs/location.md): the pure rules every side shares. The server (server/location.ts) cleans and
// coarsens what a phone sends and words its age for the agents; the web shows the state; the phone apps decide with
// the same rules what to send and when (iPhone ios/Taskdesk/LocationShare.swift, Android LocationRules.kt). All three
// run web/location.cases.json: change them together.

/** How the person's phone shares: not at all (default), while the phone app is open, or also in the background
 *  (significant changes only, to save battery). */
export type ShareMode = 'off' | 'open' | 'background';
/** How precise: the exact position, or only the city (coordinates rounded to a grid of about 10 km). */
export type Precision = 'exact' | 'city';

export const SHARE_MODES: readonly ShareMode[] = ['off', 'open', 'background'];
export const PRECISIONS: readonly Precision[] = ['exact', 'city'];

export const shareModeOf = (v: unknown): ShareMode => (v === 'open' || v === 'background' ? v : 'off');
export const precisionOf = (v: unknown): Precision => (v === 'exact' ? 'exact' : 'city');

/** One position the phone sent. `place`: a short name of the place (street or area and city) the phone's own reverse
 *  lookup found; `city`: the city and country only. `at`: when the phone measured it (ms). */
export type Fix = { lat: number; lon: number; accuracy: number; place?: string; city?: string; at: number };

/** City level: degrees rounded to this grid (0.1° is about 11 km north-south). */
export const CITY_GRID = 0.1;
/** City level: the accuracy said is at least this (m), whatever the phone measured. */
export const CITY_ACCURACY = 10000;
/** A phone sends a new position when it moved at least this far (m) from the last one it sent… */
export const MOVE_EXACT = 100;
export const MOVE_CITY = 2000;
/** …or when the last one it sent is this old (ms), so the age the agents see stays fresh while the app is open. */
export const REFRESH_MS = 15 * 60_000;

/** Rounds half up (floor(x + 0.5), the same in Swift and Kotlin) to `per` steps per degree; never -0. */
const round = (v: number, per: number) => Math.floor(v * per + 0.5) / per + 0;
const clip = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);

/** What is kept and shown at a precision: city level drops the street-level name and rounds the coordinates. */
export function coarsen(fix: Fix, precision: Precision): Fix {
  const city = clip(fix.city);
  if (precision === 'exact') {
    const place = clip(fix.place) || city;
    return { lat: round(fix.lat, 1e5), lon: round(fix.lon, 1e5), accuracy: Math.max(1, Math.round(fix.accuracy)), ...(place ? { place } : {}), ...(city ? { city } : {}), at: fix.at };
  }
  return { lat: round(fix.lat, 1 / CITY_GRID), lon: round(fix.lon, 1 / CITY_GRID), accuracy: Math.max(CITY_ACCURACY, Math.round(fix.accuracy)), ...(city ? { place: city, city } : {}), at: fix.at };
}

/** Distance in metres between two points (haversine). */
export function distanceM(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Whether the phone sends this position: never while off, never in the background unless the mode says so; then
 *  the first one, one that moved far enough for the precision, or when the last one sent is REFRESH_MS old. */
export function shouldSend(o: { mode: ShareMode; precision: Precision; background: boolean; last: { lat: number; lon: number; at: number } | null; next: { lat: number; lon: number; at: number } }): boolean {
  if (o.mode === 'off') return false;
  if (o.background && o.mode !== 'background') return false;
  if (!o.last) return true;
  if (o.next.at - o.last.at >= REFRESH_MS) return true;
  return distanceM(o.last, o.next) >= (o.precision === 'exact' ? MOVE_EXACT : MOVE_CITY);
}

/** A position's age in words, for the agents and the apps: "just now", "5 min ago", "3 h ago", "2 days ago". */
export function ageText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.floor(h / 24)} days ago`;
}

const RANK: Record<ShareMode, number> = { off: 0, open: 1, background: 2 };

/** Whether `next` shares no more than `was`: off, or not more often and not more precisely. An agent may make such a
 *  change at once (server/location.ts agentChange); anything more needs the person. */
export function sharesLess(was: { mode: ShareMode; precision: Precision }, next: { mode: ShareMode; precision: Precision }): boolean {
  if (next.mode === 'off') return true;
  if (was.mode === 'off') return false;
  return RANK[next.mode] <= RANK[was.mode] && (next.precision === 'city' || was.precision === 'exact');
}

/** The phone's own check: the server's setting may only take effect on this phone within what the person allowed on
 *  this phone (`allowed`, kept on the device; null: never allowed). Anything more (off → on, open → background,
 *  city → exact, e.g. after a card click elsewhere or a change made on the server alone) first asks on the phone:
 *  "Your Taskdesk asks to share your location: Allow / Not now". A choice made in the phone app's own settings sets
 *  `allowed` itself. */
export function withinAllowed(allowed: { mode: ShareMode; precision: Precision } | null, server: { mode: ShareMode; precision: Precision }): boolean {
  return sharesLess(allowed ?? { mode: 'off', precision: 'city' }, server);
}

/** Whether a sent value is a usable position (numbers in range, a sane accuracy, not from the future). */
export function validFix(v: unknown, now: number): v is Fix {
  const f = v as Partial<Fix> | null;
  if (!f || typeof f !== 'object') return false;
  const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x);
  if (!num(f.lat) || !num(f.lon) || !num(f.accuracy) || !num(f.at)) return false;
  if (Math.abs(f.lat!) > 90 || Math.abs(f.lon!) > 180 || f.accuracy! < 0 || f.accuracy! > 100000) return false;
  if (f.at! > now + 5 * 60_000 || f.at! < now - 7 * 86400_000) return false;
  if (f.place !== undefined && typeof f.place !== 'string') return false;
  if (f.city !== undefined && typeof f.city !== 'string') return false;
  return true;
}
