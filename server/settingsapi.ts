// The settings API (docs/settings-api.md): reads and changes every setting of the register (settingsreg.ts) for the
// person and their agents, through the same routes the app's buttons call. An agent's change applies at once (free),
// waits on a card the person answers (approve), or is refused (never). The agent tools settings_get / settings_set
// (tools.ts) and `GET /api/settings/all`, `POST /api/settings/set`, `POST /api/settings/approve` (routes/settings.ts)
// all come here; so do the old routes an agent calls directly for an approve-level change (`agentSet`).
//
// A free or approved change runs as the person (the register is the agent's permission), never as the agent: the routes'
// own "only the person" checks then pass, and every other rule of the route (admins, checks) still holds. The values of
// open requests stay on the server: a card names the change, never a secret, and a secret value stays only in memory
// (a restart drops that request, and the card says so).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type Ctx, LOCAL_CTX } from './ctx.ts';
import { isMultiplayer } from './people.ts';
import { isServer } from './mode.ts';
import { userName } from './settings.ts';
import { type ChatEvent, type Task, DATA_DIR, addEvent, getEvents, getTask, patchEvent } from './store.ts';
import { activity } from './activity.ts';
import { isAdmin } from './authz.ts';
import { whatsappAvailable } from './whatsapp.ts';
import { messengersOff } from './routes/channels.ts';
import {
  type ApiReq,
  type Env,
  type Params,
  type Setting,
  type SettingRow,
  changeText,
  checkValue,
  decide,
  findSetting,
  idWith,
  isPattern,
  levelOf,
  rowOf,
  searchSettings,
  shown,
  shownHere,
  unavailableHere,
} from './settingsreg.ts';

type Result = { status: number; body: unknown };
type AskEv = Extract<ChatEvent, { kind: 'ask' }>;
export const byAgent = (ctx: Ctx) => ctx.actor.kind === 'agent' || !!ctx.via;
const agentTask = (ctx: Ctx): string | undefined => (ctx.actor.kind === 'agent' ? ctx.actor.taskId : ctx.via);
/** Where this runs and for whom (settingsreg.ts `Env`): the mode, and for the person a change runs as, whether they are
 *  an admin; the messengers this server turned off. */
function envFor(ctx: Ctx): Env {
  const mp = isMultiplayer();
  return { server: isServer(), mp, admin: !mp || isAdmin(applyCtxOf(ctx)), off: [...(whatsappAvailable() ? [] : ['whatsapp']), ...messengersOff()] };
}

/** The person a change runs as: the caller itself, or for an agent the owner of its task. */
function personCtx(owner: string | null): Ctx {
  return isMultiplayer() && owner ? { person: owner, actor: { kind: 'person', person: owner } } : LOCAL_CTX;
}
function applyCtxOf(ctx: Ctx): Ctx {
  if (!byAgent(ctx)) return ctx;
  const t = getTask(agentTask(ctx) ?? '');
  return personCtx(t?.owner ?? ctx.person ?? null);
}

async function call(ctx: Ctx, req: ApiReq): Promise<Result> {
  const { callApi } = await import('./tools.ts');
  return callApi(ctx, req.method, req.path, req.body);
}

/** One GET per path within one listing; a slow route gives up after 5 s (the value then shows as unknown). */
type Cache = Map<string, Promise<unknown>>;
async function readValue(ctx: Ctx, entry: Setting, params: Params, cache: Cache = new Map()): Promise<unknown> {
  if (!entry.read || entry.scope === 'device') return undefined;
  const r = entry.read(params, envFor(ctx));
  if (!cache.has(r.path)) {
    const got = call(ctx, { method: 'GET', path: r.path }).then((x) => (x.status < 400 ? x.body : undefined));
    cache.set(r.path, Promise.race([got, new Promise((ok) => setTimeout(() => ok(undefined), 5000).unref())]));
  }
  const body = await cache.get(r.path);
  if (body === undefined) return undefined;
  try {
    return r.pick(body, params);
  } catch {
    return undefined;
  }
}

async function paramsOf(ctx: Ctx, entry: Setting, cache: Cache): Promise<string[] | null> {
  if (!entry.each) return null;
  const e = entry.each(envFor(ctx));
  if (Array.isArray(e)) return e;
  if (!cache.has(e.path)) cache.set(e.path, call(ctx, { method: 'GET', path: e.path }).then((x) => (x.status < 400 ? x.body : undefined)));
  const body = await cache.get(e.path);
  try {
    const out = body === undefined ? [] : e.pick(body, {});
    return Array.isArray(out) ? out.map(String).slice(0, 30) : [];
  } catch {
    return [];
  }
}

