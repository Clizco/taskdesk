// Client side of the Taskdesk service.
import type { ComputerPlatform } from './device.ts';
export type Status = 'working' | 'input' | 'archived';
export type Pending = 'ask' | 'done' | 'reply' | 'stopped' | 'error' | 'limit' | null;
export type Task = {
  /** "whatsapp": the person's WhatsApp chat (the Personal Assistant): its own chat, never in the task lists. */
  channel?: 'whatsapp';
  /** Automatic model routing (server/modelroute.ts): on while set. */
  route?: { pick: 'pending' | 'opus' | 'sonnet'; reason?: string; up?: boolean } | null;
  id: string;
  title: string;
  prompt: string;
  brief?: string;
  /** Pages the agent opened in the preview (server store.ts `previews`), newest first. */
  previews?: { url: string; label: string; at: number }[];
  cwd: string;
  model: string;
  /** Provider id; missing = Claude. */
  provider?: string;
  /** An incognito task: its agent runs in an empty box and knows nothing of the person or the server. */
  incognito?: boolean;
  /** The task "Fix it" on the disk/memory/CPU notice started: the notice opens it while it is not archived. */
  systemFix?: boolean;
  /** Where the agent runs (place id); missing = this Mac. */
  place?: string;
  /** The task's own context window (tokens); missing = the default 400k (server/env.ts). */
  contextWindow?: number;
  /** What the session's last request sent to the model (tokens): the panel shows it next to the window. */
  contextUsed?: number;
  /** When contextUsed was measured. */
  contextUsedAt?: number;
  status: Status;
  busy: boolean;
  pending: Pending;
  /** A card waits for the person (a question, a split or merge proposal, a Mac command), also while the agent works. */
  asking?: boolean;
  /** The label of the open approval card (a passkey OK): the lists show "Passkey". */
  approval?: string | null;
  /** Open to-dos of the newest done card (`i`: index on the card); they stay after Archive (Your to-dos). */
  openTodos?: { i: number; text: string; due?: string; remind?: number[]; group?: string; agentTask?: string }[];
  doneTodos?: { i: number; text: string; at: number }[];
  /** While the agent works: what it does right now (server/now.ts). */
  now?: { text: string; step?: number; of?: number } | null;
  sessionId: string | null;
  autoTurns: number;
  costUsd: number;
  createdAt: number;
  updatedAt: number;
  /** When the task came into its current list (server store.ts); old tasks: absent, then updatedAt. */
  viewAt?: number;
  /** When the task was archived (old archived tasks: absent, then updatedAt). */
  archivedAt?: number;
  queue: { text: string; mode: 'wait' | 'continue' }[];
  turnStartedAt?: number;
  chrome?: boolean;
  /** Connectors (MCP servers) of the last Claude session and the folder rule that chose them (rule null = default). */
  mcp?: { rule: string | null; limited: boolean; servers: { name: string; status: string }[] } | null;
  /** Set while the task waits for the usage limit (pending 'limit'). */
  limitResetsAt?: number | null;
  /** The wait is for a Claude login that expired: sign in again, not a usage limit. */
  limitLogin?: boolean | null;
  /** Hidden until this time, then back in Needs you. */
  remindAt?: number | null;
  /** When the reminder is due the agent goes on with this reply (a "remind" step or option of a card). */
  remindThen?: { reply: string; askId?: string } | null;
  /** Recurring runs Taskdesk starts in this session. */
  workflow?: { jobs: WorkflowJob[] } | null;
  /** A Bot (server/bots.ts, docs/bots.md): a task with a job instead of an end. */
  bot?: Bot | null;
  subagents?: Subagent[];
  /** Multiplayer: the person the task belongs to; absent in single-user mode. */
  owner?: string;
  /** Multiplayer: a Bot its owner offered to someone on its team (server/handover.ts). */
  ownerOffer?: { to: string; from: string; at: number } | null;
  /** Multiplayer: people who follow a task a Bot started (its manager and team; server store.ts). */
  followers?: string[];
  /** Multiplayer: who started the task. */
  createdBy?: CreatedBy;
  /** The Claude account the session runs on (null = the default order). */
  account?: string | null;
  /** An account the person picked for this task (null = none). */
  accountPin?: string | null;
  /** The task that started this one. */
  parentTaskId?: string | null;
  /** How many agent mails led to this task. */
  mailHop?: number;
};
export type CreatedBy = { kind: 'person'; person: string } | { kind: 'agent'; taskId: string } | { kind: 'workflow'; taskId: string };
export type Subagent = {
  id: string;
  description: string;
  type?: string;
  status: 'running' | 'completed' | 'failed' | 'stopped';
  background?: boolean;
  startedAt: number;
  endedAt?: number;
  toolUses?: number;
  tokens?: number;
  lastTool?: string;
  summary?: string;
};
export type WorkflowJob = { id: string; cron: string; prompt: string; title?: string; tally?: { checks: number; runs: number; quiet: number; since: number }; nextRunAt: number; lastRunAt?: number | null; gate?: string; fresh?: boolean; model?: string; connectors?: string[]; lastCheckAt?: number | null; skips?: number; failures?: number; paused?: number | null };
export type GitInfo = { branch: string | null; changed: number; ahead: number };
export type Link = { label: string; url: string };
export type SiteLoginRequest = { id: string; taskId: string; taskTitle: string; reason: string; sites: string[]; items: string[]; createdAt: number; kind?: 'card' | 'change'; amount?: string; onMac?: boolean; /** Why the computer could not show its Touch ID dialog (a 1Password rate limit, most often). */ macError?: string };
/** An open approval only the iPhone can give (a protected account, an SMS code). */
export type PhoneOnlyRequest = { id: string; kind: 'protected' | 'sms'; taskId: string; taskTitle: string; reason: string; what: string; createdAt: number };
export type SiteLoginsPage =
  | { available: false }
  | { available: true; minutes: number; key: { code: string } | null; mac: { code: string; host: string; at: number | null } | null; macToAdd: { host: string } | null; vaults: { slug: string; name: string; tier: 'free' | 'request'; items: number | null; sealedMac: boolean; manager?: 'onepassword' | 'bitwarden' | 'keepassxc' }[]; requests: SiteLoginRequest[]; phoneOnly?: PhoneOnlyRequest[] };
/** `where: 'mac'`: runs on the person's Mac over the Mac channel after their click (server mode). */
export type Command = { label: string; command: string; cwd?: string; secret?: boolean; where?: 'mac'; action?: { name: string; args?: Record<string, string> } };
/** A paired computer; `platform` from its hello (missing = a Mac). */
export type MacNode = { id: string; name: string; platform?: ComputerPlatform };
export type MacLogEntry = { at: number; taskId: string; taskTitle?: string; command: string; mac?: string; approvedBy: string; exitCode: number | null; ms: number; secret?: boolean; error?: string };
/** The Computer guard as the connected Mac says (its own setting, switched there with Touch ID): on, an iPhone paired, and
 *  whether this Mac can switch it (its Touch ID helper); null while the Mac is offline. */
