// Runs Claude Code sessions for tasks and lets the orchestrator drive them on.
import { offerReport } from './bugreport.ts';
import { openModel } from './openmodels.ts';
import { activity, type By as ActBy } from './activity.ts';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { can, unsupported, type Engine } from './engines.ts';
import { execFileSync } from 'node:child_process';
import { query, tool, createSdkMcpServer, forkSession, getSessionMessages, type McpServerConfig, type Options, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { loadRows, observeUsage } from './usagelog.ts';
import { botNote, budgetLine, familyOf, spentOf, weekStart } from './bots.ts';
import { agentAppend, freshRunNote, orchestratorSystem, privateNote, whatsappNote } from './prompts.ts';
import { combinePicks, earlyCheckDue, earlyPrompt, earlySystem, judgeModel, parseEarly, parsePickIn, pickText, routeCalls, routeModeOf, routePrompt, routeSystemFor, runModelOf, sessionOptions, upgradeReason, upText } from './modelroute.ts';
import { logRoute } from './routelog.ts';
import { afterRun, gateDecision, isFailedEnd, isQuietEnd, jobConnectors, limitServers, quietNote, runGate, statePath, workflowEnd } from './schedgate.ts';
import { uploadPaths } from './uploadpaths.ts';
import { type AskEv, answerNote, closedNote, asksSomething, keptOpenNote, leftNote, sideQuestion, stateBefore } from './asks.ts';
import { asPerson, currentPerson, getSettings, userName } from './settings.ts';
import { getPerson, isMultiplayer, type Person } from './people.ts';
import { claudeSpawnerFor, runAs, stopRunAs, unitForTask } from './runas.ts';
import { ownerName, taskdeskTools } from './tools.ts';
import { toolCallsOf } from './toolcalls.ts';
import { PER_SESSION, personAllServers, personNamedServers, personSessionMcp, pickServers, sessionServers, type McpPick } from './mcp.ts';
import { proxyServer } from './mcpproxy.ts';
import { computerPlatform, macAuto, macAwayFor, macCanSpawn, macConnected, macStatus, onMacReady } from './macchannel.ts';
import { browserExpected, browserFor, browserReady, macOnline, profileFor, sensitiveAfterTurn, setCallingTask } from './browser.ts';
import { MCP_TOKEN_HEADER, mcpTokenFor, personHome } from './authz.ts';
import { afterTurnHandover } from './handover.ts';
import { taskVaults } from './vaultmcp.ts';
import { accountProblemHit, accountReadyFor, accountWorked, claudeConfigured, claudeLogin, loginFor, placeClaudeToken, sharedLogin, placeGhToken, serverAccountReady, serverLimitHit, serverTokenRejected } from './accounts.ts';
import { AUTH_ERROR, accountProblem, autoSwitchOn } from './serveraccounts.ts';
import { caps, hubName, isServer } from './mode.ts';
import { boxFor, incognitoAvailable, INCOGNITO_CONTINUE, INCOGNITO_HOME, INCOGNITO_ONLY_HERE, INCOGNITO_UPLOADS } from './incognito.ts';
import { privateMacServers, privateMode, privateServers, privateSettings } from './private.ts';
import { CHAT_WINDOW, cleanEnv, compactEnv, taskCompactEnv } from './env.ts';
import { chatContext, newDaySession } from './chatlog.ts';
import { chatNotesDir, chatNotesShown } from './whatsapp.ts';
import { kitHome, kitText } from './kit.ts';
import { CALLER, dropEngineServers, registerEngineServers, setTaskdeskHandler, type SdkServer } from './enginemcp.ts';
import { limitIsAccountWide, noteRateLimit } from './accounts.ts';
import { MAC, type Place, type PlaceSecrets, fetchFiles, getPlace, isMacPlace, isRemote, prepareFolder, remoteCwd, remoteHome, remoteSpawner, syncMemory, syncMirror } from './places.ts';
import { MAC_PLACE, macCwd, macSpawner, prepareMacFolder } from './macplace.ts';
import { Codex, type ThreadEvent, type ThreadOptions } from '@openai/codex-sdk';
import { spawn, type ChildProcess } from 'node:child_process';
import { Acp, Updates, agyBin, allowPermission, bridgeServer } from './antigravity.ts';
import { type Provider, KINDS, providerStatus, claudeEnv, claudeSettings, codexBin, codexCli, elsewhereProblem, engineOf, getProvider, listProviders, ownerSession, portableSession, readKey, readKeyFor } from './providers.ts';
import { LimitBook, firstLive, flatRate, quotaText, rankFallbacks, resetsIn } from './fallback.ts';
import { looksReady } from './modelready.ts';
import {
  type ChatEvent,
  type SessionRef,
  type Task,
  type UserBy,
  type WorkflowJob,
  type Subagent,
  addEvent,
  broadcast,
  DATA_DIR,
  getEvents,
  getTask,
  isPersonMessage,
  listTasks,
  patchEvent,
  syncAsking,
  updateTask,
} from './store.ts';
import { joinVoice, voiceForAgent, voiceGate, voiceMeta } from './voice.ts';
import { approvedNote, checkApprovals, POLL_MS, type ApprovalDeps } from './approval.ts';

const CLAUDE_BIN = process.env.TASKDESK_CLAUDE ?? findClaude();
export const claudeBin = () => CLAUDE_BIN;
const MAX_AUTO_TURNS = 8;
/** How long the orchestrator may think about one stop; after that the person decides (a hung judge never leaves a task in Working). */
const JUDGE_TIMEOUT_MS = Number(process.env.TASKDESK_JUDGE_TIMEOUT_MS) || 3 * 60_000;
/** The orchestrators thinking right now, per task: a stop ends them. */
const judging = new Map<string, AbortController>();
/** When the person last pressed Stop on a task: an orchestrator decision from before it is dropped. */
const stoppedAt = new Map<string, number>();
/** Who stopped a task (activity.ts), for its "Stopped" row. */
const stoppedBy = new Map<string, ActBy>();

function findClaude(): string {
  const dirs = isServer() ? [path.join(os.homedir(), '.local/bin'), '/usr/local/bin', '/usr/bin'] : [path.join(os.homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  for (const p of dirs.map((d) => path.join(d, 'claude'))) {
    if (fs.existsSync(p)) return p;
  }
  return 'claude';
}

type Mode = 'wait' | 'continue';
type TurnOutcome = {
  ask: Extract<ChatEvent, { kind: 'ask' }> | null;
  done: Extract<ChatEvent, { kind: 'done' }> | null;
  lastText: string;
  error: string | null;
  aborted: boolean;
  /** The account hit its usage limit: the text Claude Code showed, and when it resets (ms), if known. */
  limit: { text: string; resetsAt: number | null; /** a limit of one model or extra usage only: the account itself is not limited */ partial?: boolean } | null;
};

const LIMIT_TEXT = /you['’]ve hit your .*limit|usage limit reached/i;
/** Errors of other providers that mean "no more credits or quota": the task waits like at a usage limit. */
const LIMIT_ERROR = /\b402\b|insufficient (credits|balance|quota)|quota exceeded|rate.?limit|too many requests|\b429\b|credit balance/i;
/** A short-lived "no credits" error: OpenRouter holds credits for requests still running ("Retry after in-flight requests
 * settle"). The task stays on its provider and tries again by itself instead of waiting for the person. */
export const TRANSIENT_LIMIT = /in-flight requests|retry after in-flight/i;
const TRANSIENT_RETRIES = 6;
/** Tries per task after a transient limit; cleared after a turn that worked. */
const transientTries = new Map<string, number>();
/** Providers other than Claude that hit their quota, per person: a limited task skips them (fallback.ts). */
const providerLimits = new LimitBook();
/** When a provider's runtime limit ends for this person (ms), or null when it is not limited. */
export const providerLimitedUntil = (person: string | null | undefined, provider: string): number | null => providerLimits.until(person ?? null, provider);

/**
 * A task hit its quota: the next best provider that is ready for its owner and can run where the task runs (Claude
 * first). `flatOnly` (Claude itself is out): only providers not paid per use (fallback.ts `flatRate`). Null when none
 * fits; the task then waits as before.
 */
/** Can a new turn of this person run on Claude now? Server: a usable account. Mac: a login whose limit is not hit. */
function claudeReadyFor(person: string | null): boolean {
  if (isServer()) return isMultiplayer() ? !!person && accountReadyFor(person) : serverAccountReady();
  return claudeConfigured(person) && !providerLimits.limited(person, 'claude');
}

async function limitFallback(task: Task, flatOnly = false): Promise<Provider | null> {
  if (task.incognito) return null;
  const person = task.owner ?? null;
  const place = placeOf(task);
  const away = isRemote(place) || isMacPlace(place);
  const ready = (p: Provider) => {
    if (away && elsewhereProblem(p, place.name, '')) return false;
    if (isMultiplayer() && !can(engineOf(p), 'sharedServer')) return false;
    // Single-user Codex bills an API key from the service's env too (codexClient passes OPENAI_API_KEY through); on a
    // shared server it never does (only the owner's own key or their ChatGPT plan).
    if (flatOnly && !flatRate(p, !!readKeyFor(p.key, person) || (p.kind === 'codex' && !isMultiplayer() && !!process.env.OPENAI_API_KEY))) return false;
    // A local model server without a model set would only fail: never picked by itself.
    if ((p.kind === 'ollama' || p.kind === 'lmstudio') && !p.models[0]) return false;
    if (p.kind === 'claude') return claudeReadyFor(person);
    return looksReady(p, person);
  };
  const ids = rankFallbacks(task.provider || 'claude', listProviders().map((p) => ({ id: p.id, kind: p.kind, ready: ready(p) })), (id) => providerLimits.limited(person, id));
  // Only a provider that really works now: signed in (Codex, Antigravity), its server running (local models).
  const id = await firstLive(ids, async (id) => {
    const p = getProvider(id);
    return p.kind === 'claude' || (await providerStatus(p, person)).ready;
  });
  return id ? getProvider(id) : null;
}
/** The Claude Code process ended without a reason we know (a bare "exited with code 1": a crash, an OOM kill, a cut
 *  connection). The task tries again by itself a few times before it waits for the person. Errors that name a cause
 *  (stderr, a bad model, a full disk) are not retried: the same turn would fail the same way. */
export const CRASH_RETRIES = Number(process.env.TASKDESK_CRASH_RETRIES ?? 2);
export function crashRetryDelay(error: string | undefined, tries: number, max = CRASH_RETRIES): number | null {
  if (!error || tries > max) return null;
  if (!/^Claude Code process (exited with code \d+|terminated by signal \w+)\.?$/.test(error.trim())) return null;
  return 30 * tries;
}
const crashTries = new Map<string, number>();

/**
 * A task on the person's Mac whose session ended because the Mac was not connected (a restart of the server or of
 * the Mac's Taskdesk, sleep, a network drop) waits a short grace (MAC_GRACE_MS) for the Mac: back in time, it goes
 * on there by itself. Still away after it, the task moves to the server (`macFailover`: the same move as ⌘K → Run
 * this task on…, so the next turn starts a new session there with a handover of the chat) and goes on there.
 * A turn that starts while the Mac has been away longer than the grace (a new message, a reminder, a workflow run)
 * moves first and runs on the server at once. Where a move is not possible (`failOverAllowed`) the task waits for
 * the Mac as before: in Working for MAC_WAIT_MS, then under Needs you, still going on when the Mac comes.
 * Never a bare error that waits for the person to nudge it.
 */
export const MAC_WAIT_MS = 15 * 60_000;
/** How long a task waits for its Mac to come back before it moves to the server (TASKDESK_MAC_GRACE_MS overrides). */
export const macGraceMs = () => Number(process.env.TASKDESK_MAC_GRACE_MS || 90_000);
export function macWentAway(error: string | null | undefined, connected: boolean): boolean {
  if (!error) return false;
  if (/The Mac is not connected|Could not reach the Mac|The Mac went offline/i.test(error)) return true;
  return !connected && /^Claude Code process (exited with code \d+|terminated by signal \w+)\.?$/.test(error.trim());
}
/**
 * May a task on the person's Mac move to the server by itself when the Mac is gone? Only on a Taskdesk server (the
 * Mac place exists only there; a Mac's own Taskdesk, also its private sessions, never moves anything to a server),
 * never an incognito task, and not when the server turned it off (TASKDESK_MAC_FAILOVER=0).
 */
export function failOverAllowed(t: Pick<Task, 'place' | 'incognito'>, server = isServer(), env: NodeJS.ProcessEnv = process.env): boolean {
  return server && t.place === MAC_PLACE && !t.incognito && env.TASKDESK_MAC_FAILOVER !== '0';
}
/** Milliseconds until a task whose Mac has been away `awayMs` moves to the server (0: now). */
export const macFailoverIn = (awayMs: number, grace = macGraceMs()) => Math.max(0, grace - awayMs);

/** Failures while the Mac counts as connected: three in a row are a real error, not a short drop. */
const macTries = new Map<string, number>();
const macResuming = new Set<string>();
const failoverTimers = new Map<string, NodeJS.Timeout>();

/**
 * Moves a task from the person's Mac to the server, like the person's own move (routes/tasks.ts, action "place"):
 * the place changes, the activity says so, and the next turn hands the chat over to a new session there (runTurn).
 * Returns the task as it is now.
 */
function moveToServer(taskId: string): Task | undefined {
  const t = getTask(taskId);
  if (!t) return t;
  macTries.delete(taskId);
  const timer = failoverTimers.get(taskId);
  if (timer) clearTimeout(timer);
  failoverTimers.delete(taskId);
  updateTask(taskId, { place: undefined, macWait: null });
  const name = getPlace('mac').name;
  activity(taskId, 'place', `Moved to ${name}: your computer went offline`);
  addEvent(taskId, { kind: 'status', text: `Your computer went offline and did not come back within ${Math.round(macGraceMs() / 1000)} s, so this task moved to ${name} and goes on there. Files that were not committed and pushed there are not here. Move it back with ⌘K → Run this task on….` });
  return getTask(taskId);
}

/** The grace is over: a task that still waits for its Mac moves to the server and goes on there. */
export function macFailover(taskId: string) {
  failoverTimers.delete(taskId);
  const t = getTask(taskId);
  if (!t?.macWait || running.has(taskId) || macResuming.has(taskId) || !failOverAllowed(t)) return;
  // Moved, archived, or the person went on meanwhile (an answer, a stop): nothing to do.
  if (t.status === 'archived' || !(t.status === 'working' || (t.status === 'input' && t.pending === 'error'))) {
    updateTask(taskId, { macWait: null });
    return;
  }
  const person = t.owner ?? null;
  if (macConnected(person)) return; // back: onMacReady resumes it there
  const left = macFailoverIn(macAwayFor(person));
  if (left > 0) return armFailover(taskId, left); // after a service restart the Mac gets the full grace too
  moveToServer(taskId);
  macResuming.add(taskId);
  void send(taskId, `Your computer went offline, so this task moved to ${hubName()}. Files that were not committed and pushed there are not here. Check where you stopped and continue.`, 'continue', 'system').finally(() => macResuming.delete(taskId));
}

function armFailover(taskId: string, ms: number) {
  const old = failoverTimers.get(taskId);
  if (old) clearTimeout(old);
  const timer = setTimeout(() => macFailover(taskId), ms);
  timer.unref();
  failoverTimers.set(taskId, timer);
}

function waitForMac(taskId: string, person: string | null): boolean {
  const task = getTask(taskId);
  if (!task) return false;
  const connected = macConnected(person);
  const tries = (macTries.get(taskId) ?? 0) + (connected ? 1 : 0);
  if (tries > 3) {
    macTries.delete(taskId);
    updateTask(taskId, { macWait: null });
    return false;
  }
  macTries.set(taskId, tries);
  const failover = failOverAllowed(task);
  if (!task.macWait)
    addEvent(taskId, {
      kind: 'status',
      text: failover
        ? `The Mac is not connected right now (a restart, sleep or a network drop). This task goes on there as soon as it connects again, or on ${hubName()} if it is not back within ${Math.round(macGraceMs() / 1000)} s.`
        : 'The Mac is not connected right now (a restart, sleep or a network drop). This task goes on by itself as soon as it connects again.',
    });
  updateTask(taskId, { status: 'working', pending: null, macWait: task.macWait ?? Date.now() });
  if (connected) setTimeout(() => resumeAfterMac(taskId), 5000 * tries).unref();
  else if (failover) armFailover(taskId, macFailoverIn(macAwayFor(person)));
  armMacWait(taskId);
  return true;
}

/** After MAC_WAIT_MS in Working the task waits under Needs you (it still goes on when the Mac connects). */
function armMacWait(taskId: string) {
  const since = getTask(taskId)?.macWait;
  if (!since) return;
  setTimeout(() => {
    const t = getTask(taskId);
    if (!t?.macWait || running.has(taskId) || t.status !== 'working' || t.place !== MAC_PLACE) return;
    addEvent(taskId, { kind: 'status', text: 'Your computer is still not connected. This task goes on by itself when it connects, or move it: ⌘K → Run this task on….' });
    updateTask(taskId, { status: 'input', pending: 'error' });
  }, Math.max(0, since + MAC_WAIT_MS - Date.now())).unref();
}

function resumeAfterMac(taskId: string) {
  const t = getTask(taskId);
  if (!t?.macWait || running.has(taskId) || macResuming.has(taskId)) return;
  // Moved elsewhere, archived, or the person went on meanwhile (an answer, a stop): nothing to resume.
  if (t.status === 'archived' || t.place !== MAC_PLACE || !(t.status === 'working' || (t.status === 'input' && t.pending === 'error'))) {
    updateTask(taskId, { macWait: null });
    return;
  }
  const timer = failoverTimers.get(taskId);
  if (timer) clearTimeout(timer);
  failoverTimers.delete(taskId);
  macResuming.add(taskId);
  void send(taskId, 'Your Mac was not connected for a moment (a restart, sleep or a network drop), so the session there stopped. Check where you stopped and continue.', 'continue', 'system').finally(() => macResuming.delete(taskId));
}

onMacReady((person) => {
  for (const t of listTasks()) if (t.macWait && (t.owner ?? null) === person) setTimeout(() => resumeAfterMac(t.id), 3000).unref();
});

/** A message for the session and the chat events (user messages) it carries. */
type Pushed = { text: string; evIds: string[] };

/** Messages for a running session. The person's replies go in while the agent works; the CLI acknowledges each one it reads. */
class Inbox implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = [];
  private waiter: ((r: IteratorResult<SDKUserMessage>) => void) | null = null;
  closed = false;
  /** Pushed but not yet acknowledged by the CLI, by uuid. */
  readonly unread = new Map<string, Pushed>();
  /** Pushed after the inbox closed: they start the next turn. */
  readonly late: Pushed[] = [];
  /** `taskId`: the chat events of a message learn its uuid (rewind, cancel). */
  private taskId?: string;
  constructor(taskId?: string) {
    this.taskId = taskId;
  }

  /** `queued`: the message goes into a running turn (it shows "Queued" until the CLI reads it); a turn's first message does not. */
  push(text: string, evIds: string[] = [], queued = true): string | null {
    if (this.closed) {
      this.late.push({ text, evIds });
      if (this.taskId) for (const id of evIds) patchEvent(this.taskId, id, { queued: true });
      return null;
    }
    const uuid = randomUUID();
    this.unread.set(uuid, { text, evIds });
    if (this.taskId) for (const id of evIds) patchEvent(this.taskId, id, { uuid, queued });
    const msg = { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, uuid } as unknown as SDKUserMessage;
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w({ value: msg, done: false });
    } else this.items.push(msg);
    return uuid;
  }
  /** The CLI read the message: its events learn where they sit in the session. */
  ack(uuid: string, ref: { parentUuid: string | null | undefined; sessionId: string | null }) {
    const p = this.unread.get(uuid);
    this.unread.delete(uuid);
    if (p && this.taskId) for (const id of p.evIds) patchEvent(this.taskId, id, { queued: false, parentUuid: ref.parentUuid, ...(ref.sessionId ? { sessionId: ref.sessionId } : {}) });
  }
  /** Takes back a message the CLI has not been given yet. */
  unpush(uuid: string): boolean {
    const i = this.items.findIndex((m) => (m as { uuid?: string }).uuid === uuid);
    if (i < 0) return false;
    this.items.splice(i, 1);
    this.unread.delete(uuid);
    return true;
  }
  /** The messages no session will read (a stop, an error): they lose their "Queued" mark. */
  settle() {
    if (!this.taskId) return;
    for (const p of [...this.unread.values(), ...this.late]) for (const id of p.evIds) patchEvent(this.taskId, id, { queued: false });
  }
  close() {
    this.closed = true;
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w({ value: undefined, done: true });
    }
  }
  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: () => {
        const item = this.items.shift();
        if (item) return Promise.resolve({ value: item, done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((r) => {
          this.waiter = r;
        });
      },
    };
  }
}

type Run = {
  abort: AbortController;
  inbox: Inbox;
  outcome: TurnOutcome;
  mode: Mode;
  /** Background subagents still running: the session stays open for them (closing it would end them). */
  live: Set<string>;
  /** The last turn ended (a result came) and no new one started yet. */
  idle: boolean;
  idleTimer?: NodeJS.Timeout;
  /** Server mode: the Claude account this session runs on (its usage limits count for that account). */
  account?: string | null;
  /** Multiplayer: the systemd unit the session runs in (stop goes through the run-as wrapper). */
  unit?: string;
  /** The task's state before the person's message that started this turn: a turn that only answered questions
   *  goes back to it. */
  before?: { status: Task['status']; pending: Task['pending'] };
  /** The person's message that started this turn asked something (or was an Explain click). */
  asked?: boolean;
  /** The chat events of the person's message that started this turn: marked `asks` when the turn only answered it. */
  askedIds?: string[];
  /** A scheduled run: the task's state before it (a quiet run keeps a reply or done card that still waits). */
  prior?: { status: Task['status']; pending: Task['pending'] };
  /** Question cards the person's composer messages of this turn marked answered: open again when they only asked questions. */
  reopen: string[];
  /** The Claude Code session (cancel a queued message). */
  q?: ReturnType<typeof query>;
  /** The last conversation entry seen in the session: the parent of the next message the CLI reads. */
  lastUuid: string | null | undefined;
  /** Tool calls of the main thread that started and have no result yet (drain waits until none is open). */
  tools: Set<string>;
  /** The service stops (drain): the session was ended at a safe point and goes on after the restart (no afterTurn). */
  parked?: boolean;
  /** "Send now" interrupted the turn: its end is not an error, the queued messages start the next turn at once. */
  sendNow?: boolean;
  /** The turn runs in a fresh scheduled run's own session (Task.freshRun), not the task's. */
  fresh?: boolean;
  /** The fresh run goes on later by itself (a retry, a limit): its session stays the task's fresh run. */
  keepFresh?: boolean;
  /** The session compacted (Claude Code): the boundary it wrote. `manual`: the person asked for it (/compact, ⇧C), so
   *  the turn is only that command and the orchestrator stays out; `auto`: Claude Code compacted at the window.
   *  `row`: the chat row (the sizes); `summary` is patched into it when Claude Code sends the summary. */
  compact?: { before: number; after?: number; manual: boolean; summary?: string; row: string };
};
const running = new Map<string, Run>();
/** Tasks whose current turn is a scheduled workflow run (no orchestrator at the end). */
const scheduledRuns = new Set<string>();
/** The job of a scheduled run in progress (per task): its end counts toward the job's failures (FAIL_PAUSE). */
const runJobs = new Map<string, string>();
/** The model of a task's next scheduled run (WorkflowJob.model), for a run in the task's own session. */
const runModels = new Map<string, string>();
/** Tasks whose gate runs right now (a slow gate never starts twice). */
const gating = new Set<string>();

/** Session ids of a turn: a fresh run's go to its FreshRun, everything else to the task. */
/** The WhatsApp chat task (whatsapp.ts), not incognito. */
const isChat = (task: Task) => task.channel === 'whatsapp' && !task.incognito;
/** When the compaction of a task starts: its own window, the chat's smaller one (CHAT_WINDOW), else the default. */
const windowOf = (task: Task) => task.contextWindow ?? (isChat(task) ? CHAT_WINDOW : null);
/** The home folder of a task's owner (its agents' ~/.claude). */
const homeOf = (task: Task) => {
  const p = task.owner ? getPerson(task.owner) : null;
  return p ? kitHome(p) : os.homedir();
};
/** The time of the person's last message before this one (not the events of this message). */
function lastPersonAt(taskId: string, skip: string[]): number | null {
  const evs = getEvents(taskId);
  for (let i = evs.length - 1; i >= 0; i--) {
    const e = evs[i];
    if (e.kind === 'user' && e.by === 'person' && !skip.includes(e.id)) return e.at;
  }
  return null;
}
/** The WhatsApp chat: after a compaction its open threads and recent chat come back into context (chatlog.ts). */
function chatHooks(task: Task, fresh: boolean): Options['hooks'] | undefined {
  if (!isChat(task) || fresh) return undefined;
  return {
    SessionStart: [
      {
        matcher: 'compact',
        hooks: [
          async () => ({
            hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: chatContext(task.owner ?? null, chatNotesDir(task.owner ?? null, homeOf(task)), ownerName(task), 'compact') },
          }),
        ],
      },
    ],
  };
}