/** The current value of one setting (a secret only as set or not), or undefined when unknown. */
export async function currentValue(ctx: Ctx, id: string): Promise<{ known: boolean; value: unknown; secret: boolean }> {
  const found = findSetting(id);
  if (!found) return { known: false, value: undefined, secret: false };
  const v = await readValue(ctx, found.entry, found.params);
  return { known: v !== undefined, value: found.entry.secret ? !!v : v, secret: !!found.entry.secret };
}

/** settings_get / GET /api/settings/all: the settings matching `query` (an id, an id prefix or words; empty: all), with
 *  their values (a secret only as set or not). A parametric setting lists once per known value (each provider, each
 *  messenger), else as its pattern. */
export async function listSettings(ctx: Ctx, query?: string): Promise<SettingRow[]> {
  const env = envFor(ctx);
  const cache: Cache = new Map();
  const q = String(query ?? '').trim();
  const exact = q ? findSetting(q) : null;
  if (exact && !isPattern(q) && shownHere(exact.entry, env)) return [rowOf(exact.entry, q, await readValue(ctx, exact.entry, exact.params, cache), true, unavailableHere(exact.entry, env, exact.params))];
  const rows = await Promise.all(
    searchSettings(q, env).map(async (entry) => {
      if (!isPattern(entry.id)) return [rowOf(entry, entry.id, await readValue(ctx, entry, {}, cache), true, unavailableHere(entry, env))];
      const values = await paramsOf(ctx, entry, cache);
      if (!values?.length) return [rowOf(entry, entry.id, undefined, false, unavailableHere(entry, env))];
      const key = /<(\w+)/.exec(entry.id)![1];
      return Promise.all(values.map(async (v) => rowOf(entry, idWith(entry.id, { [key]: v }), await readValue(ctx, entry, { [key]: v }, cache), true, unavailableHere(entry, env, { [key]: v }))));
    }),
  );
  return rows.flat();
}

async function runWrite(ctx: Ctx, entry: Setting, params: Params, value: unknown, from: unknown): Promise<Result> {
  const reqs = entry.write!(value, params, envFor(ctx), from);
  let last: Result = { status: 200, body: { ok: true } };
  for (const r of Array.isArray(reqs) ? reqs : [reqs]) {
    last = await call(ctx, r);
    if (last.status >= 400) return last;
  }
  return last;
}

