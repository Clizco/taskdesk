// Slack's message format for the Inbox's Slack view (docs/inbox.md, "Reading Slack"; pure, tested in slackview.test.ts).
// Slack sends "mrkdwn": *bold*, _italic_, ~strike~, `code`, ```code blocks```, "> " quotes, and its own <…> entities
// for mentions (<@U1>), channels (<#C1|general>), @here, user groups, dates and links (<https://x|label>), with
// &lt; &gt; &amp; escaped. Lists come as plain lines ("• a", "1. b"). This turns it into a small tree the view renders.

export type Inline =
  | { k: "text"; text: string }
  | { k: "b" | "i" | "s"; kids: Inline[] }
  | { k: "code"; text: string }
  | { k: "link"; href: string; kids: Inline[] }
  | { k: "user"; id: string; label?: string }
  | { k: "channel"; id: string; name?: string }
  | { k: "special"; label: string }
  | { k: "emoji"; name: string; skin?: number };
export type Block = { k: "p"; kids: Inline[] } | { k: "pre"; text: string } | { k: "quote"; kids: Block[] };

const unescape = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const SAFE_LINK = /^(https?:|mailto:)/i;

/** One <…> entity of Slack's format. */
export function entity(body: string): Inline {
  const [head, ...rest] = body.split("|");
  const label = rest.length ? unescape(rest.join("|")) : undefined;
  if (head.startsWith("@")) return { k: "user", id: head.slice(1), ...(label ? { label: label.replace(/^@/, "") } : {}) };
  if (head.startsWith("#")) return { k: "channel", id: head.slice(1), ...(label ? { name: label } : {}) };
  if (head.startsWith("!")) {
    const what = head.slice(1);
    if (/^(here|channel|everyone)$/.test(what)) return { k: "special", label: `@${what}` };
    if (what.startsWith("subteam^")) return { k: "special", label: label ? (label.startsWith("@") ? label : `@${label}`) : "@group" }; // i18n-ignore Slack's own name for a user group without a label
    if (what.startsWith("date^")) return { k: "text", text: label ?? "" };
    return { k: "text", text: label ?? `@${what}` };
  }
  const href = unescape(head);
  if (SAFE_LINK.test(href)) return { k: "link", href, kids: label ? inline(label, true) : [{ k: "text", text: href.replace(/^mailto:/i, "") }] };
  return { k: "text", text: label ?? href };
}

// The earliest of these in the text wins; on a tie the first in the list. Styles need a word edge outside and no
// space inside next to the marker, like Slack.
const TOKENS: [Inline["k"] | "ent", RegExp][] = [
  ["ent", /<([^<>\n]{1,3000})>/],
  ["code", /`([^`\n]+)`/],
  ["b", /(?<![\p{L}\p{N}*])\*(?!\s)([^*\n]*?[^\s*])\*(?![\p{L}\p{N}*])/u],
  ["i", /(?<![\p{L}\p{N}_])_(?!\s)([^_\n]*?[^\s_])_(?![\p{L}\p{N}_])/u],
  ["s", /(?<![\p{L}\p{N}~])~(?!\s)([^~\n]*?[^\s~])~(?![\p{L}\p{N}~])/u],
  ["emoji", /:([a-z0-9_+'-]{1,100}):(?::skin-tone-([2-6]):)?/i],
];

/** Inline text → nodes. `escaped`: the text is still in Slack's escaped form (it always is, except link labels). */
export function inline(text: string, escaped = true): Inline[] {
  const out: Inline[] = [];
  const push = (t: string) => {
    if (!t) return;
    const s = escaped ? unescape(t) : t;
    const last = out.at(-1);
    if (last?.k === "text") last.text += s;
    else out.push({ k: "text", text: s });
  };
  let rest = text;
  for (let guard = 0; rest && guard < 5000; guard++) {
    let best: { k: string; m: RegExpExecArray } | null = null;
    for (const [k, re] of TOKENS) {
      const m = re.exec(rest);
      if (m && (!best || m.index < best.m.index)) best = { k, m };
    }
    if (!best) break;
    const { k, m } = best;
    push(rest.slice(0, m.index));
    if (k === "ent") {
      const e = entity(m[1]);
      if (e.k === "text") push(e.text);
      else out.push(e);
    } else if (k === "code") out.push({ k: "code", text: codeText(m[1]) });
    else if (k === "emoji") out.push({ k: "emoji", name: m[1].toLowerCase(), ...(m[2] ? { skin: Number(m[2]) } : {}) });
    else out.push({ k: k as "b" | "i" | "s", kids: inline(m[1], escaped) });
    rest = rest.slice(m.index + m[0].length);
  }
  push(rest);
  return out;
}

/** Code shows as written: entities decoded, links and mentions as their text. */
function codeText(s: string): string {
  return unescape(s.replace(/<([^<>|\n]+)(?:\|([^<>\n]*))?>/g, (_, a: string, b?: string) => b ?? a.replace(/^[@#!]/, "")));
}

/** A whole message → blocks: code blocks, quotes ("> " lines, or "&gt;&gt;&gt;" for the rest) and paragraphs. */
export function parseMrkdwn(text: string): Block[] {
  const out: Block[] = [];
  const parts = String(text ?? "").split("```");
  // An unclosed fence stays text: the last two parts join again.
  if (parts.length % 2 === 0) parts.push(parts.splice(-2, 2).join("```"));
  parts.forEach((part, i) => {
    // Odd parts are inside a code block.
    if (i % 2 === 1) out.push({ k: "pre", text: codeText(part.replace(/^\n/, "").replace(/\n$/, "")) });
    else out.push(...lines(part));
  });
  return out.filter((b) => b.k !== "p" || b.kids.length);
}

