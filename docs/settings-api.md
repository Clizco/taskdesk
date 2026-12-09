# The settings API

Every setting of Taskdesk can be read and changed through one API, by you and by your agents, without clicking
through Settings. Safety stays with you: what decides who can reach or command your agents, what spends money, and
what lets new devices in waits for your OK on a card; a few things only you can do.

The register is `server/settingsreg.ts` (one entry per setting, pure and tested); `server/settingsapi.ts` runs it.

## What an entry says

| Field | Meaning |
| --- | --- |
| `id` | Dotted and stable, e.g. `tasks.sameTask`. A segment in `<…>` is a parameter: `providers.<provider>.key`, `messenger.<messenger>.allow`, `browser.route.<site...>` (the last one takes a site with its dots). |
| `title`, `description` | What it is, in plain words. |
| `type` | `bool`, `enum` (with its values), `number`, `string`, `list`, `object`, or `action` (a one-time action like "read the Inbox now"; the value is its argument or `true`). |
| `scope` | `person` (each person's own), `admin` (the server's; on a shared server only an admin), `device` (only on one device, see below). |
| `section`, `label` | Where it shows in Settings (the row in Settings search, `web/settingssearch.ts`). |
| `level` | What an agent's change does: `free`, `approve` or `never` (below). |
| `why`, `where` | Why it waits or is refused, and where you change it yourself. |
| `secret` | The value is never shown: reading it says only whether it is set. |
| `only`, `available` | Where it works (below). |

Reading and writing go through the same API routes the app's buttons call, so every rule of a route (checks, admin
rights, side effects) stays in one place.

## Where a setting works

One rule, `availableHere` in `server/settingsreg.ts`, says for each entry, the kind of install and the person:

- **Not here** (`only`): a server's setting on a computer, a computer's on a server, a shared server's with one person.
  It is not listed, and a change answers 404.
- **Here, but not changeable here** (the entry's `available`, plus the admin rule): an `admin` setting on a shared
  server for someone who is not an admin, a provider key on a server for one person (keys live in its
  `/etc/taskdesk/env`), a messenger turned off on this server. `settings_get` lists it with level `never`, the reason
  and where it is done; a change is refused (403, `unavailable: true`) for the person too, and no card is made that
  could only fail on Apply.
- **Available**: the level decides.

## Levels

Your own change always applies. An agent's change:

- **free**: applies at once.
- **approve**: nothing changes yet. The agent's task gets a card with the exact change (old → new; a secret only as
  "a new value (not shown)"), and like every card it reaches your phone. **Apply** makes the change as you; **Keep as
  is** leaves it. The agent hears the answer either way. One open card per setting: a newer request replaces it.
- **never**: refused, even with your OK, with the reason and where you do it.

Some levels depend on the change: adding a number to the WhatsApp allowlist waits, removing one applies; adding a
sensitive site applies, removing one waits; turning "Run on my computer without asking" off applies, on waits; a vault
level going down (towards free) waits, up applies.

How levels are chosen:

- Trust (who can reach or command your agents, new devices, allowlists, pairing, running without asking, how a vault
  releases logins) → **approve**.
- A refusal that only existed because "an agent should not touch a secret" it holds anyway (a messenger bot's token
  it was given to set up) → **free**.
- Money (provider keys, sharing and caps of Claude accounts, a Bot's higher budget) → **approve**.
- What speaks for you or lets someone in by itself (the Mac guard, a GitHub star, a password in the clear, a network
  join code, a WhatsApp invite code) → **never**.

The old routes behave the same: an agent that calls `POST /api/whatsapp/allow`, `/api/mac/pairing`, `/api/mac/auto`,
`/api/channels/<id>/…`, `/api/inbox/rules`, `/api/settings/bug-offers`, `/api/passwords/level` or a provider's key
directly gets the same card (202) instead of a 403. A Bot's settings keep their own rule: a higher budget from an agent
becomes the budget card (`bot.<task>`).

## For agents

Two tools in every task:

- `settings_get` with an optional `query`: an id (`models.routeMode`), an id prefix (`care.`) or words (`keep awake`).
  Each row: id, title, description, type, scope, level, section, the current value (a secret as `true`/`false`), and
  `why`/`where`.
- `settings_set` with `id`, `value` and, for an approve-level change, `why` (one sentence on the card). It answers
  `applied`, `waiting` (the card is up: end the turn or go on without it; Taskdesk sends the answer) or `refused`.

Examples:

```text
settings_set { id: "tasks.sameTask", value: true }                       → applied
settings_set { id: "whatsapp.allow", value: ["+15550100", "+15550111"],
               why: "Your sister asked to reach the assistant" }          → waiting (a card)
settings_set { id: "providers.openrouter.key", value: "sk-or-…" }        → waiting (the card never shows the key)
settings_set { id: "computer.guard", value: false }                       → refused: Settings › Your computer
```

## HTTP

- `GET /api/settings/all?q=<query>` (`&open=1` adds the open requests): the rows above.
- `POST /api/settings/set {id, value, why?}`: 200 applied, 202 waiting (with the card's id), 403 refused, 400 a value
  of the wrong type, 404 no such setting here.
- `POST /api/settings/approve {req | task+card, ok}`: your answer to a request, the same as the card's buttons. Only
  you, never an agent.

## Outside agents

An agent outside Taskdesk (Claude Code or Codex on another computer, an agent that sets up a server) gets the same
levels through an agent key: `taskdesk settings`, `taskdesk api` and `taskdesk mcp` (the same four tools), and a
server's settings can come from `taskdesk.json` at install. [outside-agents.md](outside-agents.md).

## Device settings

Some settings live only on one device: the browser's local storage or the phone app's own settings (open the next task
after a decision, shortcut hints, the sound, where links open, browser notifications). The server has no value to read
or change, so the register lists them with scope `device` and no write: each device keeps its own.

## What is stored

An open request's value stays on the server, never in the chat: the card carries only the request id and the text of
the change. A secret value (a key, a token) is kept in memory only; after a restart its card says the request is gone
and the agent sets it again.

## Adding a setting

Every new setting gets an entry in `REGISTER`. `server/settingsreg.test.ts` fails when `POST /api/settings` takes a
field no entry covers, and checks that an entry's Settings row exists in `web/settingssearch.ts`.
