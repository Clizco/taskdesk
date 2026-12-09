// Relative-time formatting shared by Bots, Browser, and Issues.
// Pure, tested in ago.test.ts. The words follow the UI language (web/i18n.ts; English when none is set).
import { t, uiLocale } from "./i18n.ts";

/**
 * Formats how long ago `at` was relative to `now` (both epoch ms) in one of three modes:
 * - default: "just now", "5 min ago", "2 h ago" (< 48 h), "3 d ago".
 * - `seconds`: "now" (< 5 s, clamped at 0), "12 s ago", "3 min ago", "2 h ago".
 * - `date`: "just now" (< 60 s), "3 min ago", "2 h ago" (< 24 h), else locale short date (day + short month).
 */
export function agoText(at: number, now: number, opts?: { seconds?: boolean; date?: boolean }): string {
  if (opts?.seconds) {
    const s = Math.max(0, Math.round((now - at) / 1000));
    return s < 5 ? t("now") : s < 60 ? t("{n} s ago", { n: s }) : s < 3600 ? t("{n} min ago", { n: Math.round(s / 60) }) : t("{n} h ago", { n: Math.round(s / 3600) });
  }
  if (opts?.date) {
    const s = Math.round((now - at) / 1000);
    if (s < 60) return t("just now");
    if (s < 3600) return t("{n} min ago", { n: Math.round(s / 60) });
    if (s < 86400) return t("{n} h ago", { n: Math.round(s / 3600) });
    return new Date(at).toLocaleDateString(uiLocale(), { day: "numeric", month: "short" });
  }
  const m = Math.round((now - at) / 60_000);
  return m < 1 ? t("just now") : m < 60 ? t("{n} min ago", { n: m }) : m < 48 * 60 ? t("{n} h ago", { n: Math.round(m / 60) }) : t("{n} d ago", { n: Math.round(m / 1440) });
}
