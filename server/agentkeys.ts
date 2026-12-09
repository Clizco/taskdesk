// Agent keys (docs/outside-agents.md): an outside agent (Claude Code or Codex on the person's laptop, an agent that
// provisions their server) acts for the person through the API with exactly the rights a Taskdesk session's agent has:
// a free setting applies, an approve-level one waits on a card the person answers, a never-level one is refused.
//
// A key is `tdak_<id>_<secret>`: 9 random bytes for the id, 32 for the secret, both base64url. Only the SHA-256 of the
// secret is stored (<data>/agent-keys.json, 0600), with its name, its person (null: single-user), when it was made and
// last used. A request with `Authorization: Bearer tdak_…` on the web listener (also over tailscale serve and the
// Taskdesk network) acts as that person's AGENT (`keyAuth`): the same Ctx as the `api` tool, `via` = the key's own task.
// The key decides, whatever the caller: a person's process that sends a key is an agent (docs/local-callers.md).
//
// Each key has one task, "Outside agent: <name>", made on first use: `quiet` (it shows in the lists only while it has an
// open card) and `outside` (no session ever runs in it; runner.ts `send` keeps a message to it for the outside agent,
// `GET /api/agent/messages`). Its approval cards and activity rows land there, where the person sees them.
//
// Only the person makes a key (routes/agents.ts refuses agents: a key would let an agent hand itself more reach).
// Failed attempts are limited per source (`limited`). A key never goes into a log, an event or an answer after it was
// made: `mintKey` returns it once.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { type Ctx, LOCAL_CTX } from './ctx.ts';
import { getPerson, isMultiplayer } from './people.ts';
import { personHome } from './authz.ts';
import { type Task, DATA_DIR, createTask, getTask, updateTask } from './store.ts';

export type AgentKey = {
  id: string;
  name: string;
  /** Whose agent it is (a person of people.json); null on a single-user install. */
  person: string | null;
  /** SHA-256 of the secret part, hex. */
  hash: string;
  createdAt: number;
  lastUsedAt?: number;
  /** The key's task (made on first use). */
  task?: string;
  /** Who made it: the person in the app or the kit, or the server's taskdesk.json at install (configapply.ts). */
  by?: 'person' | 'config';
};
/** What a list shows: never the hash. */
export type AgentKeyRow = { id: string; name: string; createdAt: number; lastUsedAt: number | null; task: string | null; by: 'person' | 'config' };

export const KEY_PREFIX = 'tdak_';
const KEY_RE = /^tdak_([A-Za-z0-9_-]{12})_([A-Za-z0-9_-]{43})$/;
export const NAME_MAX = 60;
const MAX_KEYS = 50;

