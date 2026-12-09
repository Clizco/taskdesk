# Outside agents

An agent that runs outside Taskdesk can set Taskdesk up and change its settings. This could be Claude Code or Codex on your laptop, or an agent that provisions a new server for you. It gets exactly the rights an agent inside a Taskdesk task has, never more:

- **free** settings apply at once.
- **approve** settings wait for a card that you answer (on the web, the desktop app or your phone).
- **never** settings are refused, with the reason and where you change them yourself.

The levels and every setting are in [settings-api.md](settings-api.md).

There are three ways in:

1. **An agent key** for an agent on another computer (below).
2. **The local command line** on the computer that runs Taskdesk. Without a key, `taskdesk settings` and `taskdesk api` call the service on 127.0.0.1. The service then decides who is calling: you in your own terminal, or an agent inside a task.
3. **`taskdesk.json` at install**: a file that holds a new server's settings before anyone has signed in.

## Agent keys

Only you make a key. You can do it in **Settings › Agent access** (⌘K "Agent access"; N there makes a new one) or in your own terminal on the computer or server that runs Taskdesk:

```bash
taskdesk agent-key new "Laptop Claude Code"
```

A key looks like `tdak_<id>_<secret>`. It is shown once. Taskdesk stores only a SHA-256 hash of the secret, in `<data>/agent-keys.json` (0600), together with the name, the person and when it was made and last used. Revoke a key any time in Settings › Agent access, or with `taskdesk agent-key revoke <id>`. An agent may revoke a key too, because taking access away is always allowed. An agent can never make a key: a request for one gets `never`, with "Settings › Agent access" as the place to do it.

A request with `Authorization: Bearer tdak_…`:

- **Acts as your agent, never as you.** This holds whoever sends the request and on whichever address it arrives. A wrong or revoked key gets 401. It never falls back to what the caller would be without the key.
- **Is tied to the key's own task, "Outside agent: <name>".** This task runs no session. It holds the key's cards and your answers, and shows in Needs you only while a card waits for you.
- **Works on one computer and on a shared server.** On a shared server the key belongs to the person who made it.
- **Is rate-limited when it fails.** After 10 wrong keys from one source within 10 minutes, that source gets 429. Keys are never logged.

### Where the agent calls

`TASKDESK_URL` is the address you open Taskdesk at, as seen from the agent's computer:

- **On the same computer:** `http://127.0.0.1:5270`.
- **On a server in your tailnet:** `https://<name>.<tailnet>.ts.net`.
- **On any server, through an SSH tunnel:** `ssh -N -L 5270:127.0.0.1:5270 root@<server>`, then `http://127.0.0.1:5270`. This works for an agent that provisions a fresh VPS.

The command line sends a key only over https or to localhost. `TASKDESK_ALLOW_HTTP=1` overrides this, for example inside a private network.

```bash
export TASKDESK_URL=https://taskdesk.tailXXXX.ts.net
export TASKDESK_AGENT_KEY=tdak_…        # or: taskdesk secret set TASKDESK_AGENT_KEY, then --server <url>
```

## The command line

The kit's `taskdesk` command. It is plain Node with no dependencies. A computer with Taskdesk has it on the PATH. On any other computer, use it from a clone of the repository: `git clone https://github.com/taskdeskdev/taskdesk && alias taskdesk="node $PWD/taskdesk/kit/bin/taskdesk"`.

```bash
taskdesk settings                                # every setting: id = value  [level]  title
taskdesk settings get care.                      # an id, an id prefix or words
taskdesk settings set tasks.sameTask true        # applied
taskdesk settings set bugReports.offers false --why "Set up from the laptop"   # waiting: a card for you
taskdesk api GET /api/agent/whoami               # {agent: true, person, task, key: {id, name}}
taskdesk api POST /api/settings/set '{"id":"models.routeMode","value":"balanced"}'
echo '{"name":"x"}' | taskdesk api POST /api/some/route -
```