function saveSession(taskId: string, patch: { sessionId?: string; lastUuid?: string | null }) {
  if (!running.get(taskId)?.fresh) return updateTask(taskId, patch);
  const fr = getTask(taskId)?.freshRun;
  if (fr) updateTask(taskId, { freshRun: { ...fr, ...patch } });
}

/** The protected connectors (vault.ts) of the task's person, and for a Bot of its manager and team, for a session on
 *  this server: through Taskdesk's own endpoint, which asks the account's person on their phone before any tool call
 *  (vaultmcp.ts); never a gateway directly. */
function vaultServers(task: Task): Record<string, McpServerConfig> {
  if (!isMultiplayer() || !task.owner) return {};
  const out: Record<string, McpServerConfig> = {};
  for (const c of taskVaults(task)) {
    out[c.name] = { type: 'http', url: `http://127.0.0.1:${PORT}/vaultmcp/${task.id}/${c.name}`, headers: { 'x-taskdesk': '1', [MCP_TOKEN_HEADER]: mcpTokenFor(task.id) } } as McpServerConfig;
  }
  return out;
}

/** The taskdesk tools as an in-process MCP server for a Claude Code session. */
function taskdeskServer(taskId: string, outcome: TurnOutcome) {
  return createSdkMcpServer({
    name: 'taskdesk',
    alwaysLoad: true,
    tools: taskdeskTools(taskId, () => outcome).map((d) => tool(d.name, d.description, d.shape, d.handler)),
  });
}

function summarizeInput(name: string, input: Record<string, unknown>): string {
  const pick = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '');
  const s =
    pick('description') || pick('command') || pick('file_path') || pick('pattern') || pick('url') || pick('query') || pick('prompt') || pick('skill');
  if (s) return s.split('\n')[0].slice(0, 160);
  // Browser tools: the tab id says nothing; show the rest, or nothing.
  const rest = Object.fromEntries(Object.entries(input).filter(([k]) => !['tabId', 'createIfEmpty'].includes(k)));
  if (!Object.keys(rest).length) return '';
  const json = JSON.stringify(rest);
  return json.length > 160 ? `${json.slice(0, 157)}…` : json;
}

const lineCount = (v: unknown) => (typeof v === 'string' && v.length ? v.split('\n').length : 0);

/** Lines added and removed, and the file, for edits: the chat shows "+12 −3" like Claude Code. */
function toolStats(name: string, input: Record<string, unknown>): { file?: string; added?: number; removed?: number } {
  const file = typeof input.file_path === 'string' ? input.file_path : typeof input.notebook_path === 'string' ? input.notebook_path : undefined;
  if (name === 'Write') return { file, added: lineCount(input.content), removed: 0 };
  if (name === 'Edit') return { file, added: lineCount(input.new_string), removed: lineCount(input.old_string) };
  if (name === 'MultiEdit' && Array.isArray(input.edits)) {
    let added = 0;
    let removed = 0;
    for (const e of input.edits as Record<string, unknown>[]) {
      added += lineCount(e.new_string);
      removed += lineCount(e.old_string);
    }
    return { file, added, removed };
  }
  return file ? { file } : {};
}

function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => (c && typeof c === 'object' && 'text' in c ? String((c as { text: unknown }).text) : c?.type === 'image' ? '[image]' : ''))
      .join('\n');
  }
  return '';
}

// TASKDESK_SESSION: claude-kit's awake hooks skip these sessions; Taskdesk's own keep awake (awake.ts, ⇧W) decides.
// CLAUDE_CODE_AUTO_COMPACT_WINDOW: sessions compact at this context size (compactWindow in env.ts), not near 1M tokens.
/** A Bot's session knows its autonomy level, so the kit's merge guard can hold a merge (below 2) or a deploy (below 3). */
const botLevelEnv = (t: { bot?: { level?: number } | null }): Record<string, string> => (t.bot ? { TASKDESK_BOT_LEVEL: String(t.bot.level ?? 1) } : {});
const sdkEnv = (extra: Record<string, string> = {}) => cleanEnv({ TASKDESK_SESSION: '1', ...compactEnv(), ...extra });

/** Environment of a Claude Code session on this provider: no Anthropic key or token from the service (the key comes through apiKeyHelper).
 * On Claude in server mode the session gets the server's Claude token (the Mac's CLI reads its Keychain instead). */
function providerEnv(p: Provider, model: string, login: Record<string, string> = p.kind === 'claude' ? claudeLogin().env : {}): Record<string, string> {
  const env = sdkEnv(p.kind === 'claude' ? login : claudeEnv(p, model));
  if (p.kind !== 'claude') for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']) delete env[k];
  return env;
}

/**
 * The settings and secrets of a Claude Code session on another provider that does not run as this service on this
 * machine: as the owner on a shared Taskdesk (ownerSession), or on another place (portableSession). Null: a session
 * here as the service, which reads the key through claudeSettings' helper. Claude itself: `{ secrets: {} }`.
 */
export function sessionOn(p: Provider, model: string, owner: Pick<Person, 'id'> | null, place: Place): ReturnType<typeof ownerSession> | null {
  if (isRemote(place) || isMacPlace(place)) return portableSession(p, model, owner?.id ?? null);
  return owner ? ownerSession(p, model, owner.id) : null;
}

/** A provider that is gone never falls back to Claude quietly. */
function providerOf(task: Task): Provider {
  const p = getProvider(task.provider);
  if (task.provider && p.id !== task.provider) throw new Error(`The provider "${task.provider}" of this task was removed. Pick another model: ⌘K → Change the model of this task.`);
  return p;
}

/** A place that is gone never falls back to this Mac quietly. */
function placeOf(task: Task): Place {
  // Private sessions run only on this Mac (private.ts).
  if (privateMode()) return MAC;
  const p = getPlace(task.place);
  if (task.place && task.place !== 'mac' && p.id !== task.place) throw new Error(`The place "${task.place}" of this task was removed. Pick another one: ⌘K → Run this task on….`);
  return p;
}

function placeNote(place: Place, localCwd: string, cwd: string, n: string) {
  if (isMacPlace(place))
    return `
## This place: ${n}'s Mac
This task runs on ${n}'s Mac ${place.name}, not on the server ${hubName()}: ${n} put it here. Taskdesk on the Mac started you there and streams this session to the server; the cards and tools stay the same. This overrides what the text above says about the server: here you have the Mac's screen apps, its Chrome (Claude in Chrome), Keychain, launchd, Xcode, local files and localhost, and ${n}'s own Claude setup on the Mac (instructions, skills, hooks, memory, MCP servers). Do Mac work directly with Bash; \`run_on_mac\` is not needed here.
Your folder ${cwd} is the Mac's copy of ${localCwd} on the server: a separate checkout, so share work through git (commit, push, PR). Paths you put into \`media\` are copied to the server for the card.
${n} may be using the Mac right now: do not quit apps, close windows, switch accounts or change system settings unless the task asks for it. The session ends when the Mac goes offline or to sleep; it can be resumed later.
`;
  if (isServer())
    return `
## This place
You run on ${place.name} (\`ssh ${place.ssh}\`), not on the server ${hubName()} where Taskdesk runs, to save its memory. Everything else is the same: the same Claude account, instructions, skills, hooks and memory, and the same connectors with the same logins (they run on ${hubName()}). \`gh\` and \`git push\` use the GitHub login of ${hubName()}.
Your folder ${cwd} is this machine's copy of ${localCwd} on ${hubName()}: a separate checkout, so share work through git (commit, push, PR). Paths you put into \`media\` are copied to ${hubName()} for the card. Check web work with headless Chromium here, or deploy a preview.
`;
  return `
## This place
You run on ${place.name} (\`ssh ${place.ssh}\`), not on ${userName()}'s Mac, to save the Mac's memory. Everything else is the same: the same Claude account, instructions, skills, hooks and memory, and the same connectors with the same logins (they run on the Mac, so chrome-devtools drives ${userName()}'s Chrome on the Mac; it cannot open localhost of this machine). \`gh\` and \`git push\` use ${userName()}'s GitHub login.
Your folder ${cwd} is this machine's copy of ${localCwd} on the Mac: a separate checkout, so share work through git (commit, push, PR), never by telling ${userName()} about a local file. Paths you put into \`media\` are copied to the Mac for the card. To check a web app you run here in ${userName()}'s Chrome, deploy a preview, or move this task to the Mac (\`use_place\` "mac", thisTask).
`;
}

/** Card media from another place: copied to this Mac so the app can play them. */
export async function placeMedia(taskId: string, media: string[]): Promise<string[]> {
  const t = getTask(taskId);
  // The place of the running session: the task may have moved during the turn.
  return t ? fetchFiles(getPlace(t.sessionPlace ?? t.place, t.owner ?? null), media, taskId, t.owner ?? null) : media;
}

/** A Bot's team by name, for its wake-up note (bots.ts botNote): owner, team, manager. Undefined without a team. */
function botNames(t: Task): { owner: string; team: string[]; manager: string } | undefined {
  const team = (t.bot?.team ?? []).filter((p) => p !== t.owner);
  if (!t.bot || !team.length) return undefined;
  const nm = (id: string) => getPerson(id)?.name ?? id;
  return { owner: ownerName(t), team: team.map(nm), manager: t.bot.manager && t.bot.manager !== t.owner ? nm(t.bot.manager) : ownerName(t) };
}

/** The name of a person (multiplayer), for the agent and the orchestrator. */
const personName = (id: string) => getPerson(id)?.name ?? id;

/**
 * Send a message to the task's agent. While it works, the message goes into the running session at once.
 * `opts.person`: who typed it (multiplayer; default the person in scope). A teammate's message tells the agent who wrote.
 * Everything the turn does runs in the scope of the task's owner (their settings, places, terminals).
 */
/** `opts.explain`: an "Explain this option" click (asks.ts explainText), the note only the agent reads: a question of
 *  the person that answers no card and leaves the task's state (and a running turn's mode) alone. */
/** `opts.voice`: a voice message (voice.ts) along with `text` (the typed part, may be empty). The chat shows it at once;
 *  the agent reads it when its transcript is ready. Every message waits for the voice messages sent before it. */
export async function send(taskId: string, text: string, mode: Mode, by: UserBy = 'person', askId?: string, opts: { person?: string | null; explain?: string; verbatim?: boolean; voice?: { id: string; seconds: number } } = {}) {
  await untilRewound(taskId);
  let task = getTask(taskId);
  if (!task) return;
  // Incognito (incognito.ts): the agent reads the person's own words and nothing else. What Taskdesk would say by
  // itself becomes one neutral line (`verbatim`: the text is the person's, sent again after a restart).
  if (task.incognito && by !== 'person' && !opts.verbatim) text = INCOGNITO_CONTINUE;
  if (task.incognito) opts = { ...opts, explain: undefined };
  const gate = voiceGate(taskId, opts.voice?.id);
  if (gate.before || gate.result) {
    // Shown now, read by the agent after the transcript (and the voice messages before it).
    const from = by === 'person' && isMultiplayer() ? (opts.person ?? currentPerson()) : null;
    const typed = text;
    const ev = addEvent(taskId, { kind: 'user', text, by, mode, ...(from ? { person: from } : {}), ...(opts.voice ? { voice: voiceMeta(opts.voice) } : {}), ...(opts.explain !== undefined ? { explain: true } : {}) });
    const was = { status: task.status, pending: task.pending };
    if (opts.voice && mode === 'continue' && !running.has(taskId) && task.status !== 'archived') updateTask(taskId, { status: 'working', pending: null });
    await gate.before;
    let forAgent = text;
    if (opts.voice && gate.result) {
      const r = await gate.result;
      text = joinVoice(typed, r.text);
      patchEvent(taskId, ev.id, { text, voice: voiceMeta(opts.voice, r) });
      forAgent = voiceForAgent(typed, r, opts.voice.id);
      // Nothing was said and nothing typed: nothing for the agent.
      if (!forAgent.trim()) {
        if (!running.has(taskId) && getTask(taskId)?.status === 'working' && !getTask(taskId)?.busy) updateTask(taskId, was);
        return;
      }
    }
    task = getTask(taskId);
    if (!task) return;
    return deliver(task, ev, text, forAgent, mode, by, askId, from, opts);
  }
  const from = by === 'person' && isMultiplayer() ? (opts.person ?? currentPerson()) : null;
  const ev = addEvent(taskId, { kind: 'user', text, by, mode, ...(from ? { person: from } : {}), ...(opts.explain !== undefined ? { explain: true } : {}) });
  return deliver(task, ev, text, text, mode, by, askId, from, opts);
}

/** After a restart: a voice message in the chat whose transcript the agent never got. */
async function resumeVoice(taskId: string, ev: Extract<ChatEvent, { kind: 'user' }>) {
  const v = ev.voice;
  if (!v) return;
  const gate = voiceGate(taskId, v.id);
  await gate.before;
  const r = await gate.result!;
  const text = joinVoice(ev.text, r.text);
  patchEvent(taskId, ev.id, { text, voice: voiceMeta(v, r) });
  const forAgent = voiceForAgent(ev.text, r, v.id);
  const task = getTask(taskId);
  if (!task || !forAgent.trim()) return;
  return deliver(task, ev, text, forAgent, ev.mode, ev.by, undefined, ev.person ?? null, {});
}

/** The second half of `send`: the event is in the chat; hand `agentText` to the running session or start a turn. */
async function deliver(task: Task, ev: ChatEvent, text: string, agentText: string, mode: Mode, by: UserBy, askId: string | undefined, from: string | null, opts: { explain?: string }) {
  const taskId = task.id;
  const incog = !!task.incognito;
  return asPerson(task.owner ?? null, async () => {
    const forAgent0 = incog ? agentText : from && task.owner && from !== task.owner ? `[${personName(from)} wrote this, not ${ownerName(task)}: ${personName(from)} works with ${ownerName(task)} on this Taskdesk.]\n${agentText}` : agentText;
    const forAgent = incog ? agentText : forAgent0 + (opts.explain ?? '');
    const who = from ? personName(from) : ownerName(task);
    // A session the service stop already ended (park) reads nothing more: the message waits for the restart.
    const run0 = running.get(taskId);
    const run = run0?.parked ? undefined : run0;
    if (run) {
      if (opts.explain !== undefined) {
        run.inbox.push(forAgent, [ev.id]);
        return;
      }
      run.mode = mode;
      let note = '';
      if (by !== 'orchestrator') {
        // The person answered (or the commands of a card all ran): that question is answered. A system message
        // (a scheduled run, a restart, a command result) answers no card: its run buttons and options stay.
        if (by === 'person' || askId) note = markAnswered(taskId, askId, who, by === 'person' ? text : null, ev.id);
        if (!openAsks(taskId).length) run.outcome.ask = null;
        run.outcome.done = null;
        updateTask(taskId, { ...(by === 'person' ? { autoTurns: 0 } : {}), lastMode: mode, ...(waitsWhileRun(taskId, by) ? {} : { status: mode === 'continue' ? 'working' : 'input', pending: mode === 'continue' ? null : 'reply' }) });
      }
      // Multiplayer: files attached to a reply are copied to the owner, as at the start of a turn.
      const owner = isMultiplayer() && task.owner ? getPerson(task.owner) : undefined;
      const text2 = owner ? await shareUploads(owner, task.cwd, taskId, forAgent, incog) : forAgent;
      run.inbox.push(incog ? text2 : text2 + note + (by === 'orchestrator' ? '' : stillOpen(taskId)), [ev.id]);
      return;
    }
    await runTurn(task, forAgent, mode, by, askId, false, who, [ev.id], opts.explain !== undefined);
  });
}

/** The agent's open questions. Merge and split cards are Taskdesk's (streams.ts): the agent never answers them. */
export const openAsks = (taskId: string) => getEvents(taskId).filter((e): e is AskEv => e.kind === 'ask' && !e.answered && !e.proposal);

/**
 * The person answered a question: the one they clicked, or else the newest (only one is open: a new card replaces
 * the older one; old data may still have more).
 * Returns a note for the agent: that the card is closed now, and what ran of its commands, or that it stays open (a
 * side question). `who`: the name of who answered; `text`: their message (null for a system message that answers a
 * card: its commands all ran); `msgId`: the person's message event.
 */
function markAnswered(taskId: string, askId: string | undefined, who: string, text: string | null, msgId?: string): string {
  const open = openAsks(taskId);
  const ev = askId ? open.find((e) => e.id === askId) : open[open.length - 1];
  if (!ev) return '';
  // A side question typed while a choice card is open ("What are the options again?") answers nothing, like an
  // Explain click: the card stays open and the agent only answers. The message is stamped `asks` at once, so the
  // clients never read it as the card's answer (web/dock.ts cardAnswers).
  if (text !== null && sideQuestion(ev, text)) {
    if (msgId) patchEvent(taskId, msgId, { asks: true });
    return keptOpenNote(ev, who);
  }
  patchEvent(taskId, ev.id, { answered: true });
  // A message sent with the card's id (an option, or the reply box while the card is open) is that card's answer; on a
  // card that wants text also when it asks something back. A message without the id answers the newest card for now:
  // an answer-only turn opens it again.
  if (!askId) running.get(taskId)?.reopen.push(ev.id);
  // The agent learns that the card is gone (else it keeps pointing to it): what ran of its commands, and that it is closed.
  return answerNote(getEvents(taskId), ev, who) + (text === null ? '' : closedNote(ev, text, who, !askId));
}

/** The person's own words of a message (without what Taskdesk added for the agent), for `closedNote`. */
const ownText = (taskId: string, evIds: string[], fallback: string): string => {
  const ev = evIds.length ? getEvents(taskId).find((e) => e.id === evIds[0]) : undefined;
  return ev && ev.kind === 'user' ? ev.text : fallback;
};

/**
 * The agent closes an open question card that no longer applies (the state changed, it was solved another way). The
 * card stays in the chat, faded, with the reason; an answer-only turn never reopens it.
 */
export function closeAsk(taskId: string, askId: string, reason: string) {
  const ev = closableAsks(taskId).find((e) => e.id === askId);
  if (!ev) return false;
  patchEvent(taskId, ev.id, { answered: true, closed: reason.trim().slice(0, 300) || 'No longer needed.', mac: {} });
  const run = running.get(taskId);
  if (run) run.reopen = run.reopen.filter((id) => id !== ev.id);
  return true;
}

/** The cards the agent may still close: the open ones, and those the person's message of this turn answered for now
 *  (an answer-only turn opens them again at its end). */
export function closableAsks(taskId: string): AskEv[] {
  const again = new Set(running.get(taskId)?.reopen ?? []);
  return getEvents(taskId).filter((e): e is AskEv => e.kind === 'ask' && (!e.proposal || e.proposal.kind === 'mac') && !(e as { closed?: string }).closed && (!e.answered || again.has(e.id)));
}

const STILL_OPEN = '[Taskdesk: still open';

/**
 * A scheduled run while a card of the agent waits: the task stays under Needs you with its card (the run works in the
 * background and never answers the card). Workflows go on while a card waits, so a watch does not go blind for hours.
 */
const waitsWhileRun = (taskId: string, by: UserBy): boolean => by === 'system' && scheduledRuns.has(taskId) && openAsks(taskId).length > 0;

/** A note for the agent about the questions the person has not answered yet, so it comes back to them. */
function stillOpen(taskId: string) {
  const open = openAsks(taskId);
  if (!open.length) return '';
  const events = getEvents(taskId);
  return `\n\n${STILL_OPEN} for ${ownerName(getTask(taskId))}, the card stays; come back to it, do not ask it again alone. A new ask_user card replaces it, so a new card must also ask what is still open here. When it no longer fits the current state (solved another way, outdated by a change, answered in this message), close it with close_question:\n${open.map((a) => `- ${a.question}${leftNote(events, a)}`).join('\n')}]`;
}

/** `redelivered`: messages the last session never read; they were already counted as answers and carry their note.
 *  `explain`: an "Explain this option" click: the person's question, but it answers no card. */
/** What the agent's text names of the owner's devices: their paired computer by its platform, only when one is paired
 *  (server mode), so a person without one never gets "Run on your Mac" cards. */
export const agentDevices = (task: Pick<Task, 'owner'>) => ({ computer: isServer() ? computerPlatform(task.owner ?? null) : null });

