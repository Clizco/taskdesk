import { useMemo } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { SHELL_LANGS, commandOf, langOf, shellTokens } from './shellblock.ts';
import { copyLine } from './copyline.ts';
import { linkLine } from './linkline.ts';
import { isArtifact } from './Artifact.tsx';

marked.setOptions({ gfm: true, breaks: true });
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noreferrer');
  }
});

// A copy button on every code block. Added after sanitizing (our own fixed markup), clicks are handled on the wrapper.
const COPY_SVG =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h10"/></svg>';
const RUN_SVG =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M7 4.5v15l12-7.5z"/></svg>';
const CODE_RUN = `<button type="button" class="code-run" data-tip="Run in a terminal" aria-label="Run in a terminal">${RUN_SVG}</button>`;
const CODE_COPY = `<button type="button" class="code-copy" data-tip="Copy code" aria-label="Copy code">${COPY_SVG}</button>`;

function flash(el: Element, tip: string) {
  el.classList.add('done');
  el.setAttribute('data-tip', 'Copied');
  setTimeout(() => {
    el.classList.remove('done');
    el.setAttribute('data-tip', tip);
  }, 1200);
}

/** Colors a shell block's lines (shellblock.ts) with spans built from text nodes, so nothing becomes markup. */
function colorShell(code: Element) {
  const lines = (code.textContent ?? '').split('\n');
  code.textContent = '';
  lines.forEach((line, i) => {
    if (i) code.appendChild(document.createTextNode('\n'));
    for (const tok of shellTokens(line)) {
      if (!tok.k) code.appendChild(document.createTextNode(tok.t));
      else {
        const s = document.createElement('span');
        s.className = `sh-${tok.k}`;
        s.textContent = tok.t;
        code.appendChild(s);
      }
    }
  });
}

// A click on a code block's button copies the block; a click on inline code copies that code (not while text is selected).
function onCodeCopy(e: React.MouseEvent<HTMLDivElement>, onRun?: (command: string) => void) {
  const target = e.target as HTMLElement;
  const run = target.closest('.code-run');
  if (run && onRun) {
    const code = run.closest('pre')?.querySelector('code');
    const cmd = commandOf(code?.textContent ?? '', langOf(code?.getAttribute('class')));
    if (cmd) onRun(cmd);
    return;
  }
  const linkCopy = target.closest('.card-link-copy');
  if (linkCopy) {
    void copyText(linkCopy.getAttribute('data-url') ?? '').then((ok) => {
      if (ok) flash(linkCopy, 'Copy link');
      else linkCopy.setAttribute('data-tip', 'Copy did not work here: right-click the button › Copy link address');
    });
    return;
  }
  const btn = target.closest('.code-copy');
  if (btn) {
    // A code block's button sits in its <pre>; a copy line's button sits in its .copy-line (no <pre> there).
    const box = btn.closest('pre') ?? btn.closest('.copy-line');
    const code = box?.querySelector('code') ?? box;
    const text = (code?.textContent ?? '').replace(/\n$/, '');
    void navigator.clipboard.writeText(text).then(() => flash(btn, btn.closest('.copy-line') ? 'Copy' : 'Copy code'));
    return;
  }
  const inline = target.closest('code');
  if (!inline || inline.closest('pre') || inline.closest('a')) return;
  if ((window.getSelection()?.toString() ?? '') !== '') return;
  void navigator.clipboard.writeText(inline.textContent ?? '').then(() => flash(inline, 'Click to copy'));
}

/** A paragraph or list item that is only `code` (+ "(note)"): its own line with a Copy button (copyline.ts). Built with DOM calls, no HTML. */
function toCopyLine(el: Element) {
  let src = '';
  for (const n of el.childNodes) {
    if (n.nodeType === Node.TEXT_NODE) src += n.textContent ?? '';
    else if (n instanceof Element && n.tagName === 'CODE') src += `\`${n.textContent ?? ''}\``;
    else return;
  }
  const line = copyLine(src);
  if (!line) return;
  const box = document.createElement('span');
  box.className = 'copy-line';
  const code = document.createElement('code');
  code.textContent = line.code;
  box.appendChild(code);
  if (line.note) {
    const note = document.createElement('span');
    note.className = 'copy-note';
    note.textContent = line.note;
    box.appendChild(note);
  }
  box.insertAdjacentHTML('beforeend', CODE_COPY.replace('Copy code', 'Copy').replace('Copy code', 'Copy'));
  el.replaceChildren(box);
}

/** Copies text; where the clipboard API is blocked (an insecure page, a denied permission) the old way. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.className = 'offscreen-copy';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

const EXTERNAL_SVG =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>'; // design-lint: allow md.tsx builds its buttons as DOM after sanitizing, so it cannot use the React icon (as COPY_SVG)

/** The markdown source of one line of a paragraph (its nodes between two <br>), or null when it holds more than text and links. */
function lineSource(nodes: Node[]): string | null {
  let src = '';
  const link = (a: Element) => {
    const href = a.getAttribute('href') ?? '';
    const text = a.textContent ?? '';
    return text === href ? href : `[${text}](${href})`;
  };
  for (const n of nodes) {
    if (n.nodeType === Node.TEXT_NODE) src += n.textContent ?? '';
    else if (n instanceof Element && n.tagName === 'A') src += link(n);
    else if (n instanceof Element && (n.tagName === 'STRONG' || n.tagName === 'B') && n.childNodes.length === 1 && n.firstElementChild?.tagName === 'A') src += `**${link(n.firstElementChild)}**`;
    else return null;
  }
  return src;
}