/** `live: false`: the Mac is offline and this is what it said last. */
export type MacGuardState = { on: boolean; paired: boolean; live?: boolean; setOnMac: boolean; unpairQueued: boolean };
/** "Run on my Mac without asking" (commands, shell syntax, file writes, moves to the Mac). */
export type MacAuto = { on: boolean };
/** One of several paired Macs (server mode). */
/** `info`: the Mac's own CPU, memory and disk (sent every minute while it is connected), null while offline. */
export type PairedMacRow = MacNode & { pairedAt: number; primary: boolean; online: boolean; host: string | null; since: number | null; info?: { memTotalMb?: number; memAvailableMb?: number; cpus?: number; cpuPct?: number; diskFree?: number; diskTotal?: number } | null };
export type MacPage =
  | { side: 'server'; paired: (MacNode & { pairedAt: number }) | null; online: boolean; host: string | null; since: number | null; pending: (MacNode & { at: number }) | null; guard?: MacGuardState | null; auto: MacAuto; log: MacLogEntry[]; macs?: PairedMacRow[]; pendingList?: (MacNode & { at: number })[]; primaryId?: string | null; actions: { name: string; about: string; args: string[]; writes: boolean }[] }
  | { side: 'mac'; agent: { state: string; server: string | null; error: string | null; since: number | null; runs: number } };
export type UsageWindow = { pct: number; resetsAt: number | null };
export type Account = {
  n: number;
  email: string;
  org: string;
  plan: string;
  active: boolean;
  expired: boolean;
  /** `noFiveHour`: only a weekly limit (e.g. Claude Ultra): no 5-hour bar. */
  usage: { fiveHour: UsageWindow | null; sevenDay: UsageWindow | null; at: number; noFiveHour?: boolean } | null;
  source: 'live' | 'cached' | 'none';
  /** Server mode: the account hit its usage limit; new tasks skip it until then (ms). */
  limitedUntil?: number | null;
};
export type Model = { provider: string; id: string; label: string };
/** What an agent engine can do: the same shape as server/engines.ts `EngineCaps`. */
export type EngineCaps = { label: string; rewind: boolean; forkSession: boolean; compact: boolean; liveMessages: boolean; incognito: boolean; elsewhere: boolean; sharedServer: boolean; contextSize: boolean };
export type ProviderKind = 'claude' | 'openrouter' | 'codex' | 'antigravity' | 'ollama' | 'lmstudio' | 'anthropic';
export type ProviderStatus = {
  id: string;
  kind: ProviderKind;
  name: string;
  baseUrl?: string;
  key?: string;
  models: string[];
  engine: 'claude' | 'codex' | 'antigravity';
  /** What its engine can do (server/engines.ts). Missing on an older server. */
  caps?: EngineCaps;
  /** Signs in with an account of its own ("ChatGPT", "Google") instead of a key. */
  signIn?: string;
  /** The address can be set (local servers, custom endpoints). Missing on an older server. */
  editableUrl?: boolean;
  ready: boolean;
  status: string;
  keyCommand?: string;
  loginCommand?: string;
  /** The plan's limits where the provider reports them (Antigravity, Codex, OpenRouter resetting cap): `pct` used, `resetsAt` ms or null. */
  usage?: { group: string; window: '5h' | 'day' | 'week' | 'month'; pct: number; resetsAt: number | null }[];
  /** The provider hit its usage or rate limit; tasks skip it until then (ms). */
  limitedUntil?: number | null;
};
/** The provider signs in with an account of its own (Codex: ChatGPT, Antigravity: Google). Older servers: by kind. */
export const signsIn = (p: Pick<ProviderStatus, 'kind' | 'signIn'>) => !!p.signIn || p.kind === 'codex' || p.kind === 'antigravity';
/** The person may change the provider's address. Older servers: by kind. */
export const urlEditable = (p: Pick<ProviderStatus, 'kind' | 'editableUrl'>) => p.editableUrl ?? !['claude', 'openrouter', 'codex', 'antigravity'].includes(p.kind);
export type Use = { provider: string; model: string } | null;
/** `kind: 'remind'`: a reminder the agent suggests (`at`, see remindAtOf in when.ts); `reply` goes to the agent when it is due. */
export type BugReportRow = { id: string; at: number; kind: 'bug' | 'idea'; source: string; status: string; text: string; summary: string | null; task: string | null; githubTask?: string | null };
export type Option = { label: string; reply?: string; description?: string; kind?: 'remind'; at?: string };
export type NextStep = { label: string; description?: string; kind: 'here' | 'new' | 'remind'; reply?: string; prompt?: string; at?: string };
/** Which card button set a reminder: a "remind" next step of the done card, or a "remind" option of a question card. */
export type RemindFrom = { step: number } | { askId: string; option: number };
export type Todo = { text: string; done?: boolean; doneAt?: number; due?: string; remind?: number[]; group?: string; agentTask?: string };
/** The person's own to-dos and groups (server/todos.ts). `due`: "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM", local time;
 *  `remind`: minutes before the due time (the due time itself always reminds). */