async function runTurn(task0: Task, text: string, mode: Mode, by: UserBy, askId?: string, redelivered = false, who = ownerName(task0), evIds: string[] = [], explain = false) {
  // The service stops: no new session (it would be ended at once). The message waits for the restart (recover).
  if (draining) {
    // An answer (an option click, a reply) still answers its card now: else the card stays open at the bottom of the
    // chat, under the person's message, and the task stays under Needs input after the restart.
    const answers = (by === 'person' || (by === 'system' && !!askId)) && !redelivered && !explain;
    const note = answers ? markAnswered(task0.id, askId, who, by === 'person' ? ownText(task0.id, evIds, text) : null, evIds[0]) : '';
    const t = getTask(task0.id);
    if (t)
      updateTask(t.id, {
        busy: true,
        queue: [...t.queue, { text: text + note, mode }],
        ...(answers && !openAsks(t.id).length ? { status: mode === 'continue' ? 'working' : 'input', pending: mode === 'continue' ? null : 'reply' } : {}),
      });
    for (const id of evIds) patchEvent(task0.id, id, { queued: false });
    return;
  }
  if (rewinding.has(task0.id)) {
    await untilRewound(task0.id);
    task0 = getTask(task0.id) ?? task0;
  }
  let task = task0;
  const run: Run = {
    abort: new AbortController(),
    inbox: new Inbox(task0.id),
    lastUuid: null,
    outcome: { ask: null, done: null, lastText: '', error: null, aborted: false, limit: null },
    mode,
    live: new Set(),
    tools: new Set(),
    idle: false,
    reopen: [],
    ...(by === 'person' && !redelivered ? { before: { status: task0.status, pending: task0.pending }, asked: explain || asksSomething(text), askedIds: evIds } : {}),
    ...(by === 'system' && scheduledRuns.has(task0.id) ? { prior: { status: task0.status, pending: task0.pending } } : {}),
  };
  running.set(task.id, run);
  // An explain click keeps the task where it is (its open question or done card stays live while the agent answers).
  updateTask(task.id, {
    busy: true,
    turnStartedAt: Date.now(),
    limitLogin: null,
    ...(explain || waitsWhileRun(task.id, by) ? {} : { status: mode === 'continue' ? 'working' : 'input', pending: mode === 'continue' ? null : 'reply', lastMode: mode }),
    ...(by === 'person' ? { autoTurns: 0 } : {}),
  });
  const fromPerson = by === 'person' && !redelivered;
  // Automatic model (modelroute.ts): the start pick before the first turn; "use opus" from the person moves up.
  if (task.route && getProvider(task.provider).kind === 'claude') {
    if (task.route.pick === 'pending') await routeStart(task.id);
    else if (fromPerson) {
      const why = upgradeReason(task.route, { personText: text });
      if (why) routeUp(task.id, why);
    }
    task = { ...task, model: getTask(task.id)?.model ?? task.model, route: getTask(task.id)?.route ?? null };
  }
  // An answer to a card a fresh scheduled run put up goes on in that run's session (it knows the card; the task's
  // own session may be long and cold). Read before markAnswered closes the card.
  const cards = getTask(task.id)?.freshCards ?? null;
  const target = cards && (by === 'person' || askId) ? (askId ? openAsks(task.id).find((a) => a.id === askId) : openAsks(task.id).at(-1)) : undefined;
  const resumeCard = !!cards && !!target?.freshSession && target.freshSession === cards.sessionId;
  // An answer: from the person, or the last command of a card (a system message with the card's id).
  const answers = (fromPerson || (by === 'system' && !!askId)) && !redelivered && !explain;
  const note = answers ? markAnswered(task.id, askId, who, by === 'person' ? ownText(task.id, evIds, text) : null, evIds[0]) : '';
  // Notes Taskdesk kept for this turn (a part split off while the agent was idle).
  const kept = getTask(task.id)?.notes ?? [];
  if (kept.length) updateTask(task.id, { notes: [] });
  // A system message (a scheduled run, a reminder) answers no card: the agent hears which card still waits.
  const open = answers || (by === 'system' && !text.includes(STILL_OPEN)) ? stillOpen(task.id) : '';
  // The person's Mac has been away longer than the grace: the turn runs on the server (the handover below).
  if (failOverAllowed(task) && !macConnected(task.owner ?? null) && macFailoverIn(macAwayFor(task.owner ?? null)) === 0) task = moveToServer(task.id) ?? task;
  let message = task.incognito ? text : text + note + open + kept.map((n) => `\n\n${n}`).join('');
  const provider = getProvider(task.provider);
  const removed = !!task.provider && provider.id !== task.provider;
  // Fresh scheduled runs (WorkflowJob.fresh): the run and its own follow-ups go on in the run's session. The person
  // (or an answer to a card) goes to the task's own session, which first hears what the fresh runs did.
  if (resumeCard && engineOf(provider) === 'claude') updateTask(task.id, { freshRun: cards, freshCards: null });
  const fr = getTask(task.id)?.freshRun ?? null;
  const fresh = !!fr && ((by !== 'person' && !askId) || resumeCard) && engineOf(provider) === 'claude';
  if (fr && !fresh) updateTask(task.id, { freshRun: null });
  const runModel = runModels.get(task.id);
  runModels.delete(task.id);
  if (fresh) {
    run.fresh = true;
    // The run's first message stays the same every run (prompt cache): cards still open and kept notes go to run_input.
    if (!fr.sessionId && (open || kept.length)) {
      message = text + note;
      const more = [open.trim(), ...kept].filter(Boolean).join('\n\n');
      updateTask(task.id, { freshRun: { ...fr, input: [fr.input, more].filter(Boolean).join('\n\n') } });
    }
    task = { ...task, sessionId: fr.sessionId, lastUuid: fr.lastUuid, resumeAt: null, ...(fr.model && provider.kind === 'claude' ? { model: fr.model } : {}) };
  } else {
    if (runModel && provider.kind === 'claude') task = { ...task, model: runModel };
    const since = getTask(task.id)?.freshSince;
    if (since && !task.incognito) {
      updateTask(task.id, { freshSince: null });
      const what = transcript(task.id, 8000, since);
      if (what) message = `[Taskdesk: since your last turn, scheduled runs of this workflow ran in their own short sessions. What they did (oldest first, long parts cut):\n${what}\n]\n\n${message}`;
    }
  }
  // A session belongs to one provider. On another one the agent starts a new session with the conversation so far.
  if (fresh) {
    // its own new session (or the one this run started)
  } else if (!removed && task.sessionId && (task.sessionProvider ?? 'claude') !== provider.id) {
    message = `[Taskdesk: this task moved to ${provider.name} (${task.model || 'default model'}). This is a new session; the conversation so far (oldest first, long parts cut):\n${transcript(task.id, 12000)}\n]\n\n${message}`;
    updateTask(task.id, { sessionId: null });
  } else if (task.sessionId && (task.sessionPlace ?? 'mac') !== (task.place ?? 'mac')) {
    // A session lives on the machine that ran it. On another place the agent starts a new session.
    const place = getPlace(task.place);
    message = `[Taskdesk: this task moved to ${place.name}. This is a new session there; files that were not committed and pushed on the other machine are not here. The conversation so far (oldest first, long parts cut):\n${transcript(task.id, 12000)}\n]\n\n${message}`;
    // Keep the old session id until the new session starts: a turn that fails before (clone, SSH) hands over again next time.
    task = { ...task, sessionId: null };
  } else if (isChat(task) && task.sessionId && !note && !openAsks(task.id).length && newDaySession(lastPersonAt(task.id, evIds))) {
    // The WhatsApp chat: the first message of a new chat day (after a quiet night) starts a new session. The chat log
    // (chatlog.ts) and the open threads carry over; a session that runs for days only gets slower and dearer.
    activity(task.id, 'provider', 'New chat day: new session (the chat log and open threads carry over)');
    task = { ...task, sessionId: null };
  } else if (task.ownerFrom) {
    // Handed over to another person (handover.ts): a session belongs to the old owner's user.
    const from = getPerson(task.ownerFrom.person)?.name ?? task.ownerFrom.person;
    const moved = task.ownerFrom.cwd !== task.cwd ? ` Your folder is now ${task.cwd} (it was ${task.ownerFrom.cwd}).` : '';
    message = `[Taskdesk: ${from} handed this task over to ${ownerName(task)}. It now runs as ${ownerName(task)}'s own user on this server, with ${ownerName(task)}'s accounts, connectors and logins; ${from}'s home folder, logins and approvals are no longer yours.${moved} Notes and state files in ${from}'s home stay there: if one is missing here, ask ${ownerName(task)} to copy it. Your cards, approvals and to-dos go to ${ownerName(task)}. This is a new session. The conversation so far (oldest first, long parts cut):\n${transcript(task.id, 12000)}\n]\n\n${message}`;
    task = { ...task, sessionId: null };
    updateTask(task.id, { ownerFrom: null });
  } else if (isMultiplayer() && task.sessionId && serviceSession(task.sessionId)) {
    // Sessions from before multiplayer belong to the service user; the owner's user starts a new one with a handover.
    message = `[Taskdesk: this task now runs as ${ownerName(task)}'s own user on this server. This is a new session; the files are where they were. The conversation so far (oldest first, long parts cut):\n${transcript(task.id, 12000)}\n]\n\n${message}`;
    task = { ...task, sessionId: null };
  }

  // A new session of the WhatsApp chat starts with its open threads and the last two days of the chat.
  if (isChat(task) && !fresh && !task.sessionId) message = `${chatContext(task.owner ?? null, chatNotesDir(task.owner ?? null, homeOf(task)), ownerName(task), 'new')}\n\n${message}`;

  try {
    providerOf(task);
    const place = placeOf(task);
    if (task.incognito) {
      if (!incognitoAvailable()) throw new Error('Incognito tasks need a shared Taskdesk server whose run-as wrapper has the incognito box.');
      if (isRemote(place) || isMacPlace(place) || provider.kind !== 'claude') throw new Error(INCOGNITO_ONLY_HERE);
    }
    if (isMultiplayer()) {
      // Multiplayer runs Claude Code as the owner's Linux user on this server, with the owner's Claude account.
      // Other places would go out over SSH as the service, other providers need the service's keys: not yet.
      if (isRemote(place)) throw new Error(`Other places are not available on a shared Taskdesk yet. Move this task to ${hubName()} (⌘K → Run this task on…).`);
      // Every engine runs as the owner: Claude Code providers through ownerSession, Codex through codexas.ts, agy in its mode.
      const no = unsupported(engineOf(provider), 'sharedServer', provider.name);
      if (no) throw new Error(no);
    }
    // Claude Code providers with an address on the internet run on other places too (portableSession).
    const elsewhere = isRemote(place) || isMacPlace(place) ? elsewhereProblem(provider, place.name, isServer() ? hubName() : 'This Mac') : null;
    if (elsewhere) throw new Error(elsewhere);
    const engine = engineOf(provider);
    // Engines that read new messages only between turns got this one whole: it is no longer queued.
    if (!can(engine, 'liveMessages')) for (const id of evIds) patchEvent(task.id, id, { queued: false });
    await ENGINE_TURNS[engine](task, run, provider, message, evIds);
  } catch (err) {
    if (run.abort.signal.aborted) run.outcome.aborted = true;
    else run.outcome.error = err instanceof Error ? err.message : String(err);
  } finally {
    // Also after a stop or an error (no result came): the next message's parent is the session's last entry.
    if (run.lastUuid && can(engineOf(provider), 'rewind') && (run.fresh ? getTask(task.id)?.freshRun?.sessionId : getTask(task.id)?.sessionId)) saveSession(task.id, { lastUuid: run.lastUuid });
    running.delete(task.id);
    clearTimeout(run.idleTimer);
    run.inbox.close();
    if (!run.parked) endSubagents(task.id);
  }
  // Ended by a service stop at a safe point: the task stays busy and goes on after the restart (recover).
  if (run.parked) return;
  await afterTurn(task.id, run);
}

// ---- Multiplayer: sessions run as the task's owner ----

/** The owner of a task in multiplayer. A task without one does not run (migrate.ts gives old tasks to the admin). */
function taskOwner(task: Pick<Task, 'id' | 'owner'>): Person {
  const p = task.owner ? getPerson(task.owner) : undefined;
  if (!p) throw new Error(task.owner ? `The owner "${task.owner}" of this task is not in people.json.` : 'This task has no owner, so Taskdesk does not know whose account it runs on.');
  return p;
}


/** The error of a turn that found no usable Claude account: the task waits like at a usage limit (afterTurn). */
const NO_ACCOUNT = 'has no Claude account Taskdesk can use (⇧A).';

/** The login of a turn as env (single-user: into the session's env as today) and the account id. */
async function turnLogin(owner: Person | null, task: Task): Promise<{ env: Record<string, string>; account: string | null }> {
  const r = await loginFor(owner?.id ?? null, task);
  if (!r && owner) throw new Error(`${owner.name} ${NO_ACCOUNT}`);
  return r ? { env: r.secrets, account: r.accountId || null } : { env: {}, account: null };
}

/** The exit of the last process per unit: the next session in a unit waits until the old one is gone. */
const unitExits = new Map<string, Promise<void>>();

/** spawnClaudeCodeProcess that runs Claude Code as the owner in a systemd unit (runas.ts). `unit`: default the task's. */
async function ownerSpawner(owner: Person, taskId: string, cwd: string, secrets: Record<string, string>, onStderr?: (d: string) => void, unit = unitForTask(taskId), box?: string) {
  const before = unitExits.get(unit);
  if (before) await Promise.race([before, new Promise((r) => setTimeout(r, 15_000).unref())]);
  const make = claudeSpawnerFor(owner, { cwd, unit, secrets, onStderr, box });
  const spawn: typeof make = (o) => {
    const child = make(o);
    const gone = new Promise<void>((r) => child.once('exit', () => r()));
    unitExits.set(unit, gone);
    void gone.then(() => unitExits.get(unit) === gone && unitExits.delete(unit));
    return child;
  };
  return { unit, spawn };
}

/** A session Claude Code saved as the service user (before multiplayer): the owner's user cannot resume it. */
function serviceSession(sessionId: string): boolean {
  const root = path.join(os.homedir(), '.claude', 'projects');
  try {
    return fs.readdirSync(root).some((d) => fs.existsSync(path.join(root, d, `${sessionId}.jsonl`)));
  } catch {
    return false;
  }
}

/**
 * Multiplayer: files dropped into a message live in the service's uploads folder, which the owner's user cannot
 * read. Copies each one the message names into the owner's ~/tmp/taskdesk-uploads (through the wrapper, as them)
 * and points the message there. A file that cannot be copied keeps its path (the agent then says it cannot read it).
 */
async function shareUploads(owner: Person, cwd: string, taskId: string, message: string, incognito = false): Promise<string> {
  const root = path.join(DATA_DIR, 'uploads') + path.sep;
  const isFile = (p: string) => { const real = path.resolve(p); return real.startsWith(root) && !!fs.statSync(real, { throwIfNoEntry: false })?.isFile(); };
  let out = message;
  for (const from of uploadPaths(message, root, isFile)) {
    const real = path.resolve(from);
    const name = `${path.basename(path.dirname(real))}-${path.basename(real)}`.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '_').slice(-200);
    // runAs throws on a bad person or folder: then the file keeps its path, as for a failed copy.
    const ok = await new Promise<boolean>((resolve) => {
      const unit = `td-up-${randomUUID().replace(/-/g, '').slice(0, 12)}`;
      // Incognito: into the task's box (the wrapper writes it as the box's user), under a name that says nothing.
      const child = incognito
        ? runAs(owner, 'incognito-put', [name], { cwd: INCOGNITO_HOME, unit, box: boxFor(taskId) })
        : runAs(owner, 'pty', ['-c', 'umask 077; mkdir -p "$HOME/tmp/taskdesk-uploads" && cat > "$HOME/tmp/taskdesk-uploads/$1"', 'taskdesk-upload', name], { cwd, unit });
      child.stdout?.resume();
      child.stderr?.resume();
      child.once('error', () => resolve(false));
      child.once('exit', (code) => resolve(code === 0));
      fs.createReadStream(real).on('error', () => child.stdin?.end()).pipe(child.stdin!);
    }).catch(() => false);
    if (ok) out = out.split(from).join(incognito ? `${INCOGNITO_UPLOADS}/${name}` : path.join(personHome(owner), 'tmp', 'taskdesk-uploads', name));
    else console.error(`[${taskId}] could not copy an upload to ${owner.linuxUser}`);
  }
  return out;
}


type TaskServers = { servers: Record<string, McpServerConfig | ReturnType<typeof proxyServer>>; mcp: McpPick; personMcp: Awaited<ReturnType<typeof personSessionMcp>> | null; only: string[] | null; priv: boolean };
/**
 * The connectors of a task's session, the same for every engine: the folder's (or the person's kit) connectors, the
 * server browser, the Mac's Taskdesk Chrome, Cua Driver on the person's Mac. Claude Code takes them as they are; Codex
 * and Antigravity get them through Taskdesk's /mcp/<task>/<server> endpoint (engineServers, enginemcp.ts).
 */
async function taskServers(task: Task, run: Run, owner: Person | null, remote: boolean, onMac: boolean): Promise<TaskServers> {
  const incog = !!task.incognito;
  // Multiplayer: the owner's connectors through their claude-kit gateway, never the service's own.
  const personMcp = owner && !onMac && !incog ? await personSessionMcp(owner, task.cwd) : null;
  const mcp: McpPick = incog ? { rule: null, servers: {} } : onMac ? { rule: null, servers: null } : personMcp ? personMcp.pick : pickServers(task.cwd);
  const servers: Record<string, McpServerConfig | ReturnType<typeof proxyServer>> = onMac || incog ? {} : personMcp ? { ...personMcp.servers } : sessionServers(task.cwd, mcp, remote, proxyServer);
  // Server mode: the server browser (`browser`) for every session here, and the Mac's Taskdesk Chrome (`browser_mac`)
  // while the person shares it. One chrome-devtools-mcp per browser serves all sessions (each keeps its own page).
  // Multiplayer: the owner's own browser profile; its proxy is keyed per person so two people never share one.
  if (isServer() && !remote && !onMac && !incog) {
    // Right after a restart the browser is not up yet: wait for it, so the session gets its browser tools.
    if (browserExpected()) await browserReady(owner?.id ?? null);
    const online = (await macOnline()).online;
    const browsers = browserFor(owner?.id ?? null, online);
    for (const [name, cfg] of Object.entries(browsers)) {
      // The server browser's own profiles (not browser_mac): the tabs this task's agent uses belong to this task.
      const profile = name === 'browser' ? profileFor(owner?.id ?? null) : name.startsWith('browser_') && name !== 'browser_mac' ? name.slice(8) : null;
      const tabs = profile ? { task: task.id, mark: (t: string | null, tool?: string) => setCallingTask(profile, t, tool) } : undefined;
      servers[name] = proxyServer(owner ? `${name}@${owner.id}` : name, cfg, os.homedir(), { tabs });
    }
    // Computer use on the person's Mac: its Cua Driver, started there through the Mac channel. For a paired Mac whose
    // person lets agents run on it without asking (it acts at once, without a card). Also while the Mac is away for
    // a moment (a session that starts right after a restart, before the Mac is back): its tool list comes from the
    // cache, and a call then says the Mac is not connected.
    const who = owner?.id ?? null;
    if ((macCanSpawn(who) || !!macStatus(who).paired) && macAuto(who).on) {
      servers.cua_mac = proxyServer(owner ? `cua_mac@${owner.id}` : 'cua_mac', { type: 'mac', person: who, command: 'cua-driver', args: ['mcp'] } as unknown as McpServerConfig, os.homedir());
    }
  }
  // A fresh scheduled run whose job names its connectors gets only those (plus Taskdesk's tools): a quiet run then
  // starts with a short tool list instead of every connector's (WorkflowJob.connectors).
  const only = run.fresh && !onMac && !incog ? (getTask(task.id)?.freshRun?.connectors ?? null) : null;
  if (only) {
    if (owner && personMcp && !personMcp.strict) Object.assign(servers, await personNamedServers(owner, only.filter((n) => n !== 'browser' && n !== 'cua_mac' && !n.startsWith('browser_'))));
    for (const name of Object.keys(servers)) if (!only.includes(name)) delete servers[name];
    mcp.servers = { ...(servers as Record<string, McpServerConfig>) };
  }
  // Private sessions (private.ts): no connector that goes to the server (the kit's gateway).
  const priv = !owner && !remote && !onMac && privateMode();
  if (priv) {
    const { kept, dropped } = privateServers(servers);
    for (const name of Object.keys(servers)) if (!(name in kept)) delete servers[name];
    if (mcp.servers) mcp.servers = privateServers(mcp.servers).kept;
    // The whole Mac: the connectors that drive it, also when the Claude setup here does not list them.
    const mac = privateMacServers(servers);
    Object.assign(servers, mac);
    if (mcp.servers) Object.assign(mcp.servers, mac);
    if (dropped.length && !task.sessionId) addEvent(task.id, { kind: 'status', text: `Private session: without the server's connectors (${dropped.join(', ')})` });
  }
  updateTask(task.id, { mcp: { rule: mcp.rule, limited: !!mcp.servers, servers: mcp.servers ? Object.keys(mcp.servers).map((name) => ({ name, status: 'pending' })) : [] } });
  return { servers, mcp, personMcp, only, priv };
}

/** Claude Code engine: the Claude account, or another Anthropic-compatible API (OpenRouter, Ollama, LM Studio, …). */
async function runClaude(task: Task, run: Run, provider: Provider, message: string, evIds: string[] = []) {
  const owner = isMultiplayer() ? taskOwner(task) : null;
  // Incognito (incognito.ts): the session runs in the task's box, with nothing of Taskdesk or the person.
  const incog = !!task.incognito;
  // Server mode: the account is picked once per session (the active one); a switch later does not move this session.
  // Multiplayer: an account of the owner (or one shared with them), recorded on the task.
  const login = provider.kind === 'claude' ? await turnLogin(owner, task) : { env: {}, account: null };
  run.account = login.account;
  if (owner) updateTask(task.id, { account: login.account });
  // Multiplayer: the token goes to the session as a secret (stdin of the run-as wrapper), never in its env.
  // TASKDESK_TASK: everything the session starts carries it, so Taskdesk can end what the task leaves behind (cleanup.ts).
  const env = { ...(owner ? sdkEnv() : providerEnv(provider, task.model, login.env)), ...taskCompactEnv(windowOf(task)), TASKDESK_TASK: task.id, ...botLevelEnv(task) };
  // Multiplayer on another provider: endpoint and models through the session's settings, the person's key as a secret.
  // On another place (an SSH machine, the person's Mac) the same, with a guard against that machine's own Claude login.
  const place = placeOf(task);
  const own = sessionOn(provider, task.model, owner, place);
  const settings = own ? own.settings : claudeSettings(provider);
  if (own) Object.assign(login.env, own.secrets);
  // A resumed session goes on from its last entry, or from the point the person rewound to.
  const resumeAt = task.sessionId && !run.fresh ? (getTask(task.id)?.resumeAt ?? null) : null;
  // undefined: a session from before Taskdesk tracked this (the parent of the next message is not known).
  run.lastUuid = task.sessionId ? (run.fresh ? (task.lastUuid ?? undefined) : (resumeAt ?? getTask(task.id)?.lastUuid ?? undefined)) : null;
  run.inbox.push(owner ? await shareUploads(owner, task.cwd, task.id, message, incog) : message, evIds, false);
  const toolEvents = new Map<string, string>();
  // Only the connectors the folder's rule allows; without a rule every connector Claude Code has here. Local ones
  // run once in this service for all sessions (mcpproxy.ts), not as a set of processes per session. On another place
  // every connector runs on this Mac (same logins, keys stay here; chrome-devtools is this Mac's Chrome). Claude in
  // Chrome comes from --chrome and stays in every session.
  const remote = isRemote(place);
  // The person's own Mac (macplace.ts): its own Claude setup and MCP servers, so none from here but the Taskdesk tools.
  const onMac = isMacPlace(place);
  const { servers, mcp, personMcp, only, priv } = await taskServers(task, run, owner, remote, onMac);
  const log = (text: string) => addEvent(task.id, { kind: 'status', text });
  let cwd = task.cwd;
  let secrets: PlaceSecrets = { claude: null, gh: null };
  if (remote) {
    // The same Claude setup, memory and logins as on this Mac.
    [cwd] = await Promise.all([prepareFolder(place, task.cwd, log), syncMirror(place, log)]);
    await syncMemory(place, task.cwd, cwd, 'up').catch(() => {});
    secrets = { claude: provider.kind === 'claude' ? (isServer() ? (login.env.CLAUDE_CODE_OAUTH_TOKEN ?? null) : await placeClaudeToken()) : null, gh: placeGhToken(), api: login.env.ANTHROPIC_API_KEY ?? null };
  }
  if (onMac) cwd = await prepareMacFolder(owner?.id ?? null, task.id, task.cwd, log);
  if (run.abort.signal.aborted) throw new Error('aborted');
  if (incog) cwd = INCOGNITO_HOME;
  const spawner = owner && !onMac ? await ownerSpawner(owner, task.id, incog ? INCOGNITO_HOME : task.cwd, login.env, (d) => /error/i.test(d) && console.error(`[${task.id}@${owner.id}] ${d.trim()}`), undefined, incog ? boxFor(task.id) : undefined) : null;
  if (spawner) run.unit = spawner.unit;
  if (run.abort.signal.aborted) throw new Error('aborted');
  const { advisorModel, ...sessionOpts } = sessionOptions(provider.kind, routeModeOf(getSettings().routeMode), task.model, !!task.route);
  const q = query({
    prompt: run.inbox,
    options: {
      cwd,
      model: task.model,
      resume: task.sessionId ?? undefined,
      ...(resumeAt ? { resumeSessionAt: resumeAt } : {}),
      // Checkpoints of the files the agent edits: rewind restores the code to any message (like Esc Esc in Claude Code).
      enableFileCheckpointing: true,
      pathToClaudeCodeExecutable: CLAUDE_BIN,
      permissionMode: 'bypassPermissions',
      allowDangerouslySkipPermissions: true,
      // Incognito: Claude Code's own prompt and nothing else (no CLAUDE.md, settings, memory, skills, hooks).
      settingSources: incog ? [] : ['user', 'project', 'local'],
      // Per mode (modelroute.ts): effort, Economy: Explore on Haiku and general-purpose on Sonnet, Sonnet fallback.
      ...(!incog ? sessionOpts : {}),
      systemPrompt: incog ? { type: 'preset', preset: 'claude_code' } : { type: 'preset', preset: 'claude_code', append: agentAppend(ownerName(task), agentDevices(task)) + (remote || onMac ? placeNote(place, task.cwd, cwd, ownerName(task)) : '') + (priv ? privateNote(ownerName(task)) : '') + (task.channel === 'whatsapp' ? whatsappNote(ownerName(task), chatNotesShown(task.owner ?? null, homeOf(task)), agentDevices(task)) : '') },
      mcpServers: incog ? {} : { ...servers, ...(remote || onMac ? {} : limitServers(vaultServers(task), only)), taskdesk: taskdeskServer(task.id, run.outcome) },
      // SDK 0.3.333 sends the servers in the initialize request, which needs Claude Code 2.1.326+. The person's Mac and
      // SSH places run their own Claude Code (a Mac had 2.1.278): there the old --mcp-config flag, which every version reads.
      ...(remote || onMac ? { mcpServersDelivery: 'argv' as const } : {}),
      // On the Mac its own MCP servers (~/.claude.json, the project's) come in too.
      strictMcpConfig: incog ? true : onMac ? false : only ? true : personMcp ? personMcp.strict : true,
      disallowedTools: ['AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup'],
      // Claude in Chrome needs the extension next to Claude Code; on another place chrome-devtools (from this Mac) drives the browser.
      // Server mode has no Chrome next to it: no --chrome (agents use headless Playwright there).
      extraArgs: !onMac && (remote || !caps.chromeLocal) ? { 'replay-user-messages': null } : { chrome: null, 'replay-user-messages': null },
      abortController: run.abort,
      ...(remote ? { spawnClaudeCodeProcess: remoteSpawner(place, cwd, secrets, (d) => /error/i.test(d) && console.error(`[${task.id}@${place.id}] ${d.trim()}`)) } : {}),
      ...(spawner ? { spawnClaudeCodeProcess: spawner.spawn } : {}),
      ...(onMac ? { spawnClaudeCodeProcess: macSpawner(owner?.id ?? null, task.id, cwd, provider.kind === 'claude' ? (login.env.CLAUDE_CODE_OAUTH_TOKEN ?? null) : null, login.env.ANTHROPIC_API_KEY ?? null) } : {}),
      includePartialMessages: true,
      agentProgressSummaries: true,
      ...(chatHooks(task, !!run.fresh) ? { hooks: chatHooks(task, !!run.fresh) } : {}),
      env,
      // Private sessions keep their memory in their own folder, which the kit's memory sync never copies.
      ...(!incog && (settings || priv || advisorModel) ? { settings: { ...(settings ?? {}), ...(priv ? privateSettings() : {}), ...(advisorModel ? { advisorModel } : {}) } } : {}),
      title: task.sessionId || incog ? undefined : `Taskdesk: ${task.title}${run.fresh ? ' (scheduled run)' : ''}`,
      stderr: (d) => {
        if (/error/i.test(d)) console.error(`[${task.id}] ${d.trim()}`);
      },
    },
  });
  run.q = q;
  try {
    await readSession(task, run, provider, q, mcp, place, toolEvents);
  } finally {
    if (remote) await syncMemory(place, task.cwd, cwd, 'down').catch(() => {});
  }
}