/** One link button (a big one, the card's next action) and its Copy link button, as DOM (no HTML from the text). */
function linkButton(url: string, label: string): HTMLElement {
  const box = document.createElement('span');
  box.className = 'card-link-line';
  const a = document.createElement('a');
  a.className = 'btn card-link';
  a.href = url;
  a.target = '_blank';
  a.rel = 'noreferrer';
  a.setAttribute('data-tip', `${url} · L: all links`);
  const text = document.createElement('span');
  text.className = 'card-link-label';
  text.textContent = label;
  a.appendChild(text);
  a.insertAdjacentHTML('beforeend', EXTERNAL_SVG);
  box.appendChild(a);
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'icon-btn card-link-copy';
  copy.setAttribute('data-url', url);
  copy.setAttribute('data-tip', 'Copy link');
  copy.setAttribute('aria-label', `Copy link: ${url}`);
  copy.innerHTML = COPY_SVG;
  box.appendChild(copy);
  return box;
}

/**
 * Link lines (linkline.ts): a line of a paragraph that is only a link becomes a big button there; the other lines of
 * the paragraph stay text around it. Lists, quotes and claude.ai artifacts (they have their own card) keep plain links.
 */
function toLinkButtons(p: Element) {
  if (p.closest('li, blockquote')) return;
  const lines: Node[][] = [[]];
  for (const n of Array.from(p.childNodes)) {
    if (n instanceof Element && n.tagName === 'BR') lines.push([]);
    else lines[lines.length - 1].push(n);
  }
  const found = lines.map((nodes) => {
    const src = lineSource(nodes);
    const l = src === null ? null : linkLine(src);
    return l && !isArtifact(l.url) ? l : null;
  });
  if (!found.some(Boolean)) return;
  const out = document.createDocumentFragment();
  let text: HTMLParagraphElement | null = null;
  let row: HTMLDivElement | null = null;
  lines.forEach((nodes, i) => {
    const l = found[i];
    if (l) {
      text = null;
      if (!row) {
        row = document.createElement('div');
        row.className = 'card-links';
        out.appendChild(row);
      }
      row.appendChild(linkButton(l.url, l.label));
      return;
    }
    row = null;
    if (!nodes.some((n) => (n.textContent ?? '').trim() || n instanceof Element)) return;
    if (!text) {
      text = document.createElement('p');
      out.appendChild(text);
    } else text.appendChild(document.createElement('br'));
    for (const n of nodes) text.appendChild(n);
  });
  p.replaceWith(out);
}

/** `onRun`: shell blocks (```bash, sh, zsh, console) get a Run button that hands their command to it. */
/** `links`: a card's text, whose link lines become buttons ("primary": its first button is the card's next action, dark). */
export function Md({ text, className, onRun, links }: { text: string; className?: string; onRun?: (command: string) => void; links?: 'primary' | 'plain' }) {
  const runs = !!onRun;
  const html = useMemo(
    () => {
      // Add the copy button to the sanitized DOM, not to the HTML string (a "<pre>" inside text stays text).
      const frag = DOMPurify.sanitize(marked.parse(text, { async: false }) as string, { RETURN_DOM_FRAGMENT: true }) as DocumentFragment;
      for (const pre of frag.querySelectorAll('pre')) {
        const code = pre.querySelector('code');
        const shell = !!code && SHELL_LANGS.has(langOf(code.getAttribute('class')));
        if (shell && code) colorShell(code);
        pre.insertAdjacentHTML('afterbegin', shell && runs ? `<span class="code-btns">${CODE_RUN}${CODE_COPY}</span>` : CODE_COPY);
        if (shell) pre.classList.add('shell');
      }
      for (const el of frag.querySelectorAll('p, li')) toCopyLine(el);
      if (links) {
        for (const p of frag.querySelectorAll('p')) toLinkButtons(p);
        if (links === 'primary') frag.querySelector('.card-link')?.classList.add('primary');
      }
      for (const code of frag.querySelectorAll('code')) if (!code.closest('pre') && !code.closest('a') && !code.closest('.copy-line')) code.setAttribute('data-tip', 'Click to copy');
      const box = document.createElement('div');
      box.appendChild(frag);
      return box.innerHTML;
    },
    [text, runs, links],
  );
  // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized above
  return <div className={`md ${className ?? ''}`} onClick={(e) => onCodeCopy(e, onRun)} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function ago(ts: number) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export function duration(ms: number) {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export const folderName = (p: string) => p.split('/').filter(Boolean).slice(-1)[0] ?? p;
export const tildify = (p: string) => p.replace(/^\/Users\/[^/]+/, '~');

/** Token counts (the panel's Context row, a compaction row): 412k, 1.0M. */
export const kTok = (x: number) => (x >= 1_000_000 ? `${(x / 1_000_000).toFixed(1)}M` : `${Math.round(x / 1000)}k`);
