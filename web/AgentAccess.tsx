// Settings › Agent access (⌘K "Agent access"): keys for outside agents (server/agentkeys.ts, docs/outside-agents.md).
// An outside agent (Claude Code or Codex on this computer, an agent that sets up a server) acts for the person with one,
// with the same rights as a task's agent: free settings apply, the rest waits on a card in the key's own task. The
// person makes a key (N), sees it once with the lines to use it, and revokes one (its row's Revoke). No dialogs.
import { useEffect, useRef, useState } from "react";
import { api, type AgentKeyRow } from "./api.ts";
import { ago } from "./md.tsx";
import { SetGroup, SetRow, SetTitle } from "./Settings.tsx";
import { isTyping } from "./typing.ts";
import { useT } from "./i18n.ts";
import { Button, Notice } from "./ui/parts.tsx";

/** The address an outside agent uses for this Taskdesk: the page's own origin. */
const here = () => (typeof location === "undefined" ? "http://127.0.0.1:5270" : location.origin);

/** The lines that put a new key to use: the CLI, then the MCP server for Claude Code and Codex. */
export function keyLines(origin: string, key: string): string[] {
  return [
    `export TASKDESK_URL=${origin}`,
    `export TASKDESK_AGENT_KEY=${key}`,
    `taskdesk settings get`,
    `claude mcp add taskdesk --env TASKDESK_URL=${origin} --env TASKDESK_AGENT_KEY=${key} -- taskdesk mcp`,
  ];
}

export function AgentAccessPage({ flash, onOpenTask }: { flash: (text: string) => void; onOpenTask: (id: string) => void }) {
  const tr = useT();
  const [keys, setKeys] = useState<AgentKeyRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const [made, setMade] = useState<{ key: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const load = () =>
    api
      .agentKeys()
      .then((r) => (setKeys(r.keys), setError(null)))
      .catch((e) => setError((e as Error).message));
  useEffect(() => void load(), []);
  // N: a new key (outside a text field).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e)) return;
      if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        setAdding(true);
        setTimeout(() => nameRef.current?.focus(), 0);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const make = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const r = await api.agentKeyNew(name.trim());
      setMade({ key: r.key, name: r.name });
      setName("");
      setAdding(false);
      void load();
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const revoke = async (k: AgentKeyRow) => {
    try {
      await api.agentKeyRevoke(k.id);
      flash(tr("Revoked: {name}", { name: k.name }));
      void load();
    } catch (e) {
      flash((e as Error).message);
    }
  };
  const copy = (text: string, done: string) => void navigator.clipboard.writeText(text).then(() => flash(done));
  return (
    <>
      <SetTitle title={tr("Agent access")} sub={tr("Let an agent outside Taskdesk (Claude Code or Codex on your computer, an agent that sets up your server) change Taskdesk for you, with the same rights as a task's agent: what needs your OK waits on a card.")} />
      {error && <Notice tone="danger">{error}</Notice>}
      {made && (
        <SetGroup title={tr("New key: {name}", { name: made.name })} note={tr("Copy it now: Taskdesk shows it only this once. It acts as your agent until you revoke it.")}>
          <SetRow label={tr("Key")}>
            <code className="agent-key">{made.key}</code>
            <Button size="sm" onClick={() => copy(made.key, tr("Key copied."))}>
              {tr("Copy")}
            </Button>
          </SetRow>
          <SetRow label={tr("Use it")}>
            <pre className="agent-key-lines">{keyLines(here(), made.key).join("\n")}</pre>
            <Button size="sm" onClick={() => copy(keyLines(here(), made.key).join("\n"), tr("Lines copied."))}>
              {tr("Copy")}
            </Button>
          </SetRow>
          <SetRow label="">
            <Button size="sm" variant="ghost" onClick={() => setMade(null)} tip={tr("Hide the key")}>
              {tr("Done, I copied it")}
            </Button>
          </SetRow>
        </SetGroup>
      )}
      <SetGroup
        title={tr("Agent keys")}
        note={tr("Each key has its own task, “Outside agent: <name>”, where its cards and changes show. It is listed only while it waits for you.")}
        actions={
          <Button size="sm" kbd="N" tip={tr("New key (N)")} onClick={() => (setAdding(true), setTimeout(() => nameRef.current?.focus(), 0))}>
            {tr("New key")}
          </Button>
        }
      >
        {adding && (
          <SetRow label={tr("New key")}>
            <input
              ref={nameRef}
              className="set-input"
              placeholder={tr("A name, e.g. Laptop Claude Code")}
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => (e.key === "Enter" ? void make() : e.key === "Escape" ? (setAdding(false), setName("")) : undefined)}
              aria-label={tr("Key name")}
            />
            <Button size="sm" variant="primary" disabled={!name.trim() || busy} onClick={() => void make()} tip={tr("Make the key (↵)")}>
              {tr("Make key")}
            </Button>
          </SetRow>
        )}
        {keys && !keys.length && !adding && <SetRow label={tr("None yet")} sub={tr("New key (N) makes one for an outside agent.")} />}
        {keys?.map((k) => (
          <SetRow key={k.id} label={k.name} sub={`${k.by === "config" ? tr("Made {ago} by the server's taskdesk.json", { ago: ago(k.createdAt) }) : tr("Made {ago}", { ago: ago(k.createdAt) })} · ${k.lastUsedAt ? tr("last used {ago}", { ago: ago(k.lastUsedAt) }) : tr("not used yet")}`}>
            {k.task && (
              <Button size="sm" variant="ghost" onClick={() => onOpenTask(k.task!)}>
                {tr("Open its task")}
              </Button>
            )}
            <Button size="sm" variant="danger" onClick={() => void revoke(k)}>
              {tr("Revoke")}
            </Button>
          </SetRow>
        ))}
      </SetGroup>
      <SetGroup title={tr("Use it")} note={tr("docs/outside-agents.md has the whole guide: the command line, the MCP server for Claude Code and Codex, and taskdesk.json for a new server.")}>
        <SetRow label={tr("Command line")} sub="taskdesk settings get · taskdesk settings set <id> <json> · taskdesk api GET /api/…" /> {/* i18n-ignore */}
        <SetRow label={tr("MCP server")} sub={`claude mcp add taskdesk -- taskdesk mcp (Codex: [mcp_servers.taskdesk] command = "taskdesk", args = ["mcp"])`} />
      </SetGroup>
    </>
  );
}