export type TodoGroup = { id: string; name: string; color: string };
export type OwnTodo = { id: string; text: string; notes?: string; group?: string; due?: string; remind?: number[]; done?: boolean; doneAt?: number; taskId?: string; agentTask?: string; at: number; updatedAt: number };
export type TodoFields = { text?: string; notes?: string; group?: string | null; due?: string | null; remind?: number[]; done?: boolean; taskId?: string | null };
/** 'coordinator': the removed Coordinator session wrote it (old chats only). */
export type UserBy = 'person' | 'orchestrator' | 'system' | 'agent' | 'coordinator';
export type MailDelivery = 'live' | 'woke' | 'queued' | 'refused';
/** Where a user message sits in the Claude Code session (server/store.ts): set once it went in; `queued` while the agent has not read it. */
export type SessionRef = { uuid?: string; parentUuid?: string | null; sessionId?: string; queued?: boolean; /** Send now was pressed: the agent's step is stopping, it reads this at once */ sendingNow?: boolean; /** web only: shown at once, the service does not have it yet */ local?: true };
export type Act = 'split' | 'kept' | 'merge' | 'closed' | 'account' | 'provider' | 'place' | 'schedule' | 'unschedule' | 'remind' | 'unremind' | 'reminded' | 'archive' | 'unarchive' | 'reply' | 'stop' | 'resume' | 'rename' | 'access' | 'report';
export type ChatEvent = { id: string; at: number; hidden?: 'rewound' | 'cancelled' } & (
  | ({ kind: 'user'; text: string; by: UserBy; mode: 'wait' | 'continue'; person?: string; fromTask?: string; fromOwner?: string; hop?: number; explain?: boolean; /** the turn it started only answered a question (server runner.ts): the done card stays open */ asks?: boolean; /** a voice message (server/voice.ts): text is the typed part plus the transcript once ready */ voice?: VoiceMeta } & SessionRef)
  | { kind: 'assistant'; text: string }
  | { kind: 'tool'; name: string; summary: string; input: string; result?: string; isError?: boolean; file?: string; added?: number; removed?: number }
  | { kind: 'ask'; question: string; context?: string; options: Option[]; /** the person may tick several options (else one choice) */ multi?: boolean; /** the card asks for a written answer: a text field first, options below */ input?: { placeholder?: string }; links: Link[]; commands: Command[]; media?: string[]; answered?: boolean; /** server mode: a sign-in page for the server browser */ browser?: string; /** a passkey OK on a page of another site (server/approval.ts): opens in-app, closes by itself */ approval?: { url: string; label?: string; check?: string; done?: number }; /** a merge or split card: only its buttons answer it */ proposal?: { kind: 'merge' | 'split' | 'move' | 'mac' | 'budget' | 'bug'; report?: string }; /** the agent closed it (close_question, a done report): why */ closed?: string; /** Mac commands approved but not done yet (by index) */ mac?: Record<number, { state: 'queued' | 'running'; by: string }> }
  | { kind: 'done'; summary: string; links: Link[]; media?: string[]; nextSteps?: NextStep[]; todos?: Todo[]; chosen?: number; chosenMany?: number[]; newTaskIds?: string[]; newTaskId?: string }
  | { kind: 'orchestrator'; action: 'continue' | 'answer' | 'escalate'; text: string; reason?: string }
  | { kind: 'command'; label: string; command: string; exitCode: number | null; secret?: boolean; output?: string; askId?: string; index?: number; where?: 'mac'; approvedBy?: string }
  | { kind: 'status'; text: string }
  /** The session compacted: what the agent keeps of the conversation from now on (server/runner.ts). */
  | { kind: 'compact'; summary?: string; before: number; after?: number; trigger: 'manual' | 'auto' }
  /** Something done to the task without a chat message (server/activity.ts): a quiet one-line row. */
  | { kind: 'activity'; act: Act; text: string; ref?: { id: string; title: string }; who?: string }
  | { kind: 'error'; text: string }
  /** A message between two tasks' agents. Not rendered yet: the chat skips kinds it does not know. */
  | { kind: 'mail'; dir: 'out' | 'in'; toTask: string; toOwner?: string; fromTask?: string; text: string; delivered: MailDelivery }
);

/**
 * No connection to the service (App.tsx: the WebSocket is down): view only. Every call that changes something is
 * refused here before it leaves, and the instant UI makes no local change (optimistic.ts), so nothing waits locally
 * that would have to be synced later. Reads still go out. Same rule on the iPhone (Store.offline, API.viewOnly).
 */