function lines(src: string): Block[] {
  const out: Block[] = [];
  const tri = src.indexOf("&gt;&gt;&gt;");
  if (tri >= 0 && (tri === 0 || src[tri - 1] === "\n")) {
    out.push(...lines(src.slice(0, tri)));
    const q = lines(src.slice(tri + 12).replace(/^\s*\n?/, ""));
    if (q.length) out.push({ k: "quote", kids: q });
    return out;
  }
  let para: string[] = [];
  let quote: string[] = [];
  const flushPara = () => {
    const t = para.join("\n").replace(/^\n+|\n+$/g, "");
    if (t) out.push({ k: "p", kids: inline(t) });
    para = [];
  };
  const flushQuote = () => {
    if (quote.length) out.push({ k: "quote", kids: [{ k: "p", kids: inline(quote.join("\n")) }] });
    quote = [];
  };
  for (const line of src.split("\n")) {
    const q = /^(?:&gt;|>) ?(.*)$/.exec(line);
    if (q) {
      flushPara();
      quote.push(q[1]);
    } else {
      flushQuote();
      para.push(line);
    }
  }
  flushPara();
  flushQuote();
  return out;
}

/** Whether a message is only emoji (Slack then shows them big). */
export function onlyEmoji(blocks: Block[]): boolean {
  if (blocks.length !== 1 || blocks[0].k !== "p") return false;
  const kids = blocks[0].kids;
  return kids.length > 0 && kids.length <= 23 && kids.every((x) => x.k === "emoji" || (x.k === "text" && !x.text.trim())) && kids.some((x) => x.k === "emoji");
}

/** The emoji character for a shortcode (with an optional skin tone), from Slack's standard set; null when unknown. */
export function emojiChar(map: Record<string, string> | null, name: string, skin?: number): string | null {
  const base = map?.[name];
  if (!base) return null;
  if (!skin || !map) return base;
  // A skin tone goes right after the first code point (before a variation selector or a joiner).
  const tone = map[`skin-tone-${skin}`];
  if (!tone) return base;
  const cps = [...base];
  return cps[0] + tone + cps.slice(1).join("").replace(/^️/, "");
}

/** The conversation's place in Slack, in words: "#general", "Ana", "Ana, Bo and Cy". */
export function placeOf(channel: { id?: string; kind: string; name?: string; user?: string } | undefined, nameOf: (id: string) => string, others: string[] = []): string {
  if (!channel) return "";
  if (channel.kind === "dm") return channel.user ? nameOf(channel.user) : (others[0] ?? "");
  if (channel.kind === "group") return others.length ? others.join(", ") : (channel.name ?? "").replace(/^mpdm-|-\d+$/g, "").split("--").join(", ");
  return `#${channel.name ?? channel.id ?? ""}`;
}

/** Standard :shortcodes: in plain text as emoji (a subject line); unknown ones stay as written. */
export function emojify(text: string, map: Record<string, string> | null): string {
  if (!map) return text;
  return text.replace(/:([a-z0-9_+'-]{1,100}):(?::skin-tone-([2-6]):)?/gi, (all, n: string, skin?: string) => emojiChar(map, n.toLowerCase(), skin ? Number(skin) : undefined) ?? all);
}

/** The person's reactions after a click (pure, for the instant update): adds `me` to the reaction or takes it away. */
export function toggleReaction<R extends { name: string; count: number; users: string[]; mine: boolean }>(list: R[], name: string, me: string, on: boolean): R[] {
  const have = list.find((r) => r.name === name);
  if (on) {
    if (have?.mine) return list;
    if (have) return list.map((r) => (r === have ? { ...r, count: r.count + 1, users: [...r.users, me], mine: true } : r));
    return [...list, { name, count: 1, users: [me], mine: true } as R];
  }
  if (!have?.mine) return list;
  if (have.count <= 1) return list.filter((r) => r !== have);
  return list.map((r) => (r === have ? { ...r, count: r.count - 1, users: r.users.filter((u) => u !== me), mine: false } : r));
}

/** Slack's quick reactions, like its own hover bar. */
export const QUICK_REACTIONS = ["white_check_mark", "eyes", "raised_hands", "+1", "heart", "joy", "tada", "pray"];

/** Emoji whose name matches what the person typed: name starts first, then words inside, then anywhere; the
 *  workspace's own emoji among them. At most `limit`. */
export function searchEmoji(map: Record<string, string> | null, custom: Record<string, string>, q: string, limit = 40): string[] {
  const s = q.trim().toLowerCase().replace(/^:|:$/g, "");
  const names = [...Object.keys(custom), ...Object.keys(map ?? {})].filter((n) => !n.startsWith("skin-tone-"));
  if (!s) return QUICK_REACTIONS.slice(0, limit);
  const seen = new Set<string>();
  const out: string[] = [];
  const take = (ok: (n: string) => boolean) => {
    for (const n of names) {
      if (out.length >= limit) return;
      if (!seen.has(n) && ok(n)) seen.add(n), out.push(n);
    }
  };
  take((n) => n.startsWith(s));
  take((n) => n.split(/[_-]/).some((w) => w.startsWith(s)));
  take((n) => n.includes(s));
  return out;
}