async function readSession(task: Task, run: Run, provider: Provider, q: ReturnType<typeof query>, mcp: McpPick, place: Place, toolEvents: Map<string, string>) {
  for await (const m of q as AsyncIterable<SDKMessage>) {
    observeUsage({ task: task.id, person: task.owner, kind: run.fresh || scheduledRuns.has(task.id) ? 'workflow' : 'task', account: run.account ?? null }, m);
    if (m.type === 'user' && 'isReplay' in m && m.isReplay && m.uuid) {
      run.inbox.ack(m.uuid, { parentUuid: run.lastUuid, sessionId: m.session_id || (run.fresh ? getTask(task.id)?.freshRun?.sessionId : getTask(task.id)?.sessionId) || null });
      run.lastUuid = m.uuid;
      // The rewind took effect: the message went in after the rewind point.
      if (!run.fresh && getTask(task.id)?.resumeAt) updateTask(task.id, { resumeAt: null, lastUuid: m.uuid });
    } else if ((m.type === 'assistant' || m.type === 'user') && !m.parent_tool_use_id && m.uuid) run.lastUuid = m.uuid;
    if (m.type === 'result') saveSession(task.id, { lastUuid: run.lastUuid });
    if (m.type === 'system' && m.subtype === 'init') {
      const note = (list: { name: string; status: string }[]) =>
        updateTask(task.id, { mcp: { rule: mcp.rule, limited: !!mcp.servers, servers: list.filter((x) => x.name !== 'taskdesk').map((x) => ({ name: x.name, status: x.status })) } });
      if (!run.fresh) updateTask(task.id, { sessionProvider: provider.id, sessionPlace: place.id });
      note(m.mcp_servers);
      // Servers connect in the background: read their state again once they had time.
      setTimeout(() => {
        if (running.get(task.id) === run) q.mcpServerStatus().then(note).catch(() => {});
      }, 20_000);
    }
    // Usage limits and cost are about the Claude account only (another place uses this Mac's account too).
    if (provider.kind !== 'claude' && (m.type === 'rate_limit_event' || m.type === 'result')) {
      if (m.type === 'result') handleMessage(task.id, { ...m, total_cost_usd: 0 } as SDKMessage, run, toolEvents);
    } else handleMessage(task.id, m, run, toolEvents, true, run.account ?? null);
    trackSubagents(task.id, m, run);
    trackTools(run.tools, m);
    // The service stops: end the session as soon as no tool call runs (its result is in the session).
    if (draining && !run.tools.size) {
      ends.push(park(task.id, run));
      break;
    }
    if (m.type === 'result') run.idle = true;
    else if (m.type === 'assistant' || m.type === 'stream_event') run.idle = false;
    // A turn ended. Close the session unless a message is still unread or a background subagent still works
    // (its result starts another turn).
    if (m.type === 'result') closeWhenSettled(run);
    // Sensitive sites (sensitive.ts): their sign-ins do not outlive the turn (sites with an open tab stay).
    if (m.type === 'result' && isServer() && !task.incognito) sensitiveAfterTurn(isMultiplayer() ? (task.owner ?? null) : null);
  }
}

const PORT = Number(process.env.TASKDESK_PORT ?? 5270);
const CODEX_NOTE = `
## In this session (OpenAI Codex)
The Taskdesk tools above are the tools of the MCP server \`taskdesk\` (ask_user, report_done, schedule, set_title, …). Call them as MCP tools. The task's connectors are MCP servers too, the same as in a Claude Code session: \`browser\` (the server browser) and the person's own connectors, when the task has them. Your tool list may show only some tools of a connector: the MCP server \`connectors\` calls any of them: \`call_tool\` with \`server\`, \`tool\` and \`arguments\` (without \`tool\` it lists the server's tools; their schemas are also in your MCP schema files). That includes server \`taskdesk\`: when ask_user or report_done is not in your tool list, call it there. Skills, subagents and TaskCreate may not exist here: skip what you do not have and say so in your summary.
`;

/** The gateway's headers of a person's connector (`claude-kit headers <name>`, run as them), kept for 10 minutes. */
const kitHeaders = new Map<string, { at: number; headers: Promise<Record<string, string>> }>();
function personHeaders(owner: Person, name: string): Promise<Record<string, string>> {
  const key = `${owner.id}:${name}`;
  const hit = kitHeaders.get(key);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.headers;
  const headers = kitText(owner, ['headers', name]).then((t) => JSON.parse(t) as Record<string, string>);
  headers.catch(() => kitHeaders.delete(key));
  kitHeaders.set(key, { at: Date.now(), headers });
  return headers;
}

/**
 * The same connectors as a Claude Code session of this task (taskServers, plus the protected ones), for an engine that
 * is not the Claude Agent SDK: each one becomes an SDK server here, served at /mcp/<task>/<name> (enginemcp.ts).
 * Returns their names. Incognito tasks get none.
 */
async function engineServers(task: Task, run: Run): Promise<string[]> {
  if (task.incognito) {
    dropEngineServers(task.id);
    return [];
  }
  const owner = isMultiplayer() ? taskOwner(task) : null;
  const { servers, personMcp, only } = await taskServers(task, run, owner, false, false);
  const raw: Record<string, unknown> = { ...servers };
  // Without a folder rule Claude Code reads the person's connectors from their ~/.claude.json; these engines get the
  // same list from the person's kit.
  if (owner && personMcp && !personMcp.strict && !only) for (const [n, c] of Object.entries(await personAllServers(owner).catch(() => ({})))) if (!(n in raw)) raw[n] = c;
  Object.assign(raw, limitServers(vaultServers(task), only));
  const out: Record<string, SdkServer> = {};
  for (const [name, cfg] of Object.entries(raw)) {
    const c = cfg as { type?: string; instance?: unknown; url?: string; headers?: Record<string, string>; headersHelper?: string };
    try {
      if (c.type === 'sdk' && c.instance) out[name] = c as SdkServer;
      else if (owner && c.headersHelper) {
        // The helper is the person's kit: run as them, never as the service.
        const { headersHelper: _, ...rest } = c;
        out[name] = proxyServer(`${name}@${owner.id}`, { ...rest, headers: { ...(c.headers ?? {}), ...(await personHeaders(owner, name)) } } as McpServerConfig, os.homedir()) as unknown as SdkServer;
      } else {
        // Claude Code starts these itself, one per session (PER_SESSION in mcp.ts: Cua Driver keeps state per client):
        // here one process per task instead of one shared by every task.
        const own = PER_SESSION.has(name) ? `#${task.id}` : '';
        out[name] = proxyServer(`${owner ? `${name}@${owner.id}` : name}${own}`, cfg as McpServerConfig, task.cwd) as unknown as SdkServer;
      }
    } catch (e) {
      console.error(`[${task.id}] connector ${name} for ${task.provider ?? 'engine'}: ${(e as Error).message}`);
    }
  }
  const names = registerEngineServers(task.id, out);
  // The caller for every tool of these connectors (enginemcp.ts), for engines that show only part of a server's tools.
  // First in the list: agy shows tools in a budget and a server late in the list may get none.
  if (!names.includes(CALLER)) names.unshift(CALLER);
  // Only Claude Code reports how its connectors started; here they are ready when registered.
  const shown = getTask(task.id)?.mcp;
  if (shown?.servers.length) updateTask(task.id, { mcp: { ...shown, servers: shown.servers.map((x) => ({ ...x, status: names.includes(x.name) ? 'connected' : 'failed' })) } });
  return names;
}

/** The URL of one of the task's connectors for engines that are not the Claude Agent SDK. */
const engineUrl = (taskId: string, name: string) => `http://127.0.0.1:${PORT}/mcp/${taskId}/${encodeURIComponent(name)}`;

/** The Codex SDK for a task. On a shared server the CLI runs as the task's owner (codexas.ts through the run-as
 *  wrapper, in the unit `unit`), with the owner's own key or ChatGPT sign-in; elsewhere as this user. */
function codexClient(task: Task, p: Provider, extra: Record<string, unknown> = {}, unit = unitForTask(task.id)) {
  const owner = isMultiplayer() ? taskOwner(task) : null;
  const key = readKeyFor(p.key, owner?.id ?? null);
  const env = Object.fromEntries(Object.entries(cleanEnv()).filter(([k]) => !/^ANTHROPIC_|^OPENROUTER_|^OPENAI_API_KEY$|^CODEX_API_KEY$/.test(k)));
  // Single-user: Codex may bill the service's own OPENAI_API_KEY (flatRate in limitFallback counts it); never another person's.
  if (!owner && !key && process.env.OPENAI_API_KEY) env.OPENAI_API_KEY = process.env.OPENAI_API_KEY;
  if (owner) {
    if (!codexCli()) throw new Error('Codex is not installed on this server (scripts/install-codex.sh).');
    // TASKDESK_MCP_TOKEN: the task's token for its connectors (env_http_headers), a secret of the unit, never argv.
    Object.assign(env, { TASKDESK_CODEX_USER: owner.linuxUser, TASKDESK_CODEX_UNIT: unit, TASKDESK_CODEX_CWD: task.cwd, TASKDESK_MCP_TOKEN: mcpTokenFor(task.id) });
  }
  return new Codex({
    codexPathOverride: owner ? CODEX_AS : (codexBin() ?? undefined),
    ...(key ? { apiKey: key } : {}),
    ...(p.baseUrl ? { baseUrl: p.baseUrl } : {}),
    env,
    config: extra as never,
  });
}

/** Codex without a ChatGPT sign-in or key: OpenAI answers 401 (its exec prints the raw transport errors). */
export const CODEX_SIGNED_OUT = /401 Unauthorized|Missing bearer or basic authentication|Not logged in/i;
export const codexSignedOut = (p: Provider, name: string) =>
  `${p.name} is not signed in for ${name}. Sign in with ChatGPT once (⇧A → ${p.name} → S, or Settings › Models), or add an OpenAI API key; then send the message again.`;

/** The launcher that runs the Codex CLI as the task's owner (shared server). */
const CODEX_AS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'codexas.ts');

/** Codex engine: one `codex exec` per turn, resumed by thread id. Messages that come while it works start the next turn. */

async function codexTurn(task: Task, run: Run, provider: Provider, message: string) {
  run.inbox.close();
  // The same connectors as a Claude Code session of this task, through Taskdesk's endpoint.
  const names = await engineServers(task, run);
  // The SDK hands its config to the CLI as `--config` arguments, which every local user can read (ps, the unit's
  // ExecStart). So nothing private goes there on a shared server: the task's token reaches Codex as an env variable
  // (env_http_headers; codexas.ts passes it to the unit as a secret on stdin), and the instructions go into the first
  // message of the thread (a resumed thread has them in its history).
  const shared = isMultiplayer();
  const auth = shared ? { env_http_headers: { [MCP_TOKEN_HEADER]: 'TASKDESK_MCP_TOKEN' } } : {};
  const headers = { 'x-taskdesk': '1' };
  const connectors = Object.fromEntries(names.map((n) => [n, { url: engineUrl(task.id, n), http_headers: headers, ...auth, tool_timeout_sec: 3600, startup_timeout_sec: 30, default_tools_approval_mode: 'approve' }]));
  run.unit = unitForTask(task.id);
  const instructions = agentAppend(ownerName(task), agentDevices(task)) + (task.channel === 'whatsapp' ? whatsappNote(ownerName(task), chatNotesShown(task.owner ?? null, homeOf(task)), agentDevices(task)) : '') + CODEX_NOTE;
  if (shared && !task.sessionId) message = `<developer_instructions>\n${instructions}\n</developer_instructions>\n\n${message}`;
  const codex = codexClient(task, provider, {
    ...(shared ? {} : { developer_instructions: instructions }),
    mcp_servers: {
      ...connectors,
      taskdesk: { url: `http://127.0.0.1:${PORT}/mcp/${task.id}`, http_headers: headers, ...auth, tool_timeout_sec: 3600, startup_timeout_sec: 20, default_tools_approval_mode: 'approve' },
    },
  });
  const opts: ThreadOptions = {
    model: task.model || undefined,
    workingDirectory: task.cwd,
    skipGitRepoCheck: true,
    sandboxMode: 'danger-full-access',
    approvalPolicy: 'never',
    networkAccessEnabled: true,
    webSearchMode: 'live',
  };
  const toolEvents = new Map<string, string>();
  for (let attempt = 0; ; attempt++) {
    const thread = task.sessionId ? codex.resumeThread(task.sessionId, opts) : codex.startThread(opts);
    let seen = false;
    try {
      const { events } = await thread.runStreamed(message, { signal: run.abort.signal });
      for await (const e of events) {
        seen = true;
        handleCodexEvent(task.id, provider, e, run.outcome, toolEvents);
      }
      return;
    } catch (e) {
      // The task's unit from the turn before is still stopping (a queued message starts the next turn at once):
      // stop it and start once more, as for Antigravity.
      if (CODEX_SIGNED_OUT.test((e as Error).message)) throw new Error(codexSignedOut(provider, ownerName(task)));
      if (seen || attempt > 0 || !(shared && UNIT_BUSY.test((e as Error).message))) throw e;
      await stopRunAs(run.unit).catch(() => {});
    }
  }
}

/** The end of a Codex or Antigravity turn: its connectors go, and sensitive sites lose their sign-ins as after a Claude
 *  Code turn (sensitive.ts; the server browser is one of its connectors now). */
function endEngineTurn(task: Task) {
  dropEngineServers(task.id);
  if (isServer() && !task.incognito) sensitiveAfterTurn(isMultiplayer() ? (task.owner ?? null) : null);
}

async function runCodex(task: Task, run: Run, provider: Provider, message: string) {
  try {
    await codexTurn(task, run, provider, message);
  } finally {
    endEngineTurn(task);
  }
}

async function runAntigravity(task: Task, run: Run, provider: Provider, message: string) {
  try {
    await agyTurn(task, run, provider, message);
  } finally {
    endEngineTurn(task);
  }
}

/** One turn of a task, per engine (engines.ts says what each can do). A new engine is one entry here. */
const ENGINE_TURNS: Record<Engine, (task: Task, run: Run, provider: Provider, message: string, evIds: string[]) => Promise<void>> = {
  claude: runClaude,
  codex: (task, run, provider, message) => runCodex(task, run, provider, message),
  antigravity: (task, run, provider, message) => runAntigravity(task, run, provider, message),
};

function handleCodexEvent(taskId: string, provider: Provider, e: ThreadEvent, outcome: TurnOutcome, toolEvents: Map<string, string>) {
  if (e.type === 'thread.started') {
    updateTask(taskId, { sessionId: e.thread_id, sessionProvider: provider.id });
    return;
  }
  if (e.type === 'turn.failed' || e.type === 'error') {
    const text = e.type === 'error' ? e.message : e.error.message;
    if (LIMIT_TEXT.test(text) || LIMIT_ERROR.test(text)) {
      const ms = resetsIn(text);
      outcome.limit = { text: text.slice(0, 300), resetsAt: ms ? Date.now() + ms : null };
    } else outcome.error = text;
    return;
  }
  if (e.type !== 'item.started' && e.type !== 'item.updated' && e.type !== 'item.completed') return;
  const item = e.item;
  const done = e.type === 'item.completed';
  const known = toolEvents.get(item.id);
  const upsert = (ev: Parameters<typeof addEvent>[1] & { kind: 'tool' }) => {
    if (known) patchEvent(taskId, known, ev);
    else toolEvents.set(item.id, addEvent(taskId, ev).id);
  };
  switch (item.type) {
    case 'agent_message':
      if (done && item.text.trim()) {
        addEvent(taskId, { kind: 'assistant', text: item.text });
        outcome.lastText = item.text;
      }
      return;
    case 'command_execution':
      if (!done && known) return;
      upsert({
        kind: 'tool',
        name: 'Bash',
        summary: item.command.split('\n')[0].slice(0, 160),
        input: JSON.stringify({ command: item.command }, null, 2).slice(0, 4000),
        ...(done ? { result: item.aggregated_output.slice(-4000), isError: item.status === 'failed' || (item.exit_code ?? 0) !== 0 } : {}),
      });
      return;
    case 'file_change':
      upsert({
        kind: 'tool',
        name: 'Edit',
        summary: item.changes.map((c) => `${c.kind} ${c.path}`).join(', ').slice(0, 160),
        input: JSON.stringify(item.changes, null, 2).slice(0, 4000),
        file: item.changes[0]?.path,
        isError: item.status === 'failed',
      });
      return;
    case 'mcp_tool_call': {
      if (item.server === 'taskdesk') return;
      const input = (item.arguments && typeof item.arguments === 'object' ? item.arguments : {}) as Record<string, unknown>;
      if (!done && known) return;
      upsert({
        kind: 'tool',
        name: `mcp__${item.server}__${item.tool}`,
        summary: summarizeInput(item.tool, input),
        input: JSON.stringify(input, null, 2).slice(0, 4000),
        ...(done ? { result: item.error?.message ?? toolResultText(item.result?.content).slice(0, 4000), isError: item.status === 'failed' } : {}),
      });
      return;
    }
    case 'web_search':
      if (!known) upsert({ kind: 'tool', name: 'WebSearch', summary: item.query.slice(0, 160), input: JSON.stringify({ query: item.query }) });
      return;
    case 'todo_list':
      upsert({
        kind: 'tool',
        name: 'TodoWrite',
        summary: `${item.items.filter((t) => t.completed).length}/${item.items.length} done`,
        input: JSON.stringify({ todos: item.items.map((t) => ({ content: t.text, status: t.completed ? 'completed' : 'pending' })) }, null, 2).slice(0, 20000),
      });
      return;
    case 'error':
      if (done) addEvent(taskId, { kind: 'status', text: item.message.slice(0, 500) });
      return;
    default:
      return;
  }
}

/** systemd-run's refusal when a unit of that name still exists. */
export const UNIT_BUSY = /already loaded or has a fragment file/i;

const AGY_NOTE = `
## In this session (Google Antigravity)
The Taskdesk tools above are the tools of the MCP server \`taskdesk\` (ask_user, report_done, schedule, set_title, …). Call them as MCP tools. The task's connectors are MCP servers too, the same as in a Claude Code session: \`browser\` (the server browser) and the person's own connectors, when the task has them. Your tool list may show only some tools of a connector: the MCP server \`connectors\` calls any of them: \`call_tool\` with \`server\`, \`tool\` and \`arguments\` (without \`tool\` it lists the server's tools; their schemas are also in your MCP schema files). That includes server \`taskdesk\`: when ask_user or report_done is not in your tool list, call it there. Skills, subagents and TaskCreate may not exist here: skip what you do not have and say so in your summary.
`;

/** agy acp for this task: as the owner through the run-as wrapper (their own Google sign-in), else as this user. */
function agyProcess(task: Task, run: Run | null, unit = unitForTask(task.id)): ChildProcess {
  const args = ['acp', '--dangerously-skip-permissions'];
  if (isMultiplayer()) {
    const owner = taskOwner(task);
    if (run) run.unit = unit;
    return runAs(owner, 'agy', args, { cwd: task.cwd, unit });
  }
  const bin = agyBin();
  if (!bin) throw new Error('Google Antigravity is not installed on this machine (scripts/install-agy.sh, or Antigravity\'s own install).');
  const env = Object.fromEntries(Object.entries(cleanEnv()).filter(([k]) => !/^ANTHROPIC_|^OPENROUTER_|^CLAUDE_CODE_OAUTH/.test(k))) as NodeJS.ProcessEnv;
  return spawn(bin, args, { cwd: task.cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
}

/**
 * Antigravity engine: one `agy acp` per turn, the session resumed by id (agy keeps it). Like Codex, messages that come
 * while it works start the next turn. The taskdesk tools come in through the stdio bridge (antigravity.ts).
 */
async function agyTurn(task: Task, run: Run, provider: Provider, message: string) {
  run.inbox.close();
  // The same connectors as a Claude Code session of this task, through Taskdesk's endpoint (stdio bridges).
  const names = await engineServers(task, run);
  let child = agyProcess(task, run);
  const toolEvents = new Map<string, string>();
  const updates = new Updates({
    text: (text) => addEvent(task.id, { kind: 'assistant', text }),
    tool: (id, ev) => {
      const known = toolEvents.get(id);
      if (known) patchEvent(task.id, known, ev);
      else toolEvents.set(id, addEvent(task.id, ev).id);
    },
    context: (used) => updateTask(task.id, { contextUsed: used, contextUsedAt: Date.now() }),
  }, ['taskdesk', ...names]);
  const open = () => new Acp(child, (u) => updates.on(u), (method, params) => (method === 'session/request_permission' ? allowPermission(params) : null));
  let acp = open();
  let sessionId: string | null = null;
  const stop = () => {
    if (sessionId) acp.notify('session/cancel', { sessionId });
    // A turn that does not end on cancel within a few seconds: the process goes (the session is saved as it goes).
    setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    }, 5000).unref();
  };
  run.abort.signal.addEventListener('abort', stop, { once: true });
  try {
    const init = () => acp.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
    try {
      await init();
    } catch (e) {
      // The task's unit from the turn before is still stopping (a queued message starts the next turn at once):
      // stop it, wait, and start once more.
      if (!(isMultiplayer() && run.unit && UNIT_BUSY.test((e as Error).message))) throw e;
      await stopRunAs(run.unit).catch(() => {});
      child = agyProcess(task, run);
      acp = open();
      await init();
    }
    const token = isMultiplayer() ? mcpTokenFor(task.id) : null;
    // connectors first, then the taskdesk tools, then the task's connectors (agy shows only part of the tools, in order).
    const bridge = (n: string) => bridgeServer(process.execPath, engineUrl(task.id, n), token, n);
    const mcpServers = [...names.filter((n) => n === CALLER).map(bridge), bridgeServer(process.execPath, `http://127.0.0.1:${PORT}/mcp/${task.id}`, token), ...names.filter((n) => n !== CALLER).map(bridge)];
    const append = agentAppend(ownerName(task), agentDevices(task)) + (task.channel === 'whatsapp' ? whatsappNote(ownerName(task), chatNotesShown(task.owner ?? null, homeOf(task)), agentDevices(task)) : '') + AGY_NOTE;
    const meta = { antigravity: { systemPrompt: { append } } };
    let resumed = false;
    if (task.sessionId && (task.sessionProvider ?? '') === provider.id) {
      try {
        await acp.request('session/resume', { sessionId: task.sessionId, cwd: task.cwd, mcpServers, _meta: meta });
        sessionId = task.sessionId;
        resumed = true;
      } catch (e) {
        // Gone from agy's store (another machine, cleaned up): a new session that hears the conversation so far.
        console.error(`antigravity resume ${task.id}: ${(e as Error).message}`);
        message = `[Taskdesk: the earlier Antigravity session of this task could not be resumed. This is a new session; the conversation so far (oldest first, long parts cut):\n${transcript(task.id, 12000)}\n]\n\n${message}`;
      }
    }
    if (!resumed) {
      const s = await acp.request<{ sessionId: string }>('session/new', { cwd: task.cwd, mcpServers, _meta: meta });
      sessionId = s.sessionId;
      updateTask(task.id, { sessionId, sessionProvider: provider.id });
    }
    if (task.model) {
      try {
        await acp.request('session/set_model', { sessionId, modelId: task.model });
      } catch (e) {
        throw new Error(`${provider.name} has no model "${task.model}" for this Google account (${(e as Error).message}). Pick another one: ⌘K → Change the model of this task.`);
      }
    }
    if (run.abort.signal.aborted) throw new Error('stopped');
    const r = await acp.request<{ stopReason?: string }>('session/prompt', { sessionId, prompt: [{ type: 'text', text: message }] });
    updates.flush();
    run.outcome.lastText = updates.last;
    if (r.stopReason === 'cancelled' || run.abort.signal.aborted) run.outcome.aborted = true;
    else if (r.stopReason === 'refusal') run.outcome.error = 'Antigravity refused to go on with this request.';
  } catch (e) {
    updates.flush();
    run.outcome.lastText = updates.last;
    if (run.abort.signal.aborted) {
      run.outcome.aborted = true;
      return;
    }
    const text = `${(e as Error).message}${acp.stderr ? ` ${acp.stderr.slice(-300)}` : ''}`;
    if (/authentication required|sign in|not signed in|log in/i.test(text)) run.outcome.error = `${provider.name} is not signed in for you: ⇧A → ${provider.name} → Sign in.`;
    else if (LIMIT_TEXT.test(text) || LIMIT_ERROR.test(text) || /quota|limit (reached|exceeded)|RESOURCE_EXHAUSTED/i.test(text)) {
      const ms = resetsIn(text);
      run.outcome.limit = { text: text.slice(0, 300), resetsAt: ms ? Date.now() + ms : null };
    } else run.outcome.error = (e as Error).message;
  } finally {
    run.abort.signal.removeEventListener('abort', stop);
    child.stdin?.end();
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    // Wait until the unit is gone: the next turn of this task starts in the same unit name.
    if (isMultiplayer() && run.unit) await stopRunAs(run.unit).catch(() => {});
  }
}