let viewOnly = false;
export const VIEW_ONLY = "Offline: view only. Nothing is sent until Taskdesk is reachable again.";
export function setViewOnly(v: boolean) {
  viewOnly = v;
}
export function isViewOnly() {
  return viewOnly;
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  if (method !== 'GET' && viewOnly) throw new Error(VIEW_ONLY);
  const res = await fetch(url, {
    method,
    headers: { 'x-taskdesk': '1', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
  return data as T;
}

export type PlaceStatus = { ok: boolean; error?: string; claude?: string; account?: string | null; memTotalMb?: number; memAvailableMb?: number; cpus?: number; load?: number; cpuPct?: number; diskFree?: number; diskTotal?: number; git?: boolean; checkedAt: number };
export type Place = { id: string; name: string; ssh?: string; home?: string; /** the person's own Mac, through Taskdesk there */ mac?: boolean; default: boolean; tasks: number; status: PlaceStatus };

export type Upload = { path: string; name: string; size: number };
export type VoiceMeta = { id: string; seconds: number; state: 'pending' | 'done' | 'empty' | 'failed'; text?: string; error?: string };

/** A voice message's recording: saved and transcribed by the service in the background (server/voice.ts). */
async function voice(wav: Blob): Promise<{ id: string; seconds: number }> {
  if (viewOnly) throw new Error(VIEW_ONLY);
  const res = await fetch('/api/voice?lang=auto', { method: 'POST', headers: { 'x-taskdesk': '1', 'content-type': 'audio/wav' }, body: wav });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
  return data as { id: string; seconds: number };
}

async function upload(file: File): Promise<Upload> {
  if (viewOnly) throw new Error(VIEW_ONLY);
  const res = await fetch(`/api/upload?name=${encodeURIComponent(file.name || 'pasted.png')}`, { method: 'POST', headers: { 'x-taskdesk': '1' }, body: file });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
  return data as Upload;
}

export type SetupAction = 'done' | 'undone' | 'skip' | 'decline' | 'unskip';
export type SetupItemView = {
  id: string;
  title: string;
  about: string;
  optional: boolean;
  /** Optional, but most people want it ("Recommended"). */
  recommended?: boolean;
  /** `terminal`: the manual path is a sign-in in a terminal of the app (github: `POST /api/github/login`). */
  manual: { open?: string; label: string; steps: string[]; terminal?: 'github' };
  /** What the person still does when the agent does it. */
  you: string;
  state: 'done' | 'todo' | 'skipped' | 'declined' | 'na';
  by?: 'agent' | 'person' | 'detected';
  detail?: string;
  at?: number;
};
/** A Bot's settings (server/bots.ts). `level`: 0 watch and tell, 1 propose, 2 merge on green, 3 deploy. */
/** `budget`: USD a month of real company spend (domains, mailboxes, tools), not Claude use; `spends`: what it paid. */
export type Bot = { name: string; face: string; job: string; budget: number; level: 0 | 1 | 2 | 3; dir: string; /** The company it works for; All Bots and the sidebar group by it. */ company?: string; since: number; metric?: { text: string; at: number } | null; spends?: { at: number; usd: number; what: string }[]; /** Multiplayer: the other people on its team, who it asks (default the owner), and whether it asks everyone on the team. */ team?: string[]; manager?: string | null; notify?: 'manager' | 'team' };
/** One row of GET /api/bots. */
export type BotStats = { id: string; title: string; bot: Bot; spent: number; budget: number; budgetState: 'ok' | 'near' | 'over'; /** Claude use this week, information only */ aiCost: number; shipped: number; tally?: { checks: number; runs: number; quiet: number }; lastWake: number | null; nextWake: number | null; needsYou: boolean; stuck: { why: string; since: number } | null; working: boolean; status: Status; /** The personal assistant (the WhatsApp chat): shown like a Bot, run from WhatsApp. */ channel?: 'whatsapp'; wa?: AssistantInfo };
export type AssistantInfo = { linked: boolean; state: string; number: string | null; allowed: number; guests: number; fromYou: number; fromAssistant: number; lastAt: number | null; routines: { cron: string; what: string; nextRunAt: number | null; paused: boolean }[] };
export type SetupChecklist = { platform: 'mac' | 'server'; items: SetupItemView[]; open: number; agentTask: string | null; setupTask?: string | null };

export const api = {
  upload,
  voice,
  /** Whether this Taskdesk has speech to text (voice messages need it). */
  speech: () => call<{ installed: boolean }>('GET', '/api/dictate'),
  replyVoice: (id: string, text: string, mode: 'wait' | 'continue', askId: string | undefined, voice: string) => call('POST', `/api/tasks/${id}/reply`, { text, mode, askId, voice }),
  // A reply that is not a list (an empty or HTML body while the service restarts) must never replace the list.
  tasks: () => call<Task[]>('GET', '/api/tasks').then((t) => {
    if (!Array.isArray(t)) throw new Error('The service sent no task list');
    return t;
  }),
  usage: (days: number) => call<UsageSummary>('GET', `/api/usage?days=${days}`),
  events: (id: string) => call<ChatEvent[]>('GET', `/api/tasks/${id}/events`),
  retroEpisodes: (since: string) => call<{ metrics: Record<string, unknown>; episodes: Record<string, unknown>[] }>('GET', `/api/retro/episodes?since=${encodeURIComponent(since)}`),
  info: (id: string) => call<GitInfo>('GET', `/api/tasks/${id}/info`),
  linear: (id: string) => call<{ issues: LinearIssue[]; error?: string }>('GET', `/api/tasks/${id}/linear`),
  brief: (id: string) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/brief`),
  folders: () => call<{ path: string; recent: boolean }[]>('GET', '/api/folders'),
  folderInfo: (cwd: string) => call<GitInfo & { exists: boolean }>('GET', `/api/folder-info?cwd=${encodeURIComponent(cwd)}`),
  build: () => call<{ build: string }>('GET', '/api/build'),
  accounts: () => call<Account[]>('GET', '/api/accounts'),
  switchAccount: (email: string, chrome: boolean) => call<{ ok: boolean; message: string; resumed: number }>('POST', '/api/accounts/switch', { email, chrome }),
  loginAccount: (email: string) => call<{ terminalId: string }>('POST', '/api/accounts/login', { email }),
  models: () => call<Model[]>('GET', '/api/models'),
  places: (fresh = false) => call<Place[]>('GET', `/api/places${fresh ? '?fresh=1' : ''}`),
  addPlace: (body: { name: string; ssh: string }) => call<Place>('POST', '/api/places', body),
  removePlace: (id: string) => call('POST', `/api/places/${id}/remove`, {}),
  defaultPlace: (place: string) => call('POST', '/api/places/default', { place }),
  setPlace: (taskId: string, place: string) => call('POST', `/api/tasks/${taskId}/place`, { place }),
  providers: () => call<{ providers: ProviderStatus[]; use: Use }>('GET', '/api/providers'),
  addProvider: (body: { kind: ProviderKind; name?: string; baseUrl?: string; key?: string; models?: string[] }) => call<ProviderStatus>('POST', '/api/providers', body),
  updateProvider: (id: string, body: { name?: string; baseUrl?: string; key?: string; models?: string[] }) => call<ProviderStatus>('POST', `/api/providers/${id}`, body),
  removeProvider: (id: string) => call('POST', `/api/providers/${id}/delete`, {}),
  providerKey: (id: string) => call<{ terminalId: string }>('POST', `/api/providers/${id}/key`, {}),
  /** Shared server: my own key for this provider (kept in the token store, never sent back). */
  setProviderKey: (id: string, value: string) => call<ProviderStatus>('POST', `/api/providers/${id}/key`, { value }),
  providerLogin: (id: string) => call<{ terminalId: string }>('POST', `/api/providers/${id}/login`, {}),
  use: (provider: string, model: string) => call<{ ok: boolean; use: Use; resumed: number }>('POST', '/api/use', { provider, model }),
  setModel: (id: string, provider: string, model: string) => call('POST', `/api/tasks/${id}/model`, { provider, model }),
  /** The task's context window (⇧K): `full` = the model's 1M (compacts only near it), `default` = 400k. From the next turn. */
  setContext: (id: string, window: 'full' | 'default') => call<{ ok: boolean; contextWindow: number | null }>('POST', `/api/tasks/${id}/context`, { window }),
  /** Compact the session now (Claude Code's /compact, ⇧C): the agent summarizes the conversation and goes on from it. */
  compact: (id: string) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/compact`, {}),
  create: (body: { prompt: string; cwd: string; model: string; provider?: string; place?: string; id?: string; incognito?: boolean; voice?: string }) => call<Task>('POST', '/api/tasks', body),
  /** Hands a to-do to a new task: an own one (`id`) or one of a done card (`task` + `index`). The agent does it and ticks it. */
  todoTask: (todo: { id: string } | { task: string; index: number }, note?: string) => call<Task>('POST', '/api/tasks', { todo, ...(note?.trim() ? { prompt: note.trim() } : {}) }),
  /** `note`: the person's own text along with a picked option ("option + note", docs/cards.md). */
  reply: (id: string, text: string, mode: 'wait' | 'continue', askId?: string, note?: string) => call('POST', `/api/tasks/${id}/reply`, { text, mode, askId, ...(note?.trim() ? { note } : {}) }),
  /** A bug report card's option (docs/bug-reports.md): `open: 'report'` asks the client to open its report dialog. */
  replyBugCard: (id: string, text: string, askId: string, client: unknown) => call<{ ok?: boolean; open?: 'report' | 'github'; newTaskId?: string; report?: string | { id: string; status: string } }>('POST', `/api/tasks/${id}/reply`, { text, mode: 'continue', askId, client }),
  bugReports: () => call<{ sending: boolean; offers: boolean; reports: BugReportRow[]; repo?: string; github?: string | null }>('GET', '/api/bug-reports'),
  /** Take it to GitHub (the preferred way): a new task opens the issue and, when it can, the fix. */
  bugGithub: (body: unknown) => call<{ ok: boolean; task: string }>('POST', '/api/bug-reports/github', body),
  bugPreview: (body: unknown) => call<{ report: Record<string, unknown>; sending: boolean }>('POST', '/api/bug-reports/preview', body),
  bugSend: (body: unknown) => call<{ id: string; status: string; error: string | null }>('POST', '/api/bug-reports', body),
  bugOffered: (id: string) => call<{ id: string; status: string; task: string | null; report: { summary?: string; source?: string } }>('GET', `/api/bug-reports/${encodeURIComponent(id)}`),
  setBugOffers: (on: boolean) => call<{ on: boolean }>('POST', '/api/settings/bug-offers', { on }),
  /** "Explain" under an option of a question card or a next step of a done card: the agent explains it in the chat;
   *  nothing is picked and the card keeps its buttons. */
  explain: (id: string, cardId: string, index: number) => call('POST', `/api/tasks/${id}/explain`, { cardId, index }),
  account: () => call<AccountInfo>('GET', '/api/account'),
  remind: (id: string, until: number, from?: RemindFrom) => call('POST', `/api/tasks/${id}/remind`, { until, ...from }),
  restore: (id: string, s: { status: Status; pending: Pending; remindAt?: number | null; resume?: boolean }) =>
    call('POST', `/api/tasks/${id}/restore`, s),
  action: (id: string, action: 'archive' | 'unarchive' | 'stop' | 'resume' | 'delete' | 'unremind' | 'unschedule') => call('POST', `/api/tasks/${id}/${action}`, {}),
  /** What going back to a message would change: files (dry run) and whether the conversation can go back. */
  rewindPreview: (id: string, eventId: string) => call<RewindPreview>('POST', `/api/tasks/${id}/rewind-preview`, { eventId }),
  rewind: (id: string, eventId: string, opts: { code: boolean; conversation: boolean }) => call<{ text: string; files: FilesPreview | null }>('POST', `/api/tasks/${id}/rewind`, { eventId, ...opts }),
  fork: (id: string, eventId: string, newId?: string) => call<{ ok: boolean; newTaskId: string; text: string }>('POST', `/api/tasks/${id}/fork`, { eventId, id: newId }),
  cancelQueued: (id: string, eventId: string) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/cancel-queued`, { eventId }),
  /** The agent stops its current step and reads the queued messages now. */
  sendNow: (id: string, eventId: string) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/send-now`, { eventId }),
  /** The person's Bots with their stats (spent this week, shipped, wake-ups, needs you, stuck). */
  bots: () => call<BotStats[]>('GET', '/api/bots'),
  /** One task's Bot settings with its folder (`dir`), or null when the task is no Bot. */
  bot: (id: string) => call<{ bot: Bot | null }>('GET', `/api/tasks/${id}/bot`),
  /** Make a task a Bot or change it (only the fields given): name, face (emoji), job, budget (USD a month of company spend, 0 = every payment is a card),
   *  level (0 watch and tell, 1 propose, 2 merge on green, 3 deploy), metric (the Bot's own status line). */
  setBot: (id: string, bot: { name?: string; face?: string; job?: string; company?: string; budget?: number; level?: number; metric?: string; team?: string[]; manager?: string | null; notify?: 'manager' | 'team'; owner?: string }) => call<{ ok: boolean; bot: Bot }>('POST', `/api/tasks/${id}/bot`, bot),
  /** The task is no longer a Bot (its workflow stays). */
  takeBot: (id: string, no = false) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/take-bot`, no ? { no: true } : {}),
  endBot: (id: string) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/bot`, { off: true }),
  unscheduleJob: (id: string, jobId: string) => call('POST', `/api/tasks/${id}/unschedule`, { jobId }),
  resumeJob: (id: string, jobId: string) => call('POST', `/api/tasks/${id}/resume-job`, { jobId }),
  pauseJob: (id: string, jobId: string) => call('POST', `/api/tasks/${id}/pause-job`, { jobId }),
  runJob: (id: string, jobId: string) => call('POST', `/api/tasks/${id}/run-job`, { jobId }),
  moveJob: (id: string, jobId: string, to: string) => call('POST', `/api/tasks/${id}/move-job`, { jobId, to }),
  nameJob: (id: string, jobId: string, title: string) => call('POST', `/api/tasks/${id}/name-job`, { jobId, title }),
  next: (id: string, index: number, note?: string) => call<{ ok: boolean; newTaskId?: string }>('POST', `/api/tasks/${id}/next`, { index, ...(note?.trim() ? { note } : {}) }),
  /** Several next steps at once: the "here" ones go to this task as one message, each "new" one starts its own task. */
  nextMany: (id: string, indices: number[], note?: string) => call<{ ok: boolean; newTaskIds?: string[]; archived?: boolean }>('POST', `/api/tasks/${id}/next`, { indices, ...(note?.trim() ? { note } : {}) }),
  todo: (id: string, index: number, done: boolean) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/todo`, { index, done }),
  /** Due date, reminders, group or text of a done card's to-do (the to-do list's editor). */
  editCardTodo: (id: string, index: number, fields: Omit<TodoFields, 'notes' | 'taskId' | 'done'>) => call<{ ok: boolean }>('POST', `/api/tasks/${id}/todo`, { index, ...fields }),
  /** The to-do list: own to-dos (with due date, reminders, group) and the groups. */
  todos: () => call<{ todos: OwnTodo[]; groups: TodoGroup[] }>('GET', '/api/todos'),
  addTodo: (fields: TodoFields & { text: string }) => call<OwnTodo>('POST', '/api/todos', fields),
  editTodo: (todoId: string, fields: TodoFields) => call<OwnTodo>('POST', `/api/todos/${todoId}`, fields),
  deleteTodo: (todoId: string) => call<{ ok: boolean }>('DELETE', `/api/todos/${todoId}`),
  addTodoGroup: (name: string) => call<TodoGroup>('POST', '/api/todos/groups', { name }),
  editTodoGroup: (groupId: string, fields: { name?: string; color?: string }) => call<TodoGroup>('POST', `/api/todos/groups/${groupId}`, fields),
  deleteTodoGroup: (groupId: string) => call<{ ok: boolean }>('DELETE', `/api/todos/groups/${groupId}`),
  /** The WhatsApp chat with the agent (server/whatsapp.ts): state, the link's QR code or pairing code, who may write. */
  whatsapp: () => call<WhatsAppSummary>('GET', '/api/whatsapp'),
  whatsappStatus: () => call<WhatsAppStatus>('GET', '/api/whatsapp/status'),
  whatsappLink: (phone?: string) => call<WhatsAppStatus>('POST', '/api/whatsapp/link', { phone }),
  whatsappUnlink: () => call<WhatsAppStatus>('POST', '/api/whatsapp/unlink'),
  whatsappAllow: (numbers: string[]) => call<WhatsAppStatus>('POST', '/api/whatsapp/allow', { numbers }),
  whatsappInvite: (person: string) => call<{ code: string; until: number }>('POST', '/api/whatsapp/invite', { person }),
  whatsappNewChat: () => call<WhatsAppStatus>('POST', '/api/whatsapp/new'),
  rename: (id: string, title: string) => call('POST', `/api/tasks/${id}/rename`, { title }),
  command: (id: string, cmd: Command, card?: { askId: string; index: number }) =>
    call<{ terminalId?: string; mac?: 'running' | 'queued' }>('POST', `/api/tasks/${id}/command`, { ...cmd, ...card }),
  mac: () => call<MacPage>('GET', '/api/mac'),
  /** Website logins (server/routes/sitelogins.ts): the Mac's key state and the open requests (never a token). */
  siteLogins: () => call<SiteLoginsPage>('GET', '/api/site-logins'),
  /** A free vault from the browser: a read-only 1Password service-account token (checked on the server, stored
   *  service-only, never sent back). */
  siteLoginsAddFree: (name: string, token: string) => call<{ vault: { slug: string; name: string; tier: string; items: number | null } }>('POST', '/api/site-logins/vault', { name, account: '', tier: 'free', token }),
  /** A free Bitwarden/Vaultwarden or KeePassXC vault: the credential's fields, made into the manager's token on the server. */
  siteLoginsAddFreeOther: (manager: 'bitwarden' | 'keepassxc', name: string, account: string, fields: Record<string, string>) => call<{ vault: { slug: string; name: string; tier: string; items: number | null } }>('POST', '/api/site-logins/vault', { name, account, tier: 'free', manager, fields }),
  siteLoginsRemove: (slug: string) => call<{ ok: boolean }>('POST', '/api/site-logins/remove', { slug }),
  /** The GitHub sign-in (device code) in a terminal, as the person. */
  githubLogin: () => call<{ terminalId: string }>('POST', '/api/github/login', {}),
  siteLoginsRemoveMac: () => call<{ ok: boolean }>('POST', '/api/site-logins/mac/remove', {}),
  /** Shows an open login request in the Mac's Touch ID dialog again. */
  siteLoginsAskMac: (id: string) => call<{ ok: boolean }>('POST', '/api/site-logins/ask-mac', { id }),
  siteLoginsDeny: (id: string) => call<{ ok: boolean }>('POST', '/api/site-logins/deny', { id }),
  siteLoginsAskPhone: (id: string) => call<{ ok: boolean; sent: number }>('POST', '/api/site-logins/ask-phone', { id }),
  macPairing: (allow: boolean, mac?: string) => call<MacPage>('POST', '/api/mac/pairing', { allow, ...(mac ? { mac } : {}) }),
  macUnpair: (mac?: string) => call<MacPage>('POST', '/api/mac/unpair', mac ? { mac } : {}),
  macPrimary: (mac: string) => call<MacPage>('POST', '/api/mac/primary', { mac }),
  macAuto: (on: boolean) => call<MacAuto>('POST', '/api/mac/auto', { on }),
  /** The Computer guard on or off: the Mac asks for Touch ID and decides; this waits for the person there. */
  /** Mac mode: Cua Driver's own macOS permissions (read-only), and its guide that walks through both switches. */
  macPermissions: () => call<CuaPermissions>('GET', '/api/mac-permissions'),
  cuaGrant: () => call<CuaPermissions>('POST', '/api/mac-permissions/cua', {}),
  macGuard: (on: boolean) => call<{ ok: boolean; guard: MacGuardState | null }>('POST', '/api/mac/guard', { on }),
  /** Forget the paired iPhone on the Mac (Touch ID there). */
  macGuardForget: () => call<{ ok: boolean; guard: MacGuardState | null }>('POST', '/api/mac/guard/forget', {}),
  terminal: (id: string) => call<{ terminalId: string }>('POST', `/api/tasks/${id}/terminal`, {}),
  setup: () => call<SetupInfo>('GET', '/api/setup'),
  /** The setup checklist (server/setupitems.ts). The setup agent ticks an item with `setupItem(id, "done")` after its check. */
  setupItems: () => call<SetupChecklist>('GET', '/api/setup-items'),
  setupItem: (id: string, action: SetupAction, note?: string) => call<SetupChecklist>('POST', `/api/setup-items/${id}`, { action, ...(note ? { note } : {}) }),
  /** "Set up the rest with the agent" (no ids: every open, not skipped item) or "Let the agent do it" (one id). */
  setupAgent: (ids?: string[]) => call<Task>('POST', '/api/setup-items/agent', ids ? { ids } : {}),
  settings: () => call<Settings>('GET', '/api/settings'),
  /** The GitHub star prompt (StarPrompt.tsx): done = the person starred or closed it before. */
  githubStar: () => call<{ repo: string; done: 'dismissed' | 'starred' | null; starred: boolean }>('GET', '/api/github-star'),
  githubStarNow: () => call<{ ok: boolean; repo: string }>('POST', '/api/github-star', { action: 'star' }),
  githubStarDismiss: () => call<{ ok: boolean }>('POST', '/api/github-star', { action: 'dismiss' }),
  awake: () => call<AwakeStatus>('GET', '/api/awake'),
  system: () => call<SystemStatus>('GET', '/api/system'),
  fixSystem: () => call<Task>('POST', '/api/system/fix'),
  saveSettings: (body: { name?: string; onboarded?: boolean; keepAwake?: boolean; onlyMine?: boolean; sameTask?: boolean; bringToFront?: boolean; routeMode?: RouteMode; bots?: boolean; appsBoxClosed?: boolean; voice?: boolean }) => call<Settings>('POST', '/api/settings', body),
  connectors: () => call<ConnectorSettings>('GET', '/api/connectors'),
  saveConnectors: (body: { rules: McpRule[]; default: string[] | null }) => call<ConnectorSettings>('POST', '/api/connectors', body),
  /** A terminal on the machine the service runs on; claude: Claude Code in it (for /mcp sign-ins). */
  openTerminal: (cwd: string, claude = false) => call<{ terminalId: string }>('POST', '/api/terminal', { cwd, claude }),
  /** Server mode: open the localhost address a browser sign-in ended on, here on the server. */
  oauthCallback: (url: string) => call<{ ok: boolean; message: string }>('POST', '/api/oauth-callback', { url }),
  openClaude: (id: string) => call<{ terminalId: string }>('POST', `/api/tasks/${id}/open-claude`, {}),
  /** Server mode: the server browser and a one-time ticket for its live view. */
  browser: () => call<BrowserStatus>('GET', '/api/browser'),
  /** Server mode: where the server browser's sites go (the default exit, named exits such as "careful", moved sites). */
  browserRoutes: () => call<{ defaultExit: string; exits: string[]; sites: Record<string, string>; careful: string[] }>('GET', '/api/browser/routes'),
  /** Server mode: move a site to a named exit ("careful": residential IP and paced agents), or back with exit "default". Restarts the caller's server browser (tabs come back). */
  browserRoute: (site: string, exit: string) => call<{ defaultExit: string; exits: string[]; sites: Record<string, string>; careful: string[]; applied: boolean; note: string }>('POST', '/api/browser/routes', { site, exit }),
  /** Server mode: sensitive sites (production dashboards) whose sign-ins are wiped after use (always on). */
  sensitiveSites: () => call<SensitiveSites>('GET', '/api/browser/sensitive'),
  /** Server mode: change the list (admins). */
  setSensitiveSites: (body: { sites: string[] }) => call<SensitiveSites>('POST', '/api/browser/sensitive', body),
  browserTicket: (profile: string, url?: string) => call<{ ticket: string; path: string }>('POST', '/api/browser/ticket', { profile, url }),
  /** Mac mode: the Taskdesk Chrome profile. */
  macBrowser: () => call<MacBrowserStatus>('GET', '/api/macbrowser'),
  macBrowserSettings: (body: { server?: string; ssh?: string; passkeyProfile?: string; passkeySites?: string[]; passkeyRelayPort?: number }) => call<MacBrowserStatus>('POST', '/api/macbrowser/settings', body),
  macBrowserOpen: (url?: string) => call<MacBrowserStatus>('POST', '/api/macbrowser/open', { url }),
  macBrowserSites: () => call<{ running: boolean; sites: SiteInfo[] }>('GET', '/api/macbrowser/sites'),
  macBrowserPreview: (site: string) => call<{ site: string; blocked: string | null; cookies: { name: string; domain: string; httpOnly: boolean }[] }>('GET', `/api/macbrowser/preview?site=${encodeURIComponent(site)}`),
  macBrowserSend: (site: string) => call<{ site: string; cookies: number; storage: number; check: { finalUrl: string; signedOut: boolean } | null }>('POST', '/api/macbrowser/send', { site }),
  macBrowserShare: (on: boolean) => call<MacBrowserStatus>('POST', '/api/macbrowser/share', { on }),
  /** Who I am; multiplayer: the people of this server too. */
  me: () => call<import('./team.ts').Me>('GET', '/api/me'),
  // Multiplayer: my own connectors and keys (my claude-kit on the server).
  kitConnectors: () => call<{ connectors: KitConnector[] }>('GET', '/api/connectors/list'),
  kitSearch: (q: string) => call<{ results: KitSearchHit[] }>('GET', `/api/connectors/search?q=${encodeURIComponent(q)}`),
  kitAdd: (input: string, name?: string) => call<{ ok: boolean; output: string; connectors: KitConnector[] }>('POST', '/api/connectors/add', { input, ...(name ? { name } : {}) }),
  kitRemove: (name: string) => call<{ ok: boolean; connectors: KitConnector[] }>('POST', '/api/connectors/remove', { name }),
  kitLogin: (name: string) => call<{ url: string; expiresAt?: string }>('POST', '/api/connectors/login', { name }),
  keys: () => call<KitKeys>('GET', '/api/connectors/keys'),
  setKey: (name: string, value: string) => call<KitKeys & { ok: boolean }>('POST', '/api/connectors/keys', { name, value }),
  deleteKey: (name: string) => call<KitKeys & { ok: boolean }>('DELETE', `/api/connectors/keys/${encodeURIComponent(name)}`),
  // The iPhone app's pairing link for me (my own token): a QR code in ⇧I. Never stored or logged.
  mobilePair: () => call<{ url: string; host: string; port: number }>('GET', '/api/mobile/pair'),
  // Multiplayer: my logins (connector sign-ins and stored keys, names only) from any device.
  logins: () => call<LoginsPage>('GET', '/api/logins'),
  loginsSummary: () => call<{ broken: number; at: string }>('GET', '/api/logins/summary'),
  loginAgain: (name: string) => call<{ url: string; expiresAt?: string }>('POST', '/api/logins/login', { name }),
  checkLogin: (target: { connector: string } | { service: string; name: string }) => call<LoginsPage & { result: { ok: boolean | null; error?: string; detail?: string } }>('POST', '/api/logins/check', target),
  replaceSecret: (service: string, name: string, value: string) => call<LoginsPage & { ok: boolean; result?: { ok: boolean | null; detail: string } }>('POST', '/api/logins/secret', { service, name, value }),
  // Multiplayer: Claude accounts with owners and sharing.
  teamAccounts: (refresh = false) => call<TeamAccount[]>('GET', refresh ? '/api/accounts?refresh=1' : '/api/accounts'),
  accountOrder: (order: string[]) => call<{ ok: boolean; order: string[] }>('POST', '/api/accounts/order', { order }),
  accountSharing: (id: string, change: { owner?: string; sharedWith?: string[] }) => call<{ ok: boolean; sharedWith: string[] }>('POST', `/api/accounts/${encodeURIComponent(id)}/sharing`, change),
  /** Sign the account in again by itself (server/relogin.ts): a run in the person's "Claude account re-login" task. */
  accountRelogin: (id: string) => call<{ ok: boolean; taskId: string }>('POST', `/api/accounts/${encodeURIComponent(id)}/relogin`, {}),
  accountRemove: (id: string) => call<{ ok: boolean }>('POST', `/api/accounts/${encodeURIComponent(id)}/delete`, {}),
  accountCheck: (id: string) => call<{ ok: boolean; resumed: number }>('POST', `/api/accounts/${encodeURIComponent(id)}/check`, {}),
  addAccount: (body: { email?: string; account?: string }) => call<AddFlow>('POST', '/api/accounts/add', body),
  addAccountStatus: (id: string) => call<AddFlow>('POST', `/api/accounts/add/${encodeURIComponent(id)}`, {}),
  addAccountCode: (id: string, code: string) => call<AddFlow>('POST', `/api/accounts/add/${encodeURIComponent(id)}/code`, { code }),
  addAccountCancel: (id: string) => call<unknown>('POST', `/api/accounts/add/${encodeURIComponent(id)}/cancel`, {}),
};

export type KitConnector = {
  name: string;
  type?: string;
  kind: 'local' | 'key' | 'login';
  state: 'registered' | 'not registered' | 'waiting';
  waitsFor: string[];
  describe?: string;
  email?: string;
  protected?: boolean;
  signedIn?: boolean;
  expiresAt?: string;
  renews?: boolean;
  refreshedAt?: string;
};
export type KitSearchHit = { id: string; trust: string; how: string; title: string; description: string };
export type KitKeys = { backend: string; names: string[] };
export type LoginState = 'ok' | 'error' | 'expired' | 'needs-login';
export type LoginConnector = { name: string; kind: string; state: LoginState; error?: string; errorAt?: string; expiresAt?: string; refreshedAt?: string; canLogin: boolean; group?: LoginGroup; keys?: string[]; email?: string; maxAgeDays?: number };
/** How a connector signs in (server/logins.ts `groupOf`). */
export type LoginGroup = 'login' | 'key' | 'account' | 'protected' | 'server';
export type LoginSecret = { service: string; name: string; updatedAt?: string; checkable?: boolean; check?: { ok: boolean | null; at: string; detail?: string } };
export type LoginsPage = { available: boolean; connectors: LoginConnector[]; secrets: LoginSecret[]; broken: { kind: 'connector' | 'secret'; id: string; name: string; reason: string }[]; at?: string };
export type UsageShare = { id: string; label: string; cost: number; share: number; calls: number };
/** GET /api/usage (server/usagelog.ts `UsageSummary`). */
export type UsageSummary = {
  from: number;
  to: number;
  days: number;
  scope: 'all' | 'mine';
  total: { cost: number; calls: number; tokens: number };
  people: UsageShare[];
  kinds: UsageShare[];
  categories: UsageShare[];
  models: UsageShare[];
  daily: { day: string; cost: number; byPerson: Record<string, number> }[];
  top: { id: string; title: string; person?: string; category: string; cost: number; calls: number; model: string; avgContext: number; cacheHit: number; why: string }[];
  stats: { cacheHit: number; over400k: number; over400kCalls: number; opusShare: number; avgContext: number; contexts: { label: string; calls: number; cost: number; perCall: number }[]; parts: { input: number; output: number; cacheRead: number; cacheWrite: number }; night: number };
  change: { at: number; beforePerDay: number; afterPerDay: number; afterHours: number } | null;
  unsorted: number;
  classifying: boolean;
};
export type TeamAccount = Account & {
  id: string;
  label: string;
  /** What to show: the account's email address once known, else its label. */
  name: string;
  /** A person id or 'company'. */
  owner: string;
  /** Person ids, or '*' for everyone. */
  sharedWith: string[];
  mayUse: boolean;
  /** Its place in my order (0 = my tasks try it first); null when my tasks do not use it. */
  rank: number | null;
  hasToken: boolean;
  importedFromEnv: boolean;
  /** What decides whether tasks use it. */
  state?: 'ok' | 'limited' | 'problem' | 'rejected' | 'no-token';
  /** When its numbers were last checked (ms); null: not checked yet. */
  checkedAt?: number | null;
  usageFrom?: 'usage' | 'probe' | 'turn' | null;
  /** Skipped because of the account itself: what Claude said (e.g. the organization turned Claude Code off), since when. */
  problem?: string | null;
  problemAt?: number | null;
  tasks: { id: string; title: string; owner: string | null }[];
};
export type AddFlow = { id: string; state: 'starting' | 'url' | 'code-sent' | 'done' | 'failed' | 'cancelled'; url: string | null; message: string; startedBy: string; accountId: string | null; startedAt: number };

export type BrowserStatus = {
  enabled: boolean;
  error: string | null;
  agentsTool: boolean;
  profiles: { name: string; state: string; error: string | null; version: number | null; sandbox: boolean; restarts: number; viewers: number; agents: number; paused: boolean; socket: string | null }[];
  mac: { online: boolean; version: string };
};
export type SiteInfo = { site: string; cookies: number; blocked: string | null };
export type MacBrowserStatus = { profile: string; running: boolean; server: string; ssh: string; passkeyProfile: string; passkeySites: string[]; passkeyRelayPort: number; share: { on: boolean; until: number | null; target: string | null; error: string | null } };

export function wsUrl(path: string) {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`;
}

