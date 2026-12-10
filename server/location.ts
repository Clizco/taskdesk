// Location sharing (docs/location.md): the person's phone app tells Taskdesk where they are, so their agents (first of
// all the personal assistant) can answer "what's near me", travel times and the local time zone. Off by default; the
// person turns it on in the phone app (Settings › Behavior), or by their own click on a card an agent put up.
//
// Kept: only the latest position per person, in their own data folder (people/<id>/location.json, location.json in
// single-user mode; mode 600), with when it was measured. No history, nothing in logs, task events or broadcasts:
// agents read it only through the `location` tool (tools.ts), and each read leaves an activity row without the
// position. Turning sharing off drops the position at once. Pure parts (precision, when to send, ages) are
// web/location.ts, shared with the web and the phone apps.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, addEvent, broadcast, getEvents, getTask, type Task } from './store.ts';
import { isMultiplayer } from './people.ts';
import { personDir } from './settings.ts';
import { type Fix, type Precision, type ShareMode, ageText, coarsen, precisionOf, shareModeOf, validFix } from '../web/location.ts';

export type LocationState = {
  mode: ShareMode;
  precision: Precision;
  /** when sharing was last turned on (ms), null while off */
  since: number | null;
  /** the latest position, at the precision above; null while off or before the phone sent one */
  fix: Fix | null;
};

const OFF: LocationState = { mode: 'off', precision: 'city', since: null, fix: null };

/** A position older than this is told to the agents as possibly out of date. */
export const STALE_MS = 6 * 3600_000;

export function locationFile(person: string | null): string {
  return person && isMultiplayer() ? path.join(personDir(person), 'location.json') : path.join(DATA_DIR, 'location.json');
}

export function getLocation(person: string | null): LocationState {
  try {
    const raw = JSON.parse(fs.readFileSync(locationFile(person), 'utf8')) as Partial<LocationState>;
    const mode = shareModeOf(raw.mode);
    const precision = precisionOf(raw.precision);
    if (mode === 'off') return { ...OFF, precision };
    const fix = raw.fix && validFix(raw.fix, Date.now()) ? coarsen(raw.fix, precision) : null;
    return { mode, precision, since: typeof raw.since === 'number' ? raw.since : null, fix };
  } catch {
    return OFF;
  }
}

