// Approve outgoing messages (Settings › Behavior, off by default; outgoingreq.ts holds the requests). Pure parts here
// (tested in outgoing.test.ts): which tool call sends a message to other people, to whom, over which channel and with
// what text; whether all its recipients are on the person's exception list; and a stable hash of the call, so one
// approval lets exactly that call through once.
//
// Covered: connector (MCP) tools whose name says they send, reply, forward, post, comment or invite (mail, chat,
// calendar, issue trackers, docs), and the `gh` commands that comment on or open issues and pull requests. Drafts,
// reads, searches, reactions and labels are not messages. Taskdesk's own tools (mcp__taskdesk__) are not checked: their
// messages go to the person themselves (cards, the done report) or are sent by the person's own click (the Inbox).
import { createHash } from 'node:crypto';

export type Outgoing = {
  /** In plain words, e.g. "Email (google-work)", "Slack (slack-team)", "GitHub comment". */
  channel: string;
  /** The tool as called, e.g. mcp__google-work__send_gmail_message, or "Bash: gh pr comment". */
  tool: string;
  recipients: string[];
  subject?: string;
  text: string;
};

/** Words in a tool name that never send (for names without send/reply/forward). Names are compared in snake_case. */
const NOT_SENDING = /(^|_)(drafts?|get|list|search|read|fetch|find|query|reactions?|labels?|mark|unread|history|replies|attachment|schema|filters?|status|preview|render|whoami|me)(_|$)/;
/** send / reply / forward always send, unless the tool only makes a draft. */
const SENDS = /(^|_)(send|reply|forward)(_|$)/;
/** Tools that send to other people. Matched on the tool part of mcp__<server>__<tool>, in snake_case. */
const SENDING: { re: RegExp; kind: Kind }[] = [
  { re: /(^|_)post(_(message|reply|comment|update))?(_|$)/, kind: 'message' },
  { re: /(^|_)(add|create|save|write|post)_(issue_)?(comment|reply|message|note)(_|$)/, kind: 'comment' },
  { re: /conversations_add_message/, kind: 'message' },
  { re: /chat_?postmessage/, kind: 'message' },
  { re: /(^|_)(create|reschedule)_booking(_|$)/, kind: 'invite' },
  { re: /(^|_)(manage|create|update|insert)_event(_|$)/, kind: 'invite' },
  { re: /calendar_(create|update)_events?/, kind: 'invite' },
  { re: /(^|_)share_(issue|document|email|doc|file)(_|$)/, kind: 'share' },
  // Comments and shares that notify people: Google Docs comments, Drive access (the share mail), GitHub, HubSpot.
  { re: /(^|_)manage_(document|presentation|spreadsheet)_comment$/, kind: 'comment' },
  { re: /(^|_)(manage_drive_access|set_drive_file_permissions)$/, kind: 'share' },
  { re: /(^|_)(create_pull_request|issue_write|pull_request_review_write)$/, kind: 'comment' },
  { re: /(^|_)create_engagement$/, kind: 'message' },
];
type Kind = 'message' | 'comment' | 'invite' | 'share';

const CHANNEL_WORDS: [RegExp, string][] = [
  [/gmail|google|mail|resend|outlook|ms-?365|email/i, 'Email'],
  [/slack/i, 'Slack'],
  [/whatsapp/i, 'WhatsApp'],
  [/telegram/i, 'Telegram'],
  [/discord/i, 'Discord'],
  [/teams/i, 'Microsoft Teams'],
  [/linear/i, 'Linear'],
  [/github/i, 'GitHub'],
  [/notion/i, 'Notion'],
  [/hubspot/i, 'HubSpot'],
  [/cal(com)?|calendar/i, 'Calendar'],
];

