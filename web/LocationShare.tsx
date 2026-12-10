// Settings › Behavior: "Location sharing" (docs/location.md, server/location.ts). The phone app turns it on and sends
// the position; here the person sees whether it is on, how precise, the last place and its age, and can turn it off
// (also ⌘K "Location sharing: off"). Reads the state again when the server says it changed (a `location` message, App).
import { useCallback, useEffect, useState } from "react";
import { api, type LocationState } from "./api.ts";
import { useT } from "./i18n.ts";
import { SetGroup, SetRow } from "./Settings.tsx";
import { Badge, Button } from "./ui.tsx";

/** App dispatches it on the server's `location` message; this page reads the state again. */
export const LOCATION_EVENT = "taskdesk:location";

/** ⌘K "Location sharing: off": turns it off from anywhere and says what happened. */
export async function stopLocationSharing(flash: (text: string) => void, tr: ReturnType<typeof useT>) {
  try {
    const was = await api.location();
    if (was.mode === "off") return flash(tr("Location sharing is already off."));
    await api.setLocation({ mode: "off" });
    flash(tr("Location sharing is off; the last position is gone."));
  } catch (e) {
    flash((e as Error).message);
  }
}

function ageWords(ms: number, tr: ReturnType<typeof useT>): string {
  const m = Math.floor(Math.max(0, ms) / 60_000);
  if (m < 1) return tr("just now");
  if (m < 60) return tr("{n} min ago", { n: m });
  const h = Math.floor(m / 60);
  if (h < 48) return tr("{n} h ago", { n: h });
  return tr("{n} days ago", { n: Math.floor(h / 24) });
}

export function LocationShare({ flash }: { flash: (text: string) => void }) {
  const tr = useT();
  const [s, setS] = useState<LocationState | null>(null);
  const load = useCallback(() => {
    api.location().then(setS).catch(() => setS(null));
  }, []);
  useEffect(() => {
    load();
    window.addEventListener(LOCATION_EVENT, load);
    return () => window.removeEventListener(LOCATION_EVENT, load);
  }, [load]);
  if (!s) return null;
  const on = s.mode !== "off";
  const how = s.mode === "background" ? tr("Also in the background") : tr("While the app is open");
  const precision = s.precision === "exact" ? tr("Exact") : tr("City level");
  const off = () =>
    api
      .setLocation({ mode: "off" })
      .then((r) => {
        setS(r);
        flash(tr("Location sharing is off; the last position is gone."));
      })
      .catch((e) => flash((e as Error).message));
  return (
    <SetGroup title={tr("Location sharing")} note={tr("Your phone app shares where you are with your own agents only; only the latest position is kept. Turn it on in the phone app's Settings › Behavior.")}>
      <SetRow label={tr("Location sharing")} sub={on ? `${how} · ${precision}` : undefined} tip={tr("Off by default; an agent can ask on a card, only your click turns it on")}>
        {on ? (
          <Button size="sm" variant="outline" onClick={() => void off()} tip={tr("Turn off · ⌘K")}>
            {tr("Turn off")}
          </Button>
        ) : (
          <Badge tone="neutral">{tr("Off")}</Badge>
        )}
      </SetRow>
      {on && (
        <SetRow label={tr("Last shared")}>
          {s.fix ? `${s.fix.place ?? `${s.fix.lat}, ${s.fix.lon}`} · ${ageWords(Date.now() - s.fix.at, tr)}` : tr("Nothing shared yet: the phone sends it when the phone app is open")}
        </SetRow>
      )}
    </SetGroup>
  );
}