/** One question to Antigravity without tools or a kept session (the orchestrator, summaries): a session of its own. */
async function agyOneShot(task: Task, prompt: string, signal?: AbortSignal): Promise<string> {
  const child = agyProcess(task, null, `td-judge-${randomUUID().replace(/-/g, '').slice(0, 16)}`);
  let text = '';
  const acp = new Acp(child, (u) => {
    const c = u.sessionUpdate === 'agent_message_chunk' ? (u.content as { type?: string; text?: string } | undefined) : undefined;
    if (c?.type === 'text' && c.text) text += c.text;
  });
  const kill = () => child.exitCode === null && child.signalCode === null && child.kill('SIGTERM');
  signal?.addEventListener('abort', kill, { once: true });
  try {
    await acp.request('initialize', { protocolVersion: 1, clientCapabilities: {} });
    const s = await acp.request<{ sessionId: string }>('session/new', { cwd: task.cwd, mcpServers: [] });
    if (task.model) await acp.request('session/set_model', { sessionId: s.sessionId, modelId: task.model }).catch(() => null);
    await acp.request('session/prompt', { sessionId: s.sessionId, prompt: [{ type: 'text', text: prompt }] });
    await acp.request('session/close', { sessionId: s.sessionId }).catch(() => null);
    return text.trim();
  } finally {
    signal?.removeEventListener('abort', kill);
    child.stdin?.end();
    kill();
  }
}

/** The taskdesk tools over MCP (streamable HTTP, JSON responses) for engines that are not the Claude Agent SDK. */
setTaskdeskHandler((taskId, msg) => handleMcp(taskId, msg));
export async function handleMcp(taskId: string, msg: { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> }): Promise<unknown | null> {
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id ?? null, result });
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });
  if (msg.id === undefined || msg.id === null) return null; // a notification
  if (!getTask(taskId)) return fail(-32602, 'Unknown task');
  const tools = taskdeskTools(taskId, () => running.get(taskId)?.outcome ?? { ask: null, done: null, lastText: '', error: null, aborted: false, limit: null });
  switch (msg.method) {
    case 'initialize':
      return reply({ protocolVersion: (msg.params?.protocolVersion as string) ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'taskdesk', version: '1.0.0' } });
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({
        tools: tools.map((t) => {
          const { $schema: _, ...schema } = z.toJSONSchema(z.object(t.shape)) as Record<string, unknown>;
          return { name: t.name, description: t.description, inputSchema: schema };
        }),
      });
    case 'tools/call': {
      const t = tools.find((x) => x.name === msg.params?.name);
      if (!t) return fail(-32602, `Unknown tool ${String(msg.params?.name)}`);
      const parsed = z.object(t.shape).safeParse(msg.params?.arguments ?? {});
      if (!parsed.success) return reply({ content: [{ type: 'text', text: `Invalid arguments: ${parsed.error.message}` }], isError: true });
      try {
        return reply(await t.handler(parsed.data));
      } catch (e) {
        return reply({ content: [{ type: 'text', text: (e as Error).message }], isError: true });
      }
    }
    default:
      return fail(-32601, `Method not found: ${msg.method}`);
  }
}

function closeWhenSettled(run: Run) {
  if (run.idle && run.inbox.unread.size === 0 && run.live.size === 0) run.inbox.close();
}

const AGENT_TASKS = new Set(['local_agent', 'local_workflow']);

function patchSubagent(taskId: string, id: string, patch: Partial<Subagent>) {
  const list = getTask(taskId)?.subagents ?? [];
  const i = list.findIndex((a) => a.id === id);
  if (i < 0) return;
  const next = [...list];
  next[i] = { ...next[i], ...patch };
  updateTask(taskId, { subagents: next });
}

/** Subagents the session starts: shown live in the details panel. Background tasks (also shells) keep the session open. */
function trackSubagents(taskId: string, m: SDKMessage, run: Run) {
  if (m.type !== 'system') return;
  if (m.subtype === 'task_started') {
    if (!m.task_type || !AGENT_TASKS.has(m.task_type) || m.ambient) return;
    const list = (getTask(taskId)?.subagents ?? []).filter((a) => a.id !== m.task_id);
    list.push({
      id: m.task_id,
      description: m.description || m.workflow_name || 'Subagent',
      type: m.task_type === 'local_workflow' ? 'workflow' : m.subagent_type,
      status: 'running',
      background: m.is_backgrounded,
      startedAt: Date.now(),
    });
    // Keep at most 40 rows; drop the oldest finished ones first, never a running one.
    while (list.length > 40) {
      const i = list.findIndex((a) => a.status !== 'running');
      list.splice(i < 0 ? 0 : i, 1);
    }
    updateTask(taskId, { subagents: list });
    return;
  }
  if (m.subtype === 'task_progress') {
    patchSubagent(taskId, m.task_id, {
      toolUses: m.usage.tool_uses,
      tokens: m.usage.total_tokens,
      lastTool: m.last_tool_name,
      ...(m.summary ? { summary: m.summary } : {}),
    });
    return;
  }
  if (m.subtype === 'task_updated') {
    const st = m.patch.status;
    const status = st === 'completed' ? 'completed' : st === 'failed' ? 'failed' : st === 'killed' ? 'stopped' : undefined;
    patchSubagent(taskId, m.task_id, {
      ...(status ? { status, endedAt: m.patch.end_time ?? Date.now() } : {}),
      ...(m.patch.is_backgrounded !== undefined ? { background: m.patch.is_backgrounded } : {}),
    });
    if (status) settleLive(run, m.task_id);
    return;
  }
  if (m.subtype === 'task_notification') {
    patchSubagent(taskId, m.task_id, {
      status: m.status,
      endedAt: Date.now(),
      ...(m.usage ? { toolUses: m.usage.tool_uses, tokens: m.usage.total_tokens } : {}),
      ...(m.summary ? { summary: m.summary.slice(0, 400) } : {}),
    });
    settleLive(run, m.task_id);
    return;
  }
  if (m.subtype === 'background_tasks_changed') {
    // Every background task keeps the input open, also a shell or Monitor: when it ends after the turn, its
    // notification starts a new turn, and with the input closed the taskdesk tools of that turn fail at once.
    run.live = new Set(m.tasks.filter((t) => !t.ambient).map((t) => t.task_id));
    armIdleClose(run);
  }
}

/** A subagent ended: it no longer keeps the session open, also when no background_tasks_changed follows. */
function settleLive(run: Run, id: string) {
  if (run.live.delete(id)) armIdleClose(run);
}

/** The last background subagent ended while the session was idle: its result normally starts a new turn.
 * If none comes, close the session after a while. */
function armIdleClose(run: Run) {
  clearTimeout(run.idleTimer);
  if (run.live.size === 0 && run.idle) run.idleTimer = setTimeout(() => closeWhenSettled(run), 90_000);
}

/** The session ended: subagents still marked as running ended with it. */
function endSubagents(taskId: string) {
  const list = getTask(taskId)?.subagents;
  if (!list?.some((a) => a.status === 'running')) return;
  updateTask(taskId, { subagents: list.map((a) => (a.status === 'running' ? { ...a, status: 'stopped', endedAt: Date.now() } : a)) });
}

function handleMessage(taskId: string, m: SDKMessage, run: Run, toolEvents: Map<string, string>, ownAccount = true, account: string | null = null) {
  const outcome = run.outcome;
  if (m.type === 'system' && m.subtype === 'init') {
    saveSession(taskId, { sessionId: m.session_id });
    updateTask(taskId, { chrome: m.mcp_servers.some((s) => s.name === 'claude-in-chrome' && s.status !== 'failed') });
    return;
  }
  // The session compacted (Claude Code): the conversation is replaced by a summary, which arrives as the next message.
  // `trigger: 'manual'` = the person asked for it (/compact, the Compact button, ⇧C); a long session compacts by itself.
  if (m.type === 'system' && m.subtype === 'compact_boundary') {
    const md = m.compact_metadata;
    const row = addEvent(taskId, { kind: 'compact', before: md.pre_tokens, after: md.post_tokens, trigger: md.trigger === 'manual' ? 'manual' : 'auto' });
    run.compact = { before: md.pre_tokens, after: md.post_tokens, manual: md.trigger === 'manual', row: row.id };
    if (typeof md.post_tokens === 'number') updateTask(taskId, { contextUsed: md.post_tokens, contextUsedAt: Date.now() });
    return;
  }
  if (m.type === 'rate_limit_event') {
    const info = m.rate_limit_info;
    if (ownAccount) noteRateLimit(info, account);
    if (info.status === 'rejected') {
      const at = typeof info.resetsAt === 'number' ? (info.resetsAt < 1e12 ? info.resetsAt * 1000 : info.resetsAt) : null;
      outcome.limit = { text: outcome.limit?.text ?? 'Usage limit reached.', resetsAt: at, ...(limitIsAccountWide(info.rateLimitType) ? {} : { partial: true }) };
    }
    return;
  }
  if (m.type === 'stream_event' && !m.parent_tool_use_id) {
    const ev = m.event as { type: string; delta?: { type: string; text?: string } };
    if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) broadcast({ type: 'delta', taskId, text: ev.delta.text });
    return;
  }
  if (m.type === 'assistant' && !m.parent_tool_use_id) {
    const limitText = m.message.content.flatMap((b) => (b.type === 'text' && LIMIT_TEXT.test(b.text) && b.text.length < 300 ? [{ text: b.text }] : []))[0];
    if (m.error === 'rate_limit' || limitText) {
      // Not a chat message: the task shows the limit state instead.
      broadcast({ type: 'delta-clear', taskId });
      outcome.limit = { text: limitText?.text ?? outcome.limit?.text ?? 'Usage limit reached.', resetsAt: outcome.limit?.resetsAt ?? null, ...(outcome.limit?.partial ? { partial: true } : {}) };
      return;
    }
    // What this request sent to the model (system prompt, tools, memory, messages): the panel shows it next to the
    // window, so the person sees how full the session is. A compaction writes the smaller number right after.
    const u = (m.message as { usage?: { input_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number } | null }).usage;
    const used = (u?.input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0);
    if (used > 0) updateTask(taskId, { contextUsed: used, contextUsedAt: Date.now() });
    for (const block of m.message.content) {
      if (block.type === 'text' && block.text.trim()) {
        broadcast({ type: 'delta-clear', taskId });
        addEvent(taskId, { kind: 'assistant', text: block.text });
        outcome.lastText = block.text;
      } else if (block.type === 'tool_use') {
        if (block.name.startsWith('mcp__taskdesk__')) continue;
        const input = (block.input ?? {}) as Record<string, unknown>;
        const ev = addEvent(taskId, {
          kind: 'tool',
          name: block.name,
          summary: summarizeInput(block.name, input),
          input: JSON.stringify(input, null, 2).slice(0, block.name === 'TodoWrite' ? 20000 : 4000),
          ...toolStats(block.name, input),
        });
        toolEvents.set(block.id, ev.id);
      }
    }
    return;
  }
  if (m.type === 'user' && !m.parent_tool_use_id) {
    const content = m.message.content;
    if (!Array.isArray(content)) return;
    // Right after a compaction: the summary the session keeps, into the row the boundary wrote. A local command's own
    // output ("<local-command-stdout>Compacted</local-command-stdout>") comes as a user message too: not the summary.
    if (run.compact && run.compact.summary === undefined) {
      const text = content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n').trim();
      if (text && !text.startsWith('<')) {
        run.compact.summary = text;
        patchEvent(taskId, run.compact.row, { summary: text });
      }
    }
    for (const block of content) {
      if (block.type !== 'tool_result') continue;
      const evId = toolEvents.get(block.tool_use_id);
      if (!evId) continue;
      patchEvent(taskId, evId, { result: toolResultText(block.content).slice(0, 4000), isError: block.is_error === true });
    }
    return;
  }
  if (m.type === 'result') {
    const t = getTask(taskId);
    if (t) updateTask(taskId, { costUsd: t.costUsd + (m.total_cost_usd ?? 0) });
    if (m.subtype !== 'success') outcome.error = `The session ended with: ${m.subtype}`;
    else if (m.is_error) outcome.error = m.result || 'The session ended with an error.';
  }
}

/**
 * The summary a compaction keeps: Claude Code writes it into the session transcript and marks that row transcript-only,
 * so it never arrives as a stream message (`compact_boundary` carries the sizes only). The row in the chat gets it from
 * here, after the turn: read as the person (their home; their user is the only one who may read it). A miss is fine —
 * the row then shows the sizes alone.
 */
