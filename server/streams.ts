// Work streams: each task is one work stream of its person. Taskdesk keeps them few and clear without an overview
// session. Two tasks of a person that collide (they change the same files of a repository, or work on the same
// branch) get one "Merge?" card; a task that holds meaningfully different work can propose a split ("Split?" card,
// the `propose_split` tool). Nothing happens without the person's click: Merge hands one task's state over to the
// other and archives it (nothing is lost), Split starts a new task with a brief. "Keep separate" / "Keep together"
// is remembered, so the same card never comes back.
import { activity, refOf } from './activity.ts';
import fs from 'node:fs';
import path from 'node:path';
import { EDIT_TOOLS, type GitPlace, gitOf } from './gitplace.ts';
import { type ChatEvent, type Proposal, type Task, DATA_DIR, addEvent, getEvents, getTask, isHiddenTask, listTasks, patchEvent, updateTask } from './store.ts';
import { isMultiplayer, listPeople } from './people.ts';
import { getSettings } from './settings.ts';
import { computerWord } from './macchannel.ts';

/** One line of text (markdown marks and line breaks out), at most `max` characters. */
export function oneLine(text: string | undefined, max = 160): string {
  const line = (text ?? '')
    .split('\n')
    .map((l) => l.replace(/^[#>*\-\s]+/, '').replace(/[*_`]/g, '').trim())
    .find(Boolean) ?? '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

// ---- Where a task works (pure, tested) ----

export { type GitPlace, gitOf } from './gitplace.ts';

/** A file a task changed: its repository, the branch of the checkout it changed it in, and its path in the repository. */
export type Edit = { repo: string; branch: string | null; file: string };
export type WorkInfo = { id: string; title: string; edits: Edit[] };
export type Conflict = { a: string; b: string; reason: string; files: string[] };

/** The files a task changed (from its chat), each in its git checkout, so two worktrees of one repository match. The
 *  branch is the one of the edit, not the checkout's current one: a shared checkout switched later is no collision. */
export function workInfo(t: Pick<Task, 'id' | 'title' | 'cwd'>, events: ChatEvent[] = getEvents(t.id), git: (dir: string) => GitPlace | null = gitOf): WorkInfo {
  const seen = new Set<string>();
  const edits: Edit[] = [];
  const places = new Map<string, GitPlace | null>();
  for (const e of events.slice(-400)) {
    if (e.kind !== 'tool' || !e.file || !EDIT_TOOLS.has(e.name)) continue;
    const abs = path.resolve(t.cwd, e.file);
    const dir = path.dirname(abs);
    if (!places.has(dir)) places.set(dir, git(dir));
    const g = places.get(dir);
    if (!g) continue;
    const file = path.relative(g.root, abs);
    // The branch the checkout was on at the edit (store.ts stamps it). An edit from before the stamp has no branch: the
    // checkout's branch now may belong to another task that switched a shared checkout, so it matches by file only.
    const branch = e.branch ?? null;
    const key = `${g.repo}\0${branch}\0${file}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edits.push({ repo: g.repo, branch, file });
  }
  return { id: t.id, title: t.title, edits };
}

/** Pairs of tasks that collide: they changed the same files of a repository, or changed files on the same branch. */
export function findConflicts(list: WorkInfo[]): Conflict[] {
  const out: Conflict[] = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      const theirFiles = new Set(b.edits.map((e) => `${e.repo}\0${e.file}`));
      const files = [...new Set(a.edits.filter((e) => theirFiles.has(`${e.repo}\0${e.file}`)).map((e) => e.file))].sort();
      const theirBranches = new Set(b.edits.filter((e) => e.branch).map((e) => `${e.repo}\0${e.branch}`));
      const branch = a.edits.find((e) => e.branch && theirBranches.has(`${e.repo}\0${e.branch}`))?.branch;
      const reason = files.length
        ? `both changed ${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}`
        : branch
          ? `both change files on the branch ${branch}`
          : '';
      if (reason) out.push({ a: a.id, b: b.id, reason, files });
    }
  }
  return out;
}

// ---- What the person decided (data/streams.json) ----

type State = {
  /** Pairs the person keeps separate ("a:b", sorted). */
  kept: string[];
  /** Split parts the person keeps together, per task (lower-case titles). */
  together: Record<string, string[]>;
  /** When a pair last got a merge card. */
  proposed: Record<string, number>;
};

const STATE_FILE = () => path.join(DATA_DIR, 'streams.json');
let state: State | null = null;

function load(): State {
  if (state) return state;
  try {
    const s = JSON.parse(fs.readFileSync(STATE_FILE(), 'utf8')) as Partial<State>;
    state = { kept: s.kept ?? [], together: s.together ?? {}, proposed: s.proposed ?? {} };
  } catch {
    state = { kept: [], together: {}, proposed: {} };
  }
  return state;
}

function save() {
  const tmp = `${STATE_FILE()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(load(), null, 1));
  fs.renameSync(tmp, STATE_FILE());
}

export const pairKey = (a: string, b: string) => [a, b].sort().join(':');

// ---- Merge proposals ----

/** A pair gets a new card at most this often (ms), when the person neither merged nor kept it. */
const PAIR_AGAIN = 24 * 3600_000;
/** At most one new merge card per person in this time (ms): no stream of cards. */
const PERSON_GAP = 10 * 60_000;
const lastCard = new Map<string, number>();

type AskEv = Extract<ChatEvent, { kind: 'ask' }>;
const openProposals = (taskId: string) => getEvents(taskId).filter((e): e is AskEv => e.kind === 'ask' && !e.answered && !!e.proposal);

/** The card in the newer task, a short note in the older one. */
export function proposeMerge(newer: Task, older: Task, reason: string, now = Date.now()) {
  const proposal: Proposal = { kind: 'merge', other: older.id };
  addEvent(newer.id, {
    kind: 'ask',
    question: `Merge with “${older.title}”?`,
    context: `This task and “${older.title}” collide: ${reason}. **Merge**: this task hands its state (goal, what is done, what is open, branch) over to “${older.title}” and is archived; nothing is lost. **Keep separate**: Taskdesk does not ask again for these two.`,
    options: [
      { label: 'Merge', reply: 'merge' },
      { label: 'Keep separate', reply: 'keep' },
    ],
    links: [],
    commands: [],
    proposal,
  });
  addEvent(older.id, { kind: 'status', text: `Collides with “${newer.title}”: ${reason}. Taskdesk asks there whether to merge the two.` });
  const s = load();
  s.proposed[pairKey(newer.id, older.id)] = now;
  save();
}

/** Collisions among each person's tasks that are not archived, while at least one of the two works. */
export function checkCollisions(now = Date.now()): number {
  const s = load();
  const people: (string | null)[] = isMultiplayer() ? listPeople().map((p) => p.id) : [null];
  let made = 0;
  for (const person of people) {
    if (now - (lastCard.get(person ?? '') ?? -Infinity) < PERSON_GAP) continue;
    // The WhatsApp chat is never merged: Merge would archive the chat.
    const mine = listTasks().filter((t) => t.status !== 'archived' && !t.incognito && !isHiddenTask(t) && (person ? t.owner === person : true));
    if (mine.length < 2) continue;
    const byId = new Map(mine.map((t) => [t.id, t]));
    for (const c of findConflicts(mine.map((t) => workInfo(t)))) {
      const a = byId.get(c.a)!;
      const b = byId.get(c.b)!;
      if (!(a.busy || a.status === 'working' || b.busy || b.status === 'working')) continue;
      const key = pairKey(a.id, b.id);
      if (s.kept.includes(key)) continue;
      if (now - (s.proposed[key] ?? -Infinity) < PAIR_AGAIN) continue;
      if ([a, b].some((t) => openProposals(t.id).some((p) => p.proposal?.kind === 'merge'))) continue;
      const [older, newer] = a.createdAt <= b.createdAt ? [a, b] : [b, a];
      proposeMerge(newer, older, c.reason, now);
      lastCard.set(person ?? '', now);
      made++;
      break;
    }
  }
  return made;
}

/** What the other task needs to take a task over: goal, what is done, what is open, where it works. Concise. */
export function handover(t: Task, events: ChatEvent[] = getEvents(t.id)): string {
  const lines = [`Goal: ${oneLine(t.brief || t.prompt, 400)}`];
  if (t.brief && oneLine(t.prompt, 400) !== oneLine(t.brief, 400)) lines.push(`Asked for: ${oneLine(t.prompt, 400)}`);
  const done = [...events].reverse().find((e): e is Extract<ChatEvent, { kind: 'done' }> => e.kind === 'done');
  if (done) lines.push(`Done: ${oneLine(done.summary, 500)}`);
  const last = [...events].reverse().find((e) => e.kind === 'assistant' && e.text.trim());
  if (last?.kind === 'assistant' && (!done || last.at > done.at)) lines.push(`Last state: ${oneLine(last.text, 400)}`);
  const open = events.filter((e): e is AskEv => e.kind === 'ask' && !e.answered && !e.proposal).map((e) => oneLine(e.question, 200));
  if (open.length) lines.push(`Open questions to the person: ${open.join(' | ')}`);
  const todos = done?.todos?.filter((x) => !x.done).map((x) => x.text) ?? [];
  if (todos.length) lines.push(`Open to-dos of the person: ${todos.join(' | ')}`);
  const g = gitOf(t.cwd);
  lines.push(`Folder: ${t.cwd}${g?.branch ? ` (branch ${g.branch})` : ''}`);
  const edits = workInfo(t, events).edits;
  if (edits.length) {
    const branches = [...new Set(edits.map((e) => e.branch).filter(Boolean))];
    const files = [...new Set(edits.map((e) => e.file))];
    lines.push(`Changed${branches.length ? ` on ${branches.join(', ')}` : ''}: ${files.slice(0, 12).join(', ')}${files.length > 12 ? ` and ${files.length - 12} more` : ''}`);
  }
  const links = done?.links?.slice(0, 6).map((l) => `${l.label} ${l.url}`) ?? [];
  if (links.length) lines.push(`Links: ${links.join(' | ')}`);
  return lines.map((l) => `- ${l}`).join('\n');
}

/** The message the surviving task gets. */
export function mergeMessage(gone: Task, survivor: Task, events?: ChatEvent[]): string {
  return `[Taskdesk: the person merged the task “${gone.title}” (${gone.id}) into this one; that task is archived. Its state:\n${handover(gone, events)}\nYou own both work streams now. Check the branch and files above before you go on, finish its open work as part of yours, and ask the person if the two goals conflict.]`;
}

// ---- Split proposals ----

/** Shows the "Split?" card, or says why not. Returns the text for the agent.
 *  No rate limit: a plan can have several parts, each its own card at once. */
export function proposeSplit(task: Task, p: { title: string; brief: string; reason: string }): { ok: boolean; text: string } {
  const title = p.title.trim();
  const key = title.toLowerCase();
  if (getSettings(task.owner ?? null).sameTask) return { ok: false, text: `Not shown: the person keeps follow-ups in the same task (their setting). Do “${title}” here.` };
  if ((load().together[task.id] ?? []).includes(key)) return { ok: false, text: `Not shown: the person keeps “${title}” in this task. Do it here.` };
  if (openProposals(task.id).some((x) => x.proposal?.kind === 'split' && x.proposal.title.toLowerCase() === key)) return { ok: false, text: `Not shown: the card for “${title}” is still open. Wait for the person, do not ask again.` };
  addEvent(task.id, {
    kind: 'ask',
    question: `Split “${title}” into its own task?`,
    context: `${p.reason.trim()}\n\nThe new task's brief: ${p.brief.trim()}\n\n**Split**: Taskdesk starts that task in the same folder; this task leaves that part to it. **Keep together**: it stays here.`,
    options: [
      { label: 'Split', reply: 'split' },
      { label: 'Keep together', reply: 'together' },
    ],
    links: [],
    commands: [],
    proposal: { kind: 'split', title, brief: p.brief.trim() },
  });
  return { ok: true, text: `Shown to the person. Until they click Split, “${title}” stays your work: go on with the rest and do not start it elsewhere.` };
}

// ---- Move to the person's Mac ----

/** An agent asked to move its task to the person's Mac (use_place): a card with Move / Stay; only the owner answers. */
export function proposeMacMove(task: Task, macName: string): { ok: boolean; text: string } {
  if (openProposals(task.id).some((x) => x.proposal?.kind === 'move')) return { ok: false, text: 'Not shown: a card to move this task to the Mac is still open. Wait for the person, do not ask again.' };
  const cw = computerWord(task.owner ?? null);
  addEvent(task.id, {
    kind: 'ask',
    question: `Move this task to your ${cw} ${macName}?`,
    context: `The agent wants to go on on ${macName}: its session then runs there, with that ${cw}'s files, apps, Chrome and your Claude setup. Uncommitted work on the server stays behind.\n\n**Move**: from the next step on it runs on your ${cw} (while Taskdesk there is connected). **Stay here**: it goes on on the server.`,
    options: [
      { label: `Move to my ${cw}`, reply: 'move' },
      { label: `Always run on my ${cw}`, reply: 'move-always', description: `Move it, and from now on your agents' commands for your ${cw} and moves to it run without asking (⇧D to switch off)` },
      { label: 'Stay here', reply: 'stay' },
    ],
    links: [],
    commands: [],
    proposal: { kind: 'move', place: 'my-mac' },
  });
  return { ok: true, text: `Asked the person on a card whether this task may move to ${macName}. End your turn now without ask_user or report_done: when they allow it, Taskdesk goes on there with this chat. Commit and push what the next session needs first.` };
}

/** "Keep together": the card is answered and the part is remembered for this task. */
export function keepTogether(task: Task, ask: AskEv) {
  if (ask.proposal?.kind !== 'split') return;
  const s = load();
  const list = (s.together[task.id] ??= []);
  const key = ask.proposal.title.toLowerCase();
  if (!list.includes(key)) list.push(key);
  save();
  patchEvent(task.id, ask.id, { answered: true });
  activity(task.id, 'kept', `Kept “${ask.proposal.title}” in this task (no split)`);
}

/** "Keep separate": the card is answered and the pair never gets a merge card again. */
export function keepSeparate(task: Task, ask: AskEv) {
  if (ask.proposal?.kind !== 'merge') return;
  const s = load();
  const key = pairKey(task.id, ask.proposal.other);
  if (!s.kept.includes(key)) s.kept.push(key);
  save();
  patchEvent(task.id, ask.id, { answered: true });
  activity(task.id, 'kept', 'Kept separate from', { ref: refOf(ask.proposal.other) });
}

let started = false;
/** Startup: the collision check every minute. */
export function startStreams() {
  if (started) return;
  started = true;
  setInterval(() => {
    try {
      checkCollisions();
    } catch (err) {
      console.error('[streams] collision check failed:', err);
    }
  }, 60_000).unref();
}

/** For tests: forget what is in memory (the file stays). */
export function resetStreams() {
  state = null;
  lastCard.clear();
}