- **Values:** `settings set` takes JSON (`true`, `12`, `["+15550100"]`). Plain words count as a string.
- **Output:** add `--json` for machine-readable output.
- **Exit codes:**
  - 0: applied or waiting.
  - 1: refused, or an HTTP error. The answer's JSON shows on stdout.
- **Which server and key:** `TASKDESK_URL` and `TASKDESK_AGENT_KEY`. Or `--server <url>` with the key from the key store (`taskdesk secret get TASKDESK_AGENT_KEY`). Without a URL and key, it calls the service on this computer.

### Answers to approve-level changes

A change that waits answers `waiting`. The card is in the key's task, and you answer it like any card. The agent reads the outcome later:

```bash
taskdesk api GET '/api/agent/messages?since=0'
# {messages: [{from: "taskdesk", text: "Alex approved: “…” is now …"}, …], open: [<cards still open>], now}
```

Pass the last `now` as `since` next time. `from: "person"` is a message you wrote in the key's task: you can talk to the outside agent there.

## MCP

`taskdesk mcp` is an MCP server on stdin and stdout with four tools:

- `settings_get`
- `settings_set`
- `api_list`
- `api`

Each tool has the same name, description and input as in a Taskdesk task, because the server sends its own definitions (`server/tools.ts`). They cannot drift. Every call goes to `POST /api/agent/mcp` with the key.

**Claude Code:**

```bash
claude mcp add taskdesk --env TASKDESK_URL=https://taskdesk.tailXXXX.ts.net --env TASKDESK_AGENT_KEY=tdak_… -- taskdesk mcp
```

Use the plain `claude mcp add taskdesk -- taskdesk mcp` when the variables are already in your shell, or when the key is in the key store and you add `--server <url>` after `mcp`.

**Codex** (`~/.codex/config.toml`):

```toml
[mcp_servers.taskdesk]
command = "taskdesk"
args = ["mcp"]
env = { TASKDESK_URL = "https://taskdesk.tailXXXX.ts.net", TASKDESK_AGENT_KEY = "tdak_…" }
```

The MCP server needs a key. Without one, the service refuses `/api/agent/mcp`, because only an agent has these tools there.

## Set up a server with taskdesk.json

An agent that provisions a server writes `taskdesk.json`. It then gives the file to the one-step install, in one of two ways.

On the machine:

```bash
curl -fsSL https://taskdesk.dev/install.sh | sudo TASKDESK_SECRET_OPENROUTER_KEY=sk-or-… bash -s -- --config taskdesk.json
```

Or in the machine's cloud-init user data (docs/deploy.md). Here `TASKDESK_CONFIG` holds a path, the JSON itself, or base64:

```yaml
runcmd:
  - curl -fsSL https://taskdesk.dev/install.sh | TASKDESK_CONFIG='eyJzZXR0aW5ncyI6…' bash
```

What happens:

1. **`bootstrap.sh` stages the file** (`scripts/server/config.sh stage`):
   - It checks the file (`taskdesk config check`).
   - It keeps the file root-only as `/etc/taskdesk/taskdesk.json` (0600).
   - It writes the values of the keys the file names (`TASKDESK_SECRET_<NAME>`) to `/etc/taskdesk/taskdesk-secrets.env` (0600) and removes them from the environment.
   - It never prints a value.
2. **`install-server.sh` hands both files to the service** (`config.sh deploy`). They go into its data folder, owned by the service, 0600.
3. **The service applies the file as the person, at its first start and whenever the file changes** (`server/configapply.ts`, checked every minute):
   - The person is the file's `person`. On a shared server the default is the first admin, and the file waits until that person exists. On one computer it is you.
   - Approve-level settings apply directly, because an admin wrote the file as root.
   - Never-level settings are refused and listed.
   - A setting whose current value already matches counts as unchanged.
   - The same file is never applied twice, so a change you make later in the app stays.
   - The keys go into the key store, and the secrets file is deleted once every key is stored.
4. **The result goes into `<data>/config-applied.json`:** applied, unchanged, refused (with the reason), errors, and what the file still waits for. The log has the same counts and the refused ids, but never a value.
5. **`agentKey`, if the file has one, makes one key for that person, once.** The install prints it to the terminal only. Without a terminal (cloud-init), it stays root-only in `/etc/taskdesk/agent-key`: read it with `sudo cat /etc/taskdesk/agent-key`, then delete it.