function save(person: string | null, s: LocationState) {
  const file = locationFile(person);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** The person's open windows and phones read the state again (the mode only: a position never goes out this way). */
const changed = (person: string | null) => broadcast(person ? { type: 'location', person } : { type: 'location' });

/** Turns sharing on, changes it, or off (which drops the position). The caller checks who may (routes/location.ts). */
export function setSharing(person: string | null, next: { mode?: unknown; precision?: unknown }): LocationState {
  const was = getLocation(person);
  const mode = next.mode === undefined ? was.mode : shareModeOf(next.mode);
  const precision = next.precision === undefined ? was.precision : precisionOf(next.precision);
  const s: LocationState =
    mode === 'off'
      ? { ...OFF, precision }
      : { mode, precision, since: was.mode === 'off' ? Date.now() : was.since, fix: was.fix ? coarsen(was.fix, precision) : null };
  save(person, s);
  if (s.mode !== was.mode || s.precision !== was.precision) changed(person);
  return s;
}

/** The phone's report of a new position: kept (at the person's precision, replacing the last one) while sharing is on. */
export function reportFix(person: string | null, body: unknown, now = Date.now()): { status: number; body: Record<string, unknown> } {
  const s = getLocation(person);
  if (s.mode === 'off') return { status: 409, body: { error: 'Location sharing is off.', mode: s.mode, precision: s.precision } };
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const raw = { lat: b.lat, lon: b.lon, accuracy: b.accuracy, at: typeof b.at === 'number' ? b.at : now, ...(typeof b.place === 'string' ? { place: b.place } : {}), ...(typeof b.city === 'string' ? { city: b.city } : {}) };
  if (!validFix(raw, now)) return { status: 400, body: { error: 'lat, lon (degrees), accuracy (m) and at (ms) must be numbers in range' } };
  // An older position than the kept one (a late background delivery) does not replace it.
  if (s.fix && raw.at < s.fix.at) return { status: 200, body: { ok: true, kept: false, mode: s.mode, precision: s.precision } };
  save(person, { ...s, fix: coarsen(raw, s.precision) });
  return { status: 200, body: { ok: true, kept: true, mode: s.mode, precision: s.precision } };
}

const MODE_WORDS: Record<ShareMode, string> = { off: 'off', open: 'while the phone app is open', background: 'also in the background' };
const PRECISION_WORDS: Record<Precision, string> = { exact: 'exact', city: 'city level' };
export const sharingWords = (s: Pick<LocationState, 'mode' | 'precision'>) => (s.mode === 'off' ? 'off' : `${MODE_WORDS[s.mode]}, ${PRECISION_WORDS[s.precision]}`);

/** Other people read this task (a Bot's team, followers): the person's location stays out of it. */
export function sharedWithOthers(task: Pick<Task, 'owner' | 'bot' | 'followers'> | undefined): boolean {
  if (!task) return true;
  const others = (list: string[] | undefined) => (list ?? []).some((p) => p !== task.owner);
  return others(task.bot?.team) || others(task.followers);
}

/** What the `location` tool answers. `n` is the person's name. */
export function locationText(s: LocationState, n: string, now = Date.now()): string {
  if (s.mode === 'off')
    return `${n} does not share their location (off by default). If knowing where ${n} is would really help here, call \`location\` with \`share\` ("open" or "background"), \`precision\` and \`why\`: ${n} gets a card and decides. Never guess where ${n} is.`;
  if (!s.fix) return `Location sharing is on (${sharingWords(s)}), but no position has arrived yet: ${n}'s phone sends one the next time the phone app is open. Ask ${n} where they are if it matters now.`;
  const f = s.fix;
  const age = now - f.at;
  const lines = [
    `${n}'s location (${PRECISION_WORDS[s.precision]}, from their phone):`,
    ...(f.place ? [`Place: ${f.place}`] : []),
    `Coordinates: ${f.lat}, ${f.lon} (accurate to about ${f.accuracy >= 1000 ? `${Math.round(f.accuracy / 1000)} km` : `${f.accuracy} m`})`,
    `Measured: ${ageText(age)} (${new Date(f.at).toISOString()})${age > STALE_MS ? ` — this may be out of date; ${s.mode === 'open' ? `the phone only sends while the app is open` : 'the phone sends only after a bigger move'}` : ''}`,
    `Private to ${n}: use it to help them, never pass it on to other people or put it into requests to other services unless ${n} asks.`,
  ];
  return lines.join('\n');
}

/** The prompt line every session of a person who shares gets (prompts.ts `locationNote`); empty while off. */
export function locationOn(person: string | null): boolean {
  return getLocation(person).mode !== 'off';
}

/** An agent wants sharing on or more precise: one card in its task (only the person's click turns it on, routes/tasks.ts). */
export function proposeLocation(taskId: string, n: string, want: { mode: ShareMode; precision: Precision }, why: string): string {
  const open = getEvents(taskId).some((e) => e.kind === 'ask' && !e.answered && !e.closed && e.proposal?.kind === 'location');
  if (open) return `Not asked again: a card about location sharing is still open. Wait for ${n}.`;
  const mode = want.mode === 'off' ? 'open' : want.mode;
  const options = [
    { label: 'While the app is open', reply: 'location-open' },
    { label: 'Also in the background', reply: 'location-background' },
  ];
  if (mode === 'background') options.reverse();
  addEvent(taskId, {
    kind: 'ask',
    question: 'Share your location with your agents?',
    context: `${why ? `The agent says: ${why.trim().slice(0, 300)} ` : ''}Your phone app sends it ${want.precision === 'exact' ? 'exactly' : 'at city level'}; only the latest position is kept, and only your own agents read it. Turn it off any time in the phone app's Settings › Behavior or in Settings › Behavior here.`,
    options: [...options, { label: 'Not now', reply: 'location-no' }],
    links: [],
    commands: [],
    proposal: { kind: 'location', mode, precision: want.precision },
  });
  return `Only ${n} turns location sharing on: Taskdesk put a card up in this task. Do not ask again; Taskdesk tells you the answer.`;
}

/** Whether a change only shares less (off, or exact → city): an agent may make it at once. */
export function sharesLess(was: Pick<LocationState, 'mode' | 'precision'>, next: { mode: ShareMode; precision: Precision }): boolean {
  if (next.mode === 'off') return true;
  if (was.mode === 'off') return false;
  const rank = { off: 0, open: 1, background: 2 } as const;
  return rank[next.mode] <= rank[was.mode] && (next.precision === 'city' || was.precision === 'exact');
}

/** The agent of a task changes sharing: less sharing applies at once, more puts a card up. */
export function agentChange(person: string | null, taskId: string, n: string, want: { mode?: unknown; precision?: unknown; why?: unknown }): { applied: boolean; text: string; state: LocationState } {
  const was = getLocation(person);
  const next = { mode: want.mode === undefined ? was.mode : shareModeOf(want.mode), precision: want.precision === undefined ? was.precision : precisionOf(want.precision) };
  if (sharesLess(was, next)) {
    const state = setSharing(person, next);
    if (state.mode !== was.mode || state.precision !== was.precision) addEvent(taskId, { kind: 'activity', act: 'location', text: state.mode === 'off' ? 'Location sharing turned off' : `Location sharing changed: ${sharingWords(state)}` });
    return { applied: true, text: state.mode === 'off' ? `Location sharing is off now; the last position is gone.` : `Location sharing is now ${sharingWords(state)}.`, state };
  }
  const task = getTask(taskId);
  if (sharedWithOthers(task)) return { applied: false, text: `Other people read this task, so it cannot ask for ${n}'s location. Ask ${n} in a task of their own.`, state: was };
  return { applied: false, text: proposeLocation(taskId, n, next, typeof want.why === 'string' ? want.why : ''), state: was };
}