const SUBJECT_KEYS = ['subject', 'title', 'summary', 'name'];
const TEXT_KEYS = ['body', 'text', 'message', 'content', 'html', 'markdown', 'comment', 'payload', 'description', 'notes', 'blocks'];
/** A string under one of these keys is the message itself, not a recipient. */
const TEXT_OR_SUBJECT = new Set([...TEXT_KEYS, ...SUBJECT_KEYS, 'text_body', 'html_body', 'body_html', 'snippet']);
/** Names, not recipients: never matched against the exception list. */
const NAME_KEYS = new Set(['name', 'display_name', 'displayname', 'label', 'title', 'first_name', 'last_name', 'full_name']);
/** Encoded whole messages: their recipients cannot be read, so such a call is never exempt. */
const OPAQUE_KEYS = new Set(['raw', 'mime', 'eml', 'rfc822']);
/** Who sends, not who gets it (Google tools name the account in user_google_email): not scanned. */
const SENDER_KEYS = new Set(['from', 'sender', 'from_email', 'user_google_email', 'reply_from']);
const snake = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/-/g, '_').toLowerCase();
/** Keys that name who gets a message (any spelling: to, toRecipients, bcc_recipients, channel_id, attendees, …). */
function recipientKey(key: string): boolean {
  const k = snake(key);
  return /^(to|cc|bcc)$|^(to|cc|bcc)_|_(to|cc|bcc)$/.test(k) || /recipient|attendee|guest|invitee|participant|member|channel|chat|phone|user|target|address|email|jid|conversation|space|responder|reply_to/.test(k);
}
/** One email address, exactly (one @, a real domain). */
const EMAIL = /^[^@\s<>]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;
/** How deep the scan goes; deeper input is never exempt. */
const MAX_DEPTH = 8;

export type Scan = { emails: string[]; ids: string[]; bad: boolean };
/**
 * Every recipient in a call's input: every email address in any string (except the message text and subject), and
 * the ids in recipient fields (channel ids, chat ids, numbers; never display names). `bad`: something could not be read
 * safely (a malformed address like x@evil.example.net@ok.com, an encoded whole message, input too deep), so the call is never
 * exempt.
 */