**A value that looks like a key or token is refused.** This applies anywhere in `settings` and blocks the whole file. A secret setting's value never comes from the file. Under `secrets`, name the key instead. Its value then comes from `TASKDESK_SECRET_<NAME>`, given to the installer, or from the server's key store (`taskdesk secret set <NAME>`).

Check a file before you use it:

```bash
taskdesk config check taskdesk.json          # --json for {ok, errors, warnings, secrets}
```

Example:

```json
{
  "version": 1,
  "settings": {
    "tasks.sameTask": true,
    "models.routeMode": "balanced",
    "bugReports.offers": false
  },
  "secrets": {
    "providers.openrouter.key": "OPENROUTER_KEY"
  },
  "agentKey": { "name": "VPS provisioner" }
}
```

The ids and values are the ones `taskdesk settings` lists. A provider has to exist before its key can be set. Settings that only make sense after a sign-in (a messenger, a connector) are better set later through the agent key.

### Schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "taskdesk.json",
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "$schema": { "type": "string" },
    "version": { "type": "number" },
    "settings": {
      "type": "object",
      "description": "Setting id → value, as `taskdesk settings` lists them. No secret values.",
      "propertyNames": { "pattern": "^[A-Za-z][A-Za-z0-9_.:@+/-]{0,199}$" }
    },
    "secrets": {
      "type": "object",
      "description": "Secret setting id → key name; the value comes from TASKDESK_SECRET_<NAME> or the key store.",
      "propertyNames": { "pattern": "^[A-Za-z][A-Za-z0-9_.:@+/-]{0,199}$" },
      "additionalProperties": { "type": "string", "pattern": "^[A-Z][A-Z0-9_]{0,99}$" }
    },
    "person": { "type": "string", "pattern": "^[a-z0-9][a-z0-9_-]{0,39}$" },
    "agentKey": {
      "type": "object",
      "additionalProperties": false,
      "required": ["name"],
      "properties": { "name": { "type": "string", "minLength": 1, "maxLength": 60 } }
    }
  }
}
```

The file can be at most 256 KB.

## A prompt for your agent

Paste this into Claude Code or Codex on your laptop. It works during onboarding too, after "Join your server" in the desktop app:

```text
Set up my Taskdesk. Its address is <TASKDESK_URL> and the agent key is in TASKDESK_AGENT_KEY (or: run
`taskdesk secret set TASKDESK_AGENT_KEY` first). Use the `taskdesk` command (it comes with Taskdesk; or the MCP server:
`claude mcp add taskdesk -- taskdesk mcp`). First `taskdesk settings` to see every setting with its level.
Free ones apply; approve ones wait for my OK on a card, so give a short --why; never ones are mine to do: tell me
where. After waiting changes, check `taskdesk api GET '/api/agent/messages?since=<now>'` for my answers. Never put
a key or token into a command or file: ask me to store it with `taskdesk secret set`.
```

## Code

- `server/agentkeys.ts`: the keys (mint, hash, verify, revoke, rate limit, the key's task). `keyAuth` runs first in `server/index.ts` for every `/api/` request.
- `server/routes/agents.ts`: `/api/agent-keys`, `/api/agent/whoami`, `/api/agent/tools`, `/api/agent/mcp` and `/api/agent/messages`.
- `server/configapply.ts` and `kit/lib/config.mjs`: `taskdesk.json`.
- `scripts/server/config.sh`: the install's stage, deploy and report.
- `kit/lib/agentcli.mjs`: `taskdesk api`, `settings`, `mcp`, `agent-key` and `config`.
- `web/AgentAccess.tsx`: Settings › Agent access.
- Tests:
  - `server/agentkeys.test.ts`
  - `server/agentkeyservice.test.ts` (a real service, the CLI and MCP, one computer and a shared server)
  - `server/configapply.test.ts`
  - `kit/test/agentcli.test.mjs`