export type AccountInfo = {
  code: { email: string; org: string; plan: string } | null;
  /** Claude in Chrome, from the Chrome profile used last. */
  chrome: { email: string; profile: string; extension: boolean } | null;
  /** Connectors (MCP servers) Claude Code has for every folder. */
  connections: string[];
  /** claude-kit is set up: only then can the app switch accounts. */
  kit: boolean;
};

export type McpRule = { folder: string; servers: string[] };
/** rules: longest matching folder wins; default null = every connector. servers: all connectors (local = a process per session). */
export type ConnectorSettings = { rules: McpRule[]; default: string[] | null; servers: { name: string; local: boolean }[] };

export type Settings = { name: string; onboardedAt: number | null; use: Use; keepAwake: boolean; onlyMine?: boolean; sameTask?: boolean; bringToFront?: boolean; routeMode?: RouteMode; bots?: boolean; appsBoxClosed?: boolean; voice?: boolean };
/** How Automatic picks (server/modelroute.ts). */
export type RouteMode = 'economy' | 'balanced' | 'quality';
/** Keep awake (⇧W): on = the Mac does not sleep while a task works; ready = the pmset sudoers rule exists, else command sets it up. */
/** This Mac's health (server/system.ts). Disk: free/total bytes, low = below 5% or 20 GB, saveError = Taskdesk cannot save.
 *  CPU: busy percent now and over the last minute, cpuHigh = 90% or more for a minute. Memory: used/total bytes, memLow = under pressure. */
