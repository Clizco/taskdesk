// A card's command on the person's computer (Mac.tsx MacCmd): its last lines while it runs (the service's live
// `mac-progress` messages, server/macchannel.ts runCard; never stored), and when the card asks for a sudo password.
// The rules are pure and tested (macprogress.test.ts).
import { useEffect, useState } from "react";

type Progress = { taskId: string; askId: string; index: number; tail: string; done?: boolean };

const tails = new Map<string, string>();
const subs = new Set<() => void>();
const keyOf = (askId: string, index: number) => `${askId}:${index}`;

/** A live message from the service (App.tsx): the newest lines, or that the run ended. */
export function onMacProgress(m: Progress) {
  if (typeof m.askId !== "string" || typeof m.index !== "number") return;
  const k = keyOf(m.askId, m.index);
  if (m.done) tails.delete(k);
  else tails.set(k, String(m.tail ?? ""));
  for (const f of subs) f();
}

/** The live lines of one command of a card, null while none came. */
export function useMacTail(askId: string | undefined, index: number | undefined): string | null {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    subs.add(f);
    return () => void subs.delete(f);
  }, []);
  return askId !== undefined && index !== undefined ? (tails.get(keyOf(askId, index)) ?? null) : null;
}

/** The last `n` lines of an output, without the empty ones at the end. */
export function lastLines(text: string, n = 8): string {
  const lines = text.replace(/\r/g, "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split("\n");
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.slice(-n).join("\n");
}

/** The command calls sudo (at its start, after `;`, `&&`, `||`, `|`, `(` or in `$( )`). */
export const usesSudo = (command: string): boolean => /(^|[;&|(]\s*|\$\(\s*)sudo(\s|$)/m.test(command.trim());

/** sudo asked for a password and had none (no terminal on the computer): electron/askpass.cjs SUDO_NEEDS_PASSWORD. */
export const sudoAsked = (output: string | undefined): boolean => /sudo: (a terminal is required|a password is required|no tty present|no askpass program)/i.test(output ?? "");

/** sudo refused the password that was typed. */
export const sudoWrong = (output: string | undefined): boolean => /sudo: \d+ incorrect password attempts?|Sorry, try again\./i.test(output ?? "");