async function compactionSummary(task: Task): Promise<string | null> {
  const sid = task.sessionId;
  if (!sid || !/^[0-9a-f-]{8,64}$/i.test(sid)) return null;
  // The newest summary row of the session file: {"type":"user","isCompactSummary":true,"message":{"content":[…]}}
  const script = `f=$(ls -t "$HOME"/.claude/projects/*/${sid}.jsonl 2>/dev/null | head -1); [ -n "$f" ] && grep -h '"isCompactSummary":true' "$f" | tail -1`;
  let out = '';
  try {
    const owner = isMultiplayer() ? taskOwner(task) : null;
    if (owner) {
      // Through the wrapper: the service user may not read the person's home. `bash -l` may print its profile first.
      out = await new Promise<string>((resolve) => {
        const child = runAs(owner, 'pty', ['-c', script, 'taskdesk-summary'], { cwd: task.cwd, unit: `td-sum-${randomUUID().replace(/-/g, '').slice(0, 12)}` });
        let buf = '';
        const done = (v: string) => resolve(v);
        child.stdout?.on('data', (d: Buffer) => { buf += d.toString(); });
        child.stdout?.on('error', () => {});
        child.stderr?.resume();
        child.once('error', () => done(''));
        child.once('exit', () => done(buf));
        setTimeout(() => { child.kill(); done(buf); }, 15_000).unref();
      });
    } else {
      out = execFileSync('bash', ['-c', script], { encoding: 'utf8', timeout: 15_000, maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
    }
  } catch {
    return null;
  }
  // The last line that is the summary row: a login profile may have written lines before it.
  for (const line of out.split('\n').reverse()) {
    const s = line.trim();
    if (!s.startsWith('{') || !s.includes('"isCompactSummary"')) continue;
    try {
      const c = (JSON.parse(s) as { message?: { content?: unknown } }).message?.content;
      const text = Array.isArray(c)
        ? c.flatMap((b) => (b && typeof b === 'object' && (b as { type?: string }).type === 'text' ? [(b as { text?: string }).text ?? ''] : [])).join('')
        : typeof c === 'string' ? c : '';
      if (text.trim()) return text.trim();
    } catch { /* not the row: keep looking */ }
  }
  return null;
}

async function afterTurn(taskId: string, run: Run) {
  // A compaction's summary (the sizes come with the boundary, the summary from the session file): into its chat row.
  if (run.compact && run.compact.summary === undefined) {
    const task = getTask(taskId);
    const text = task ? await compactionSummary(task) : null;
    if (text) {
      run.compact.summary = text;
      patchEvent(taskId, run.compact.row, { summary: text });
    }
  }
  await settleTurn(taskId, run);
  // A fresh run that ended (quiet, with a card, done, an error): the task's next turn is its own session again.
  const fr = getTask(taskId)?.freshRun;
  if (run.fresh && !run.keepFresh && !running.has(taskId) && fr) {
    // Its card still waits: the answer goes on in this session.
    const card = fr.sessionId && openAsks(taskId).some((a) => a.freshSession === fr.sessionId);
    updateTask(taskId, { freshRun: null, ...(card ? { freshCards: fr } : {}) });
  }  // Taken over with its Bot while it worked (handover.ts): it moves to the new owner now.
  afterTurnHandover(taskId);
}

async function settleTurn(taskId: string, run: Run) {
  const task = getTask(taskId);
  if (!task) return;
  const { outcome, mode } = run;
  const scheduled = scheduledRuns.delete(taskId);
  const jobId = runJobs.get(taskId);
  runJobs.delete(taskId);
  updateTask(taskId, { busy: false, queue: [] });
  broadcast({ type: 'delta-clear', taskId });
  // A turn on the account worked: a problem noted on it before is over (multiplayer).
  if (!outcome.error && !outcome.limit && !outcome.aborted && isServer() && getProvider(task.provider).kind === 'claude') accountWorked(run.account ?? null);
  if (task.status === 'archived') return;

  // "Send now" interrupted the step on purpose: the session's end is no error, the queued messages go in now.
  if (run.sendNow) {
    outcome.error = null;
    run.sendNow = false;
  }
  // Messages that came after the session closed (or that it never read) start the next turn. Not after an error:
  // a session that fails before it reads anything (Claude Code missing, the run-as wrapper refusing) would start
  // again and again; the messages stay in the chat and the error card offers to go on.
  const pending = [...run.inbox.unread.values(), ...run.inbox.late];
  if (pending.length && (outcome.aborted || outcome.error)) run.inbox.settle();
  // A rewind point the CLI could not go on from (not in the session any more): the next turn goes on from the end.
  if (outcome.error && getTask(taskId)?.resumeAt) {
    updateTask(taskId, { resumeAt: null });
    addEvent(taskId, { kind: 'status', text: 'Claude Code could not go on from the rewind point; the next turn goes on from the end of the session.' });
  }
  if (pending.length && !outcome.aborted && !outcome.error) {
    await runTurn(task, pending.map((p) => p.text).join('\n\n'), run.mode, 'person', undefined, true, undefined, pending.flatMap((p) => p.evIds));
    return;
  }
  if (outcome.aborted) {
    stoppedRow(taskId);
    updateTask(taskId, { status: 'input', pending: 'stopped' });
    return;
  }
  // Other providers say "no credits / quota" as an error: the task waits like at a usage limit.
  // Claude Code shows the API error as the last text ("API Error: 402 …") and then exits with code 1.
  // Only the API error Claude Code gives up with counts (it retries a 429 by itself before), not text of the work.
  const apiError = outcome.error ? [outcome.lastText, outcome.error].find((t) => t && /^API Error:/.test(t.trim()) && LIMIT_ERROR.test(t)) : undefined;
  if (!outcome.limit && apiError && getProvider(task.provider).kind !== 'claude') {
    const ms = resetsIn(apiError);
    outcome.limit = { text: apiError.replace(/^API Error:\s*/, '').slice(0, 300), resetsAt: ms ? Date.now() + ms : null };
  }
  // Antigravity and Codex may say it as the turn's last text ("⚠ Third-party quota reached. … Resets in 4h55m16s.").
  if (!outcome.limit && !outcome.error && !outcome.ask && !outcome.done && engineOf(getProvider(task.provider)) !== 'claude' && quotaText(outcome.lastText)) {
    const ms = resetsIn(outcome.lastText!);
    outcome.limit = { text: outcome.lastText!.trim().replace(/^⚠\s*/, '').slice(0, 300), resetsAt: ms ? Date.now() + ms : null };
  }
  const onServerClaude = isServer() && getProvider(task.provider).kind === 'claude';
  // Multiplayer: the turn failed because of the account (its organization turned Claude Code off, the token is revoked,
  // billing, …), not because of the task. The account is skipped from now on and the task goes on with the owner's next
  // account at once; without one it waits like at a usage limit.
  const problem = onServerClaude && isMultiplayer() && run.account && !outcome.limit && outcome.error ? accountProblem([outcome.lastText, outcome.error]) : null;
  const hit = problem && run.account ? accountProblemHit(run.account, problem, task.owner ?? null) : null;
  if (hit) {
    if (hit.next) {
      activity(taskId, 'account', `Account switched from ${hit.from} to ${hit.next}: ${problem!.reason}`);
      const text = 'The Claude account was switched after a problem with the account. Continue where you stopped.';
      addEvent(taskId, { kind: 'user', text, by: 'system', mode: 'continue' });
      await runTurn(task, text, 'continue', 'system');
      return;
    }
    addEvent(taskId, { kind: 'status', text: `${hit.from} cannot be used: ${problem!.reason.replace(/[.!]?$/, '.')} No other Claude account of yours is usable; add or fix one (⇧A) to go on.` });
    updateTask(taskId, { status: 'input', pending: 'limit', limitResetsAt: null });
    return;
  }
  // Server mode: Claude rejected this account's token. Like a limit: the task waits, or goes on with another account.
  // On the Mac: the Claude login expired and Claude Code could not renew it ("Failed to authenticate: OAuth session
  // expired and could not be refreshed"). The task waits with a "Sign in again" banner instead of a bare error.
  const loginFailed =
    getProvider(task.provider).kind === 'claude' &&
    !outcome.limit &&
    [outcome.error, outcome.lastText].some((t) => t && /^(API Error|Invalid API key|Not logged in|OAuth|Failed to authenticate)/i.test(t.trim()) && AUTH_ERROR.test(t));
  if (loginFailed && onServerClaude) {
    serverTokenRejected(run.account ?? null, task.owner ?? null);
    outcome.limit = { text: 'Claude rejected the token of this Claude account (run claude setup-token again).', resetsAt: null };
  } else if (loginFailed) {
    // An install without any Claude login (it runs on other providers): no "expired", but where to go.
    outcome.limit = claudeConfigured(task.owner ?? null)
      ? { text: 'The Claude login expired and could not renew itself. Sign in again: ⇧A, then S on the account.', resetsAt: null }
      : { text: 'There is no Claude login on this machine. Sign in to Claude (⇧A), or move this task to another model (⌘K → Change the model of this task).', resetsAt: null };
  }
  if (outcome.limit && !outcome.aborted && getProvider(task.provider).kind !== 'claude' && TRANSIENT_LIMIT.test(outcome.limit.text)) {
    const tries = (transientTries.get(taskId) ?? 0) + 1;
    if (tries <= TRANSIENT_RETRIES) {
      transientTries.set(taskId, tries);
      const secs = 20 * tries;
      addEvent(taskId, { kind: 'status', text: `${getProvider(task.provider).name}: ${outcome.limit.text} Trying again in ${secs} s (${tries}/${TRANSIENT_RETRIES}).` });
      // Waits like at a limit (also after a restart), but goes on by itself unless the person moved or answered it.
      updateTask(taskId, { status: 'input', pending: 'limit', limitResetsAt: Date.now() + secs * 1000 });
      run.keepFresh = true;
      setTimeout(() => {
        const t = getTask(taskId);
        if (!t || t.status === 'archived' || running.has(taskId) || t.pending !== 'limit' || t.provider !== task.provider) return;
        updateTask(taskId, { limitResetsAt: null });
        void send(taskId, `The ${getProvider(t.provider).name} request failed for a short time (in-flight credits). Continue where you stopped.`, 'continue', 'system');
      }, secs * 1000).unref();
      return;
    }
    transientTries.delete(taskId);
  } else if (!outcome.error && !outcome.limit) {
    transientTries.delete(taskId);
    providerLimits.clear(task.owner ?? null, task.provider || 'claude');
  }
  if (!outcome.error) crashTries.delete(taskId);
  // Multiplayer: no account of the owner was usable when the turn started (all limited or broken). The task waits like
  // at a usage limit, so it goes on by itself as soon as one of their accounts works again (resumeOnServerAccount).
  if (onServerClaude && isMultiplayer() && !outcome.limit && outcome.error?.endsWith(NO_ACCOUNT)) {
    crashTries.delete(taskId);
    addEvent(taskId, { kind: 'status', text: 'No Claude account is usable right now (all limited or broken). This task goes on by itself as soon as one is; or add or fix one (⇧A).' });
    updateTask(taskId, { status: 'input', pending: 'limit', limitResetsAt: null });
    run.keepFresh = true;
    return;
  }
  if (outcome.limit) {
    // Server mode: the session's account is limited until its reset (also when no rate_limit_event said so).
    if (onServerClaude && !outcome.limit.partial) serverLimitHit(run.account ?? null, outcome.limit.resetsAt, true);
    // Another provider is out of quota: like a switch between Claude accounts, the task moves to the next best provider
    // (Claude first) and goes on by itself. Its old provider is skipped until its reset (or an hour).
    // Claude itself is out (no other Claude account of the owner is usable): only a provider not paid per use takes
    // over, and the task goes back to Claude when an account has room again (limitFrom, returnFromLimit).
    const from = getProvider(task.provider);
    const owner = task.owner ?? null;
    const claudeHit = from.kind === 'claude' && !outcome.limit.partial && !loginFailed;
    const until = outcome.limit.resetsAt ?? Date.now() + 3_600_000;
    // The Mac has one Claude login: it is out until the reset.
    if (claudeHit && !isServer()) providerLimits.mark(owner, 'claude', until);
    if (from.kind !== 'claude' || (claudeHit && !claudeReadyFor(owner))) {
      if (from.kind !== 'claude') providerLimits.mark(owner, from.id, until);
      // While Claude is out, only providers not paid per use (also on a second hop).
      const to = await limitFallback(task, !claudeReadyFor(owner));
      if (to) {
        const cur = getTask(taskId) ?? task;
        const model = to.kind === 'claude' ? (cur.limitFrom?.model ?? (cur.route?.pick === 'sonnet' ? 'sonnet' : 'opus')) : (to.models[0] ?? KINDS[to.kind].models[0] ?? '');
        const back = from.kind === 'claude' ? (cur.limitFrom ?? { provider: cur.provider || 'claude', model: cur.model, ...(isServer() ? {} : { until }) }) : to.kind === 'claude' ? null : cur.limitFrom;
        updateTask(taskId, { provider: to.id === 'claude' ? undefined : to.id, model, limitResetsAt: null, limitFrom: back ?? null });
        activity(taskId, 'provider', `Moved from ${from.name} to ${to.name}${model ? ` (${model})` : ''}: ${from.name} is out of quota${from.kind === 'claude' ? '; back to Claude when an account has room' : ''}`);
        const text = `${from.name} ran out of quota (${outcome.limit.text.replace(/\.?$/, '')}). Taskdesk moved this task to ${to.name}. Continue where you stopped.`;
        addEvent(taskId, { kind: 'user', text, by: 'system', mode: 'continue' });
        await runTurn(getTask(taskId) ?? cur, text, 'continue', 'system');
        return;
      }
    }
    addEvent(taskId, { kind: 'status', text: `${outcome.limit.text} Switch the account or provider (⇧A) to go on.` });
    updateTask(taskId, { status: 'input', pending: 'limit', limitResetsAt: outcome.limit.resetsAt, limitLogin: loginFailed });
    run.keepFresh = true;
    if (onServerClaude && !outcome.limit.partial) resumeOnServerAccount();
    return;
  }
  if (outcome.error && task.place === MAC_PLACE && macWentAway(outcome.error, macConnected(task.owner ?? null)) && waitForMac(taskId, task.owner ?? null)) return;
  if (!outcome.error && task.macWait) {
    macTries.delete(taskId);
    updateTask(taskId, { macWait: null });
  }
  routeErrors(taskId, !!outcome.error);
  if (!outcome.error) await routeTurnDone(taskId);
  if (outcome.error) {
    const tries = (crashTries.get(taskId) ?? 0) + 1;
    const secs = crashRetryDelay(outcome.error, tries);
    if (secs !== null) {
      crashTries.set(taskId, tries);
      run.keepFresh = true;
      addEvent(taskId, { kind: 'status', text: `${outcome.error.replace(/\.?$/, '.')} Trying again in ${secs} s (${tries}/${CRASH_RETRIES}).` });
      updateTask(taskId, { status: 'working', pending: null });
      setTimeout(() => {
        const t = getTask(taskId);
        if (!t || t.status === 'archived' || running.has(taskId) || t.status !== 'working') return;
        void send(taskId, 'The Claude Code process stopped unexpectedly. Check where you stopped and continue.', 'continue', 'system');
      }, secs * 1000).unref();
      return;
    }
    crashTries.delete(taskId);
    addEvent(taskId, { kind: 'error', text: outcome.error });
    updateTask(taskId, { status: 'input', pending: 'error' });
    // Offer a bug report to the Taskdesk team (bugreport.ts: not for limits, sign-ins or offers turned off).
    try {
      offerReport(taskId, 'error', outcome.error);
    } catch (e) {
      console.error(`bug report offer for ${taskId} failed:`, (e as Error).message);
    }
    return;
  }
  // Incognito: no cards and no orchestrator. The reply is the person's to read.
  if (task.incognito) {
    updateTask(taskId, { status: 'input', pending: 'reply' });
    return;
  }
  // The orchestrator already sent these to the person inside the tool call.
  if (outcome.ask || outcome.done) {
    updateTask(taskId, { status: 'input', pending: outcome.done ? 'done' : 'ask' });
    return;
  }
  // The person asked for a compact (the Compact button, ⇧C, /compact): the session summarized itself and the agent has
  // nothing to say about it. The chat shows the summary row; the task goes back to where it was, with no orchestrator.
  if (run.compact && !outcome.lastText && !outcome.ask && !outcome.done) {
    const back = run.before ? stateBefore(run.before) : { status: 'input' as const, pending: 'reply' as const };
    updateTask(taskId, back.status !== 'input' || !back.pending ? { status: 'input', pending: 'reply' } : back);
    return;
  }
  // The person asked something and the agent answered in plain text. The answer is the person's to read, with no
  // orchestrator: the task goes back to where it was (its open question or done card stays), else a reply.
  // Cards the agent closed in this turn stay closed (closeAsk takes them off reopen).
  // The person's message is marked `asks`: every client then reads it like an Explain click (web/dock.ts movesOn, the
  // iPhone's dockDone), so the done card the task goes back to shows again under the answer, not only in the list.
  if (run.before && run.asked) {
    for (const id of run.reopen) patchEvent(taskId, id, { answered: false });
    for (const id of run.askedIds ?? []) {
      const ev = getEvents(taskId).find((e) => e.id === id);
      if (ev?.kind === 'user' && !ev.explain) patchEvent(taskId, id, { asks: true });
    }
    const back = stateBefore(run.before);
    updateTask(taskId, back.status !== 'input' || !back.pending || (back.pending === 'ask' && !openAsks(taskId).length) ? { status: 'input', pending: 'reply' } : back);
    return;
  }
  // The person is chatting ("reply and wait"): the answer stays with them.
  if (mode === 'wait') {
    updateTask(taskId, { status: 'input', pending: 'reply' });
    return;
  }
  // A scheduled run, or the turn that set up the workflow, ended in plain text: no orchestrator. Its text is for the
  // person (Needs you) unless it is the quiet end ("Quiet: …"): then the task waits in Workflows for the next run.
  // An open card of the agent (from this run or before) still waits under Needs you.
  const nowJobs = getTask(taskId)?.workflow?.jobs.length ?? 0;
  if (nowJobs && (scheduled || !task.workflow?.jobs.length)) {
    if (scheduled && jobId && isQuietEnd(outcome.lastText)) bumpTally(taskId, jobId, 'quiet');
    const paused = scheduled && jobId ? countFailure(taskId, jobId, outcome.lastText) : false;
    updateTask(taskId, { status: 'input', pending: paused ? 'ask' : workflowEnd(outcome.lastText, openAsks(taskId).length, run.prior) });
    return;
  }
  // The agent moved itself to another place and ended its turn: it goes on there at once.
  const now = getTask(taskId);
  if (now && now.sessionId && (now.sessionPlace ?? 'mac') !== (now.place ?? 'mac')) {
    const text = `You are now on ${getPlace(now.place).name}. Continue the task where you stopped.`;
    addEvent(taskId, { kind: 'user', text, by: 'orchestrator', mode: 'continue' });
    await runTurn(now, text, 'continue', 'orchestrator');
    return;
  }
  const judgeStarted = Date.now();
  const message = await orchestrate(taskId, 'stop');
  // The judge can take minutes. Meanwhile the person may have archived, stopped or deleted the task, or another turn
  // started (a workflow run, a system message): that state wins over the orchestrator.
  const after = getTask(taskId);
  if (!after || after.status === 'archived' || running.has(taskId)) return;
  if ((stoppedAt.get(taskId) ?? 0) >= judgeStarted) {
    stoppedRow(taskId);
    updateTask(taskId, { status: 'input', pending: 'stopped' });
    return;
  }
  if (!message) {
    // The agent's text is its reply; no question card from Taskdesk. An open card of the agent stays.
    updateTask(taskId, { status: 'input', pending: openAsks(taskId).length ? 'ask' : 'reply' });
    return;
  }
  addEvent(taskId, { kind: 'user', text: message, by: 'orchestrator', mode: 'continue' });
  await runTurn(after, message, 'continue', 'orchestrator');
}

/** Ask the orchestrator about a stop. Returns the text for the agent, or null when the person must act (logged either way). */
export async function orchestrate(taskId: string, situation: 'ask' | 'done' | 'stop'): Promise<string | null> {
  const task = getTask(taskId);
  if (!task) return null;
  if (task.lastMode === 'wait') return null;
  if (task.autoTurns >= MAX_AUTO_TURNS) {
    addEvent(taskId, { kind: 'orchestrator', action: 'escalate', text: '', reason: `The agent stopped ${MAX_AUTO_TURNS} times in a row without you. Please look.` });
    return null;
  }
  const started = Date.now();
  const decision = await judge(task, situation);
  if (decision.stuck) routeUp(taskId, 'the orchestrator saw it was stuck');
  // The orchestrator saw Taskdesk itself misbehave: offer the person a bug report to the Taskdesk team.
  if (decision.bug) {
    try {
      offerReport(taskId, 'orchestrator', decision.bug);
    } catch (e) {
      console.error(`bug report offer for ${taskId} failed:`, (e as Error).message);
    }
  }
  // The person answered, rewound or stopped while the orchestrator thought: their action wins.
  if (getEvents(taskId).some((e) => isPersonMessage(e) && e.at > started) || (rewoundAt.get(taskId) ?? 0) > started || (stoppedAt.get(taskId) ?? 0) >= started) return null;
  if (decision.action === 'escalate' || !decision.message.trim()) {
    addEvent(taskId, { kind: 'orchestrator', action: 'escalate', text: '', reason: decision.reason });
    return null;
  }
  addEvent(taskId, { kind: 'orchestrator', action: decision.action, text: decision.message, reason: decision.reason });
  updateTask(taskId, { autoTurns: task.autoTurns + 1 });
  return decision.message;
}

/** One question to the task's provider, no session kept: the orchestrator and the one-line summary use it. */
async function oneShot(task: Task, o: { system: string; prompt: string; readFiles?: boolean; small?: boolean; maxTurns: number; abort?: AbortController; model?: string }): Promise<string> {
  const p = providerOf(task);
  if (engineOf(p) === 'antigravity') return agyOneShot(task, `${o.system}\n\n${o.prompt}`, o.abort?.signal);
  if (engineOf(p) === 'codex') {
    const thread = codexClient(task, p, {}, `td-judge-${randomUUID().replace(/-/g, '').slice(0, 16)}`).startThread({ model: task.model || undefined, workingDirectory: task.cwd, skipGitRepoCheck: true, sandboxMode: 'read-only', approvalPolicy: 'never' });
    const r = await thread.run(`${o.system}\n\n${o.prompt}`, { signal: o.abort?.signal });
    return r.finalResponse;
  }
  const model = o.model ?? (o.small && p.kind === 'claude' ? 'haiku' : task.model);
  let text = '';
  // On another place the orchestrator runs there too (its Claude login), in the task's folder when it exists.
  const place = placeOf(task);
  const remote = isRemote(place) && p.kind === 'claude';
  // Without file access it needs no checkout there (a new task's folder may not be cloned yet).
  const cwd = remote ? (o.readFiles ? await remoteCwd(place, task.cwd) : await remoteHome(place)) : task.cwd;
  const secrets: PlaceSecrets = remote ? { claude: await placeClaudeToken(), gh: null } : { claude: null, gh: null };
  // Multiplayer: the orchestrator runs as the owner too (their files, their account), in a unit of its own.
  const owner = isMultiplayer() ? taskOwner(task) : null;
  // Another provider (OpenRouter, …): its endpoint through the settings, the person's key as a secret (ownerSession).
  const own = owner ? ownerSession(p, model, owner.id) : null;
  const login = owner ? (p.kind === 'claude' ? await turnLogin(owner, task) : { env: { ...own!.secrets }, account: null }) : null;
  const spawner = owner && login ? await ownerSpawner(owner, task.id, task.cwd, login.env, undefined, `td-judge-${randomUUID().replace(/-/g, '').slice(0, 16)}`) : null;
  const settings = own ? own.settings : claudeSettings(p);
  o.abort?.signal.throwIfAborted();
  // Multiplayer: the session runs as another user; only the wrapper can end its unit.
  const onAbort = () => spawner && stopRunAs(spawner.unit).catch(() => {});
  o.abort?.signal.addEventListener('abort', onAbort, { once: true });
  const q = query({
    prompt: o.prompt,
    options: {
      cwd,
      ...(remote ? { spawnClaudeCodeProcess: remoteSpawner(place, cwd, secrets) } : {}),
      ...(spawner ? { spawnClaudeCodeProcess: spawner.spawn } : {}),
      model,
      pathToClaudeCodeExecutable: CLAUDE_BIN,
      permissionMode: 'bypassPermissions',
      allowDangerouslySkipPermissions: true,
      settingSources: o.readFiles ? ['user', 'project', 'local'] : [],
      systemPrompt: o.system,
      tools: o.readFiles ? ['Read', 'Grep', 'Glob'] : [],
      // No MCP servers: with a custom system prompt their tools are not deferred and overflow the context.
      mcpServers: {},
      extraArgs: { 'strict-mcp-config': null },
      maxTurns: o.maxTurns,
      persistSession: false,
      env: owner ? sdkEnv() : providerEnv(p, model),
      ...(settings ? { settings } : {}),
      ...(o.abort ? { abortController: o.abort } : {}),
    },
  });
  try {
    for await (const m of q as AsyncIterable<SDKMessage>) {
      observeUsage({ task: task.id, person: task.owner, kind: o.small ? 'taskdesk' : 'orchestrator' }, m);
      if (m.type === 'result' && m.subtype === 'success') text = m.result;
      if (m.type === 'result' && p.kind === 'claude') {
        const t = getTask(task.id);
        if (t) updateTask(task.id, { costUsd: t.costUsd + (m.total_cost_usd ?? 0) });
      }
    }
  } finally {
    o.abort?.signal.removeEventListener('abort', onAbort);
  }
  return text;
}

type Decision = { action: 'continue' | 'answer' | 'escalate'; message: string; reason: string; stuck?: boolean; bug?: string };

export function transcript(taskId: string, maxChars = 14000, since = 0): string {
  const lines: string[] = [];
  const n = ownerName(getTask(taskId));
  // The taskdesk tools the agent called (hidden in the chat), in their place by time.
  const quiet = toolCallsOf(taskId, since);
  let q = 0;
  const quietUntil = (at: number) => {
    for (; q < quiet.length && quiet[q].at <= at; q++) lines.push(`[agent tool] taskdesk ${quiet[q].name} ${quiet[q].args}${quiet[q].failed ? ' (failed)' : ''}`);
  };
  for (const ev of getEvents(taskId)) {
    if (ev.at < since) continue;
    quietUntil(ev.at);
    if (ev.kind === 'user') lines.push(`[${isPersonMessage(ev) ? (ev.person ? personName(ev.person) : n) : ev.by}] ${ev.text}`);
    else if (ev.kind === 'assistant') lines.push(`[agent] ${ev.text}`);
    else if (ev.kind === 'tool') lines.push(`[agent tool] ${ev.name}: ${ev.summary}${ev.isError ? ' (failed)' : ''}`);
    else if (ev.kind === 'ask')
      lines.push(
        `[agent asks ${n}] ${ev.question}${ev.context ? `\nContext: ${ev.context}` : ''}${ev.input ? '\n(asks for a written answer)' : ''}${ev.options.length ? `\nOptions: ${ev.options.map((o) => o.label).join(' | ')}` : ''}${ev.commands.length ? `\nCommands for ${n}: ${ev.commands.map((c) => c.command).join(' ; ')}` : ''}`,
      );
    else if (ev.kind === 'done')
      lines.push(
        `[agent reports done] ${ev.summary}${ev.nextSteps?.length ? `\nNext steps offered to ${n} as buttons: ${ev.nextSteps.map((n) => `${n.label} (${n.kind === 'new' ? 'new task' : n.kind === 'remind' ? `remind ${n.at}` : 'here'})`).join(' | ')}` : ''}`,
      );
    else if (ev.kind === 'orchestrator') lines.push(`[orchestrator ${ev.action}] ${ev.text || ev.reason || ''}`);
    else if (ev.kind === 'command') lines.push(`[${n} ran] ${ev.command} → exit ${ev.exitCode}`);
  }
  quietUntil(Infinity);
  let out = lines.join('\n');
  if (out.length > maxChars) out = `…\n${out.slice(out.length - maxChars)}`;
  return out;
}

// ---- Automatic model routing (modelroute.ts) ----

const ROUTE_TIMEOUT_MS = 25_000;

/** The start pick, by the person's mode (modelroute.ts): Quality: Opus, no call. Economy: one small-model call, doubt is
 *  Sonnet. Balanced: two calls at once, Sonnet only when both pick it. Fail safe: Opus. */
async function routeStart(taskId: string) {
  const t = getTask(taskId);
  if (!t || t.route?.pick !== 'pending') return;
  const mode = routeModeOf(getSettings().routeMode);
  const calls = routeCalls(mode);
  let p: { model: 'opus' | 'sonnet'; reason: string };
  if (!calls) p = { model: 'opus', reason: 'Quality mode runs every task on Opus.' };
  else {
    let text = '';
    let late = false;
    try {
      const ask = () => askSmall(routeSystemFor(mode), routePrompt(t), t).catch(() => '');
      const answers = await within(Promise.all(Array.from({ length: calls }, ask)), ROUTE_TIMEOUT_MS);
      const got = answers.filter(Boolean);
      // One answer alone counts as it is.
      text = got.length > 1 ? JSON.stringify(combinePicks(parsePickIn(mode, got[0]), parsePickIn(mode, got[1]))) : (got[0] ?? '');
    } catch (e) {
      late = (e as Error).message === 'timeout';
    }
    p = late ? { model: 'opus', reason: 'The router did not answer in time, so the task runs on Opus.' } : text ? parsePickIn(mode, text) : { model: 'opus', reason: 'The router gave no answer, so the task runs on Opus.' };
  }
  const now = getTask(taskId);
  // The person picked a model by hand meanwhile (route cleared): theirs wins.
  if (!now || now.route?.pick !== 'pending') return;
  updateTask(taskId, { model: p.model, route: { pick: p.model, reason: p.reason, errors: 0, turns: 0 } });
  activity(taskId, 'provider', pickText(p.model, p.reason));
  logRoute({ task: taskId, owner: now.owner ?? null, event: 'pick', model: p.model, mode, reason: p.reason, title: now.title });
}

/** A routed Sonnet task moves up to Opus for the rest of the task. False when it is not one (or not on Claude now). */
function routeUp(taskId: string, why: string): boolean {
  const t = getTask(taskId);
  if (!t || t.route?.pick !== 'sonnet' || getProvider(t.provider).kind !== 'claude') return false;
  updateTask(taskId, { model: 'opus', route: { ...t.route, pick: 'opus', up: true, errors: 0 } });
  activity(taskId, 'provider', upText(why));
  logRoute({ task: taskId, owner: t.owner ?? null, event: 'up', model: 'opus', mode: routeModeOf(getSettings().routeMode), reason: why, title: t.title });
  return true;
}

/** A turn of a routed Sonnet task ended well: counts it, and after EARLY_CHECK_TURN turns a small call looks once at
 *  the conversation (is the task bigger or harder than it looked?) and moves it up to Opus when it is. */
async function routeTurnDone(taskId: string) {
  const t = getTask(taskId);
  if (!t?.route || t.route.pick !== 'sonnet') return;
  const turns = (t.route.turns ?? 0) + 1;
  const due = earlyCheckDue(t.route, turns);
  updateTask(taskId, { route: { ...t.route, turns, ...(due ? { checked: true } : {}) } });
  if (!due) return;
  const text = await within(askSmall(earlySystem, earlyPrompt(t, transcript(taskId, 14000)), t), ROUTE_TIMEOUT_MS).catch(() => '');
  const r = parseEarly(text);
  const now = getTask(taskId);
  if (!now?.route || now.route.pick !== 'sonnet') return;
  if (r.up) routeUp(taskId, `early check: ${r.reason}`);
  else if (text) logRoute({ task: taskId, owner: now.owner ?? null, event: 'early-keep', model: 'sonnet', mode: routeModeOf(getSettings().routeMode), reason: 'early check kept Sonnet', title: now.title });
}

/** Counts turn errors in a row on a routed Sonnet task; two in a row move it up to Opus (the retry runs there). */
function routeErrors(taskId: string, failed: boolean) {
  const t = getTask(taskId);
  if (!t?.route || t.route.pick !== 'sonnet') return;
  const errors = failed ? (t.route.errors ?? 0) + 1 : 0;
  if (errors === (t.route.errors ?? 0)) return;
  updateTask(taskId, { route: { ...t.route, errors } });
  const why = upgradeReason({ ...t.route, errors }, { errors });
  if (why) routeUp(taskId, why);
}

function within<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    timer.unref();
    p.then((v) => (clearTimeout(timer), resolve(v)), (e) => (clearTimeout(timer), reject(e)));
  });
}

class JudgeTimeout extends Error {}

async function judge(task: Task, kind: 'ask' | 'done' | 'stop'): Promise<Decision> {
  const n = ownerName(task);
  const situation =
    kind === 'done'
      ? `The agent called report_done (it says the task is finished; see the last [agent reports done]). "continue" sends it back to work; "escalate" shows the result to ${n}.`
      : kind === 'ask'
        ? `The agent called ask_user (it asks ${n} something; see the last [agent asks ${n}]). "answer" replies in ${n}'s place; "escalate" shows the question to ${n}.`
        : `The agent ended its turn with plain text. Plain text is a normal reply, not a missing card. "escalate" (${n} reads the text) when it answers ${n}, reports a result, or says what it needs from ${n}; "continue" only when it clearly stopped in the middle of work it can do itself (it announced a next step, asked "should I go on?", reported progress).`;
  const prompt = `Task title: ${task.title}\nWorking folder: ${task.cwd}\n\nTask as ${n} wrote it:\n${task.prompt}\n\nConversation so far (oldest first, long parts cut):\n${transcript(task.id)}\n\nNow: ${situation}\nDecide. Reply with the JSON object only.`;
  let text = '';
  const abort = new AbortController();
  judging.get(task.id)?.abort();
  judging.set(task.id, abort);
  let timer: NodeJS.Timeout | undefined;
  // Also when the provider ignores the abort (a hung SSH spawn, a stuck process): the race ends the wait.
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new JudgeTimeout()); // first: the abort below also ends the race through `stopped`
      abort.abort();
    }, JUDGE_TIMEOUT_MS);
    timer.unref();
  });
  const stopped = new Promise<never>((_, reject) => abort.signal.addEventListener('abort', () => reject(abort.signal.reason), { once: true }));
  stopped.catch(() => {});
  try {
    text = await Promise.race([oneShot(task, { system: orchestratorSystem(n), prompt, readFiles: true, maxTurns: 10, abort, model: judgeModel(providerOf(task).kind, task.model) }), timedOut, stopped]);
  } catch (err) {
    if (err instanceof JudgeTimeout) return { action: 'escalate', message: '', reason: `The orchestrator did not decide within ${Math.round(JUDGE_TIMEOUT_MS / 1000)} s, so the task waits for you.` };
    if (abort.signal.aborted) return { action: 'escalate', message: '', reason: 'Stopped while the orchestrator was deciding.' };
    return { action: 'escalate', message: '', reason: `Orchestrator failed: ${err instanceof Error ? err.message : String(err)}` };
  } finally {
    clearTimeout(timer);
    if (judging.get(task.id) === abort) judging.delete(task.id);
  }
  const match = text.match(/\{[\s\S]*\}/);
  try {
    const d = JSON.parse(match ? match[0] : text) as Decision;
    if (!['continue', 'answer', 'escalate'].includes(d.action)) throw new Error('bad action');
    return { action: d.action, message: d.message ?? '', reason: d.reason ?? '', stuck: d.stuck === true, bug: typeof d.bug === 'string' && d.bug.trim() ? d.bug.trim().slice(0, 500) : undefined };
  } catch {
    return { action: 'escalate', message: '', reason: 'The orchestrator gave no clear decision.' };
  }
}

