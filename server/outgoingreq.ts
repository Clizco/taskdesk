// Approve outgoing messages: the requests. With the person's setting on (Settings › Behavior, `outgoingApproval`, off by
// default), an agent's tool call that sends a message to other people (outgoing.ts) waits until the person approves
// that exact message with Face ID in the phone app (`/api/vault/outgoing/<id>/approve`, only on the phone's listener,
// mobile.ts). Recipients that are all on the person's exception list (`outgoingAllow`) need no approval. One approval
// lets exactly that call (same tool, same input: `callHash`) through once. A request (task, channel, recipients and
// the text; no secret) stays open until the person decides, also across a restart (outgoing-requests.json, 0600), or
// until its task is archived, deleted or handed over (taskapprovals.ts).
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DATA_DIR } from './store.ts';
import { callHash, exemptCall, outgoingOf, type Outgoing } from './outgoing.ts';

export type OutState = 'pending' | 'approved' | 'used' | 'denied' | 'expired';
export type OutRequest = Outgoing & {
  id: string;
  person: string;
  taskId: string;
  taskTitle: string;
  hash: string;
  state: OutState;
  createdAt: number;
  decidedAt?: number;
  endedBy?: 'task' | 'replaced';
};

/** At most this many open requests per task: a new one closes the oldest. */
export const MAX_OPEN_PER_TASK = 10;
/** How long a held tool call waits for the decision before the agent is told to wait (below the MCP client's timeout). */
export const WAIT_MS = 45_000;

const FILE = path.join(DATA_DIR, 'outgoing-requests.json');
let requests: Map<string, OutRequest> | null = null;
function all(): Map<string, OutRequest> {
  if (requests) return requests;
  requests = new Map();
  try {
    const list = JSON.parse(fs.readFileSync(FILE, 'utf8')) as OutRequest[];
    for (const r of Array.isArray(list) ? list : []) if (r && typeof r.id === 'string' && r.id.startsWith('out_')) requests.set(r.id, r);
  } catch {
    // No file yet.
  }
  return requests;
}
function save() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE + '.tmp', JSON.stringify([...all().values()], null, 1), { mode: 0o600 });
    fs.renameSync(FILE + '.tmp', FILE);
  } catch (e) {
    console.log(`[outgoing] save: ${(e as Error).message}`);
  }
}

const waiters = new Map<string, Set<() => void>>();
/** Requests whose decision a held call saw itself (the agent then needs no extra message). */
const seen = new Set<string>();
type Listener = (r: OutRequest, change: 'requested' | 'decided' | 'used') => void;
const listeners = new Set<Listener>();
export const onOutgoingChange = (fn: Listener) => void listeners.add(fn);
const tell = (r: OutRequest, change: Parameters<Listener>[1]) => {
  for (const fn of listeners) {
    try {
      fn(r, change);
    } catch (e) {
      console.log(`[outgoing] listener: ${(e as Error).message}`);
    }
  }
};
const wake = (id: string) => {
  // A held call waits for this one: it sees the decision itself, so the agent needs no extra message.
  if (waiters.get(id)?.size) seen.add(id);
  for (const fn of waiters.get(id) ?? []) fn();
  waiters.delete(id);
};

function finish(r: OutRequest, state: OutState, now = Date.now(), by?: OutRequest['endedBy']) {
  r.state = state;
  if (by) r.endedBy = by;
  r.decidedAt ??= now;
  save();
  wake(r.id);
  tell(r, state === 'used' ? 'used' : 'decided');
}

/** Keeps the last 20 ended requests per person (the phone's "Earlier"), none older than a day. Open and approved ones stay. */
export function sweepOutgoing(now = Date.now()) {
  const requests = all();
  const ended = [...requests.values()].filter((r) => r.state !== 'pending' && r.state !== 'approved').sort((a, b) => b.createdAt - a.createdAt);
  const per = new Map<string, number>();
  let dropped = false;
  for (const r of ended) {
    const n = (per.get(r.person) ?? 0) + 1;
    per.set(r.person, n);
    if (n > 20 || now - (r.decidedAt ?? r.createdAt) > 24 * 3600_000) dropped = requests.delete(r.id) || dropped;
  }
  if (dropped) save();
}