export function scanRecipients(input: unknown): Scan {
  const out: Scan = { emails: [], ids: [], bad: false };
  const walk = (v: unknown, key: string | null, inRcpt: boolean, depth: number) => {
    if (out.bad) return;
    if (depth > MAX_DEPTH) {
      out.bad = true;
      return;
    }
    const k = key ? snake(key) : '';
    if (key && SENDER_KEYS.has(k) && !inRcpt) return;
    if (key && OPAQUE_KEYS.has(k)) {
      if (v != null && v !== '') out.bad = true;
      return;
    }
    const rcpt = inRcpt || (key ? recipientKey(key) : false);
    if (typeof v === 'string') {
      if (key && TEXT_OR_SUBJECT.has(k) && !rcpt) return;
      // A long string without spaces outside the text may be an encoded message.
      if (v.length > 2000 && !/\s/.test(v)) {
        out.bad = true;
        return;
      }
      for (const tok of v.split(/[\s,;<>"'()[\]{}]+/)) {
        if (!tok.includes('@')) continue;
        const t = tok.replace(/^mailto:/i, '').replace(/[.:]+$/, '');
        if (!EMAIL.test(t)) {
          out.bad = true;
          return;
        }
        out.emails.push(t.toLowerCase());
      }
      if (rcpt && !v.includes('@') && !(key && NAME_KEYS.has(k)) && v.trim()) out.ids.push(v.trim());
      return;
    }
    if (typeof v === 'number') {
      if (rcpt && !(key && NAME_KEYS.has(k))) out.ids.push(String(v));
      return;
    }
    if (Array.isArray(v)) {
      for (const x of v) walk(x, key, rcpt, depth + 1);
      return;
    }
    if (v && typeof v === 'object') for (const [ck, cv] of Object.entries(v as Record<string, unknown>)) walk(cv, ck, rcpt, depth + 1);
  };
  walk(input, null, false, 0);
  out.emails = [...new Set(out.emails)];
  out.ids = [...new Set(out.ids)];
  return out;
}

/** The recipients to show on the phone (all of them; the list says how many more past 50). */
export function recipientsOf(input: unknown): { shown: string[]; all: number } {
  const s = scanRecipients(input);
  const all = [...s.emails, ...s.ids];
  // A repository's issue or pull request (GitHub tools): shown, never a recipient for the exception list.
  const o = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const where = typeof o.owner === 'string' && typeof o.repo === 'string' ? `github:${o.owner}/${o.repo}`.toLowerCase() : null;
  if (where && !all.length) return { shown: [where], all: 0 };
  return { shown: all.length > 50 ? [...all.slice(0, 50), `+${all.length - 50} more`] : all, all: all.length };
}

function firstText(input: Record<string, unknown>, keys: string[]): string | undefined {
  for (const k of keys) {
    const v = input[k];
    if (typeof v === 'string' && v.trim()) return v;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const inner = firstText(v as Record<string, unknown>, keys);
      if (inner) return inner;
    }
  }
  return undefined;
}

/** The whole input as text when no known field holds the message: the person must see what goes out. */
const wholeInput = (input: Record<string, unknown>) => JSON.stringify(input, null, 1).slice(0, 8000);

function channelOf(server: string, kind: Kind): string {
  const word = CHANNEL_WORDS.find(([re]) => re.test(server))?.[1];
  const what = kind === 'comment' ? `${word ?? 'Comment'}${word ? ' comment' : ''}` : kind === 'invite' ? `${word === 'Calendar' || !word ? 'Calendar' : word} invitation` : kind === 'share' ? `${word ?? 'Share'}${word ? ' share' : ''}` : (word ?? 'Message');
  return `${what} (${server})`;
}

/** An event or booking only invites someone when it has attendees (a private reminder sends nothing). */
const invitesSomeone = (input: Record<string, unknown>) => recipientsOf(input).all > 0 || input.sendUpdates === 'all' || input.send_updates === 'all' || input.notify === true;

/** Which `gh` commands send (also with a path before gh, /usr/bin/gh). */
const GH = /(^|[;&|(\s])(?:\S*\/)?gh\s+(pr|issue)\s+(comment|review|create)\b/;
/** `gh api` that writes to issues, pull requests, comments or reviews. */
const GH_API = /(^|[;&|(\s])(?:\S*\/)?gh\s+api\b/;
const GH_API_WRITES = /(-X|--method)[=\s]*['"]?(POST|PATCH|PUT)\b|(^|\s)(-f|-F|--field|--raw-field|--input)(\s|=)/i;
const GH_API_PATH = /\/(issues|pulls|comments|reviews)\b|\bgraphql\b/;

function bashOutgoing(command: string): Outgoing | null {
  if (GH_API.test(command) && GH_API_WRITES.test(command) && GH_API_PATH.test(command)) {
    const repo = /repos\/([\w.-]+\/[\w.-]+)/.exec(command)?.[1];
    return { channel: 'GitHub (gh api)', tool: 'Bash: gh api', recipients: [repo ? `github:${repo.toLowerCase()}` : 'GitHub'], text: command.slice(0, 8000) };
  }
  const m = GH.exec(command);
  if (!m) return null;
  const repo = /(?:-R|--repo)[=\s]+(['"]?)([\w.-]+\/[\w.-]+)\1/.exec(command)?.[2];
  const body = /(?:-b|--body)[=\s]+(['"])([\s\S]*?)\1(\s|$)/.exec(command)?.[2] ?? /(?:-F|--body-file)[=\s]+(\S+)/.exec(command)?.[1]?.replace(/^/, 'Text from file: ');
  const title = /(?:-t|--title)[=\s]+(['"])([\s\S]*?)\1(\s|$)/.exec(command)?.[2];
  return {
    channel: `GitHub ${m[2] === 'pr' ? 'pull request' : 'issue'} ${m[3]}`,
    tool: `Bash: gh ${m[2]} ${m[3]}`,
    recipients: [repo ? `github:${repo.toLowerCase()}` : 'GitHub (this repository)'],
    ...(title ? { subject: title } : {}),
    text: body ?? command.slice(0, 8000),
  };
}

/** The message a tool call sends to other people, or null when it sends none. */
export function outgoingOf(tool: string, input: unknown): Outgoing | null {
  const args = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  if (tool === 'Bash') return typeof args.command === 'string' ? bashOutgoing(args.command) : null;
  const m = /^mcp__(.+?)__(.+)$/.exec(tool);
  if (!m) return null;
  const server = m[1];
  if (server === 'taskdesk') return null;
  // camelCase and kebab-case tools (sendMessage, send-email) read like snake_case ones.
  const name = m[2].replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/-/g, '_').toLowerCase();
  let hit: { kind: Kind } | undefined;
  if (SENDS.test(name)) {
    // A draft is no message; sending a draft is.
    if (/(^|_)drafts?(_|$)/.test(name) && !/(^|_)send_(inbox_)?drafts?(_|$)/.test(name)) return null;
    hit = { kind: 'message' };
  } else {
    if (NOT_SENDING.test(name)) return null;
    hit = SENDING.find((s) => s.re.test(name));
  }
  if (!hit) return null;
  // A manage/write tool that reads, deletes or revokes sends nothing (manage_event get, a review's delete_pending).
  const action = String(args.action ?? args.method ?? args.operation ?? '').toLowerCase();
  if (hit.kind !== 'message' && action && /^(get|list|read|search|view|fetch|resolve|delete|remove|revoke|unshare|cancel)/.test(action)) return null;
  if (hit.kind === 'invite') {
    if (action && !/create|update|insert|add|modify|reschedule/.test(action)) return null;
    if (!invitesSomeone(args) && !/booking/.test(name)) return null;
  }
  const subject = firstText(args, SUBJECT_KEYS);
  const text = firstText(args, TEXT_KEYS) ?? wholeInput(args);
  return { channel: channelOf(server, hit.kind), tool, recipients: recipientsOf(args).shown, ...(subject ? { subject: subject.slice(0, 300) } : {}), text: text.slice(0, 8000) };
}

/** One exception list entry, cleaned: an email address, a domain (@example.com or example.com), or a name/id as is. */
export function cleanAllow(list: unknown): string[] {
  const raw = Array.isArray(list) ? list : typeof list === 'string' ? list.split(/[\n,;]/) : [];
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== 'string') continue;
    const s = v.trim().toLowerCase().slice(0, 200);
    if (s && !out.includes(s)) out.push(s);
  }
  return out.slice(0, 200);
}

function emailOnList(address: string, allow: string[]): boolean {
  const r = address.toLowerCase();
  const domain = r.slice(r.indexOf('@') + 1);
  for (const a of allow) {
    if (a === r) return true;
    if (a === `@${domain}` || a === domain) return true;
    // A domain entry also covers its subdomains (@example.com covers mail.example.com addresses).
    if (a.startsWith('@') && domain.endsWith(`.${a.slice(1)}`)) return true;
  }
  return false;
}

/**
 * The call goes without asking: every recipient in its whole input is on the exception list. Addresses match an
 * address or a domain entry; ids (channels, chats) only match an entry exactly; names never count. A call with no
 * recipient found, or with anything that could not be read safely, is never exempt.
 */
export function exemptCall(tool: string, input: unknown, allow: string[]): boolean {
  if (!allow.length) return false;
  if (tool === 'Bash') {
    const o = outgoingOf(tool, input);
    const r = o?.recipients ?? [];
    return r.length === 1 && r[0].startsWith('github:') && allow.includes(r[0]);
  }
  const s = scanRecipients(input);
  if (s.bad || s.emails.length + s.ids.length === 0) return false;
  const ids = allow.filter((a) => !a.includes('@') && !a.includes('.'));
  return s.emails.every((e) => emailOnList(e, allow)) && s.ids.every((i) => ids.includes(i.toLowerCase()) || allow.includes(i.toLowerCase()));
}

/** Key order does not change the hash. */
function stable(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, stable((v as Record<string, unknown>)[k])]));
  return v;
}

/** The hash of one call: the approval lets exactly this tool with exactly this input through, once. */
export function callHash(tool: string, input: unknown): string {
  // Bash: only the command counts (its description or timeout may change on the retry).
  const what = tool === 'Bash' && input && typeof input === 'object' ? (input as { command?: unknown }).command : input;
  return createHash('sha256').update(JSON.stringify([tool, stable(what)])).digest('hex').slice(0, 32);
}
