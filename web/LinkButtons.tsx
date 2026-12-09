// A card's links as buttons right under its text (docs/cards.md "Links on cards"). Agents put the link into the card's
// text on a line of its own (linkline.ts, drawn by md.tsx); this row is the fallback for cards that still send links in
// the `links` field: the same buttons, under the text, above the options or next steps. The first one is dark (the next
// action) unless the text already had a button. Each has Copy link next to it, for when a page will not open here.
import { useState } from "react";
import type { Link } from "./api.ts";
import { I } from "./icons.tsx";
import { IconButton } from "./ui.tsx";
import { buttonClass } from "./ui/classes.ts";
import { isArtifact } from "./Artifact.tsx";
import { linkLines } from "./linkline.ts";
import { copyText } from "./md.tsx";

const MEDIA = /\.(mp4|webm|mov|png|jpe?g|gif|webp)$/i;

/** The `links` of a card that still need a button: no artifact (own card), no media file (shown as media), and none the
 *  card's text already shows as a button. */
export function cardLinks(links: Link[] | undefined, ...texts: (string | undefined)[]): Link[] {
  const inText = new Set(texts.flatMap((t) => linkLines(t ?? "").map((l) => l.url)));
  const seen = new Set<string>();
  return (links ?? []).filter((l) => {
    if (!l.url || isArtifact(l.url) || (l.url.startsWith("file://") && MEDIA.test(l.url)) || inText.has(l.url) || seen.has(l.url)) return false;
    seen.add(l.url);
    return true;
  });
}

/** Whether a card's text shows a link button (its first one is then the primary one). */
export const textHasButton = (...texts: (string | undefined)[]) => texts.some((t) => linkLines(t ?? "").some((l) => !isArtifact(l.url)));

function CopyLink({ url }: { url: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  return (
    <IconButton
      className="card-link-copy"
      label={`Copy link: ${url}`}
      tip={state === "done" ? "Copied" : state === "failed" ? "Copy did not work here: right-click the button › Copy link address" : "Copy link"}
      onClick={() =>
        void copyText(url).then((ok) => {
          setState(ok ? "done" : "failed");
          if (ok) setTimeout(() => setState("idle"), 1200);
        })
      }
    >
      {state === "done" ? <I.check /> : <I.copy />}
    </IconButton>
  );
}

/** `primary`: the first button is the card's next action (dark). A click opens the link the way every link opens
 *  (App's link handler: the preview, the server browser or this device's browser). */
export function LinkButtons({ links, primary }: { links: Link[]; primary: boolean }) {
  if (!links.length) return null;
  return (
    <div className="card-links">
      {links.map((l, i) => (
        <span className="card-link-line" key={l.url}>
          <a className={buttonClass(primary && i === 0 ? "primary" : "outline", "md", "card-link")} href={l.url} target="_blank" rel="noreferrer" data-tip={`${l.url} · L: all links`}>
            <span className="card-link-label">{l.label || l.url.replace(/^https?:\/\//, "")}</span>
            <I.external />
          </a>
          <CopyLink url={l.url} />
        </span>
      ))}
    </div>
  );
}