/** A new request, or the task's open one for the same call (an agent that tries again does not ask twice). */
export function requestOutgoing(input: { person: string; taskId: string; taskTitle: string; out: Outgoing; hash: string }, now = Date.now()): { req: OutRequest; joined: boolean } {
  sweepOutgoing(now);
  const requests = all();
  const open = [...requests.values()].find((r) => r.taskId === input.taskId && r.hash === input.hash && r.state === 'pending');
  if (open) return { req: open, joined: true };
  const openOfTask = [...requests.values()].filter((r) => r.taskId === input.taskId && r.state === 'pending').sort((a, b) => a.createdAt - b.createdAt);
  for (const r of openOfTask.slice(0, Math.max(0, openOfTask.length - MAX_OPEN_PER_TASK + 1))) finish(r, 'expired', now, 'replaced');
  const r: OutRequest = { ...input.out, id: `out_${randomBytes(6).toString('hex')}`, person: input.person, taskId: input.taskId, taskTitle: input.taskTitle.slice(0, 120), hash: input.hash, state: 'pending', createdAt: now };
  requests.set(r.id, r);
  save();
  tell(r, 'requested');
  return { req: r, joined: false };
}

export const getOutgoing = (id: string) => all().get(id);
export const openOutgoingTaskIds = () => [...new Set([...all().values()].filter((r) => r.state === 'pending' || r.state === 'approved').map((r) => r.taskId))];

/** The task is archived, deleted or handed over: its open requests close, an approval not used yet ends. */
export function endTaskOutgoing(taskId: string): number {
  const open = [...all().values()].filter((r) => r.taskId === taskId && (r.state === 'pending' || r.state === 'approved'));
  for (const r of open) finish(r, 'expired', Date.now(), 'task');
  return open.length;
}

/** Phone listener only (mobile.ts): the person approved this message with Face ID. */
export function approveOutgoing(person: string, id: string, now = Date.now()): OutRequest {
  const r = all().get(id);
  if (!r || r.person !== person) throw new Error('No such request.');
  if (r.state !== 'pending') throw new Error(`This request is ${r.state} already.`);
  r.state = 'approved';
  r.decidedAt = now;
  save();
  wake(r.id);
  tell(r, 'decided');
  return r;
}

export function denyOutgoing(person: string, id: string, now = Date.now()): OutRequest {
  const r = all().get(id);
  if (!r || r.person !== person) throw new Error('No such request.');
  if (r.state === 'pending' || r.state === 'approved') finish(r, 'denied', now);
  return r;
}

/** Takes the task's approval for exactly this call: afterwards it is spent. */
function takeApproved(taskId: string, hash: string): OutRequest | null {
  const r = [...all().values()].find((x) => x.taskId === taskId && x.hash === hash && x.state === 'approved');
  if (!r) return null;
  finish(r, 'used');
  return r;
}

/** Waits until the request is decided, `ms` passed or `signal` aborts (the turn was stopped): then `aborted`, and
 *  nothing is taken. */
export function waitForOutgoing(id: string, ms: number, signal?: AbortSignal): Promise<{ req: OutRequest | undefined; aborted: boolean }> {
  const r = all().get(id);
  if (!r || r.state !== 'pending') return Promise.resolve({ req: r, aborted: false });
  if (signal?.aborted) return Promise.resolve({ req: r, aborted: true });
  return new Promise((resolve) => {
    let aborted = false;
    const done = () => {
      clearTimeout(t);
      waiters.get(id)?.delete(done);
      if (!waiters.get(id)?.size) waiters.delete(id);
      signal?.removeEventListener('abort', stop);
      resolve({ req: all().get(id), aborted });
    };
    const stop = () => {
      aborted = true;
      done();
    };
    const t = setTimeout(done, ms);
    t.unref?.();
    if (!waiters.has(id)) waiters.set(id, new Set());
    waiters.get(id)!.add(done);
    signal?.addEventListener('abort', stop, { once: true });
  });
}

