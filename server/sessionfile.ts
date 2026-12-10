// Claude Code's session file (`~/.claude/projects/*/<sessionId>.jsonl`): small readers that need no SDK, for the
// places where Taskdesk must know what the session really holds (the compaction summary, a rewind point).

const ID = /^[0-9a-f-]{8,64}$/i;

/** A shell script that prints the lines of the session's newest file that contain `needle` (fixed string). null: an
 *  id that is not one (nothing from outside goes into the script). */
export function sessionGrepScript(sessionId: string, needle: string): string | null {
  if (!ID.test(sessionId)) return null;
  if (!/^[A-Za-z0-9":_-]+$/.test(needle)) return null;
  return `f=$(ls -t "$HOME"/.claude/projects/*/${sessionId}.jsonl 2>/dev/null | head -1); [ -n "$f" ] && grep -hF '${needle}' "$f"`;
}

/** The needle that finds the entry with this uuid (and not the entries that only name it as their parent). */
export function uuidNeedle(uuid: string): string | null {
  return ID.test(uuid) ? `"uuid":"${uuid}"` : null;
}

/**
 * The entry before `uuid` in the session's chain (its `parentUuid`), read from what `sessionGrepScript` printed.
 * Taskdesk notes a message's parent from the stream when the message goes in, but that is not always what Claude
 * Code wrote: after a stopped turn Claude Code adds an entry of its own ("No response requested.") and chains the
 * next message to it, while the last entry the stream showed was never written. A rewind to that noted parent then
 * fails with "No message found with message.uuid of: …". The file is the truth.
 * Returns the parent uuid, null when the entry starts the chain, undefined when the entry is not in the output.
 */
export function chainParent(out: string, uuid: string): string | null | undefined {
  for (const line of out.split('\n')) {
    const s = line.trim();
    if (!s.startsWith('{') || !s.includes(uuid)) continue;
    try {
      const e = JSON.parse(s) as { uuid?: unknown; parentUuid?: unknown };
      if (e.uuid !== uuid) continue;
      return typeof e.parentUuid === 'string' && e.parentUuid ? e.parentUuid : null;
    } catch { /* a login profile's line or a cut one: keep looking */ }
  }
  return undefined;
}
