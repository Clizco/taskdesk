// The `taskdesk` tools of a task's agent (ask_user, report_done, schedule, task_action, …). The Claude Agent SDK gets
// them as an in-process MCP server (runner.ts), the Codex engine over HTTP (/mcp/<taskId>, handleMcp in runner.ts).
//
// Everything the person can click in the Taskdesk app, the agent can do too. The tools that act like a button call
// the same API routes as the app, in process (no HTTP call to the service itself) and with the agent's Ctx: in
// multiplayer that is the task's owner with actor { kind: 'agent' }, so the same rules apply as for the owner's own
// clicks, and settings, places and accounts are the owner's. In single-user mode the Ctx is LOCAL_CTX, as for the app.
import os from 'node:os';
import { activity } from './activity.ts';
import { noteToolCall } from './toolcalls.ts';
import { listPlaces } from './places.ts';
import { getProvider } from './providers.ts';
import type http from 'node:http';
import { Readable } from 'node:stream';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type Ctx, LOCAL_CTX } from './ctx.ts';
import { isMultiplayer, getPerson } from './people.ts';
import { asPerson, getSettings, userName } from './settings.ts';
import { isServer } from './mode.ts';
import { Router } from './routes/router.ts';
import { type AskEv } from './asks.ts';
import { type ChatEvent, type Command, type Link, type NextStep, type Option, type Task, type Todo, addEvent, addPreview, broadcast, getEvents, getTask, listTasks, patchEvent, updateTask } from './store.ts';
import { approvedOption, parseApproval } from './approval.ts';
import { closableAsks, closeAsk, nameJobs, nextCron, openAsks, orchestrate, placeMedia, send } from './runner.ts';
import { GATE_MIN_GAP, jobConnectors, minGap } from './schedgate.ts';
import { can, deniedMessage, isAdmin } from './authz.ts';
import { proposeSplit } from './streams.ts';
import { readChat, renderChat, searchChat } from './chatlog.ts';
import { MAX_MS, approveCardCommand, askMacCard, autoBy, computerPlatform, macAutoRuns, macStatus, resolveMac, resultText, runOnMac } from './macchannel.ts';
import { type ComputerPlatform, computerName } from '../web/device.ts';
import { ACTIONS, actionLabel, actionsHelp, checkAction } from './macactions.ts';
import { remindAtOf } from '../web/when.ts';
import { cardTodoFields, listTodos } from './todos.ts';
import { type Grant, accountsOf, onGrantChange, waitFor } from './vault.ts';
import { askAhead, taskVaults } from './vaultmcp.ts';
import { type MacGrant, macGrantWaited, onMacGrantChange } from './macguard.ts';
import { notifyVault } from './push.ts';
import { type LoginGrant, getLoginGrant, hasVaults, onLoginGrantChange, vaultsOf } from './sitelogins.ts';
import { cardFill, cardList, loginFill, loginChange, loginList, loginWaited, endedText } from './loginflow.ts';
import { getSms, onSmsChange } from './smscode.ts';
import { smsCode, smsWaited } from './smsflow.ts';

/** What a tool call changes of the running turn: the card it showed, or the done report. */
export type ToolOutcome = { ask: AskEv | null; done: Extract<ChatEvent, { kind: 'done' }> | null };

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };
export type ToolDef = { name: string; description: string; shape: z.ZodRawShape; handler: (args: any) => Promise<ToolResult> };
const def = <S extends z.ZodRawShape>(name: string, description: string, shape: S, handler: (args: z.infer<z.ZodObject<S>>) => Promise<ToolResult>): ToolDef => ({
  name,
  description,
  shape,
  handler,
});
const text = (t: string, isError = false): ToolResult => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });

const linkSchema = z.object({ label: z.string(), url: z.string() });
/** Card links that open in the preview next to the chat (web/links.ts `previewable`). */
const PREVIEW_LINKS = (n: string) => `A tailnet page (https://….ts.net) or a page on ${n}'s computer (http://localhost) opens in the preview next to the chat with one click.`;
/** A workflow task gets no reminder of its own: later work is split off, and that needs the work in words. */
const WORKFLOW_REMIND_NEEDS_TEXT = 'This is a workflow task: it keeps only its recurring runs and gets no reminder of its own. Give the reminder a `text` that stands on its own (what to do then, with the background it needs); Taskdesk then puts it into a task of its own that waits until then and starts with that text.';

/** Rewrites `/api/tasks/self` or `/api/tasks/this` to the caller's own task id, so a session can act on itself without looking up its id first. */
export const resolveSelfPath = (apiPath: string, taskId: string) =>
  apiPath.replace(/^\/api\/tasks\/(?:self|this)(?=\/|\?|$)/, `/api/tasks/${taskId}`);

/** A cron that fires on one date only (a fixed day of the month in a fixed month): a one-off timer, not a recurring run. */
export const isOneDateCron = (cron: string) => {
  const f = cron.trim().split(/\s+/);
  return f.length === 5 && /^\d+$/.test(f[2]) && /^\d+$/.test(f[3]);
};

/** How an agent writes the time of a "remind" step or option (remindAtOf in web/when.ts). */
const AT_HELP = `Relative to the click ("+2h", "+30m", "+3d", "+1w"), an ISO 8601 time with offset ("2026-11-24T09:00:00+01:00"), or words in the server's time zone (${Intl.DateTimeFormat().resolvedOptions().timeZone}) such as "tomorrow 9:00", "mon 9am", "fri 14:00".`;
const mediaSchema = z
  .array(z.string())
  .optional()
  .describe('Absolute paths of videos (.mp4/.webm) or images (.png/.jpg) under ~/ui-walkthroughs or ~/.taskdesk/uploads. They play inline in the card. Use for UI walkthrough videos.');

/** The card's media, fetched from the task's place; a file the card cannot show (another folder, missing, not an image
 *  or video) is an error for the agent, never a broken image on the card. */
async function cardMedia(taskId: string, media: string[]): Promise<string[] | string> {
  const placed = await placeMedia(taskId, media);
  const { mediaServable } = await import('./routes/media.ts');
  const bad = media.filter((_, i) => !mediaServable(placed[i]));
  return bad.length
    ? `The card cannot show ${bad.map((f) => `"${f}"`).join(', ')}: media must be existing .png/.jpg/.gif/.webp/.mp4/.webm/.mov files under ~/ui-walkthroughs or ~/.taskdesk/uploads. Copy them there (for example ~/ui-walkthroughs/<topic>/) and use the new paths.`
    : placed;
}

/** The Ctx a task's agent acts with: its owner in multiplayer, LOCAL_CTX in single-user mode. */
export function agentCtx(task: Pick<Task, 'id' | 'owner'> | undefined): Ctx {
  if (!isMultiplayer() || !task?.owner) return LOCAL_CTX;
  return { person: task.owner, actor: { kind: 'agent', taskId: task.id, person: task.owner } };
}

/** The name the agent of this task uses for its person: the owner's name in multiplayer, else the person's name. */
export function ownerName(task: Pick<Task, 'owner'> | undefined): string {
  if (isMultiplayer() && task?.owner) return getPerson(task.owner)?.name ?? task.owner;
  return userName();
}

let router: Router | null = null;
/** The API routes the tools use, the same modules the HTTP server registers (loaded on first use: they import the runner). */
async function api(): Promise<Router> {
  if (router) return router;
  const r = new Router();
  // Every module the HTTP server registers (index.ts), so the `api` tool reaches each button of the app.
  const mods = await Promise.all([
    import('./routes/tasks.ts'),
    import('./routes/system.ts'),
    import('./routes/media.ts'),
    import('./routes/accounts.ts'),
    import('./routes/places.ts'),
    import('./routes/settings.ts'),
    import('./routes/mac.ts'),
    import('./routes/connectors.ts'),
    import('./routes/logins.ts'),
    import('./routes/browser.ts'),
    import('./routes/agents.ts'),
    import('./routes/notify.ts'),
    import('./routes/mobile.ts'),
    import('./routes/sitelogins.ts'),
    import('./routes/todos.ts'),
    import('./routes/whatsapp.ts'),
    import('./routes/usage.ts'),
    import('./routes/bots.ts'),
    import('./routes/setup.ts'),
  ]);
  for (const m of mods) m.register(r);
  router = r;
  return r;
}