// ---- The person's Send in the Inbox (routes/inbox.ts): that exact text needs no second approval ----

/** How long the Inbox's Send stands for the agent's call. */
export const SEND_MS = 30 * 60_000;
const presends = new Map<string, { text: string; until: number }>();
const norm = (t: string) => t.replace(/\s+/g, ' ').trim();
/** The person pressed Send on a draft the task's agent sends: its next outgoing call with exactly this text (spaces
 *  aside) goes without asking, once. */
export function presendOutgoing(taskId: string, text: string, now = Date.now()) {
  const t = norm(text);
  if (t) presends.set(taskId, { text: t, until: now + SEND_MS });
}
function takePresend(taskId: string, text: string, now = Date.now()): boolean {
  const p = presends.get(taskId);
  if (!p || p.until < now) return false;
  if (norm(text) !== p.text) return false;
  presends.delete(taskId);
  return true;
}

/** Did a held call see this decision itself (then the agent already knows)? */
export const outgoingSeen = (id: string) => seen.has(id);

export type Gate = { allow: true } | { allow: false; reason: string };

/**
 * The check before a tool call. `on`/`allow`: the person's setting and exception list. Not a message, or all
 * recipients on the list: it goes. An approval of exactly this call: it goes, once. Else the request (new or the open
 * one) waits up to `waitMs`; approved → it goes, denied → refused, still open → refused with "wait".
 */
export async function gateOutgoing(o: { person: string; taskId: string; taskTitle: string; name: string; on: boolean; allow: string[]; tool: string; input: unknown; waitMs?: number; signal?: AbortSignal }): Promise<Gate> {
  if (!o.on) return { allow: true };
  const out = outgoingOf(o.tool, o.input);
  if (!out || exemptCall(o.tool, o.input, o.allow)) return { allow: true };
  if (takePresend(o.taskId, out.text)) return { allow: true };
  const hash = callHash(o.tool, o.input);
  if (takeApproved(o.taskId, hash)) return { allow: true };
  const { req } = requestOutgoing({ person: o.person, taskId: o.taskId, taskTitle: o.taskTitle, out, hash });
  const { req: after, aborted } = await waitForOutgoing(req.id, o.waitMs ?? WAIT_MS, o.signal);
  if (aborted) return { allow: false, reason: 'The turn was stopped while the message waited for approval.' };
  if (after?.state === 'approved' || after?.state === 'used') {
    // Two identical calls waited on the one request: only one sends.
    if (takeApproved(o.taskId, hash)) return { allow: true };
    return { allow: false, reason: 'This message was sent already.' };
  }
  if (after?.state === 'denied') {
    return { allow: false, reason: `${o.name} denied this message (${out.channel}) in the phone app. Do not send it, also not another way; tell ${o.name} in one line and go on without it.` };
  }
  return { allow: false, reason: `Held: ${o.name} approves outgoing messages in the phone app with Face ID first (Settings › Behavior › Approve outgoing messages). The request is open on the phone (${out.channel}, to ${out.recipients.join(', ') || 'unknown recipients'}). Do not try another way to send it. End your turn with one short line; Taskdesk messages you when ${o.name} decides, then make the same call again with exactly the same input.` };
}

/** What the phone shows: open requests first, then the last ended ones. */
export function outgoingView(person: string, now = Date.now()) {
  sweepOutgoing(now);
  return [...all().values()]
    .filter((r) => r.person === person)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 20)
    .map((r) => ({ id: r.id, taskId: r.taskId, taskTitle: r.taskTitle, channel: r.channel, tool: r.tool, recipients: r.recipients, subject: r.subject ?? null, text: r.text, state: r.state, createdAt: r.createdAt, decidedAt: r.decidedAt ?? null }));
}

export function _resetOutgoing() {
  all().clear();
  save();
  waiters.clear();
  seen.clear();
  presends.clear();
}
