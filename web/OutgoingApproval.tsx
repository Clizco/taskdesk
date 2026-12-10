// Settings › Behavior › Approve outgoing messages (server/outgoingreq.ts): off by default. On, every message an agent
// sends to other people (mail, chat, invitations, comments) waits for the person's Face ID in the phone app, which
// shows recipients, channel and the exact text. The exception list: recipients that never need an approval. Turning it
// off or changing the list is the person's own click (the server refuses it from an agent).
import { useEffect, useState } from "react";
import { api } from "./api.ts";
import { useT } from "./i18n.ts";
import { SetGroup, SetRow, SetSwitch } from "./Settings.tsx";
import { Button } from "./ui.tsx";

export function OutgoingApproval({ flash }: { flash: (text: string) => void }) {
  const tr = useT();
  const [on, setOn] = useState(false);
  const [allow, setAllow] = useState("");
  const [saved, setSaved] = useState("");
  useEffect(() => {
    void api.settings().then((s) => {
      setOn(s.outgoingApproval === true);
      const list = (s.outgoingAllow ?? []).join("\n");
      setAllow(list);
      setSaved(list);
    });
  }, []);
  const toggle = (next: boolean) => {
    setOn(next);
    api
      .saveSettings({ outgoingApproval: next })
      .then(() => flash(next ? tr("Agents now ask for your Face ID in the phone app before they send a message.") : tr("Agents send messages without asking again.")))
      .catch((e) => {
        setOn(!next);
        flash((e as Error).message);
      });
  };
  const saveList = () => {
    api
      .saveSettings({ outgoingAllow: allow.split("\n") })
      .then((s) => {
        const list = (s.outgoingAllow ?? []).join("\n");
        setAllow(list);
        setSaved(list);
        flash(tr("Exceptions saved."));
      })
      .catch((e) => flash((e as Error).message));
  };
  return (
    <SetGroup title={tr("Outgoing messages")}>
      <SetSwitch
        label={tr("Approve outgoing messages")}
        tip={tr("Every email, chat message, calendar invitation or comment an agent sends to other people waits until you approve it with Face ID in the phone app; it shows to whom, the channel and the exact text. Needs the phone app signed in to this Taskdesk")}
        on={on}
        onChange={toggle}
      />
      {on && (
        <SetRow label={tr("No approval needed for")} tip={tr("One per line: an email address, a domain (@example.com) or a channel id; a message goes without asking only when all its recipients are on this list")}>
          <span className="outgoing-allow">
            <textarea rows={3} value={allow} placeholder={"name@example.com\n@example.com" /* i18n-ignore */} onChange={(e) => setAllow(e.target.value)} spellCheck={false} aria-label={tr("No approval needed for")} />
            <Button size="sm" disabled={allow === saved} onClick={saveList}>
              {tr("Save")}
            </Button>
          </span>
        </SetRow>
      )}
    </SetGroup>
  );
}
