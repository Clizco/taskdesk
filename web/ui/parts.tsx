// The shared React parts (docs/design-system.md). Each one only puts the shared classes (./classes.ts) and the
// accessibility bits on a native element; the look lives in web/styles.css. New UI uses these instead of writing
// `className="btn …"`, its own `role="dialog"` or its own <svg> (scripts/design-lint.mjs counts those).
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, Ref } from "react";
import { I } from "../icons.tsx";
import { useT } from "../i18n.ts";
import { badgeClass, buttonClass, dotClass, progressClass, iconButtonClass, noticeClass, type BadgeTone, type DotTone, type ProgressSize, type ProgressTone, type ButtonSize, type ButtonVariant, type IconButtonSize, type NoticeTone } from "./classes.ts";

type NativeButton = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> & { className?: string; ref?: Ref<HTMLButtonElement> };

/** A button. `variant`: primary (one per area), outline (row actions, the default), ghost (minor), danger,
 *  danger-solid. `kbd` shows its key inside the button; `tip` the tooltip (with the key, docs/ui.md). */
export function Button({ variant = "outline", size = "md", icon, kbd, tip, className, type = "button", children, ...rest }: NativeButton & { variant?: ButtonVariant; size?: ButtonSize; icon?: ReactNode; kbd?: string; tip?: string }) {
  return (
    <button type={type} className={buttonClass(variant, size, className)} data-tip={tip} {...rest}>
      {icon}
      {children}
      {kbd && <Kbd>{kbd}</Kbd>}
    </button>
  );
}

/** A square button with only an icon: `label` is its accessible name and, unless `tip` says otherwise, its tooltip. */
export function IconButton({ label, tip, size = "md", on, danger, className, type = "button", children, ...rest }: NativeButton & { label: string; tip?: string; size?: IconButtonSize; on?: boolean; danger?: boolean }) {
  return (
    <button type={type} className={iconButtonClass(size, { on, danger }, className)} aria-label={label} aria-pressed={on === undefined ? undefined : on} data-tip={tip ?? label} {...rest}>
      {children}
    </button>
  );
}

/** A state next to a name: neutral, outline, ok (green: live, connected), bad (red: failed), warn, now. */
export function Badge({ tone = "neutral", className, children, title }: { tone?: BadgeTone; className?: string; children: ReactNode; title?: string }) {
  return (
    <span className={badgeClass(tone, className)} title={title}>
      {children}
    </span>
  );
}

/** The small × that closes a panel, hides a notice or removes an item (a tab, an attachment). */
export function CloseX({ label, tip, ...rest }: Omit<NativeButton, "children"> & { label?: string; tip?: string }) {
  const tr = useT();
  return (
    <IconButton label={label ?? tr("Close")} tip={tip} size="xs" {...rest}>
      <I.close />
    </IconButton>
  );
}

/** A message about the state of things: an error, a warning, a hint. `tone`: neutral, info, warn, danger (danger is
 *  announced to screen readers at once). `inline`: only the text, for an error under a field or a line in a row.
 *  `action`: buttons on the right; `onClose` adds a × (with `closeLabel`). `as` picks the element (default div). */
export function Notice({ tone = "neutral", inline = false, action, onClose, closeLabel, as: Tag = "div", className, children }: { tone?: NoticeTone; inline?: boolean; action?: ReactNode; onClose?: () => void; closeLabel?: string; as?: "div" | "p" | "span"; className?: string; children: ReactNode }) {
  const tr = useT();
  const role = tone === "danger" ? "alert" : "status";
  if (inline) return <Tag className={noticeClass(tone, true, className)} role={role}>{children}</Tag>;
  return (
    <Tag className={noticeClass(tone, false, className)} role={role}>
      <span className="notice-body">{children}</span>
      {(action || onClose) && (
        <span className="notice-acts">
          {action}
          {onClose && (
            <CloseX label={closeLabel ?? tr("Dismiss")} onClick={onClose} />
          )}
        </span>
      )}
    </Tag>
  );
}

/** A status dot: `tone` says the state (ok, wait, bad, info, warn, prio, muted, accent), `pulse` that it runs right
 *  now. With `label` screen readers read it (and `tip` shows on hover); without, it is decoration next to words. */
export function Dot({ tone = "muted", size = "md", pulse = false, label, tip, className }: { tone?: DotTone; size?: "sm" | "md"; pulse?: boolean; label?: string; tip?: string; className?: string }) {
  return <span className={dotClass(tone, size, pulse, className)} {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })} data-tip={tip} />;
}

/** A bar that fills from 0 to 100 (`value`). `label` names it for screen readers (else it is decoration next to the
 *  number it shows); `meter` for a gauge (the context window) instead of progress. `color` is a data color (a model's
 *  in Usage); `children` sit over the track (a marker). `tip` shows on hover. */
export function Progress({ value, tone = "neutral", size = "md", moving = false, label, meter = false, color, tip, className, children }: { value: number; tone?: ProgressTone; size?: ProgressSize; moving?: boolean; label?: string; meter?: boolean; color?: string; tip?: string; className?: string; children?: ReactNode }) {
  const v = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  const a11y = label ? { role: meter ? "meter" : "progressbar", "aria-label": label, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round(v) } : { "aria-hidden": true };
  return (
    <span className={progressClass(tone, size, moving, className)} data-tip={tip} {...a11y}>
      <span className="progress-fill" style={{ width: `${v}%`, ...(color ? { background: color } : {}) }} />
      {children}
    </span>
  );
}

/** A key as it shows in buttons, tooltips and the ? help. */
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd>{children}</kbd>;
}

/** An on/off switch (`input.switch`): the primary color when on. Put it inside a <label> with its text. */
export function Switch({ className, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "className"> & { className?: string }) {
  return <input type="checkbox" role="switch" className={["switch", className].filter(Boolean).join(" ")} {...rest} />;
}

export type IconName = keyof typeof I;

/** An icon from web/icons.tsx by name. With `label` it is announced (role img), else hidden from screen readers. */
export function Icon({ name, label }: { name: IconName; label?: string }) {
  const Glyph = I[name] as () => ReactNode;
  return label ? (
    <span role="img" aria-label={label} className="icon">
      <Glyph />
    </span>
  ) : (
    <span aria-hidden="true" className="icon">
      <Glyph />
    </span>
  );
}

/** The loading mark (`.spin`). */
export function Spinner({ size = "md", label = "Loading" }: { size?: "sm" | "md"; label?: string }) {
  return <span className={size === "sm" ? "spin sm" : "spin"} role="status" aria-label={label} />;
}