const file = () => path.join(DATA_DIR, 'agent-keys.json');
let cache: AgentKey[] | null = null;
function load(): AgentKey[] {
  if (cache) return cache;
  try {
    const raw = JSON.parse(fs.readFileSync(file(), 'utf8')) as { keys?: AgentKey[] };
    cache = Array.isArray(raw.keys) ? raw.keys.filter((k) => k && typeof k.id === 'string' && typeof k.hash === 'string') : [];
  } catch {
    cache = [];
  }
  return cache;
}
function save() {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  const tmp = `${file()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ keys: load() }, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file());
  fs.chmodSync(file(), 0o600);
}
/** Test hook: read the file again. */
export function reloadKeysForTest() {
  cache = null;
}

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const owner = (person: string | null) => (isMultiplayer() ? person : null);

/** A clean key name: one line, 1–60 characters. */
export function keyName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return name && name.length <= NAME_MAX ? name : null;
}

/** Makes a key for `person` (null: single-user). The returned `key` is the only time it exists outside the caller. */
export function mintKey(person: string | null, rawName: unknown, by: 'person' | 'config' = 'person'): { key: string; row: AgentKeyRow } {
  const name = keyName(rawName);
  if (!name) throw new Error(`Give the key a name of 1 to ${NAME_MAX} characters, e.g. "Laptop Claude Code".`);
  const who = owner(person);
  if (load().filter((k) => k.person === who).length >= MAX_KEYS) throw new Error(`At most ${MAX_KEYS} keys: revoke one first.`);
  const id = crypto.randomBytes(9).toString('base64url');
  const secret = crypto.randomBytes(32).toString('base64url');
  const k: AgentKey = { id, name, person: who, hash: sha(secret), createdAt: Date.now(), by };
  load().push(k);
  save();
  return { key: `${KEY_PREFIX}${id}_${secret}`, row: rowOf(k) };
}

const rowOf = (k: AgentKey): AgentKeyRow => ({ id: k.id, name: k.name, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt ?? null, task: k.task ?? null, by: k.by ?? 'person' });

/** The person's keys, newest first. */
export function listKeys(person: string | null): AgentKeyRow[] {
  const who = owner(person);
  return load()
    .filter((k) => k.person === who)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(rowOf);
}

/** Revokes one of the person's keys: it stops working at once. Its task stays (with its history). */
export function revokeKey(person: string | null, id: string): boolean {
  const who = owner(person);
  const all = load();
  const i = all.findIndex((k) => k.id === id && k.person === who);
  if (i < 0) return false;
  const [k] = all.splice(i, 1);
  save();
  const t = k.task ? getTask(k.task) : undefined;
  if (t?.outside) updateTask(t.id, { title: `${t.title.replace(/ \(revoked\)$/, '')} (revoked)` });
  return true;
}

/** The key a raw `tdak_…` string names, or null (unknown, revoked, malformed). Constant-time on the secret. */
export function verifyKey(raw: string): AgentKey | null {
  const m = KEY_RE.exec(raw.trim());
  if (!m) return null;
  const k = load().find((x) => x.id === m[1]);
  const want = Buffer.from(k?.hash ?? sha('no such key'), 'hex');
  const got = Buffer.from(sha(m[2]), 'hex');
  const same = crypto.timingSafeEqual(want, got);
  if (!k || !same) return null;
  // A key of a person who left the server does not work.
  if (isMultiplayer() && (!k.person || !getPerson(k.person))) return null;
  if (!isMultiplayer() && k.person) return null;
  return k;
}

/** The bearer key of a request: `Authorization: Bearer tdak_…` (exactly one header), else null. */
export function bearerOf(req: Pick<http.IncomingMessage, 'rawHeaders'>): string | null {
  const values: string[] = [];
  for (let i = 0; i + 1 < req.rawHeaders.length; i += 2) if (req.rawHeaders[i].toLowerCase() === 'authorization') values.push(req.rawHeaders[i + 1]);
  if (values.length !== 1) return values.length ? 'invalid' : null;
  const m = /^Bearer\s+(\S+)\s*$/i.exec(values[0]);
  if (!m) return null;
  return m[1].startsWith(KEY_PREFIX) ? m[1] : null;
}

// Failed attempts per source: at most FAIL_MAX in FAIL_WINDOW, then every key attempt from there waits the window out.
const FAIL_MAX = 10;
const FAIL_WINDOW = 10 * 60_000;
const failures = new Map<string, { n: number; since: number }>();
/** Where a request came from: the TCP peer, or behind tailscale serve the last X-Forwarded-For entry. */
export function sourceOf(req: Pick<http.IncomingMessage, 'headers' | 'socket'>): string {
  const xff = req.headers['x-forwarded-for'];
  const list = (Array.isArray(xff) ? xff.join(',') : (xff ?? '')).split(',').map((x) => x.trim()).filter(Boolean);
  const remote = req.socket?.remoteAddress;
  return (remote ? remote : list[list.length - 1]) || 'unknown';
}
export function limited(source: string, now = Date.now()): boolean {
  const f = failures.get(source);
  if (!f) return false;
  if (now - f.since > FAIL_WINDOW) {
    failures.delete(source);
    return false;
  }
  return f.n >= FAIL_MAX;
}
export function noteFailure(source: string, now = Date.now()) {
  const f = failures.get(source);
  if (!f || now - f.since > FAIL_WINDOW) failures.set(source, { n: 1, since: now });
  else f.n++;
  if (failures.size > 10_000) failures.clear();
}
export function clearFailuresForTest() {
  failures.clear();
}

/** The key's task: made on first use, made again when it was deleted. */
export function keyTask(k: AgentKey): Task {
  const have = k.task ? getTask(k.task) : undefined;
  if (have) return have;
  const p = k.person ? getPerson(k.person) : undefined;
  const t = createTask({
    prompt: `Requests of the outside agent "${k.name}" (an agent key, Settings › Agent access). Its approval cards and what it changed show here.`,
    title: `Outside agent: ${k.name}`,
    cwd: p ? personHome(p) : os.homedir(),
    model: 'opus',
    quiet: true,
    ...(k.person ? { owner: k.person, createdBy: { kind: 'person' as const, person: k.person } } : {}),
  });
  const done = updateTask(t.id, { status: 'input', pending: null, outside: { key: k.id, name: k.name } }) ?? t;
  k.task = t.id;
  save();
  return done;
}

/** The context a key's requests run in: the key's person's agent, of the key's task (as the `api` tool's). */
export function keyCtx(k: AgentKey): Ctx {
  const t = keyTask(k);
  const base: Ctx = isMultiplayer() && k.person ? { person: k.person, actor: { kind: 'agent', taskId: t.id, person: k.person } } : LOCAL_CTX;
  return { ...base, via: t.id };
}

/** Marks a key used (at most once a minute on disk). */
function touch(k: AgentKey, now = Date.now()) {
  if (k.lastUsedAt && now - k.lastUsedAt < 60_000) return;
  k.lastUsedAt = now;
  try {
    save();
  } catch {
    /* a read-only moment: the next use tries again */
  }
}

/**
 * A request's agent key: null when it sends none (the usual rules apply), else its Ctx or why it is refused (401 a wrong
 * or revoked key, 429 too many wrong ones from this source). Never logs the key.
 */
export function keyAuth(req: Pick<http.IncomingMessage, 'rawHeaders' | 'headers' | 'socket'>): null | { ctx: Ctx; key: AgentKey } | { status: number; error: string } {
  const raw = bearerOf(req);
  if (raw === null) return null;
  const source = sourceOf(req);
  if (limited(source)) return { status: 429, error: 'Too many wrong agent keys from here: wait 10 minutes.' };
  const k = raw === 'invalid' ? null : verifyKey(raw);
  if (!k) {
    noteFailure(source);
    return { status: 401, error: 'This agent key does not work (wrong or revoked). Make a new one in Settings › Agent access.' };
  }
  touch(k);
  return { ctx: keyCtx(k), key: k };
}

/** The key a Ctx acts with (its task is a key's task), or null. */
export function keyOfCtx(ctx: Ctx): AgentKey | null {
  const t = ctx.via ? getTask(ctx.via) : undefined;
  return t?.outside ? (load().find((k) => k.id === t.outside!.key) ?? null) : null;
}