const briefing = new Set<string>();

/** Writes a one-sentence summary of the task (task.brief) with a small model. */
export async function summarize(taskId: string) {
  const task = getTask(taskId);
  if (!task || task.brief || briefing.has(taskId)) return;
  briefing.add(taskId);
  let text = '';
  try {
    text = await oneShot(task, {
      system: 'You summarize task requests in one plain sentence.',
      prompt: `Task as ${ownerName(task)} wrote it:\n${task.prompt.slice(0, 6000)}\n\nWrite one short English sentence (max 25 words) that says what the task is. Reply with the sentence only.`,
      small: true,
      maxTurns: 1,
    });
  } catch {
    // No summary: the panel shows the start of the task text instead.
  } finally {
    briefing.delete(taskId);
  }
  const brief = text.trim().replace(/^["']|["']$/g, '').slice(0, 300);
  if (brief && getTask(taskId)) updateTask(taskId, { brief });
}

/** Renames a task that waits in Later to why it waits (remindTask in routes/tasks.ts), with an activity row. */
export function renameForLater(taskId: string, title: string) {
  const t = getTask(taskId);
  const clean = title.trim().replace(/\s+/g, ' ').slice(0, 90);
  if (!t || !clean || clean === t.title) return;
  updateTask(taskId, { title: clean });
  activity(taskId, 'rename', `Renamed for Later: “${clean}”`);
}

const laterTitling = new Set<string>();

/**
 * A reminder without a title of its own (the person's quick pick, an agent's remind without `title`): a small model
 * reads the chat and writes why the task comes back, so the Later list shows reasons, not the first prompt. Keeps the
 * title when it already says that, and leaves it alone when the person renamed or the reminder ended meanwhile.
 */
export async function laterTitle(taskId: string, reply?: string) {
  const task = getTask(taskId);
  if (!task || laterTitling.has(taskId) || task.incognito) return;
  laterTitling.add(taskId);
  const before = task.title;
  let text = '';
  try {
    text = await oneShot(task, {
      system: 'You write short titles for tasks in a to-do app. Reply with the title only.',
      prompt: `${ownerName(task)} set this task aside for later (a reminder). In the Later list its title must say why to look at it again: what is still open or what we wait for, not what the task was at the start.\n\nCurrent title: ${before}\n${reply ? `What the agent will do when the reminder is due: ${reply}\n` : ''}\nConversation (oldest first, long parts cut):\n${transcript(taskId, 8000)}\n\nWrite the title: 3-7 words, at most 60 characters, in the language ${ownerName(task)} writes in, no quotes, no date. If the current title already says why, repeat it unchanged.`,
      small: true,
      maxTurns: 1,
    });
  } catch {
    return; // No new title: it keeps the old one.
  } finally {
    laterTitling.delete(taskId);
  }
  const title = text.trim().split('\n')[0].replace(/^["'“„]+|["'”“]+$/g, '').trim();
  const now = getTask(taskId);
  if (!title || title.length > 90 || !now?.remindAt || now.title !== before) return;
  renameForLater(taskId, title);
}

/** The "Stopped" row, naming who stopped the task when it was not its own person. */
function stoppedRow(taskId: string) {
  const by = stoppedBy.get(taskId);
  stoppedBy.delete(taskId);
  activity(taskId, 'stop', 'Stopped', { by });
}

export function stop(taskId: string, by?: ActBy) {
  if (by) stoppedBy.set(taskId, by);
  else stoppedBy.delete(taskId);
  // After a turn the orchestrator may be deciding (no run then): the stop ends it and afterTurn respects it.
  stoppedAt.set(taskId, Date.now());
  judging.get(taskId)?.abort();
  const run = running.get(taskId);
  if (!run) return;
  run.inbox.settle();
  run.inbox.unread.clear();
  run.inbox.late.length = 0;
  run.abort.abort();
  // Multiplayer: the session runs as another user; only the wrapper can end its unit (also its children).
  if (run.unit) stopRunAs(run.unit).catch(() => {});
}

// ---- Rewind, fork, cancel a queued message (the message actions of Claude Code) ----

type UserEv = Extract<ChatEvent, { kind: 'user' }>;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Tasks in a rewind: new turns wait until it is over (two processes on one session, or files changing under a turn). */
const rewinding = new Map<string, Promise<unknown>>();
/** When a task was last rewound: an orchestrator decision from before it is dropped. */
const rewoundAt = new Map<string, number>();
async function untilRewound(taskId: string) {
  for (let p = rewinding.get(taskId); p; p = rewinding.get(taskId)) await p.catch(() => {});
}

/** A user message the person can go back to: it went into the task's current Claude Code session. */
function rewindable(task: Task, eventId: string): UserEv {
  const ev = getEvents(task.id).find((e) => e.id === eventId);
  if (!ev || ev.kind !== 'user' || !ev.uuid || ev.queued) throw new Error('Taskdesk cannot go back to this message (it is from before Taskdesk kept checkpoints, or the agent has not read it yet).');
  if (!task.sessionId || (ev.sessionId && ev.sessionId !== task.sessionId)) throw new Error('This message is from an earlier session of this task (it moved to another place or model), so Taskdesk cannot go back to it.');
  return ev;
}

/** Runs `fn` with the task's session open but idle (no prompt): for control requests such as rewindFiles. */
async function withSession<T>(task: Task, fn: (q: ReturnType<typeof query>) => Promise<T>): Promise<T> {
  if (!task.sessionId) throw new Error('The session has not started yet.');
  const provider = providerOf(task);
  const noRewind = unsupported(engineOf(provider), 'rewind', provider.name);
  if (noRewind) throw new Error(noRewind);
  // On another place the session and its checkpoints are in the mirror there: Claude Code runs there, as for a turn.
  const place = placeOf(task);
  const remote = isRemote(place);
  // The person's own Mac: the session runs there through the Mac channel, as for a turn.
  const onMac = isMacPlace(place);
  const owner = isMultiplayer() ? taskOwner(task) : null;
  const login = provider.kind === 'claude' ? await turnLogin(owner, task) : { env: {}, account: null };
  const own = sessionOn(provider, task.model, owner, place);
  if (own) Object.assign(login.env, own.secrets);
  const incog = !!task.incognito;
  const spawner = owner && !onMac ? await ownerSpawner(owner, task.id, incog ? INCOGNITO_HOME : task.cwd, login.env, undefined, `${unitForTask(task.id)}-ctl`, incog ? boxFor(task.id) : undefined) : null;
  const cwd = incog ? INCOGNITO_HOME : remote ? await remoteCwd(place, task.cwd) : onMac ? macCwd(owner?.id ?? null, task.cwd) : task.cwd;
  const secrets: PlaceSecrets = remote ? { claude: provider.kind !== 'claude' ? null : isServer() ? (login.env.CLAUDE_CODE_OAUTH_TOKEN ?? null) : await placeClaudeToken(), gh: null, api: login.env.ANTHROPIC_API_KEY ?? null } : { claude: null, gh: null };
  const settings = own ? own.settings : claudeSettings(provider);
  const inbox = new Inbox();
  const q = query({
    prompt: inbox,
    options: {
      cwd,
      model: task.model,
      resume: task.sessionId,
      enableFileCheckpointing: true,
      pathToClaudeCodeExecutable: CLAUDE_BIN,
      permissionMode: 'bypassPermissions',
      allowDangerouslySkipPermissions: true,
      settingSources: [],
      strictMcpConfig: true,
      mcpServers: {},
      env: { ...(owner ? sdkEnv() : providerEnv(provider, task.model, login.env)), ...taskCompactEnv(windowOf(task)), TASKDESK_TASK: task.id, ...botLevelEnv(task) },
      ...(settings ? { settings } : {}),
      ...(remote ? { spawnClaudeCodeProcess: remoteSpawner(place, cwd, secrets, (d) => /error/i.test(d) && console.error(`[${task.id}@${place.id}] ${d.trim()}`)) } : {}),
      ...(onMac ? { spawnClaudeCodeProcess: macSpawner(owner?.id ?? null, task.id, cwd, provider.kind === 'claude' ? (login.env.CLAUDE_CODE_OAUTH_TOKEN ?? null) : null, login.env.ANTHROPIC_API_KEY ?? null) } : {}),
      ...(spawner ? { spawnClaudeCodeProcess: spawner.spawn } : {}),
    },
  });
  const drained = (async () => {
    for await (const _ of q as AsyncIterable<SDKMessage>);
  })().catch(() => {});
  try {
    return await fn(q);
  } finally {
    inbox.close();
    await Promise.race([drained, wait(10_000)]);
    q.close();
  }
}

/** The entry before a message in the session. Local sessions: from the session file (it is the truth: a stopped turn,
 *  a compaction or a message folded into a running turn all show there). Else from what the chat event recorded.
 *  null: the message started the session. undefined: not known. */
async function parentOf(task: Task, ev: UserEv): Promise<string | null | undefined> {
  const local = !isMultiplayer() && !isRemote(getPlace(task.place)) && !isMacPlace(getPlace(task.place)) && !!task.sessionId;
  if (!local) return ev.parentUuid;
  const msgs = await getSessionMessages(task.sessionId!, { dir: task.cwd }).catch(() => null);
  if (!msgs) return ev.parentUuid;
  const i = msgs.findIndex((m) => m.uuid === ev.uuid);
  if (i > 0) return msgs[i - 1].uuid;
  if (i < 0) return undefined;
  // First in the file: the start of the session only when no earlier message of the person went into it (else a
  // compaction cut the file's view).
  const earlier = getEvents(task.id).filter((e): e is UserEv => e.kind === 'user' && !!e.uuid && e.at < ev.at && (!e.sessionId || e.sessionId === task.sessionId));
  return earlier.length ? undefined : null;
}

export type FilesPreview = { canRewind: boolean; error?: string; filesChanged?: string[]; insertions?: number; deletions?: number };
export type RewindPreview = { files: FilesPreview; conversation: { ok: boolean; error?: string; later: number } };

/** What going back to a message would do: the files that would change, and whether the conversation can go back. */
export async function rewindPreview(taskId: string, eventId: string): Promise<RewindPreview> {
  const task = getTask(taskId);
  if (!task) throw new Error('No such task.');
  const ev = rewindable(task, eventId);
  const list = getEvents(taskId);
  const later = list.length - list.findIndex((e) => e.id === eventId);
  let files: FilesPreview;
  try {
    const live = running.get(taskId)?.q;
    files = live ? await live.rewindFiles(ev.uuid!, { dryRun: true }) : await withSession(task, (q) => q.rewindFiles(ev.uuid!, { dryRun: true }));
  } catch (e) {
    files = { canRewind: false, error: e instanceof Error ? e.message : String(e) };
  }
  const parent = await parentOf(task, ev);
  const conversation = parent === undefined ? { ok: false, error: 'Taskdesk does not know where this message sits in the session.', later } : { ok: true, later };
  return { files, conversation };
}

/**
 * Go back to before a message of the person: restore the code (the files the agent changed since then), the
 * conversation (the agent forgets the message and everything after it; the chat hides it), or both. A running turn
 * stops first. Returns the message text, so the person can edit it and send it again.
 */
export async function rewind(taskId: string, eventId: string, opts: { code: boolean; conversation: boolean }) {
  if (rewinding.has(taskId)) throw new Error('A rewind of this task is already running.');
  const p = doRewind(taskId, eventId, opts);
  rewinding.set(taskId, p);
  try {
    return await p;
  } finally {
    rewinding.delete(taskId);
    rewoundAt.set(taskId, Date.now());
  }
}

async function doRewind(taskId: string, eventId: string, opts: { code: boolean; conversation: boolean }) {
  let task = getTask(taskId);
  if (!task) throw new Error('No such task.');
  const ev = rewindable(task, eventId);
  if (!opts.code && !opts.conversation) throw new Error('Nothing to restore.');
  const parent = opts.conversation ? await parentOf(task, ev) : null;
  if (opts.conversation && parent === undefined) throw new Error('Taskdesk does not know where this message sits in the session, so it cannot rewind the conversation. Restoring the code still works.');
  if (running.has(taskId)) {
    stop(taskId);
    for (let i = 0; i < 150 && running.has(taskId); i++) await wait(100);
    if (running.has(taskId)) throw new Error('The agent did not stop. Try again.');
    task = getTask(taskId)!;
  }
  // What leaves the chat: the message (and the messages sent with it as one) and everything after it, as it is now.
  const list = getEvents(taskId);
  const from = list.findIndex((x) => x.kind === 'user' && (x.id === eventId || x.uuid === ev.uuid));
  const hide = from < 0 ? [] : list.slice(from).map((x) => x.id);
  let files: FilesPreview | null = null;
  if (opts.code) {
    files = await withSession(task, async (q) => {
      const dry = await q.rewindFiles(ev.uuid!, { dryRun: true });
      if (!dry.canRewind) return dry;
      const real = await q.rewindFiles(ev.uuid!);
      return real.canRewind ? dry : real;
    });
    if (!files.canRewind) throw new Error(files.error ?? 'There is no checkpoint for this message, so the code stays as it is.');
  }
  if (opts.conversation) {
    for (const id of hide) patchEvent(taskId, id, { hidden: 'rewound' });
    updateTask(taskId, parent ? { resumeAt: parent, lastUuid: parent } : { sessionId: null, resumeAt: null, lastUuid: null });
  }
  const n = files?.filesChanged?.length ?? 0;
  const code = opts.code ? (n ? `restored ${n} ${n === 1 ? 'file' : 'files'} (+${files?.insertions ?? 0} −${files?.deletions ?? 0})` : 'no file changed since then') : '';
  const first = ev.text.split('\n')[0].slice(0, 80);
  const text = opts.conversation
    ? `Rewound to before “${first}”${code ? `; ${code}` : '; the code stays as it is'}.`
    : `Restored the code to before “${first}”: ${code}. The conversation stays.`;
  addEvent(taskId, { kind: 'status', text });
  updateTask(taskId, { status: 'input', pending: 'reply', autoTurns: 0 });
  return { text: ev.text, files };
}

/** The session of a fork that starts at a message: a copy of the conversation before it (local sessions only). null:
 *  a fresh session (the message was the first one, or the session file is not on this machine). */
export async function forkAt(taskId: string, eventId: string): Promise<{ sessionId: string | null; lastUuid: string | null }> {
  const task = getTask(taskId);
  if (!task) throw new Error('No such task.');
  const ev = getEvents(taskId).find((e) => e.id === eventId);
  if (!ev || ev.kind !== 'user') throw new Error('No such message.');
  if (!ev.uuid || !task.sessionId || (ev.sessionId && ev.sessionId !== task.sessionId) || isMultiplayer() || isRemote(getPlace(task.place)) || isMacPlace(getPlace(task.place)) || !can(engineOf(getProvider(task.provider)), 'forkSession')) return { sessionId: null, lastUuid: null };
  const parent = await parentOf(task, ev);
  if (!parent) return { sessionId: null, lastUuid: null };
  try {
    const forked = await forkSession(task.sessionId, { dir: task.cwd, upToMessageId: parent, title: `Taskdesk: ${task.title} (fork)` });
    const msgs = await getSessionMessages(forked.sessionId, { dir: task.cwd }).catch(() => []);
    return { sessionId: forked.sessionId, lastUuid: msgs[msgs.length - 1]?.uuid ?? null };
  } catch (e) {
    console.error(`[${taskId}] fork failed: ${e instanceof Error ? e.message : String(e)}`);
    return { sessionId: null, lastUuid: null };
  }
}

/** The conversation of a task as a handover note for a new session (a fork without a session copy). */
export const handoverNote = (taskId: string, from: string) =>
  `[Taskdesk: this task is a fork of the task “${from}”. This is a new session; the conversation so far (oldest first, long parts cut):\n${transcript(taskId, 12000)}\n]`;

/** Cancels a message the person sent while the agent worked and that it has not read yet. */
export async function cancelQueued(taskId: string, eventId: string) {
  const ev = getEvents(taskId).find((e) => e.id === eventId);
  if (!ev || ev.kind !== 'user' || !ev.queued) throw new Error('The agent already read this message.');
  const run = running.get(taskId);
  let ok = false;
  if (run) {
    const late = run.inbox.late.findIndex((p) => p.evIds.includes(eventId));
    if (late >= 0) {
      run.inbox.late.splice(late, 1);
      ok = true;
    } else if (ev.uuid && run.inbox.unpush(ev.uuid)) ok = true;
    else if (ev.uuid && run.inbox.unread.has(ev.uuid) && run.q) {
      const q = run.q as unknown as { cancelAsyncMessage(uuid: string): Promise<boolean> };
      ok = await q.cancelAsyncMessage(ev.uuid).catch(() => false);
      if (ok) run.inbox.unread.delete(ev.uuid);
    }
    // The turn may have waited only for this message: it can end now.
    if (ok) closeWhenSettled(run);
  }
  if (!ok) {
    // No session holds it (it ended, or the service restarted): nothing will read it any more.
    if (!run) ok = true;
    else throw new Error('The agent already read this message.');
  }
  patchEvent(taskId, eventId, { hidden: 'cancelled', queued: false });
}

/** "Send now" for a queued message: the agent stops its current step (a long command, a wait) and reads the queued
 *  messages at once, in their order, as the next turn of the same session. Claude sessions only. */
export async function sendNow(taskId: string, eventId: string) {
  const ev = getEvents(taskId).find((e) => e.id === eventId);
  if (!ev || ev.kind !== 'user' || !ev.queued) throw new Error('The agent already read this message.');
  if ((ev as SessionRef).sendingNow) return; // pressed twice (or on two devices): it is on its way already
  const run = running.get(taskId);
  if (!run) throw new Error('The agent is not working: the message starts its next turn by itself.');
  if (!run.q) throw new Error('Send now works for Claude sessions only.');
  const q = run.q as unknown as { cancelAsyncMessage(uuid: string): Promise<boolean>; interrupt(): Promise<unknown> };
  // Every message the CLI has not read yet comes out of the session, in order, and waits for the next turn.
  const moved: Pushed[] = [];
  for (const [uuid, p] of [...run.inbox.unread]) {
    const ok = run.inbox.unpush(uuid) || (await q.cancelAsyncMessage(uuid).catch(() => false));
    if (!ok) continue; // the CLI read it meanwhile: it is in the conversation already
    run.inbox.unread.delete(uuid);
    moved.push(p);
  }
  run.inbox.late.unshift(...moved);
  if (!run.inbox.late.length) throw new Error('The agent already read this message.');
  // Still unread until the next turn starts, but on its way: the clients show "Sending now…" instead of Send now / Cancel.
  for (const p of run.inbox.late) for (const id of p.evIds) patchEvent(taskId, id, { queued: true, sendingNow: true });
  const owner = getTask(taskId);
  const note = `[Taskdesk: ${owner ? ownerName(owner) : 'The person'} stopped your current step to send this now. A command that was running was ended; start it again only if it is still needed.]`;
  run.inbox.late[0] = { ...run.inbox.late[0], text: `${note}\n\n${run.inbox.late[0].text}` };
  if (run.idle) {
    // Between turns (only waiting for background agents): no step to stop; the CLI reads them at once.
    for (const p of run.inbox.late.splice(0)) run.inbox.push(p.text, p.evIds, false);
    return;
  }
  run.sendNow = true;
  activity(taskId, 'stop', 'Sent now: the current step was stopped');
  await q.interrupt().catch((e: Error) => console.error(`[${taskId}] interrupt failed: ${e.message}`));
}

export function isRunning(taskId: string) {
  return running.has(taskId);
}

// ---- Service stop (server mode): end sessions at a safe point, go on after the restart ----

/** The service stops: no new sessions; running ones end after their current tool call (drain). */
let draining = false;
export const isDraining = () => draining;
/** The ends of the sessions parked by the drain (their processes stop). */
const ends: Promise<void>[] = [];

/**
 * Open tool calls of the main thread: a tool_use of the assistant opens one, its tool_result closes it. Subagents'
 * own calls (parent_tool_use_id) do not count: the Agent call that started them stays open until it returns.
 */
export function trackTools(open: Set<string>, m: SDKMessage) {
  if ((m.type !== 'assistant' && m.type !== 'user') || m.parent_tool_use_id) return;
  const content = (m.message as { content?: unknown }).content;
  if (!Array.isArray(content)) return;
  for (const b of content as { type?: string; id?: string; tool_use_id?: string }[]) {
    if (m.type === 'assistant' && b.type === 'tool_use' && b.id) open.add(b.id);
    if (m.type === 'user' && b.type === 'tool_result' && b.tool_use_id) open.delete(b.tool_use_id);
  }
}

/**
 * Ends a session for the restart: the task stays busy (recover() goes on with it), the messages it did not read yet
 * wait in the task's queue. Ends the process (multiplayer: its whole unit) and waits until it is gone.
 */
async function park(taskId: string, run: Run): Promise<void> {
  if (run.parked) return;
  run.parked = true;
  const t = getTask(taskId);
  const pending = [...run.inbox.unread.values(), ...run.inbox.late];
  if (t) updateTask(taskId, { busy: true, queue: [...t.queue, ...pending.map((p) => ({ text: p.text, mode: run.mode }))] });
  run.inbox.settle();
  run.inbox.unread.clear();
  run.inbox.late.length = 0;
  run.inbox.close();
  run.abort.abort();
  if (run.unit) await stopRunAs(run.unit).catch((e) => console.error(String(e)));
}

/**
 * The service stops (SIGTERM in server mode): no new turns start, and each running session ends as soon as no tool
 * call runs, so a build or a test the agent started finishes and its result is saved in the session. After `maxMs`
 * the rest end where they are (as before). The tasks stay busy: recover() resumes them after the restart. Turns
 * that end by themselves in the meantime finish as usual.
 */
export async function drain(maxMs: number): Promise<{ parked: number; forced: number }> {
  draining = true;
  if (timer) clearInterval(timer);
  timer = null;
  const all = running.size;
  let forced = 0;
  const end = (id: string, run: Run) => {
    if (run.parked) return;
    if (run.tools.size) forced++;
    ends.push(park(id, run));
  };
  // Idle sessions (a turn ended, a background subagent works) and the ones between tool calls end now.
  for (const [id, run] of running) if (!run.tools.size) end(id, run);
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline && [...running.values()].some((r) => !r.parked)) {
    // readSession parks a session at its next safe point; this only waits.
    for (const [id, run] of running) if (!run.parked && !run.tools.size) end(id, run);
    await wait(250);
  }
  for (const [id, run] of running) end(id, run);
  await Promise.race([Promise.all(ends), new Promise((r) => setTimeout(r, 30_000).unref())]);
  return { parked: all - forced, forced };
}

/** A task in Working that never got a session or a turn: the start of a new task was cut off by a restart. */
export function neverStarted(t: Pick<Task, 'status' | 'busy' | 'sessionId' | 'pending' | 'queue'>): boolean {
  return t.status === 'working' && !t.busy && !t.sessionId && !t.pending && !t.queue.length;
}

/** After a service restart: tasks that were mid-turn go on. */
export function recover() {
  // A card changed while the service was down: the lists need Task.asking right.
  for (const t of listTasks()) if (t.status !== 'archived') syncAsking(t.id);
  // Voice messages the agent had not read yet (their transcript was not ready): they go out when it is.
  const voiced = new Set<string>();
  for (const t of listTasks()) {
    if (t.status === 'archived') continue;
    for (const ev of getEvents(t.id)) {
      if (ev.kind !== 'user' || ev.voice?.state !== 'pending') continue;
      voiced.add(t.id);
      void resumeVoice(t.id, ev);
    }
  }
  // Tasks that waited for the person's Mac: on when it connects (onMacReady), under Needs you after the wait.
  for (const t of listTasks())
    if (t.macWait && !t.busy && t.status !== 'archived') {
      armMacWait(t.id);
      // A move to the server that was due: after the grace (counted from this start), unless the Mac is back.
      if (failOverAllowed(t)) armFailover(t.id, macFailoverIn(macAwayFor(t.owner ?? null)));
    }
  for (const t of listTasks()) {
    if (voiced.has(t.id) && !t.busy) continue;
    if (neverStarted(t) && !t.prompt.trim()) {
      // A new task from a voice message whose text was not ready yet when the service stopped.
      addEvent(t.id, { kind: 'status', text: 'Taskdesk restarted before this voice message reached the agent. Send it again.' });
      updateTask(t.id, { status: 'input', pending: 'stopped' });
      continue;
    }
    if (neverStarted(t)) {
      // The service stopped while Taskdesk chose the folder or place of a new task (that step lives only in memory):
      // start it now where it is, else it stays in Working without a session for good.
      addEvent(t.id, { kind: 'status', text: 'Taskdesk restarted before this task started: it starts in the folder it has now.' });
      void send(t.id, t.prompt, 'continue', 'person', undefined, { person: t.createdBy?.kind === 'person' ? t.createdBy.person : (t.owner ?? null) });
      continue;
    }
    if (!t.busy) continue;
    updateTask(t.id, { busy: false });
    const queued = t.queue.map((q) => q.text);
    updateTask(t.id, { queue: [] });
    // Multiplayer: the session's unit is not bound to the service. One left from a crash (the service died without a
    // drain) ends first, so the old and the new session never run side by side.
    const stale = isMultiplayer() && t.owner ? stopRunAs(unitForTask(t.id)).catch((e) => console.error(String(e))) : Promise.resolve();
    // A busy task was in a turn, also when it already asked the person and kept working: it goes on where it stopped.
    if (t.status === 'archived') continue;
    // Read before send(): the task object is live and send() sets it to working.
    const asked = t.status === 'input' && t.pending === 'ask' && openAsks(t.id).length > 0;
    const note = `The Taskdesk service restarted while you were working. Check where you stopped and continue.${stillOpen(t.id)}`;
    void stale.then(() => {
      // Incognito: only the person's own words (or one neutral line) reach the agent.
      if (t.incognito) void send(t.id, queued.length ? queued.join('\n\n') : INCOGNITO_CONTINUE, 'continue', 'system', undefined, { verbatim: true });
      else void send(t.id, note + whileWorked(t, queued), 'continue', 'system');
      // Its open question still waits for the person: keep the task under Needs input while it works.
      if (asked) updateTask(t.id, { status: 'input', pending: 'ask' });
    });
  }
}

/** The messages that came while the service restarted: the person's, and the prompts of scheduled runs (never "the
 *  person wrote" for those). */
export function whileWorked(t: Pick<Task, 'workflow' | 'owner'>, queued: string[], n = ownerName(t as Task)): string {
  if (!queued.length) return '';
  const prompts = (t.workflow?.jobs ?? []).map((j) => j.prompt.trim());
  const runs = queued.filter((q) => prompts.some((p) => q.trim().startsWith(p)));
  const own = queued.filter((q) => !runs.includes(q));
  return (own.length ? `\n\n${n} wrote while you worked:\n${own.join('\n\n')}` : '') + (runs.length ? `\n\nA scheduled run of this workflow came due while you worked:\n${runs[0]}` : '');
}

/**
 * After a switch: tasks stopped by a usage limit go on. A Claude account switch only resumes the tasks on Claude;
 * a provider the person picks in ⇧A (move: true) also takes over the limited tasks of other providers.
 */
export function resumeLimited(to: { provider: string; model: string }, move = false, note?: string, auto = false): number {
  let n = 0;
  const p = getProvider(to.provider);
  // Multiplayer: a switch by a person (or their agent) only moves their own tasks.
  const person = currentPerson();
  for (const t of listTasks()) {
    if (t.pending !== 'limit' || t.status === 'archived' || running.has(t.id)) continue;
    if (person && t.owner !== person) continue;
    // Server multiplayer: only tasks whose owner has a usable account now (else the turn would stop again at once).
    if (auto && isMultiplayer() && t.owner && (t.provider || 'claude') === p.id && p.kind === 'claude' && !accountReadyFor(t.owner)) continue;
    const same = (t.provider || 'claude') === p.id;
    if (!same && !move) continue;
    // Off Claude because of the limit: back to it later (returnFromLimit).
    const from = !same && getProvider(t.provider).kind === 'claude' && p.kind !== 'claude' ? (t.limitFrom ?? { provider: t.provider || 'claude', model: t.model }) : null;
    // An automatic task on OpenRouter gets the open model of its tier (openmodels.ts): simple work the cheap one.
    const model = !same && t.route && p.kind === 'openrouter' ? openModel(t.route.pick === 'sonnet' ? 'cheap' : 'best') : to.model;
    updateTask(t.id, { limitResetsAt: null, ...(same ? {} : { provider: p.id, model, limitFrom: from }) });
    void send(t.id, same && note ? note : same ? `The ${p.kind === 'claude' ? 'Claude account' : 'provider'} was switched after the usage limit. Continue where you stopped.` : `${ownerName(t)} moved this task to ${p.name} after the usage limit. Continue where you stopped.`, 'continue', 'system');
    n++;
  }
  return n;
}

/** Server mode with auto-switch: tasks on Claude that wait at a usage limit go on as soon as an account is usable
 * (another account after a switch, or the same one after its reset). Returns how many went on. */
export function resumeOnServerAccount(): number {
  if (!isServer() || !autoSwitchOn() || !serverAccountReady()) return 0;
  returnFromLimit();
  if (!listTasks().some((t) => t.pending === 'limit' && t.status !== 'archived' && !running.has(t.id) && getProvider(t.provider).kind === 'claude')) return 0;
  return resumeLimited({ provider: 'claude', model: 'opus' }, false, 'Taskdesk can go on with a Claude account again (another account, or the limit is over). Continue where you stopped.', true);
}

/** Tasks that moved off Claude only because of a usage limit (limitFrom) go back to their Claude model as soon as their
 * owner has a usable account again: between turns, so a running turn ends on the provider it started on. The next turn
 * starts a Claude session with a handover of the chat (runTurn). Returns how many went back. */
export function returnFromLimit(): number {
  let n = 0;
  for (const t of listTasks()) {
    if (!t.limitFrom || t.status === 'archived' || running.has(t.id)) continue;
    const back = getProvider(t.limitFrom.provider);
    if (back.id !== t.limitFrom.provider || back.kind !== 'claude') {
      updateTask(t.id, { limitFrom: null });
      continue;
    }
    // The Mac goes back after the reset it was told (`until`); a move by hand there (no `until`) stays.
    if (isServer() ? !claudeReadyFor(t.owner ?? null) : !(t.limitFrom.until && Date.now() >= t.limitFrom.until)) continue;
    updateTask(t.id, { provider: back.id === 'claude' ? undefined : back.id, model: t.limitFrom.model, limitFrom: null });
    activity(t.id, 'provider', `Back on ${back.name} (${t.limitFrom.model}): a Claude account has room again`);
    // It waited for a limit on the other provider too: it goes on now.
    if (t.pending === 'limit') {
      updateTask(t.id, { limitResetsAt: null });
      void send(t.id, 'A Claude account has room again, so this task is back on Claude. Continue where you stopped.', 'continue', 'system');
    }
    n++;
  }
  return n;
}

// ---- Remind and workflows: Taskdesk's own clock (session crons die with the session process) ----

/** Next time (ms) a 5-field cron matches, after `from`. Local time. Null when the cron is invalid. */
export function nextCron(expr: string, from: number): number | null {
  const f = expr.trim().split(/\s+/);
  if (f.length !== 5) return null;
  const parse = (field: string, min: number, max: number): Set<number> | null => {
    const out = new Set<number>();
    for (const part of field.split(',')) {
      const m = part.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
      if (!m) return null;
      const step = m[2] ? Number(m[2]) : 1;
      let lo = min;
      let hi = max;
      if (m[1] !== '*') {
        const [a, b] = m[1].split('-').map(Number);
        lo = a;
        hi = b ?? (m[2] ? max : a);
      }
      if (step < 1 || lo < min || hi > max || lo > hi) return null;
      for (let v = lo; v <= hi; v += step) out.add(v);
    }
    return out;
  };
  const min = parse(f[0], 0, 59);
  const hour = parse(f[1], 0, 23);
  const dom = parse(f[2], 1, 31);
  const mon = parse(f[3], 1, 12);
  const dow = parse(f[4].replace(/\b7\b/g, '0'), 0, 6);
  if (!min || !hour || !dom || !mon || !dow) return null;
  const domAny = f[2] === '*';
  const dowAny = f[4] === '*';
  const d = new Date(from);
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  for (let i = 0; i < 200_000; i++) {
    if (!mon.has(d.getMonth() + 1)) {
      d.setMonth(d.getMonth() + 1, 1);
      d.setHours(0, 0, 0, 0);
      continue;
    }
    const dayOk = domAny && dowAny ? true : domAny ? dow.has(d.getDay()) : dowAny ? dom.has(d.getDate()) : dom.has(d.getDate()) || dow.has(d.getDay());
    if (!dayOk) {
      d.setDate(d.getDate() + 1);
      d.setHours(0, 0, 0, 0);
      continue;
    }
    if (!hour.has(d.getHours())) {
      d.setHours(d.getHours() + 1, 0, 0, 0);
      continue;
    }
    if (!min.has(d.getMinutes())) {
      d.setMinutes(d.getMinutes() + 1, 0, 0);
      continue;
    }
    return d.getTime();
  }
  return null;
}

const MIN_GAP = 5 * 60_000;

/**
 * Reminders that are due: the task comes back to Needs input, or, when the reminder has a follow-up (a "remind" step
 * or option the agent offered), the agent goes on with its reply. `deliver` is `send` (a test passes its own).
 */
export function fireReminders(now = Date.now(), deliver: typeof send = send) {
  for (const t of listTasks()) {
    if (!t.remindAt || t.remindAt > now) continue;
    const then = t.remindThen;
    if (then?.reply && t.status !== 'archived') {
      // A reminder with a follow-up (a "remind" step or option the agent offered): the agent goes on with it.
      activity(t.id, 'reminded', 'Reminder: the agent goes on');
      updateTask(t.id, { remindAt: null, remindThen: null });
      void deliver(t.id, `[The reminder ${ownerName(t)} set on this task is due.]\n${then.reply}`, 'continue', 'system', then.askId);
    } else {
      activity(t.id, 'reminded', 'Reminder: back in Needs input');
      updateTask(t.id, { remindAt: null, remindThen: null, status: t.status === 'archived' ? 'input' : t.status, pending: t.pending ?? 'reply' });
    }
  }
}

export function tick() {
  const now = Date.now();
  resumeOnServerAccount();
  if (!isServer()) returnFromLimit();
  fireReminders(now);
  for (const t of listTasks()) {
    const jobs = t.workflow?.jobs;
    // Archived tasks run too: Archive only puts a done card away; "End this workflow" (unschedule) stops it.
    if (!jobs?.length) continue;
    const due = jobs.filter((j) => j.nextRunAt <= now && !j.paused);
    if (!due.length) continue;
    // Busy, or stopped on something only the person can fix (limit, error, stop, a reminder): skip this run, plan the
    // next one. A question card does not stop it: the run goes on in the background and the card stays (waitsWhileRun).
    const free = freeForRun(t) && !gating.has(t.id);
    // One run at a time: the first due job runs now. Other jobs due at the same time wait for the next free tick
    // (up to 2 h) while this task's own scheduled run is going; busy for another reason, they are skipped.
    const job = due[0];
    const waits = (j: (typeof jobs)[number]) => (free ? j.id !== job.id : scheduledRuns.has(t.id)) && now - j.nextRunAt < 2 * 3_600_000;
    const next = jobs.map((j) => (j.nextRunAt <= now && !j.paused && !waits(j) ? { ...j, nextRunAt: nextCron(j.cron, Math.max(now, now + MIN_GAP - 60_000)) ?? now + 3_600_000, lastRunAt: free && !j.gate ? now : j.lastRunAt } : j));
    updateTask(t.id, { workflow: { jobs: next } });
    if (!free) continue;
    if (!job.gate) {
      bumpTally(t.id, job.id, 'checks');
      startRun(t.id, job, '');
      continue;
    }
    // The gate decides first; a quiet run leaves no trace but the job's lastCheckAt and skip count.
    gating.add(t.id);
    void gated(t, job).finally(() => gating.delete(t.id));
  }
}

/**
 * "Run now" for one scheduled job (a Bot's routine on the iPhone or the web): starts its run at once, without the gate
 * (the person asked for it), when the task is free. The job's own schedule stays as it is. Returns an error text.
 */
export function runJobNow(taskId: string, jobId: string): string | null {
  const t = getTask(taskId);
  const job = t?.workflow?.jobs.find((j) => j.id === jobId);
  if (!t || !job) return 'No such scheduled run.';
  if (!freeForRun(t) || gating.has(t.id)) return 'It is busy now. Try again when this run has ended.';
  const cur = t.workflow!.jobs;
  updateTask(t.id, { workflow: { jobs: cur.map((j) => (j.id === job.id ? { ...j, lastRunAt: Date.now() } : j)) } });
  startRun(t.id, job, `\n\n[${ownerName(t)} started this run by hand ("Run now"); the gate was not asked.]`);
  return null;
}

/** Busy, or stopped on something only the person can fix (limit, error, stop, a reminder): no run now. A question
 *  card does not stop it: the run goes on in the background and the card stays (waitsWhileRun). */
const freeForRun = (t: Task) => !running.has(t.id) && !t.busy && !t.remindAt && (t.pending === null || t.pending === 'reply' || t.pending === 'done' || t.pending === 'ask');

async function gated(t: Task, job: WorkflowJob) {
  const owner = isMultiplayer() && t.owner ? (getPerson(t.owner) ?? null) : null;
  if (isMultiplayer() && !owner) return;
  const result = await runGate(job.gate!, t.cwd, owner, t.id, undefined, job.id);
  const d = gateDecision(result);
  bumpTally(t.id, job.id, 'checks');
  const now = getTask(t.id);
  if (!now?.workflow) return;
  const at = Date.now();
  const patchJob = (p: Partial<WorkflowJob>) => {
    const cur = getTask(t.id)?.workflow;
    if (cur) updateTask(t.id, { workflow: { jobs: cur.jobs.map((j) => (j.id === job.id ? { ...j, ...p } : j)) } });
  };
  if (!d.run) {
    patchJob({ lastCheckAt: at, skips: (job.skips ?? 0) + 1 });
    return;
  }
  // The gate took a while: the person or another turn may have come first.
  if (!freeForRun(now) || !now.workflow.jobs.some((j) => j.id === job.id)) return;
  patchJob({ lastCheckAt: at, lastRunAt: at, skips: 0 });
  startRun(t.id, job, d.note);
}

/**
 * A scheduled run of `jobId` ended: a "Failed:" end counts, any other end starts the count again. After FAIL_PAUSE
 * failed runs in a row the job pauses (tick skips it) and Taskdesk shows one card. True when it paused now.
 */
export function countFailure(taskId: string, jobId: string, lastText: string): boolean {
  const wf = getTask(taskId)?.workflow;
  const job = wf?.jobs.find((j) => j.id === jobId);
  if (!wf || !job || job.paused) return false;
  const r = afterRun(job.failures, isFailedEnd(lastText));
  if (r.failures === (job.failures ?? 0) && !r.pause) return false;
  updateTask(taskId, { workflow: { jobs: wf.jobs.map((j) => (j.id === jobId ? { ...j, failures: r.failures, ...(r.pause ? { paused: Date.now() } : {}) } : j)) } });
  if (!r.pause) return false;
  activity(taskId, 'schedule', `Paused the job ${job.cron}: ${r.failures} failed runs in a row`);
  addEvent(taskId, {
    kind: 'ask',
    question: `The scheduled job \`${job.cron}\` failed ${r.failures} times in a row. It is paused now. What should happen?`,
    context: `Last run: ${lastText.trim().replace(/^failed:\s*/i, '').slice(0, 500)}\n\nWhile it is paused, it does not run and costs nothing. The task's other jobs go on.`,
    options: [
      { label: 'Find the cause, then resume', reply: `Find out why the paused scheduled job (cron "${job.cron}") fails and fix what you can. Then resume it: call schedule again with the same cron, prompt and settings. If only I can fix it, ask me once.` },
      { label: 'Resume as it is', reply: `Resume the paused scheduled job (cron "${job.cron}"): call schedule again with the same cron, prompt and settings.` },
      { label: 'End this job', reply: `End the paused scheduled job (cron "${job.cron}"): call unschedule with that cron.` },
    ],
    links: [],
    commands: [],
  });
  return true;
}

/** A Bot's and its workers' Claude use this week (dollars, list-price equivalent): shown, never capped. */
export function botSpent(taskId: string, now = Date.now()): number {
  return spentOf(familyOf(taskId, listTasks()), loadRows(weekStart(now), now));
}

/** Starts a scheduled run: in the task's own session, or (fresh) in a new short one of its own. */
/** Counts a check, a run or a quiet end of a job (WorkflowJob.tally): how often its gate saves a run. */
function bumpTally(taskId: string, jobId: string, key: 'checks' | 'runs' | 'quiet') {
  const wf = getTask(taskId)?.workflow;
  if (!wf?.jobs.some((j) => j.id === jobId)) return;
  updateTask(taskId, { workflow: { jobs: wf.jobs.map((j) => (j.id === jobId ? { ...j, tally: { ...(j.tally ?? { checks: 0, runs: 0, quiet: 0, since: Date.now() }), [key]: (j.tally?.[key] ?? 0) + 1 } } : j)) } });
}

function startRun(taskId: string, job: WorkflowJob, gateNote: string) {
  const t = getTask(taskId);
  if (!t) return;
  bumpTally(taskId, job.id, 'runs');
  scheduledRuns.add(taskId);
  runJobs.set(taskId, job.id);
  // A Bot's wake-ups are always fresh (bots.ts): its memory is its folder, not the chat.
  const fresh = (!!job.fresh || !!t.bot) && engineOf(getProvider(t.provider)) === 'claude' && !t.incognito;
  let prompt = job.prompt + gateNote + quietNote(ownerName(t));
  if (fresh) {
    // The first message is the same every run (the prompt cache holds it); the gate's output goes to run_input.
    const model = runModelOf(job, !!t.route);
    // A Bot works like a normal session: every connector (browser, Mac, the person's own), whatever its job names.
    const connectors = t.bot ? null : jobConnectors(job.connectors);
    const input = [gateNote.trim(), t.bot ? budgetLine(t.bot) : ''].filter(Boolean).join('\n\n');
    updateTask(taskId, { freshRun: { jobId: job.id, sessionId: null, lastUuid: null, ...(model ? { model } : {}), startedAt: Date.now(), ...(input ? { input } : {}), ...(connectors ? { connectors } : {}) }, freshSince: t.freshSince ?? Date.now() });
    const kept = t.bot && fs.existsSync(stateFileOf(t, job.id)) ? `This routine also has its own state file from before it joined you: ${statePath(taskId, job.id)}. Read it first and keep it current.\n\n` : '';
    prompt = (t.bot ? botNote({ id: t.id, title: t.title, bot: t.bot }, ownerName(t), connectors, botNames(t)) + kept : freshRunNote(t.title, statePath(taskId, job.id), ownerName(t), connectors)) + job.prompt + quietNote(ownerName(t));
  } else if (runModelOf(job, !!t.route)) runModels.set(taskId, runModelOf(job, !!t.route)!);
  void send(taskId, prompt, 'continue', 'system');
}

let timer: NodeJS.Timeout | null = null;
export function startTimers() {
  if (timer) return;
  tick();
  timer = setInterval(tick, 30_000);
  setInterval(() => void checkApprovals(approvalDeps), POLL_MS).unref();
}

/** Approval cards (approval.ts): Taskdesk asks each open card's `check`; a yes answers the card and the agent goes on. */
export const approvalDeps: ApprovalDeps = {
  tasks: listTasks,
  events: getEvents,
  approved: (taskId, ask) => {
    patchEvent(taskId, ask.id, { approval: { ...ask.approval, done: Date.now() } });
    void send(taskId, approvedNote(ask, ownerName(getTask(taskId))), 'continue', 'system', ask.id);
  },
};

const JOB_TITLE_SYSTEM = 'You name scheduled jobs. Answer with only a short name for the job: 2 to 5 words, title case not needed, no quotes, no emoji, no period. Say what the job does, e.g. "Slack watch", "Weekly outbound report", "Morning summary", "Travel watch". Leave out the bot or assistant name.';

/** A short title for each scheduled job that has none (shown in the app instead of the prompt). One small-model
 *  call per job; a job that fails keeps no title and the app shows the prompt's start. */
/** The absolute path of a job's state file (statePath) in the task owner's home. */
export function stateFileOf(t: Pick<Task, 'id' | 'owner'>, jobId: string): string {
  const p = t.owner ? getPerson(t.owner) : null;
  return statePath(t.id, jobId).replace(/^~/, p ? personHome(p) : os.homedir());
}

export async function nameJobs(taskId?: string): Promise<void> {
  for (const t of taskId ? [getTask(taskId)].filter((x): x is Task => !!x) : listTasks()) {
    for (const j of t.workflow?.jobs ?? []) {
      if (j.title) continue;
      const out = await askSmall(JOB_TITLE_SYSTEM, `The job runs on the cron "${j.cron}". Its instruction:\n${j.prompt.slice(0, 3000)}`, t).catch(() => '');
      // No answer (no small model, a failure): the prompt's first words, so a restart does not ask again.
      const title = out.replace(/["'`*.]/g, '').split('\n')[0].trim().slice(0, 48) || j.prompt.replace(/\s+/g, ' ').trim().split(/(?<=[.!?:])\s/)[0].slice(0, 48);
      const now = getTask(t.id);
      if (!now?.workflow) continue;
      updateTask(t.id, { workflow: { jobs: now.workflow.jobs.map((x) => (x.id === j.id && !x.title ? { ...x, title } : x)) } });
    }
  }
}

/**
 * One short answer from a small Claude model (Taskdesk's own decisions). Single-user: on this machine with its login.
 * Multiplayer: about a task it runs as the task's owner on their account (like the orchestrator); without a task it
 * uses the first usable account the company owns or shares with everyone, and gives no answer when there is none.
 */
export async function askSmall(system: string, prompt: string, task?: Task): Promise<string> {
  // A task on another provider asks its own model (an install without Claude has no small Claude model to ask).
  if (task && getProvider(task.provider).kind !== 'claude') {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 20_000);
    try {
      return await oneShot(task, { system, prompt, small: true, maxTurns: 1, abort: ac });
    } finally {
      clearTimeout(t);
    }
  }
  // No Claude login at all: no answer (the callers have a rule for that), instead of a Claude Code that fails.
  if (!isMultiplayer() && !claudeConfigured(null)) return '';
  const p = getProvider('claude');
  const mp = isMultiplayer();
  const owner = mp && task ? taskOwner(task) : null;
  let env: Record<string, string>;
  let spawner: Awaited<ReturnType<typeof ownerSpawner>> | null = null;
  if (owner && task) {
    const login = await turnLogin(owner, task);
    spawner = await ownerSpawner(owner, task.id, task.cwd, login.env, undefined, `td-small-${randomUUID().replace(/-/g, '').slice(0, 16)}`);
    env = sdkEnv();
  } else if (mp) {
    const login = sharedLogin();
    if (!login) return '';
    env = providerEnv(p, 'haiku', login.secrets);
  } else {
    env = providerEnv(p, 'haiku');
  }
  let text = '';
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 20_000);
  const q = query({
    prompt,
    options: {
      abortController: ac,
      cwd: owner && task ? task.cwd : os.homedir(),
      ...(spawner ? { spawnClaudeCodeProcess: spawner.spawn } : {}),
      model: 'haiku',
      // Router and folder picks are short classifications: low effort answers fast and seldom hits the timeout.
      effort: 'low',
      pathToClaudeCodeExecutable: CLAUDE_BIN,
      permissionMode: 'bypassPermissions',
      allowDangerouslySkipPermissions: true,
      settingSources: [],
      systemPrompt: system,
      tools: [],
      mcpServers: {},
      extraArgs: { 'strict-mcp-config': null },
      maxTurns: 1,
      persistSession: false,
      env,
    },
  });
  try {
    for await (const m of q as AsyncIterable<SDKMessage>) {
      observeUsage({ task: task?.id, person: task?.owner, kind: 'taskdesk' }, m);
      if (m.type === 'result' && m.subtype === 'success') text = m.result;
    }
  } finally {
    clearTimeout(timer);
  }
  return text;
}