export type SystemStatus = {
  free: number; total: number; low: boolean; saveError: string | null;
  cpu: number; cpuAvg: number; cpuHigh: boolean;
  memUsed: number; memTotal: number; memLow: boolean;
};
export type AwakeStatus = { on: boolean; working: number; holding: boolean; ready: boolean; command: string | null };
export type CuaPermissions = { installed: boolean; accessibility: boolean; screenRecording: boolean };
export type SetupInfo = {
  name: string;
  claude: boolean;
  login: { email: string; org: string; plan: string } | null;
  chrome: boolean;
  extension: boolean;
  profiles: { name: string; email: string; extension: boolean }[];
  folders: number;
  connections: string[];
  kit: boolean;
  walkthrough: boolean;
  root: string;
  /** 'server' (TASKDESK_MODE=server on Linux): no keep awake, no Chrome next to the app, no Electron. */
  mode?: 'mac' | 'server';
  /** "This Mac", or the server's hostname. */
  hub?: string;
  /** The Mac's own Taskdesk while a server is set up: its sessions stay on this Mac (server/private.ts). */
  private?: boolean;
  /** This server can run incognito tasks (server/incognito.ts): New task shows the switch. */
  incognito?: boolean;
  /** At least one provider can run for this person (Claude, Codex, OpenRouter, local models, …; server/modelready.ts). */
  models?: { ready: boolean; which: string[] };
  /** What is set up here (server/caps.ts); missing from an older server. */
  caps?: Partial<import('./caps.ts').ServerCaps>;
  /** This server runs the WhatsApp chat (server/whatsapp.ts; TASKDESK_WHATSAPP=off: no). */
  whatsapp?: boolean;
};

export type LinearIssue = { identifier: string; title: string; url: string; state: { name: string; type: string; color: string }; assignee: string | null };

export type FilesPreview = { canRewind: boolean; error?: string; filesChanged?: string[]; insertions?: number; deletions?: number };
export type RewindPreview = { files: FilesPreview; conversation: { ok: boolean; error?: string; later: number } };

export type SensitiveSites = { sites: string[]; canEditSites: boolean };

export type WhatsAppStatus = { available: boolean; state: 'off' | 'linking' | 'connecting' | 'connected'; number: string | null; allow: string[]; taskId: string | null; notes: string; line?: string | null; qr?: string; qrFile?: string; code?: string; error?: string };
/** GET /api/whatsapp: the cheap state (sidebar, setup checklist); the own number masked. */
export type WhatsAppSummary = { available: boolean; linked: boolean; state: WhatsAppStatus['state']; number: string | null; allowed: number };