const errorOf = (r: Result) => (r.body && typeof r.body === 'object' && 'error' in r.body ? String((r.body as { error: unknown }).error) : `failed (${r.status})`);
/** What a route answered, without anything that may be a secret or a one-time code (tokens, codes, QR codes). */
function scrub(v: unknown, depth = 0): unknown {
  if (depth > 4 || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => scrub(x, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) if (!/token|secret|password|code|qr|key|link/i.test(k)) out[k] = scrub(x, depth + 1);
  return out;
}

/** settings_set / POST /api/settings/set: change one setting. The person's own change applies; an agent's applies when
 *  free, waits on a card when approve (202), is refused when never (403). */
export async function setSetting(ctx: Ctx, id: string, value: unknown, why?: string, opts: { config?: boolean } = {}): Promise<Result> {
  const found = findSetting(id);
  const env = envFor(ctx);
  if (!found || !shownHere(found.entry, env)) return { status: 404, body: { error: `No setting "${id}" here. settings_get lists them (GET /api/settings/all).` } };
  const { entry, params } = found;
  if (isPattern(id)) return { status: 400, body: { error: `Name the one you mean: ${entry.id} with its ${Object.keys(params).join(', ') || 'part'} filled in.` } };
  // Exists but cannot be changed here (settingsreg.ts availableHere): refused for everyone, with no card that could only
  // fail on Apply.
  const off = unavailableHere(entry, env, params);
  if (off) return { status: 403, body: { refused: true, level: 'never', unavailable: true, error: `${entry.title}: ${off.why}`, ...(off.where ? { where: off.where } : {}) } };
  if (entry.scope === 'device' || !entry.write) {
    return { status: 403, body: { refused: true, level: 'never', error: `${entry.title}: ${entry.why ?? 'not changed through the API.'}`, ...(entry.where ? { where: entry.where } : {}) } };
  }
  if (value === undefined && entry.type.kind === 'action') value = true;
  const bad = checkValue(entry, value);
  if (bad) return { status: 400, body: { error: `${id}: ${bad}` } };
  const agent = byAgent(ctx);
  const from = await readValue(ctx, entry, params);
  const level = levelOf(entry, from, value);
  // The server's taskdesk.json (configapply.ts): the admin's own decision, written as root, so it applies as the person;
  // what only the person does by hand (never) stays refused, and a secret value never comes from that file.
  if (opts.config && level === 'never') return { status: 403, body: { refused: true, level, error: `${entry.title}: ${entry.why ?? 'only the person changes this.'}`, ...(entry.where ? { where: entry.where } : {}) } };
  const d = decide(agent, level, entry.scope);
  if (d === 'refuse') return { status: 403, body: { refused: true, level, error: `${entry.title}: ${entry.why ?? 'only the person changes this.'}`, ...(entry.where ? { where: entry.where } : {}) } };
  if (d === 'approve') return requestApproval(ctx, entry, id, params, value, from, why);
  const r = await runWrite(entry.asCaller ? ctx : applyCtxOf(ctx), entry, params, value, from);
  if (r.status >= 400) return { status: r.status, body: { error: `${id}: ${errorOf(r)}` } };
  const out: Record<string, unknown> = { applied: true, id, now: shown(entry, value, 'to') };
  if (!entry.secret) out.result = scrub(r.body);
  return { status: 200, body: out };
}

/** An agent calling an old route for an approve-level change (whatsapp allow, mac pairing, …): the same as settings_set,
 *  so there is one path. `null` when the caller is the person (the route goes on as before). */
export async function agentSet(ctx: Ctx, id: string, value: unknown): Promise<Result | null> {
  if (!byAgent(ctx)) return null;
  return setSetting(ctx, id, value);
}

// Open requests: id → the change. Kept in a file of the service (0600) so a restart keeps the card working; a secret's
// value stays in memory only.
type Pending = { id: string; task: string; owner: string | null; setting: string; value?: unknown; from?: unknown; secret?: boolean; at: number };
const FILE = path.join(DATA_DIR, 'setting-requests.json');
const secrets = new Map<string, unknown>();
let pending: Record<string, Pending> | null = null;
function load(): Record<string, Pending> {
  if (pending) return pending;
  try {
    pending = JSON.parse(fs.readFileSync(FILE, 'utf8')) as Record<string, Pending>;
  } catch {
    pending = {};
  }
  return pending;
}
function save() {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(load(), null, 2), { mode: 0o600 });
    fs.renameSync(`${FILE}.tmp`, FILE);
  } catch (e) {
    console.error(`[settings] ${(e as Error).message}`);
  }
}

/** Test hook: forget the open requests in memory (as a restart does). */
export function forgetPendingForTest(dropSecrets = true) {
  pending = null;
  if (dropSecrets) secrets.clear();
}

async function requestApproval(ctx: Ctx, entry: Setting, id: string, params: Params, value: unknown, from: unknown, why?: string): Promise<Result> {
  const taskId = agentTask(ctx);
  const task = taskId ? getTask(taskId) : undefined;
  if (!task) return { status: 403, body: { error: 'This change needs the person: only an agent of a task can ask for it.' } };
  const name = userName(task.owner ?? null);
  // One open card per setting: a new ask replaces the older one.
  for (const e of getEvents(task.id)) {
    if (e.kind !== 'ask' || e.answered || e.closed || e.proposal?.kind !== 'setting') continue;
    const old = load()[e.proposal.req];
    if (old?.setting === id) {
      patchEvent(task.id, e.id, { closed: 'Replaced by a newer request for the same setting.' });
      delete load()[old.id];
      secrets.delete(old.id);
    }
  }
  const req: Pending = { id: crypto.randomBytes(9).toString('base64url'), task: task.id, owner: task.owner ?? null, setting: id, from: entry.secret ? undefined : from, at: Date.now() };
  if (entry.secret) {
    req.secret = true;
    secrets.set(req.id, value);
  } else req.value = value;
  load()[req.id] = req;
  save();
  const { question, change } = changeText(entry, id, from, value);
  const said = why?.trim() ? `\n\nThe agent says: ${why.trim().slice(0, 400)}` : '';
  const card = addEvent(task.id, {
    kind: 'ask',
    question,
    context: `${change}${said}${entry.why ? `\n\n${entry.why}` : ''}`,
    options: [
      { label: entry.type.kind === 'action' ? 'Do it' : 'Apply', reply: 'setting-yes' },
      { label: 'Keep as is', reply: 'setting-no' },
    ],
    links: [],
    commands: [],
    proposal: { kind: 'setting', req: req.id },
  });
  return {
    status: 202,
    body: { waiting: true, card: card.id, level: 'approve', message: `Not changed yet: ${name} got a card to approve “${entry.title}” (${change}). Do not ask again; Taskdesk tells you the answer.` },
  };
}