export type ApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** The app's own API calls, read from web/api.ts (`name: (…) => call<…>('METHOD', '/api/…')`): what the `api` tool offers. */
let apiCalls: { name: string; method: string; path: string; args: string }[] | null = null;
export function appApiCalls(src?: string): { name: string; method: string; path: string; args: string }[] {
  if (apiCalls && src === undefined) return apiCalls;
  let text = src ?? '';
  if (src === undefined) {
    try {
      text = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../web/api.ts'), 'utf8');
    } catch {
      text = '';
    }
  }
  const out: { name: string; method: string; path: string; args: string }[] = [];
  const re = /^\s*(\w+):\s*(?:async\s*)?\(([^)]*)\)\s*(?::[^=]*)?=>\s*call<[^(]*\(\s*'(GET|POST|PUT|PATCH|DELETE)',\s*[`'"]([^`'"]+)[`'"]/gm;
  for (const m of text.matchAll(re)) out.push({ name: m[1], args: m[2].replace(/\s+/g, ' ').trim(), method: m[3], path: m[4] });
  if (src === undefined) apiCalls = out;
  return out;
}

/** One API call in process, as `ctx`: the route runs exactly as for a request from the app, in the person's scope. */
export async function callApi(ctx: Ctx, method: ApiMethod, path: string, body?: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
  // The same server-wide rule as the HTTP entry (index.ts adminOnly): places are the admin's to change.
  if (method !== 'GET' && path.split('?')[0].split('/').filter(Boolean)[1] === 'places' && !isAdmin(ctx)) return { status: 403, body: { error: 'Only an admin can change this.' } };
  const raw = method === 'GET' ? '' : JSON.stringify(body ?? {});
  const req = Object.assign(Readable.from(raw ? [Buffer.from(raw)] : []), { method, url: path, headers: { 'x-taskdesk': '1', 'content-type': 'application/json' } });
  let status = 0;
  let out = '';
  const res = {
    headersSent: false,
    writeHead(s: number) {
      status = s;
      res.headersSent = true;
      return res;
    },
    setHeader() {
      return res;
    },
    end(chunk?: unknown) {
      if (chunk !== undefined) out += String(chunk);
      return res;
    },
  };
  try {
    const r = await api();
    await asPerson(ctx.person, () => r.handle(ctx, req as unknown as http.IncomingMessage, res as unknown as http.ServerResponse, new URL(path, 'http://localhost')));
  } catch (e) {
    return { status: 500, body: { error: (e as Error).message } };
  }
  let parsed: unknown = out;
  try {
    parsed = JSON.parse(out);
  } catch {
    // plain text
  }
  return { status: status || 500, body: parsed };
}

/** The taskdesk tools of a task. `outcome` gives the running turn's outcome. */
/** The person's to-do groups for the tools' help text: "groups: Work, Private" or that there are none yet. */
export function todoGroupsHelp(task: Pick<Task, 'owner'> | undefined): string {
  let names: string[] = [];
  try {
    names = listTodos(task?.owner ?? null).groups.map((g) => g.name);
  } catch {
    /* no to-do file readable: no groups */
  }
  return names.length ? `groups: ${names.join(', ')}` : 'no groups yet';
}

export function taskdeskTools(taskId: string, outcome: () => ToolOutcome): ToolDef[] {
  // Every call is noted for the orchestrator, which does not see these tools in the chat (toolcalls.ts).
  return taskdeskToolDefs(taskId, outcome).map((d) => ({
    ...d,
    handler: async (args: unknown) => {
      const r = await d.handler(args);
      noteToolCall(taskId, d.name, args, r.isError === true);
      return r;
    },
  }));
}

function taskdeskToolDefs(taskId: string, outcome: () => ToolOutcome): ToolDef[] {
  const task0 = getTask(taskId);
  const n = ownerName(task0);
  // The owner's paired computer (server mode): without one, no run_on_mac, no `where: "mac"`, no "my-mac" place, no word of a Mac.
  const computer = isServer() && task0 ? computerPlatform(task0.owner ?? null) : null;
  const cw = computerName(computer);
  const ctx = (): Ctx => ({ ...agentCtx(getTask(taskId) ?? task0), via: taskId });
  const multi = isMultiplayer();
  const call = async (method: ApiMethod, path: string, body?: Record<string, unknown>) => {
    const r = await callApi(ctx(), method, path, body);
    return text(`${r.status}: ${JSON.stringify(r.body)}`, r.status >= 400);
  };
  return [
    def(
      'ask_user',
      `Stop and ask ${n} for something only they can give (decision, approval, key, login, action). Shows a card in the Taskdesk app. End your turn right after this call.`,
      {
        question: z.string().describe('The question, short, standing on its own. Markdown allowed.'),
        context: z.string().optional().describe(`1-3 sentences of background so ${n} can answer without reading the whole chat. Markdown allowed.`),
        options: z
          .array(
            z.object({
              label: z.string().describe('Button text, 1-5 words'),
              reply: z.string().optional().describe(`Text sent to you when ${n} clicks it; default: the label. kind "remind": sent to you when the reminder is due (leave it out to only bring the task back to ${n})`),
              description: z.string().optional(),
              kind: z.enum(['remind']).optional().describe(`"remind": not an answer but a reminder you suggest (a button with a bell and its time). ${n}'s click hides the task until \`at\`; then it comes back, or you go on with \`reply\`.`),
              at: z.string().optional().describe(`kind "remind" only: when. ${AT_HELP}`),
              title: z.string().optional().describe(`kind "remind" only: the task's new title while it waits in Later, 3-7 words, saying why to look at it again (e.g. "Check Telnyx ticket on DE number"), not what the task was at the start.`),
            }),
          )
          .optional()
          .describe(`Buttons for a choice. Recommended option first: ${n} picks it with one tap. One choice by default; set \`multi\` when several may be picked together. ${n} can add their own note to a pick (you then get the reply and their note below it). For a wait on someone outside, add a kind "remind" option with a time that fits the wait.`),
        multi: z
          .boolean()
          .optional()
          .describe(`true when ${n} may tick several options and send them together (e.g. which of these fixes to do); you then get their replies as one list, so write each reply so it stands on its own. Leave it out for an either/or choice.`),
        input: z
          .object({ placeholder: z.string().optional().describe('Hint in the empty field, e.g. "Paste the API error here"') })
          .optional()
          .describe(`Ask for a written answer: the card shows a text field as its main action (options, if any, show below it as suggestions). Use it for open questions: paste something, a name, a value, an explanation, or when you have no good options to offer. A card without options and commands always gets the field.`),
        links: z.array(linkSchema).optional().describe(`Pages ${n} needs: localhost/staging/production, PR, docs, dashboards. ${PREVIEW_LINKS(n)}`),
        commands: z
          .array(
            z.object({
              label: z.string(),
              command: z.string(),
              cwd: z.string().optional(),
              secret: z.boolean().optional().describe(`true when ${n} types a secret; output is not sent back`),
              ...(computer ? { where: z.enum(['server', 'mac']).optional().describe(`"mac": runs on ${n}'s ${cw} after their click (Run on ${cw}), not in the server's terminal. Prefer run_on_mac for a single step there.`) } : {}),
            }),
          )
          .optional()
          .describe(`Commands ${n} runs in the embedded terminal, one by one. The card stays open until all of them ran with exit code 0; then you get one message with all results (no output of secret commands). A card with options stays open for them.`),
        media: mediaSchema,
        approval: z
          .object({
            url: z.string().describe('The approval page (https), e.g. the production guard\'s link with the request id.'),
            label: z.string().optional().describe('What waits, a few words, e.g. "Production release v0.2.7" or "Prod shell, 1 h".'),
            check: z
              .string()
              .optional()
              .describe(`An https address that answers 2xx once ${n} approved and 404 (or any non-2xx) before, e.g. the guard's proof of this request (https://<guard>/api/proof/<id>). Taskdesk asks it every 5 s while the card is open; on 2xx the card closes by itself and you get a message to continue. Leave it out when there is none: then watch the state yourself and close the card with close_question.`),
          })
          .optional()
          .describe(`A passkey (WebAuthn) approval on a page of another site that only ${n} can give: a production guard, a release OK, a shell window. The card shows "<label> waits for your passkey" with one button that opens the page inside the Taskdesk app on the device ${n} uses (phone: an in-app browser sheet; desktop app: a small window; web: a popup), and the task shows "Passkey" in the lists. Use it for every such approval instead of putting the link into \`links\`; never open it in the server browser yourself.`),
        ...(isServer()
          ? {
              browser: z
                .string()
                .optional()
                .describe(`Server only: the sign-in page (https://…) when ${n} must sign in to a site in the server browser. The card opens the live view on it and gets a "Signed in" button; never ask for the password itself.`),
            }
          : {}),
      },
      async (args) => {
        const badAt = (args.options ?? []).find((o) => o.kind === 'remind' && (!o.at || remindAtOf(o.at) === null));
        if (badAt) return text(`The remind option "${badAt.label}" needs an \`at\` in the future. ${AT_HELP} Call ask_user again.`, true);
        const media = await cardMedia(taskId, args.media ?? []);
        if (typeof media === 'string') return text(`${media} Call ask_user again.`, true);
        const want = isServer() && typeof (args as { browser?: unknown }).browser === 'string' ? (args as { browser: string }).browser : '';
        // Only a real http(s) URL (`https://` alone passes a prefix check but makes new URL throw).
        const host = /^https?:\/\//.test(want) && URL.canParse(want) ? new URL(want).hostname : '';
        const login = host ? want : null;
        const loginOption = login ? [{ label: 'Signed in', reply: `I signed in to ${host} in the server browser. Continue.` }] : [];
        const approval = args.approval === undefined ? null : parseApproval(args.approval);
        if (typeof approval === 'string') return text(`${approval} Call ask_user again.`, true);
        const approvalOption = approval ? [approvedOption(n)] : [];
        const ev = addEvent(taskId, {
          kind: 'ask',
          question: args.question,
          context: args.context,
          ...(login ? { browser: login } : {}),
          ...(approval ? { approval } : {}),
          options: [...approvalOption, ...loginOption, ...((args.options ?? []) as Option[])],
          ...(args.multi ? { multi: true } : {}),
          ...(args.input ? { input: { ...(args.input.placeholder ? { placeholder: args.input.placeholder } : {}) } } : {}),
          links: (args.links ?? []) as Link[],
          commands: ((args.commands ?? []) as (Command & { where?: string })[]).map(({ where, ...c }) => (where === 'mac' ? { ...c, where: 'mac' as const } : c)),
          media,
          ...freshMark(taskId),
          // Not under Needs input while the orchestrator decides (no flicker, no push for a card it answers itself).
          deciding: true,
        }) as AskEv;
        // The orchestrator decides now, inside the call: an answer goes straight back to the agent. Never for a card
        // with a Mac command: only the person approves what runs on their Mac.
        let answer: string | null = null;
        try {
          // Nor for an approval card: only the person's passkey answers it.
          answer = ev.commands.some((c) => c.where === 'mac') || approval ? null : await orchestrate(taskId, 'ask');
        } finally {
          if (!answer) patchEvent(taskId, ev.id, { deciding: false });
        }
        if (answer) {
          patchEvent(taskId, ev.id, { answered: true, deciding: false });
          return text(`${n} is not needed for this. The orchestrator answers:\n${answer}\nContinue the task.`);
        }
        outcome().ask = ev;
        updateTask(taskId, { status: 'input', pending: 'ask' });
        // Only one card is open at a time: the new card replaces the earlier open ones.
        const older = openAsks(taskId).filter((a) => a.id !== ev.id);
        for (const a of older) closeAsk(taskId, a.id, 'Replaced by a newer card.');
        const replaced = older.length
          ? `\nOnly one card is open at a time, so this card replaced your earlier open ${older.length === 1 ? 'card' : 'cards'}:\n${older.map((a) => `- ${a.question}`).join('\n')}\nIf ${n} must still answer one of them and this card does not ask it, call ask_user once more with everything on one card. Else end your turn.`
          : '';
        const watch = approval?.check ? ` Taskdesk asks ${approval.check} every few seconds and sends you a message as soon as it answers 2xx (the card then closes by itself).` : approval ? ` There is no \`check\` address, so nothing closes the card by itself: when you see the approval went through, close the card with close_question.` : '';
        return text(`Shown to ${n}. End your turn now. Their answer comes as the next message.${watch}${replaced}`);
      },
    ),
    closeQuestionTool(taskId, n, outcome),
    ...(computer ? [runOnMacTool(taskId, n, outcome, computer)] : []),
    def(
      'report_done',
      `Report that the task is finished and verified. End your turn right after this call. When new problems, follow-ups or obvious next steps came up, list them in next_steps: ${n} then acts on them with one click instead of only archiving. Anything left that only ${n} can do goes into open_todos (not only into the summary): they stay on ${n}'s to-do list, also after the task is archived.`,
      {
        summary: z.string().describe('What is now true, what you verified and how, what is not done. Markdown.'),
        links: z.array(linkSchema).optional().describe(`PR, pages, deploys to look at. ${PREVIEW_LINKS(n)}`),
        media: mediaSchema,
        next_steps: z
          .array(
            z.object({
              label: z.string().describe('Button text, 1-6 words, e.g. "Fix the login redirect"'),
              description: z
                .string()
                .trim()
                .min(1)
                .describe(
                  'Required. One or two short sentences the person reads under the button: what this step does and why. A button that bundles steps ("Do all") lists them here, e.g. "1) … 2) …"; the label alone never says it.',
                ),
              kind: z
                .enum(['here', 'new', 'remind'])
                .describe(
                  `"here": you do it in this session (it continues with \`reply\`). "new": archive this task and start a new task in the same folder with \`prompt\` (for a separate topic). "remind": the task waits on someone outside (a support ticket, a review, a reply): the click hides it until \`at\`, then it comes back to ${n}, or you go on with \`reply\` (e.g. "Check the Telnyx ticket again").`,
                ),
              reply: z.string().optional().describe('kind "here": the message you get when clicked; default: the label. kind "remind": the message you get when the reminder is due; leave it out to only bring the task back'),
              prompt: z.string().optional().describe('kind "new": the full prompt of the new task. It must stand on its own: background, files, links, what done means.'),
              at: z.string().optional().describe(`kind "remind" only: when. ${AT_HELP}`),
              title: z.string().optional().describe(`kind "remind" only: the task's new title while it waits in Later, 3-7 words, saying why to look at it again (e.g. "Check Telnyx ticket on DE number"), not what the task was at the start.`),
            }),
          )
          .max(6)
          .optional()
          .describe(`Buttons for follow-ups that came up (new problems, next steps). Recommended first. Archive stays as the last choice. ${n} can pick several at once: the "here" ones then reach you as one message with a numbered list (do all of them), each "new" one starts its own task.`),
        open_todos: z
          .array(
            z.union([
              z.string(),
              z.object({
                text: z.string().describe('The to-do, one short line'),
                group: z.string().optional().describe(`The name of one of ${n}'s to-do groups that fits (${todoGroupsHelp(task0)})`),
                due: z.string().optional().describe('When it is due, local time: "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM" (a deadline only, no made-up dates)'),
              }),
            ]),
          )
          .max(10)
          .optional()
          .describe(
            `Everything left that only ${n} can do (a form in their account, a key, a decision, a check on a device), one short line each. They show as a checklist on the card and stay on ${n}'s to-do list (across tasks) until ticked, also after Archive. Never list what you can do yourself. Give each the \`group\` that fits it (${todoGroupsHelp(task0)}); leave it out only when none fits.`,
          ),
      },
      async (args) => {
        // The person's setting "Follow-ups in the same task": a step that would start a new task goes on here, with its
        // prompt as the message.
        const same = getSettings(getTask(taskId)?.owner ?? null).sameTask;
        const steps: NextStep[] = (args.next_steps ?? [])
          .map((s) => (same && s.kind === 'new' && s.prompt?.trim() ? { ...s, kind: 'here' as const, reply: s.prompt.trim(), prompt: undefined } : s))
          .map((s) => ({ label: s.label, description: s.description, kind: s.kind, reply: s.reply, prompt: s.prompt?.trim(), ...(s.kind === 'remind' ? { at: s.at?.trim(), ...(s.title?.trim() ? { title: s.title.trim().slice(0, 90) } : {}) } : {}) }))
          .filter((s) => s.kind === 'here' || (s.kind === 'new' && !!s.prompt) || (s.kind === 'remind' && !!s.at && remindAtOf(s.at) !== null));
        // A to-do with a group or a due date gets the same fields as one edited in the to-do list (group by name).
        const todos: Todo[] = [];
        for (const item of args.open_todos ?? []) {
          const t = typeof item === 'string' ? { text: item } : item;
          if (!t.text.trim()) continue;
          const extra: Record<string, unknown> = {};
          if (t.group?.trim()) extra.group = t.group.trim();
          if (t.due?.trim()) extra.due = t.due.trim();
          try {
            todos.push({ text: t.text.trim(), ...(Object.keys(extra).length ? (cardTodoFields(getTask(taskId)?.owner ?? null, {}, extra) as Partial<Todo>) : {}) });
          } catch (e) {
            return text(`To-do "${t.text.trim()}": ${(e as Error).message} Call report_done again.`, true);
          }
        }
        const bad = (args.next_steps ?? []).length - steps.length;
        if (bad) return text(`A next step of kind "new" needs a prompt that stands on its own, one of kind "remind" an \`at\` in the future (${AT_HELP}). Call report_done again.`, true);
        const media = await cardMedia(taskId, args.media ?? []);
        if (typeof media === 'string') return text(`${media} Call report_done again.`, true);
        const ev = addEvent(taskId, {
          kind: 'done',
          summary: args.summary,
          links: (args.links ?? []) as Link[],
          media,
          ...(steps.length ? { nextSteps: steps } : {}),
          ...(todos.length ? { todos } : {}),
        }) as NonNullable<ToolOutcome['done']>;
        const more = await orchestrate(taskId, 'done');
        if (more) return text(`Not done yet. The orchestrator says:\n${more}\nContinue the task.`);
        outcome().done = ev;
        updateTask(taskId, { status: 'input', pending: 'done' });
        // Done means no question is left: open cards from before would show an outdated "Needs you" next to it.
        const stale = closableAsks(taskId);
        for (const a of stale) closeAsk(taskId, a.id, 'Closed with the done report.');
        outcome().ask = null;
        return text(`Reported to ${n}. End your turn now.${stale.length ? `\nClosed ${stale.length} open question card(s) with it: ${stale.map((a) => `"${a.question}"`).join(', ')}. Anything still needed from ${n} belongs in open_todos.` : ''}`);
      },
    ),
    def(
      'schedule',
      `Make this task a recurring workflow: Taskdesk starts a turn on the cron schedule (local time), also after this turn and after restarts. Use this, never CronCreate or /loop. Calling it again with the same cron replaces that job (it keeps its state file). Keep runs cheap: by default each run is a fresh short session (fresh: true) with only the connectors you name in \`connectors\`; a job that runs more than once an hour needs a \`gate\`, so that checks with nothing new cost no agent turn.`,
      {
        cron: z.string().describe('5-field cron, local time, e.g. "7,27,47 * * * *" or "0 9 * * 1-5". Not more often than every 5 minutes. More than once an hour only with a gate.'),
        prompt: z.string().describe('The full instruction for each run. It must stand on its own. Do not put times or changing values in it: the same text every run lets the prompt cache work.'),
        gate: z.string().optional().describe('Shell command that runs as you before each run (60 s at most). Exit 1, or a line TASKDESK_SKIP in its output: no run and nothing is shown. Exit 0: the run starts and gets its output (run_input). Other exits: the run starts with a note. Required when the job runs more than once an hour; make it pass only when there is really something new (e.g. compare with the last id it saw).'),
        fresh: z.boolean().optional().describe('Default true: each run starts a new short session with only the prompt and a small state file (not this chat); its cards and done report still land in this task. false only when a run really needs this chat.'),
        connectors: z.array(z.string()).optional().describe(`Fresh runs: the connectors the run needs, e.g. ["slack-acme"] or ["google-personal", "browser"] ("browser" = the server browser${computer === 'mac' ? ', "cua_mac" = computer use on the Mac' : ''}). Taskdesk's own tools are always there. Default: none (a lean session; every connector's tools cost tokens in every run).`),
        model: z.string().optional().describe('Optional Claude model for the runs, e.g. "haiku" or "sonnet" for simple triage.'),
        title: z.string().optional().describe('A short name for the job, 2-5 words, e.g. "Slack watch" or "Weekly report". The app shows it in the schedule.'),
      },
      async (args) => {
        const next = nextCron(args.cron, Date.now());
        if (next === null) return text('Invalid cron. Use 5 fields: minute hour day-of-month month day-of-week.', true);
        if (isOneDateCron(args.cron)) return text('Not scheduled: this cron fires on one date only, so it is a one-off timer, not a recurring run. A workflow keeps only recurring runs: set it as a reminder instead (task_action remind with `until` and a `text` that stands on its own); in a workflow task Taskdesk puts it into a task of its own that starts when it is due.', true);
        const gate = args.gate?.trim() || undefined;
        const gap = minGap(args.cron, nextCron);
        if (!gate && gap !== null && gap < GATE_MIN_GAP) return text(`Not scheduled: this cron runs more than once an hour (every ${Math.round(gap / 60_000)} min at times). Add a \`gate\` (a shell command that passes only when there is something new), or run it at most once an hour.`, true);
        const t = getTask(taskId);
        const old = t?.workflow?.jobs.find((j) => j.cron === args.cron);
        const jobs = (t?.workflow?.jobs ?? []).filter((j) => j.cron !== args.cron);
        const model = args.model?.trim() || undefined;
        const title = args.title?.trim().slice(0, 48) || (old?.prompt === args.prompt ? old?.title : undefined);
        const fresh = args.fresh !== false;
        const connectors = fresh ? (jobConnectors(args.connectors) ?? []) : null;
        // The same cron again: the same job (its id names its state file), resumed if it was paused.
        jobs.push({ id: old?.id ?? randomUUID().slice(0, 8), cron: args.cron, prompt: args.prompt, ...(title ? { title } : {}), nextRunAt: next, ...(gate ? { gate } : {}), ...(fresh ? { fresh: true } : {}), ...(model ? { model } : {}), ...(connectors ? { connectors } : {}) });
        updateTask(taskId, { workflow: { jobs } });
        if (!title) void nameJobs(taskId).catch(() => {});
        const extras = [gate && 'with a gate', fresh && 'fresh sessions', connectors && (connectors.length ? `connectors: ${connectors.join(', ')}` : 'no connectors'), model].filter(Boolean).join(', ');
        activity(taskId, 'schedule', `${old?.paused ? 'Resumed' : 'Scheduled'} ${args.cron}${extras ? ` (${extras})` : ''}, next run ${new Date(next).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`);
        return text(`Scheduled. Next run: ${new Date(next).toISOString()}.${fresh ? ` Fresh runs with ${connectors?.length ? `the connectors ${connectors.join(', ')}` : 'no connectors'} (plus Taskdesk's tools).` : ''} The task waits in the Workflows tab between runs.`);
      },
    ),
    def(
      'unschedule',
      'Stop recurring runs of this task: all of them (end the workflow), or with `cron` only that job.',
      { cron: z.string().optional().describe('Only the job with this cron; the others go on.') },
      async (args) => {
        const jobs = getTask(taskId)?.workflow?.jobs ?? [];
        const cron = args.cron?.trim();
        if (cron && jobs.some((j) => j.cron !== cron)) {
          if (!jobs.some((j) => j.cron === cron)) return text(`No job with the cron "${cron}". Jobs: ${jobs.map((j) => j.cron).join('; ')}`, true);
          updateTask(taskId, { workflow: { jobs: jobs.filter((j) => j.cron !== cron) } });
          activity(taskId, 'unschedule', `Job ${cron} ended`);
          return text(`The job ${cron} is ended. The other jobs go on.`);
        }
        updateTask(taskId, { workflow: null });
        activity(taskId, 'unschedule', 'Workflow ended');
        return text('Workflow stopped. No more scheduled runs.');
      },
    ),
    def('run_input', `In a fresh scheduled run: this run's input (the gate's output, cards still open for ${n}). Call it first in every scheduled run.`, {}, async () => {
      const fr = getTask(taskId)?.freshRun;
      if (!fr) return text('No scheduled run in progress.');
      return text(fr.input?.trim() || 'Nothing: no gate output and no open cards for this run.');
    }),
    def(
      'list_tasks',
      `List Taskdesk tasks, one line each: id · status/pending · title · folder${multi ? ' · owner' : ''} (+ workflow, reminder). Archived tasks only with \`archived: true\`; \`query\` filters by title or folder. Use the ids with task_action.`,
      {
        archived: z.boolean().optional().describe('true: also archived tasks (there are many)'),
        query: z.string().optional().describe('Only tasks whose title, id or folder contains this text'),
      },
      async (args) => {
        const r = await callApi(ctx(), 'GET', '/api/tasks');
        if (!Array.isArray(r.body)) return text(JSON.stringify(r.body));
        // One short line per task: the whole list as JSON was over 30k tokens in every session that asked for it.
        const q = args.query?.trim().toLowerCase();
        const all = r.body as Record<string, unknown>[];
        const rows = all.filter((t) => (args.archived || t.status !== 'archived') && (!q || [t.title, t.id, t.cwd].some((v) => typeof v === 'string' && v.toLowerCase().includes(q))));
        const home = os.homedir();
        const lines = rows.map((t) => {
          const owner = multi && typeof t.owner === 'string' ? ` · ${getPerson(t.owner)?.name ?? t.owner}` : '';
          const extra = [t.workflow ? 'workflow' : '', t.remindAt ? `reminder ${new Date(Number(t.remindAt)).toISOString().slice(0, 16)}` : ''].filter(Boolean).join(', ');
          const cwd = typeof t.cwd === 'string' ? t.cwd.replace(home, '~') : '';
          return `${t.id} · ${t.status}${t.pending ? `/${t.pending}` : ''} · ${String(t.title ?? '').slice(0, 90)} · ${cwd}${owner}${extra ? ` · ${extra}` : ''}`;
        });
        const hidden = all.length - rows.length;
        return text(`${lines.join('\n') || 'No tasks.'}${hidden ? `\n(${hidden} more ${args.archived ? 'filtered out' : 'archived or filtered out; archived: true shows archived ones'})` : ''}`);
      },
    ),
    def(
      'api_list',
      `Every call the Taskdesk app makes for its buttons and dialogs (from its web/api.ts): name, method, path and arguments. Use it to find the call for something ${n} can do in the app that no other taskdesk tool covers (Claude accounts, connectors, logins, places, settings, the server browser, …), then make it with \`api\`.`,
      { filter: z.string().optional().describe('Only calls whose name or path contains this text, e.g. "account"') },
      async (args) => {
        const f = (args.filter ?? '').toLowerCase();
        const rows = appApiCalls().filter((c) => !f || c.name.toLowerCase().includes(f) || c.path.toLowerCase().includes(f));
        if (!rows.length) return text(f ? `No app call matches "${args.filter}".` : 'The app calls could not be read.', true);
        return text(rows.map((c) => `${c.name}(${c.args}): ${c.method} ${c.path}`).join('\n'));
      },
    ),
    def(
      'api',
      `Do anything ${n} can do in the Taskdesk app, without a click: one call of the app's own API (find it with \`api_list\`), in process and as ${n}${multi ? ' (the same rights as their own clicks)' : ''}. Fill \`\${…}\` in the path with the values (use \`self\` for this task, e.g. \`/api/tasks/self/bot\`), and pass the call's arguments as body. For a flow that needs ${n} in a browser (adding a Claude account, a connector sign-in), the result has the link: open it in ${n}'s browser yourself (computer use or the browser tools) and finish it there; ask ${n} only for what only they can do (2FA).`,
      {
        method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
        path: z.string().describe('The API path, starting with /api/, e.g. /api/accounts/add or /api/tasks/self/bot'),
        body: z.record(z.string(), z.unknown()).optional().describe('JSON body of a POST/PUT/PATCH/DELETE'),
      },
      async (args) => {
        if (!/^\/api\/[A-Za-z0-9_\-./%~?=&:@,+]*$/.test(args.path) || args.path.includes('..')) return text('The path must be an /api/ path of the Taskdesk app.', true);
        return call(args.method, resolveSelfPath(args.path, taskId), args.body);
      },
    ),
    def(
      'task_action',
      `Do to a task what ${n} can do with its buttons. Defaults to this task. archive (${n} must have said yes; archiving your own task stops you), unarchive, stop, resume, rename (title), delete, remind (until = ms epoch; optional text: the message you get when it is due, without it the task only comes back to ${n}; title: the task's new title while it waits, why to look at it again; without it Taskdesk writes one; on a workflow task text is required and Taskdesk puts the reminder into a task of its own), unremind, unschedule (end its workflow), reply (text, mode continue|wait: sends a message to that task's agent), restore (status, pending: undo), command (label, command, cwd, secret: run in the embedded terminal), terminal (open a terminal in the task folder), open-claude.${multi ? ` Tasks of other people: only what ${n} may do there (read, reply, stop, resume).` : ''}`,
      {
        taskId: z.string().optional().describe('Task id from list_tasks; default: this task'),
        action: z.enum(['archive', 'unarchive', 'stop', 'resume', 'rename', 'delete', 'remind', 'unremind', 'unschedule', 'reply', 'restore', 'command', 'terminal', 'open-claude']),
        title: z.string().optional(),
        until: z.number().optional(),
        text: z.string().optional(),
        mode: z.enum(['continue', 'wait']).optional(),
        status: z.string().optional(),
        pending: z.string().optional(),
        resume: z.boolean().optional(),
        label: z.string().optional(),
        command: z.string().optional(),
        cwd: z.string().optional(),
        secret: z.boolean().optional(),
      },
      async (args) => {
        const { taskId: id, action, ...body } = args;
        const target = id ?? taskId;
        if (!/^[A-Za-z0-9_-]{1,80}$/.test(target)) return text('Unknown task id.', true);
        if (action === 'remind' && getTask(target)?.workflow?.jobs?.length) {
          // A workflow task keeps only its recurring runs: later work goes into a task of its own (splitReminder).
          // Only hiding another task (the person asked for it) stays as it was; this task's own later work needs words.
          if (!body.text?.trim()) {
            if (target === taskId) return text(WORKFLOW_REMIND_NEEDS_TEXT, true);
            return call('POST', `/api/tasks/${target}/remind`, body);
          }
          const r = await callApi(ctx(), 'POST', `/api/tasks/${target}/remind`, { ...body, reply: body.text });
          const id = (r.body as { newTaskId?: string } | null)?.newTaskId;
          if (r.status >= 400 || !id) return text(`${r.status}: ${JSON.stringify(r.body)}`, r.status >= 400);
          return text(`This is a workflow task, so Taskdesk put the reminder into a task of its own (${id}) in the same folder: it waits in Later and starts on its own when it is due, with your text as its first message. This task keeps only its recurring runs and stays as it is; do not set the reminder here again.`);
        }
        return call('POST', `/api/tasks/${target}/${action}`, action === 'remind' && body.text ? { ...body, reply: body.text } : body);
      },
    ),
    def(
      'propose_split',
      `Propose to split a part off into its own Taskdesk task. Shows ${n} a "Split?" card with Split / Keep together; Taskdesk starts the task only when ${n} clicks Split (same folder, your brief). Use it when part of this task is meaningfully different work (another repository, area or goal), or when ${n} asks for a new task. You never start tasks yourself. Do not wait for the click: go on with the rest.`,
      {
        title: z.string().min(1).max(90).describe('Title of the new task, a few words'),
        brief: z.string().min(1).describe('The new task\'s prompt, standing on its own: goal, background, files and links, what done means. Concise.'),
        reason: z.string().min(1).describe(`One or two sentences for ${n}: why this is a separate work stream.`),
      },
      async (args) => {
        const t = getTask(taskId);
        if (!t) return text('Unknown task.', true);
        const r = proposeSplit(t, args);
        return text(r.text, !r.ok);
      },
    ),
    def('list_accounts', 'List the Claude accounts and the other providers (OpenRouter, Codex, local models) you can switch to, as in the account switcher.', {}, async () => {
      const [a, p] = await Promise.all([callApi(ctx(), 'GET', '/api/accounts'), callApi(ctx(), 'GET', '/api/providers')]);
      return text(JSON.stringify({ claudeAccounts: a.body, providers: p.body }, null, 1));
    }),
    def(
      'switch_account',
      `Switch the Claude account${multi ? ` of ${n}` : ''} (same as the account switcher). Limited tasks resume after the switch.`,
      { email: z.string(), chrome: z.boolean().optional().describe('Also switch Chrome; default true') },
      async (args) => {
        const r = await callApi(ctx(), 'POST', '/api/accounts/switch', args);
        if (r.status < 400) activity(taskId, 'account', `Claude account switched to ${args.email}`);
        return text(`${r.status}: ${JSON.stringify(r.body)}`, r.status >= 400);
      },
    ),
    def(
      'list_places',
      `List the places a task's agent can run on: "mac" (${isServer() ? 'this server' : `${n}'s Mac`}) and other machines over SSH, with their free memory and load. Every place has the same Claude account, connectors, skills and logins.`,
      {},
      async () => {
        const r = await callApi(ctx(), 'GET', '/api/places');
        return text(JSON.stringify(r.body, null, 1), r.status >= 400);
      },
    ),
    def(
      'use_place',
      `Choose where an agent runs (id from list_places, or "auto" for new tasks: Taskdesk picks per task). ${isServer() ? 'Another place' : "Another place saves the Mac's memory and keeps running when the Mac sleeps; it"} has the same account, connectors and logins, but not ${n}'s screen, local files or localhost. With thisTask: true this task moves (a new session there from the next message; only pushed work is there). Else new tasks${multi ? ` of ${n}` : ''} start there.${computer ? ` "my-mac" (${n}'s own ${cw}) only with thisTask: it moves at once when ${n} lets their ${cw} run without asking, else ${n} gets a card to allow the move; end your turn after it either way.` : ''}`,
      { place: z.string(), thisTask: z.boolean().optional() },
      async (args) => {
        const r = args.thisTask ? await callApi(ctx(), 'POST', `/api/tasks/${taskId}/place`, { place: args.place }) : await callApi(ctx(), 'POST', '/api/places/default', { place: args.place });
        if (!args.thisTask && r.status < 400) activity(taskId, 'place', `New tasks run on ${args.place === 'auto' ? 'Auto' : (listPlaces(getTask(taskId)?.owner ?? null).find((x) => x.id === args.place)?.name ?? args.place)}`);
        const t = getTask(taskId);
        const moved = args.thisTask && r.status < 400 && (t?.sessionPlace ?? 'mac') !== (t?.place ?? 'mac');
        const next = moved ? ' Commit and push what the next session needs, then end your turn without ask_user or report_done: Taskdesk goes on there at once with a handover of this chat.' : '';
        return text(`${r.status}: ${JSON.stringify(r.body)}${next}`, r.status >= 400);
      },
    ),
    def(
      'use_provider',
      `Make new tasks${multi ? ` of ${n}` : ''} run on a provider and model (id from list_accounts: claude, openrouter, codex, ollama, …; provider "auto" = Automatic: Taskdesk picks Opus or Sonnet per task). With thisTask: true, move only this task (it goes on there from the next message). Other tasks stay where they are.`,
      { provider: z.string(), model: z.string().optional().describe('Model id; default: the first model of the provider'), thisTask: z.boolean().optional() },
      async (args) => {
        if (args.thisTask) return call('POST', `/api/tasks/${taskId}/model`, { provider: args.provider, model: args.model });
        const r = await callApi(ctx(), 'POST', '/api/use', { provider: args.provider, model: args.model, move: false });
        if (r.status < 400) activity(taskId, 'provider', `New tasks use ${getProvider(args.provider).name}${args.model ? ` (${args.model})` : ''}`);
        return text(`${r.status}: ${JSON.stringify(r.body)}`, r.status >= 400);
      },
    ),
    def(
      'ui',
      `Drive the Taskdesk window like ${n} does. It acts only while ${n} has this task open (it never takes ${n} away from another task). action: "select_task" (taskId), "open_artifact" (taskId default this task, url, label: opens the artifact preview next to the chat in the desktop app, the way to show ${n} a page you built (before your card or report); it shows claude.ai artifacts, pages on ${n}'s computer (http://localhost:<port>) and tailnet pages (https://<host>.<tailnet>.ts.net); other pages get an "Open in Chrome" note; it stays when ${n} switches tasks; when ${n} closes it, a Preview chip in the task's header and V open the same page again until the next open_artifact), "close_artifact" (taskId), "open_browser" (url optional, taskId default this task: shows the server browser docked right of the chat, with this task's tab on that address; ${n} watches and uses it there; only for pages the preview cannot show, like outside sites and sign-ins), "close_browser", "set_view" (view: input|working|workflows|reminders|archived), "panel" (show: true|false, the details panel), "command" (id: any command of the ⌘K palette or the app menu, e.g. new, search, reply, remind, unremind, undo, archive, stop, unschedule, links, artifact, terminal, rename, tile, panel, next, prev, account, help, palette).`,
      {
        action: z.enum(['select_task', 'open_artifact', 'close_artifact', 'open_browser', 'close_browser', 'set_view', 'panel', 'command']),
        taskId: z.string().optional(),
        url: z.string().optional(),
        label: z.string().optional(),
        view: z.enum(['input', 'working', 'workflows', 'reminders', 'archived']).optional(),
        show: z.boolean().optional(),
        id: z.string().optional(),
      },
      async (args) => {
        // Multiplayer: only the owner's windows act on it (`person`).
        const owner = getTask(taskId)?.owner;
        // Kept on the task (also the person's own other tasks), so a closed preview opens again from the details panel.
        const target = getTask(args.taskId ?? taskId);
        if (args.action === 'open_artifact' && args.url && target && (!multi || target.owner === owner)) updateTask(target.id, { previews: addPreview(target.previews, args.url, args.label ?? '') });
        broadcast({ type: 'ui', ...args, taskId: args.taskId ?? taskId, from: taskId, ...(multi && owner ? { person: owner } : {}) });
        return text(`Sent to the Taskdesk window. It acts only while ${n} has this task open; otherwise ${n} sees a short notice and nothing moves.`);
      },
    ),
    ...vaultTools(taskId, n),
    ...siteLoginTools(taskId, n),
    ...smsTools(taskId, n),
    ...chatTools(taskId, n),
    def('set_title', 'Set the short task title shown in Taskdesk (3-7 words).', { title: z.string() }, async (args) => {
      updateTask(taskId, { title: args.title.slice(0, 90) });
      return text('Title set.');
    }),
  ];
}

/** "2026-12-03" or "2026-12-03 18:30" (local time) as ms; a bare day as its start, or its end with `end`. */
export function parseWhen(v: string | undefined, end = false): number | undefined {
  if (!v?.trim()) return undefined;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(v.trim());
  if (!m) throw new Error(`Not a date: "${v}" (use 2026-12-03 or 2026-12-03 18:30)`);
  const [y, mo, d, h, mi] = m.slice(1).map((x) => (x === undefined ? undefined : Number(x)));
  if (h !== undefined) return new Date(y!, mo! - 1, d!, h, mi).getTime();
  return end ? new Date(y!, mo! - 1, d! + 1).getTime() - 1 : new Date(y!, mo! - 1, d!).getTime();
}

/** `chat_search`, `chat_read`: the whole WhatsApp chat (chatlog.ts), only for the chat task. */
function chatTools(taskId: string, n: string): ToolDef[] {
  const task0 = getTask(taskId);
  if (!task0 || task0.channel !== 'whatsapp' || task0.incognito) return [];
  const person = task0.owner ?? null;
  const fail = (e: unknown) => text((e as Error).message, true);
  return [
    def(
      'chat_search',
      `Search the whole WhatsApp chat with ${n} (every message in and out since the start, also from earlier sessions you no longer have in context). Words must all be in a message, in any order; case and accents do not count; "a|b" means either word. Try both languages and other spellings (Flug|flight) when a search finds nothing. Newest hits first, each with the messages around it.`,
      {
        query: z.string().describe('Words (all must match; "a|b" = either), or a regular expression with regex: true'),
        regex: z.boolean().optional(),
        from: z.enum(['person', 'agent']).optional().describe(`Only ${n}'s messages (person) or only yours (agent)`),
        since: z.string().optional().describe('From this day or time, e.g. 2026-12-01 or 2026-12-01 18:00'),
        until: z.string().optional().describe('Up to this day (inclusive) or time'),
        context: z.number().optional().describe('Messages before and after each hit (default 2, max 20)'),
        limit: z.number().optional().describe('Hits to show (default 20, max 100)'),
      },
      async (a) => {
        try {
          return text(searchChat(person, { query: a.query, regex: a.regex, from: a.from, since: parseWhen(a.since), until: parseWhen(a.until, true), context: a.context, limit: a.limit }, n).text);
        } catch (e) {
          return fail(e);
        }
      },
    ),
    def(
      'chat_read',
      `Read the WhatsApp chat with ${n} in full for a time range (oldest first), e.g. one day. Long ranges keep the newest messages; read in smaller pieces then.`,
      {
        since: z.string().describe('From this day or time, e.g. 2026-12-01'),
        until: z.string().optional().describe('Up to this day (inclusive) or time; default: the same day as since when it is a day, else now'),
      },
      async (a) => {
        try {
          const since = parseWhen(a.since)!;
          const until = a.until ? parseWhen(a.until, true)! : /^\d{4}-\d{2}-\d{2}$/.test(a.since.trim()) ? parseWhen(a.since, true)! : Date.now();
          const list = readChat(person, since, until);
          return text(list.length ? renderChat(list, n, 80_000) : 'No messages in this range.');
        } catch (e) {
          return fail(e);
        }
      },
    ),
  ];
}

/** Server mode: `run_on_mac`, one command or named action on the task owner's Mac (macchannel.ts). */
export function runOnMacTool(taskId: string, n: string, outcome: () => ToolOutcome, platform: ComputerPlatform = 'mac'): ToolDef {
  const mac = platform === 'mac';
  const cw = computerName(platform);
  return def(
    'run_on_mac',
    `Run one command on ${n}'s ${cw}, only when it really concerns that machine (${mac ? 'its Keychain logins, the desktop app, its Chrome, launchd jobs, its local files' : 'the desktop app, its browser, its local files'}). Everything else runs here on the server. When ${n} lets their ${cw} run commands without asking (their setting), it runs at once while the ${cw} is online and this call returns the output. Otherwise ${n} gets a card to run it (and while the ${cw} is offline it waits and runs when the ${cw} is back): then end your turn; the output and exit code come as the next message. ${mac ? `When ${n} paired their iPhone with the Mac (Mac guard), the Mac also needs ${n}'s approval on the phone once per task: the call waits up to 90 s for it; if it is still open, end your turn and Taskdesk messages you when ${n} approves. ` : ''}Long commands (builds, installs, up to 10 min) are fine: the ${cw} stays awake while one runs, and a short network drop does not lose the result. Read a local file with the action file.read; write one with file.write. Named actions (prefer them over typing the kit command):\n${actionsHelp()}`,
    {
      why: z.string().min(1).max(300).describe(`One sentence for ${n}: what it does and why it must run on the ${cw}.`),
      command: z.string().optional().describe(`A shell command (${mac ? 'zsh, login shell' : platform === 'windows' ? 'PowerShell' : 'bash, login shell'}; the kit is on the PATH as claude-kit). Leave out when you use action.`),
      action: z
        .object({ name: z.enum(Object.keys(ACTIONS) as [string, ...string[]]), args: z.record(z.string(), z.string()).optional() })
        .optional()
        .describe(`A named ${cw} action instead of a command.`),
      cwd: z.string().optional().describe(`Folder on the ${cw} (absolute or ~/…); default: the home folder.`),
      secret: z.boolean().optional().describe('true when the output holds a secret: it is neither returned nor stored.'),
      timeout_sec: z.number().int().min(1).max(MAX_MS / 1000).optional().describe('Stop it after this many seconds (default and most: 600).'),
      mac: z.string().max(120).optional().describe(`Which computer, when ${n} has several paired (its name, e.g. "MacBook Pro", or its id); default: the default one. An unknown or unclear name returns the list.`),
    },
    async (args) => {
      const task = getTask(taskId);
      const person = task?.owner ?? null;
      if (!!args.command === !!args.action) return text('Give either command or action, not both and not neither.', true);
      const target = resolveMac(person, args.mac);
      if (!target.ok && args.mac) return text(target.error, true);
      let action: Command['action'];
      if (args.action) {
        const c = checkAction(args.action);
        if ('error' in c) return text(c.error, true);
        action = c.action;
      }
      const cmd: Command = {
        label: action ? action.name : 'Command',
        command: action ? actionLabel(action) : args.command!.trim(),
        ...(args.cwd ? { cwd: args.cwd } : {}),
        ...(args.secret ? { secret: true } : {}),
        where: 'mac',
        // Pin the Mac: the card and the queue wait for that one, also when the default changes meanwhile.
        ...(target.ok ? { mac: target.id } : {}),
        ...(action ? { action } : {}),
      };
      const on = target.ok && macStatus(person).macs.length > 1 ? ` (${target.name})` : '';
      // The owner's setting decides: without asking (macAuto), or a card with Run / Always / Don't run.
      const online = target.ok && target.online;
      if (!macAutoRuns(person, cmd)) {
        const ev = askMacCard(taskId, args.why, cmd, !online);
        outcome().ask = ev;
        updateTask(taskId, { status: 'input', pending: 'ask' });
        return text(`${n} gets a card to run this on their ${cw}${on}${online ? '' : ` (offline now: it runs when the ${cw} is back)`}. End your turn now. When it ran, the output and exit code come as the next message; when ${n} says no, that comes instead.`);
      }
      const by = autoBy(person);
      if (online) {
        const r = await runOnMac(person, taskId, { ...cmd, timeoutMs: args.timeout_sec ? args.timeout_sec * 1000 : undefined }, by);
        // The Mac went away just now: it waits on a card like an offline run.
        if (!(r.exitCode === null && (r.offline || r.error === 'The Mac is not connected.'))) {
          addEvent(taskId, { kind: 'command', label: cmd.label, command: cmd.command, exitCode: r.exitCode, where: 'mac', approvedBy: by, ...(cmd.secret ? { secret: true } : { output: (r.error ? `${r.output}\n${r.error}` : r.output).slice(-1500) }) });
          // An older card of this task waits for the same command: it is done now, so it must not stay "Needs you".
          const dup = r.exitCode === 0 ? closableAsks(taskId).filter((a) => a.commands.some((c) => c.where === 'mac' && c.command === cmd.command)) : [];
          for (const a of dup) closeAsk(taskId, a.id, `Ran without the card (exit code 0).`);
          return text(resultText(cmd, r, `ran ${by}`) + (dup.length ? `\nClosed the older card(s) that waited for the same command.` : ''), r.exitCode !== 0);
        }
      }
      const ev = addEvent(taskId, {
        kind: 'ask',
        question: `Waits for your ${cw}${on} (offline now): ${args.why.trim()}`,
        // No options: when it ran, the card is answered and the agent goes on (a reply in the chat says no).
        options: [],
        links: [],
        commands: [cmd],
        media: [],
        ...freshMark(taskId),
      }) as AskEv;
      outcome().ask = ev;
      updateTask(taskId, { status: 'input', pending: 'ask' });
      approveCardCommand(taskId, ev.id, 0, by);
      return text(`${n}'s ${cw}${on} is offline now: the command waits and runs when the ${cw} is back. End your turn now. The output and exit code come as the next message.`);
    },
  );
}

/** Normalized question text, for matching what the agent quotes from the "still open" note. */
const norm = (q: string) => q.toLowerCase().replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();

/** The open cards a quoted question means: the exact one, else those it starts (cut quotes end with "…"). */
export function matchAsks<T extends { question: string }>(open: T[], quoted: string): T[] {
  const q = norm(quoted).replace(/(…|\.\.\.)$/, '').trim();
  if (!q) return [];
  const exact = open.filter((a) => norm(a.question) === q);
  return exact.length ? exact : open.filter((a) => norm(a.question).startsWith(q));
}

/** `close_question`: the agent retires its own open question cards that no longer fit the state. */
export function closeQuestionTool(taskId: string, n: string, outcome: () => ToolOutcome): ToolDef {
  return def(
    'close_question',
    `Close your own open question cards that no longer fit the current state: solved another way, outdated by a change (a deploy, a merged PR, another task), or ${n} answered it in a message. The card stays in the chat, faded, with your reason, and no longer shows as "Needs you". Never close a card only because ${n} has not answered yet.`,
    {
      questions: z.array(z.string().min(1)).min(1).describe('The questions of the cards to close, as listed in the "still open" note (the start is enough), or ["all"].'),
      reason: z.string().min(1).max(300).describe(`One short sentence for ${n}: why it is no longer needed (e.g. "Ran without a click after the update").`),
    },
    async (args) => {
      const open = closableAsks(taskId);
      const hit = args.questions.some((q) => norm(q) === 'all') ? open : [...new Set(args.questions.flatMap((q) => matchAsks(open, q)))];
      if (!hit.length) return text(open.length ? `No open card matches. Open: ${open.map((a) => `"${a.question}"`).join(', ')}` : 'No question card is open.', true);
      for (const a of hit) {
        closeAsk(taskId, a.id, args.reason);
        activity(taskId, 'closed', `Closed “${a.question.slice(0, 80)}”: ${args.reason}`);
      }
      const left = openAsks(taskId);
      const o = outcome();
      if (o.ask && !left.some((a) => a.id === o.ask?.id)) o.ask = left[left.length - 1] ?? null;
      if (!left.length && getTask(taskId)?.pending === 'ask') updateTask(taskId, { status: 'input', pending: 'reply' });
      return text(`Closed: ${hit.map((a) => `"${a.question}"`).join(', ')}.${left.length ? ` Still open: ${left.map((a) => `"${a.question}"`).join(', ')}.` : ' No question is open now.'}`);
    },
  );
}

// ---------- Mac guard (macguard.ts) ----------

const toldMac = new Map<string, MacGrant['state']>();
const SCOPE_WORD: Record<string, string> = { shell: 'commands and files', session: 'a task session', tools: 'tools (Cua Driver)' };
onMacGrantChange((g) => {
  if (toldMac.get(g.id) === g.state) return;
  toldMac.set(g.id, g.state);
  const task = getTask(g.taskId);
  if (!task) return;
  const what = `the computer (${g.scopes.map((s) => SCOPE_WORD[s] ?? s).join(', ')})`;
  if (g.state === 'pending') {
    activity(g.taskId, 'access', `Asked for ${what}: ${g.reason}`);
    void notifyVault(isMultiplayer() ? (task.owner ?? null) : null, 'Use your Mac?', `${task.title}: ${g.reason}`, g.id, 'mac');
    return;
  }
  // A one-job grant ends with its job: no extra row.
  if (g.state === 'ended' && g.endedBy === 'used') return;
  const open = g.state === 'active' || g.state === 'covered';
  const reach = g.once ? 'for this step' : g.allTasks || g.state === 'covered' ? `for all tasks until ${hhmm(g.until)}` : `until ${hhmm(g.until)}`;
  activity(g.taskId, 'access', open ? `Access to ${what} ${reach}, signed on the phone` : g.state === 'denied' ? `Access to ${what} denied on the phone` : g.state === 'expired' ? `Request for ${what} ran out unanswered` : `Access to ${what} ended${g.endedBy === 'phone' ? ' on the phone' : ''}`);
  if (!macGrantWaited(g.id) && (open || g.state === 'denied')) {
    const n = ownerName(task);
    void send(g.taskId, open ? `[Taskdesk: ${n} approved ${what} ${reach}. Try the Mac step again now.]` : `[Taskdesk: ${n} denied the use of the Mac. Do not try another way.]`, 'continue', 'system');
  }
});

// ---------- protected connectors (vault.ts, vaultmcp.ts) ----------

/** Grants a `protected_access` call is waiting on right now: their decision comes back as the tool's result. */
const waitingTools = new Set<string>();
/** The last state of each grant we told the task about (one activity row per change, not per call). */
const toldState = new Map<string, Grant['state']>();
const hhmm = (t?: number) => (t ? new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '');

onGrantChange((g) => {
  if (toldState.get(g.id) === g.state) return;
  toldState.set(g.id, g.state);
  const acc = accountsOf(g.person).find((a) => a.id === g.account);
  const what = acc ? `${acc.connector ?? acc.email} (${acc.email})` : 'a protected connector';
  const task = getTask(g.taskId);
  if (!task) return;
  // The person whose account it is: their phone approves (the task's owner, or a teammate of a Bot).
  const name = isMultiplayer() && g.person ? (getPerson(g.person)?.name ?? g.person) : ownerName(task);
  const whose = isMultiplayer() && g.person && g.person !== task.owner ? `${name}'s ` : '';
  const how = g.mode === 'write' ? 'read and write' : 'read only';
  if (g.state === 'pending') {
    activity(g.taskId, 'access', `Asked for access to ${whose}${what}, ${how}, ${g.minutes} min: ${g.reason}`);
    void notifyVault(isMultiplayer() ? g.person || (task.owner ?? null) : null, `${g.mode === 'write' ? 'Write access' : 'Access'} to ${acc?.connector ?? 'a protected connector'}?`, `${g.taskTitle}: ${g.reason} · ${how}, ${g.minutes} min`, g.id).then((n) => console.log(`[vault] ${g.id}: request pushed to ${n} phone(s)`));
    return;
  }
  const line = g.endedBy === 'team' ? `Access to ${whose}${what} ended: ${name} is no longer on the team` : g.state === 'active' ? `Access to ${whose}${what} until ${hhmm(g.until)}, ${how}, approved on the phone` : g.state === 'denied' ? `Access to ${whose}${what} denied on the phone` : g.state === 'expired' ? `Request for ${whose}${what} ran out unanswered` : g.endedBy === 'error' ? `Access to ${whose}${what} failed on the phone: ${g.error ?? 'unknown error'}` : `Access to ${whose}${what} ended${g.endedBy === 'phone' ? ' on the phone' : g.endedBy === 'restart' ? ' (Taskdesk restarted)' : ''}`;
  activity(g.taskId, 'access', line);
  // A failed approval on the phone: not a denial.
  if (!waitingTools.has(g.id) && g.state === 'ended' && g.endedBy === 'error') {
    void send(g.taskId, `[Taskdesk: ${name} approved access to ${acc?.connector ?? 'the protected connector'} on the phone, but the phone could not make it: ${g.error ?? 'unknown error'} This is not a denial: you may ask again (protected_access, or call its tool again).]`, 'continue', 'system');
    return;
  }
  // Nobody waits on this decision any more (the agent ended its turn): tell the agent.
  if (!waitingTools.has(g.id) && (g.state === 'active' || g.state === 'denied')) {
    const msg = g.state === 'active' ? `[Taskdesk: ${name} approved ${how} access to ${acc?.connector ?? 'the protected connector'} until ${hhmm(g.until)}. Call its tools again now.]` : `[Taskdesk: ${name} denied the access to ${acc?.connector ?? 'the protected connector'}. Do not try another way to reach ${acc?.email ?? 'it'}.]`;
    void send(g.taskId, msg, 'continue', 'system');
  }
});

/** `protected_access`: ask ahead, with a reason, for one of the task's protected connectors: the person's own, and for
 *  a Bot those of its manager and team (each approved on the phone of the person whose account it is). */
function vaultTools(taskId: string, n: string): ToolDef[] {
  const task = getTask(taskId);
  const list = taskVaults(task);
  // Only for tasks with protected connectors: every other session never sees this tool.
  if (!list.length) return [];
  const nameOf = (p: string) => (isMultiplayer() && p ? (getPerson(p)?.name ?? p) : n);
  const others = isMultiplayer() && list.some((c) => c.person !== task?.owner);
  const names = list.map((c) => `${c.name} (${c.account.email}${others ? `, ${nameOf(c.person)}'s` : ''}${c.account.write ? '' : ', read only'})`).join(', ');
  const who = others ? 'the person whose account it is' : n;
  return [
    def(
      'protected_access',
      `${others ? 'Protected connectors' : `${n}'s protected connectors`} (${names}) work like any other connector, but each task needs ${others ? "that person's" : `${n}'s`} approval on the phone (fingerprint or face) first: their sign-in lives only on that phone.${others ? ` Each request goes to the phone of the person whose account it is, not to ${n}'s.` : ''} Calling one of their tools asks by itself (the phone shows the call). Use this tool to ask ahead with a clear reason, e.g. before a series of calls: one purpose, the least time, and "write" only if the task must change something. The call waits up to 90 s. Approved: use the connector's tools until the end. Still open: end your turn with one short line that you wait for the approval on the phone; Taskdesk sends you a message when ${who} decides. Denied: accept it. Never reach these accounts another way (the server browser, a password, IMAP, another connector). Keep what you read in this task: no memory notes, no files, no copies to other services.`,
      {
        connector: z.string().describe('The protected connector (its name or email address)'),
        reason: z.string().describe(`What you will do and why, one or two short sentences for ${others ? "the person's" : `${n}'s`} lock screen`),
        write: z.boolean().optional().describe('true only when the task must change data (send, create, edit, delete)'),
        minutes: z.number().optional().describe('How long, 5-60 (default 30). No more than the task needs.'),
      },
      async (args) => {
        let r: ReturnType<typeof askAhead>;
        try {
          r = askAhead(taskId, args.connector, args.reason, { write: args.write, minutes: args.minutes });
        } catch (e) {
          return text((e as Error).message, true);
        }
        const c = r.vault.name;
        const who = nameOf(r.vault.person);
        if (r.already) return text(`Approved already until ${hhmm(r.grant.until)}: use ${c}'s tools.`);
        waitingTools.add(r.grant.id);
        try {
          const after = await waitFor(r.grant.id, 90_000);
          if (after?.state === 'active') return text(`Approved: ${c}, ${after.mode === 'write' ? 'read and write' : 'read only'}, until ${hhmm(after.until)}. Use its tools now.`);
          if (after?.state === 'denied') return text(`${who} denied this request on the phone. Accept it; do not try another way to reach ${r.account.email}.`);
          if (after?.state === 'ended' && after.endedBy === 'error') return text(`${who} approved, but the phone could not make the access: ${after.error ?? 'unknown error'} This is not a denial: you may ask again.`, true);
          return text(`Waiting for ${who}'s approval on ${who}'s phone. End your turn now with one short line saying so; Taskdesk sends you a message when ${who} decides.`);
        } finally {
          waitingTools.delete(r.grant.id);
        }
      },
    ),
  ];
}

// ---------- website logins (sitelogins.ts, loginflow.ts) ----------

/** One push per request, a moment after it opened, so a burst of a task's requests becomes one push. */
const loginPush = new Map<string, NodeJS.Timeout>();
const toldLogin = new Map<string, LoginGrant['state']>();
const sitesText = (g: LoginGrant) => g.sites.join(', ');
onLoginGrantChange((g, change) => {
  const task = getTask(g.taskId);
  if (!task) return;
  const name = ownerName(task);
  const vaults = vaultsOf(g.person);
  const vaultText = g.vaults.map((s) => vaults.find((v) => v.slug === s)?.name ?? s).join(', ');
  if (change === 'requested' || change === 'added') {
    const item = g.items[g.items.length - 1];
    activity(g.taskId, 'access', g.kind === 'change' ? `Proposed a 1Password change (${vaultText}): ${g.lines?.[0] ?? ''} · ${g.reason}` : g.kind === 'card' ? `Asked to pay with the card “${item?.title ?? 'card'}” on ${item?.host ?? sitesText(g)}${g.amount ? ` (${g.amount})` : ''} (${vaultText}): ${g.reason}` : `Asked for the login ${item?.id ? `“${item.title}” ` : ''}on ${item?.host ?? sitesText(g)} (${vaultText}): ${g.reason.split(' · ').pop()}`);
    if (!loginPush.has(g.id)) {
      const t = setTimeout(() => {
        const now = getLoginGrant(g.id);
        if (now?.state !== 'pending') return;
        const items = now.items.map((i) => (i.id ? i.title : i.host)).join(', ');
        void notifyVault(isMultiplayer() ? (task.owner ?? null) : null, now.kind === 'change' ? `Change in 1Password?` : now.kind === 'card' ? `Pay on ${sitesText(now)}${now.amount ? ` (${now.amount})` : ''}?` : `Login for ${sitesText(now)}?`, `${task.title}: ${now.kind === 'change' ? (now.lines?.[0] ?? items) : items} · ${now.reason}`.slice(0, 220), now.id).then((k) => console.log(`[logins] ${now.id}: request pushed to ${k} phone(s)`));
      }, 2_500);
      t.unref?.();
      loginPush.set(g.id, t);
    }
    return;
  }
  if (change !== 'decided' || toldLogin.get(g.id) === g.state) return;
  toldLogin.set(g.id, g.state);
  if (g.kind === 'change') {
    const head = g.lines?.[0] ?? 'Change';
    const line = g.state === 'approving' ? `${head}: approved${g.by === 'mac' ? ' on the computer' : ' on the phone'}, the computer makes it` : g.state === 'denied' ? `${head}: denied` : g.state === 'expired' ? `${head}: ran out` : g.result?.ok ? `${head}: done` : `${head}: failed (${g.result?.error ?? g.error ?? 'unknown'})`;
    activity(g.taskId, 'access', line);
    if (!loginWaited(g.id) && g.state !== 'approving') void send(g.taskId, `[Taskdesk: 1Password change "${head}": ${g.state === 'denied' ? `${name} denied it. Do not try it another way.` : g.state === 'expired' ? 'it ran out (no answer, or the Mac stayed away).' : g.result?.ok ? `done${g.result.item ? ` (item_id ${g.result.item})` : ''}.` : `${g.by ? 'the Mac could not make it' : 'it could not be made'}: ${g.result?.error ?? g.error ?? 'unknown error'}.`}]`, 'continue', 'system');
    return;
  }
  const on = (by: string | undefined) => (by === 'mac' ? ' on the computer' : by === 'phone' ? ' on the phone' : '');
  const what = g.kind === 'card' ? `The card for ${sitesText(g)}` : '';
  const line = what
    ? g.state === 'active'
      ? `${what} approved${on(g.by)} (one payment)`
      : g.state === 'denied'
        ? `${what} denied${on(g.by)}`
        : g.state === 'expired'
          ? `Card request for ${sitesText(g)} ran out unanswered`
          : g.endedBy === 'used'
            ? `${what} was filled (approval used up)`
            : `${what}: approval ${g.failedOn ? `failed${on(g.failedOn)}` : 'ended'}${g.endedBy === 'error' ? `: ${g.error ?? 'nothing fetched'}` : g.endedBy === 'time' ? ' unused' : on(g.endedBy)}`
    : g.state === 'active'
      ? `Logins for ${sitesText(g)} approved${on(g.by)} until ${hhmm(g.until)}`
      : g.state === 'denied'
        ? `Login for ${sitesText(g)} denied${on(g.by)}`
        : g.state === 'expired'
          ? `Login request for ${sitesText(g)} ran out unanswered`
          : `Logins for ${sitesText(g)} ${g.failedOn ? `failed${on(g.failedOn)}` : 'ended'}${g.endedBy === 'phone' || g.endedBy === 'mac' ? on(g.endedBy) : g.endedBy === 'restart' ? ' (Taskdesk restarted)' : g.endedBy === 'error' ? `: ${g.error ?? 'nothing fetched'}` : ''}`;
  activity(g.taskId, 'access', line);
  // A failed approval (Face ID passed, the device could not fetch it): not a denial, the agent may ask again.
  if (!loginWaited(g.id) && g.state === 'ended' && g.failedOn) {
    void send(g.taskId, `[Taskdesk: ${endedText({ name }, g, g.kind === 'card' ? 'card_fill' : 'login_fill')}]`, 'continue', 'system');
    return;
  }
  if (!loginWaited(g.id) && (g.state === 'active' || g.state === 'denied'))
    void send(g.taskId, g.state === 'active' ? (g.kind === 'card' ? `[Taskdesk: ${name} approved the card for ${sitesText(g)}. Call card_fill again now (same card, same submit).]` : `[Taskdesk: ${name} approved the login for ${sitesText(g)}. Call login_fill again now.]`) : g.kind === 'card' ? `[Taskdesk: ${name} denied the payment on ${sitesText(g)}. Do not try another way to pay.]` : `[Taskdesk: ${name} denied the login for ${sitesText(g)}. Do not try another way to sign in there.]`, 'continue', 'system');
});

/** `login_fill`, `login_otp`, `login_list`: only for people with password-manager vaults (1Password, Bitwarden, KeePassXC) for the server browser. */
function siteLoginTools(taskId: string, n: string): ToolDef[] {
  const task0 = getTask(taskId);
  if (!isServer() || !task0 || task0.incognito) return [];
  const person = isMultiplayer() ? (task0.owner ?? '') : '';
  if (!hasVaults(person)) return [];
  const flowCtx = () => ({ person, taskId, taskTitle: getTask(taskId)?.title ?? taskId, name: n });
  const deps = async () => {
    const b = await import('./browser.ts');
    return { tab: b.taskTab, fill: b.fillIn, fillCard: b.fillCardIn, onFill: (t: string, line: string) => void activity(t, 'access', line) };
  };
  const out = (r: { text: string; isError?: boolean }) => text(r.text, r.isError);
  return [
    def(
      'login_fill',
      `Sign in on the page of your server-browser tab with a login from ${n}'s password manager (1Password, Bitwarden or KeePassXC): Taskdesk types the username and password (and a one-time code when the page asks for one) into the form and sends it; you never see them. Only into a tab on the item's own site. Some vaults fill at once, others need ${n}'s approval on the phone or the computer: then the call waits up to 90 s; still open, end your turn with one short line, Taskdesk messages you when ${n} decides. One approval covers this task and that site for a while. Use it before asking ${n} to sign in. A site with "Sign in with Google" (or Microsoft, Apple): click that button and call it on the provider's page.`,
      {
        reason: z.string().describe(`One short sentence for ${n}'s lock screen: what you sign in for (needed when an approval is asked)`),
        url: z.string().optional().describe('Part of the address of the tab to fill, when this task has several tabs; default: the tab you used last'),
        item_id: z.string().optional().describe('The item to use when several fit (from a previous answer or login_list)'),
        submit: z.boolean().optional().describe('Send the form after filling (default true)'),
        search: z.boolean().optional().describe(`true: ask ${n} for this site also when no known item fits (an on-request vault changed since its list was read)`),
        vault: z.string().optional().describe('With search: the on-request vault to ask for'),
      },
      async (args) => out(await loginFill(flowCtx(), args, 'login', await deps())),
    ),
    def(
      'login_otp',
      `Fill the current one-time code (TOTP) of the site's saved login (from the password manager) into the 2FA field of your tab, and send it. You never see the code. Same rules as login_fill.`,
      {
        reason: z.string().optional().describe(`For ${n}'s lock screen, when an approval is still needed`),
        url: z.string().optional().describe('Part of the address of the tab, when this task has several'),
        item_id: z.string().optional(),
        submit: z.boolean().optional().describe('Send the form after filling (default true)'),
      },
      async (args) => out(await loginFill(flowCtx(), args, 'otp', await deps())),
    ),
    def(
      'card_fill',
      `Pay with a credit card from ${n}'s password manager: Taskdesk types the card (name, number, expiry, security code, billing ZIP/address when asked) into the payment form of your server-browser tab, also inside payment iframes (Stripe, Braintree, Adyen, Recurly, …); you never see the number or the code. Every card fill needs ${n}'s approval on the phone or the Mac for exactly one payment on the tab's site: the call waits up to 90 s; still open, end your turn with one short line and call again (same card, same submit) after Taskdesk says ${n} approved. Open the payment form first (the card fields visible). submit=true lets Taskdesk press the pay button after the fill (shown on the approval); default: you check the form and press pay yourself.`,
      {
        reason: z.string().describe(`One short sentence for ${n}'s approval: what you pay for`),
        item_id: z.string().optional().describe('The card (from card_list) when there are several'),
        url: z.string().optional().describe('Part of the address of the tab, when this task has several'),
        amount: z.string().optional().describe('The amount with currency, e.g. "$20.00" (shown on the approval)'),
        submit: z.boolean().optional().describe('Press the pay button after the fill (default false)'),
      },
      async (args) => out(await cardFill(flowCtx(), args, await deps())),
    ),
    def(
      'card_list',
      `List the credit cards in ${n}'s password manager you can pay with (title, last 4 digits, expiry, vault, item_id). Never shows a number or code.`,
      {},
      async () => out(cardList(flowCtx())),
    ),
    def(
      'login_list',
      `List the website logins in ${n}'s password manager that you can use (title, site, username, vault, free or on request, item_id). Never shows a secret. Search by title, site or username with query.`,
      { site: z.string().optional().describe('Only the logins for this site, e.g. github.com'), query: z.string().optional().describe('Only items whose title, site or username contains this, e.g. "krankenkasse"') },
      async (args) => out(await loginList(flowCtx(), args.site, await deps(), args.query)),
    ),
    def(
      'login_change',
      `Propose one change to ${n}'s 1Password (1Password only: Bitwarden and KeePassXC vaults cannot be changed by agents) in a vault ${n}'s Mac keeps (one item per approval): create a login (e.g. after a sign-up), edit one (title, url, username, a new password, the one-time-code secret, notes), move it to another vault or delete it. ${n} sees exactly this change (old → new, never the password) and approves it on the phone or the Mac; then the Mac makes it. The call waits up to 90 s; still open, end your turn with one short line, Taskdesk tells you the result. For a new password prefer generate: true (the Mac makes a strong one; fill it with login_fill afterwards) over a password you typed yourself.`,
      {
        reason: z.string().describe(`One short sentence for ${n}: why this change`),
        op: z.enum(['create', 'edit', 'delete', 'move']),
        vault: z.string().describe('The vault (its slug from login_list, "vault …")'),
        item_id: z.string().optional().describe('edit, delete, move: the item'),
        to: z.string().optional().describe('move: the vault to move it to'),
        archive: z.boolean().optional().describe('delete: true (default) puts it into the archive, false deletes it'),
        fields: z
          .object({ title: z.string().optional(), url: z.string().optional(), username: z.string().optional(), password: z.string().optional(), generate: z.boolean().optional(), otp: z.string().optional().describe('otpauth://totp/… URL or base32 secret'), notes: z.string().optional() })
          .optional()
          .describe('create, edit: the fields to set'),
      },
      async (args) => out(await loginChange(flowCtx(), args)),
    ),
  ];
}

// ---------- SMS codes from the iPhone (smscode.ts, smsflow.ts) ----------

onSmsChange((r, change) => {
  const task = getTask(r.taskId);
  if (!task) return;
  const name = ownerName(task);
  if (change === 'requested') {
    activity(r.taskId, 'access', `Asked for the SMS code${r.from ? ` from ${r.from}` : ''} for ${r.host}: ${r.reason}`);
    // A moment later, so a call that the phone answers at once (the app open) does not push.
    const t = setTimeout(() => {
      if (getSms(r.id)?.state !== 'pending') return;
      void notifyVault(isMultiplayer() ? (task.owner ?? null) : null, `SMS code for ${r.site}?`, `${task.title}: ${r.reason}`.slice(0, 220), r.id).then((k) => console.log(`[sms] ${r.id}: request pushed to ${k} phone(s)`));
    }, 1_500);
    t.unref?.();
    return;
  }
  if (change === 'used') return;
  activity(r.taskId, 'access', r.state === 'approved' ? `SMS code for ${r.site} sent from the phone${r.sender ? ` (SMS from ${r.sender})` : ''}` : r.state === 'denied' ? `SMS code for ${r.site} denied` : `SMS code request for ${r.site} ran out`);
  if (smsWaited(r.id)) return;
  if (r.state === 'approved') void send(r.taskId, `[Taskdesk: ${name} sent the SMS code for ${r.site}. Call sms_code again now (the code page open); it holds for 5 minutes.]`, 'continue', 'system');
  else if (r.state === 'denied') void send(r.taskId, `[Taskdesk: ${name} denied the SMS code for ${r.site}. Do not try another way to get it.]`, 'continue', 'system');
});

/** `sms_code`: server mode, with a paired iPhone to approve on. */
function smsTools(taskId: string, n: string): ToolDef[] {
  const task0 = getTask(taskId);
  if (!isServer() || !task0 || task0.incognito) return [];
  const person = isMultiplayer() ? (task0.owner ?? '') : '';
  const ctx = () => ({ person, taskId, taskTitle: getTask(taskId)?.title ?? taskId, name: n });
  return [
    def(
      'sms_code',
      `Get a confirmation code that ${n} receives by SMS on the phone (an smsTAN, a bank TAN, a sign-in code) and type it into the code field of your server-browser tab; you never see the code. First make the site send the SMS (and keep the code page open), then call this. ${n} approves on the phone with fingerprint or face (sender and purpose shown); the call waits up to 90 s; still open, end your turn with one short line, Taskdesk messages you when ${n} decides. One approval, one fill; the code runs out after 5 minutes. For codes from an authenticator app use login_otp instead.`,
      {
        reason: z.string().describe(`One short sentence for ${n}: what the code is for, e.g. "Sign in to TK to download the tax certificate"`),
        from: z.string().optional().describe('Who sends the SMS, as the site names itself (e.g. "TK"), shown on the approval'),
        url: z.string().optional().describe('Part of the address of the tab, when this task has several'),
        submit: z.boolean().optional().describe('Send the form after filling (default true)'),
      },
      async (args) => {
        const b = await import('./browser.ts');
        const r = await smsCode(ctx(), args, { tab: b.taskTab, fill: b.fillIn, onFill: (t, line) => void activity(t, 'access', line) });
        return text(r.text, r.isError);
      },
    ),
  ];
}

/** A card of a fresh scheduled run carries its session: the answer goes on there, not in the task's long session. */
function freshMark(taskId: string): { freshSession?: string } {
  const s = getTask(taskId)?.freshRun?.sessionId;
  return s ? { freshSession: s } : {};
}
