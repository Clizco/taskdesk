/**
 * Link lines: a line of a card's text that is only a link (an address, `<address>`, `[label](address)`, optionally in
 * bold, or `Short label: address`) is a link the person opens as a next action (a sign-in page, a PR, a dashboard). The
 * cards show it as a big button right there in the text; the first one of an open card is the primary (dark) one.
 * A link inside a sentence stays a normal link. Lines of lists, quotes and headings never count.
 * One rule for the web, the iPhone and Android: the cases in linkline.cases.json.
 */
export type LinkLine = { url: string; label: string };

const ADDR = String.raw`https?:\/\/[^\s<>]{1,2000}`;
const MARKER = /^(?:[-*+•>]|#{1,6}|\d{1,3}[.)])\s/;
const MD_LINK = new RegExp(String.raw`^\[([^\[\]\n]{1,120})\]\((https?:\/\/[^\s()<>]{1,2000})\)$`);
const BARE = new RegExp(String.raw`^(?:<(${ADDR})>|(${ADDR}))$`);
const LABELED = new RegExp(String.raw`^([\p{L}\p{N}][^\[\]()<>\x60:\n]{0,59}):[ \t]+(?:<(${ADDR})>|(${ADDR}))$`, 'u');

/** What a button shows for an address without a label: the address without its scheme and a trailing slash. */
export const shownUrl = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '');

/** The link of one line's markdown source, or null. */
export function linkLine(src: string): LinkLine | null {
  // Four spaces or a tab in front: an indented code block.
  if (/^( {4}|\t)/.test(src)) return null;
  let s = src.trim();
  if (!s || s.includes('\n') || MARKER.test(s)) return null;
  const bold = /^(\*\*|__)(.+)\1$/.exec(s);
  if (bold) s = bold[2].trim();
  let m = MD_LINK.exec(s);
  if (m) {
    const label = m[1].replace(/\*\*|__|`/g, '').trim();
    return { url: m[2], label: label || shownUrl(m[2]) };
  }
  m = BARE.exec(s);
  if (m) {
    const url = m[1] ?? m[2];
    return { url, label: shownUrl(url) };
  }
  m = LABELED.exec(s);
  if (m && !/https?:/i.test(m[1])) return { url: m[2] ?? m[3], label: m[1].trim() };
  return null;
}

/** Every link line of a markdown text, in order (outside fenced code). */
export function linkLines(md: string): LinkLine[] {
  const out: LinkLine[] = [];
  let fence = '';
  for (const raw of (md ?? '').replace(/\r\n/g, '\n').split('\n')) {
    const t = raw.trim();
    if (fence) {
      if (t.startsWith(fence)) fence = '';
      continue;
    }
    if (t.startsWith('```') || t.startsWith('~~~')) {
      fence = t.slice(0, 3);
      continue;
    }
    const l = linkLine(raw);
    if (l) out.push(l);
  }
  return out;
}