/** The person's answer to a setting card (its buttons, or POST /api/settings/approve): Apply runs the change as them. */
export async function answerSetting(ctx: Ctx, task: Task, card: AskEv, yes: boolean): Promise<Result> {
  if (byAgent(ctx)) return { status: 403, body: { error: 'Only the person answers this card.' } };
  if (isMultiplayer() && (task.owner ?? null) !== ctx.person) return { status: 403, body: { error: 'Only the owner of this task answers this card.' } };
  if (card.answered || card.closed) return { status: 409, body: { error: 'This card was already answered.' } };
  const p = card.proposal;
  const req = p?.kind === 'setting' ? load()[p.req] : undefined;
  patchEvent(task.id, card.id, { answered: true });
  const { send } = await import('./runner.ts');
  const name = userName(task.owner ?? null);
  if (!req) {
    activity(task.id, 'setting', 'Setting not changed: the request was gone');
    void send(task.id, `${name}'s answer came, but your settings request was gone (Taskdesk restarted while it held a secret value). Set it again with settings_set if it is still needed.`, 'continue', 'system');
    return { status: 410, body: { error: 'This request is gone (a restart dropped its secret value). Ask the agent to set it again.' } };
  }
  delete load()[req.id];
  save();
  const value = req.secret ? secrets.get(req.id) : req.value;
  secrets.delete(req.id);
  const found = findSetting(req.setting);
  if (!found) return { status: 404, body: { error: `No setting "${req.setting}" any more.` } };
  const { entry, params } = found;
  if (!yes) {
    activity(task.id, 'setting', `Kept: ${entry.title}`);
    void send(task.id, `${name} kept “${entry.title}” as it is (not ${shown(entry, value, 'to')}). Go on without the change.`, 'continue', 'system');
    return { status: 200, body: { ok: true, applied: false } };
  }
  if (req.secret && value === undefined) {
    activity(task.id, 'setting', `Not changed: ${entry.title} (its value was gone after a restart)`);
    void send(task.id, `${name} approved “${entry.title}”, but its value was gone after a restart. Set it again with settings_set.`, 'continue', 'system');
    return { status: 410, body: { error: 'The value was gone after a restart. Ask the agent to set it again.' } };
  }
  const r = await runWrite(personCtx(req.owner), entry, params, value, req.from);
  if (r.status >= 400) {
    activity(task.id, 'setting', `${entry.title}: not changed (${errorOf(r)})`);
    void send(task.id, `${name} approved “${entry.title}”, but the change failed: ${errorOf(r)}`, 'continue', 'system');
    return { status: r.status, body: { error: errorOf(r) } };
  }
  activity(task.id, 'setting', `Changed: ${entry.title} → ${shown(entry, value, 'to')} (approved)`);
  void send(task.id, `${name} approved: “${entry.title}” is now ${shown(entry, value, 'to')}.`, 'continue', 'system');
  return { status: 200, body: { ok: true, applied: true } };
}

/** POST /api/settings/approve {card | req, ok}: the same as the card's buttons, for the person (phone apps, outside tools). */
export async function approveByRequest(ctx: Ctx, body: Record<string, unknown>): Promise<Result> {
  if (byAgent(ctx)) return { status: 403, body: { error: 'Only the person answers a settings request.' } };
  const reqId = typeof body.req === 'string' ? body.req : undefined;
  const cardId = typeof body.card === 'string' ? body.card : undefined;
  const req = reqId ? load()[reqId] : undefined;
  const taskId = req?.task ?? (typeof body.task === 'string' ? body.task : undefined);
  const task = taskId ? getTask(taskId) : undefined;
  if (!task) return { status: 404, body: { error: 'No such request.' } };
  const card = getEvents(task.id).find((e): e is AskEv => e.kind === 'ask' && e.proposal?.kind === 'setting' && (cardId ? e.id === cardId : e.proposal.req === reqId));
  if (!card) return { status: 404, body: { error: 'No such request.' } };
  return answerSetting(ctx, task, card, body.ok === true);
}

/** The open settings requests a person may answer (for GET /api/settings/all?open=1). */
export function openRequests(ctx: Ctx): { req: string; task: string; setting: string; at: number }[] {
  return Object.values(load())
    .filter((r) => !isMultiplayer() || r.owner === ctx.person)
    .map((r) => ({ req: r.id, task: r.task, setting: r.setting, at: r.at }));
}
