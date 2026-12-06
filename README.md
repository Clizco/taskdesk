<p align="center">
  <img src="assets/Taskdesk.png" width="88" alt="Taskdesk logo">
</p>

<h1 align="center">Taskdesk</h1>

<p align="center">
  <b>Hand it over. It gets done.</b><br>
  Background AI agents with your tools, your logins and your connectors.<br>
  They work until the task is done and bring you only what really needs you.
</p>

<p align="center">
  <a href="https://github.com/linedesk/taskdesk-oss/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/linedesk/taskdesk-oss/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <a href="https://github.com/linedesk/taskdesk-oss/releases"><img alt="Release" src="https://img.shields.io/github/v/tag/linedesk/taskdesk-oss?filter=v*&label=release"></a>
  <img alt="Runs on" src="https://img.shields.io/badge/runs%20on-Linux%20server%20%7C%20macOS-lightgrey">
  <img alt="Status: alpha" src="https://img.shields.io/badge/status-alpha-orange">
</p>

<p align="center">
  <a href="https://linedesk.github.io/taskdesk-oss/">Website</a> ·
  <a href="#get-started">Get started</a> ·
  <a href="docs/README.md">Docs</a> ·
  <a href="docs/security-model.md">Security model</a> ·
  <a href="https://github.com/linedesk/taskdesk-oss/discussions">Discussions</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/shot-card-dark.png">
  <img src="assets/readme/shot-card.png" alt="Taskdesk: an agent asks which branch its pull request should target, as a card with three options.">
</picture>

Agents in a terminal stop all the time ("should I continue?"), need you to watch them and end when you close the
laptop. Taskdesk runs each task as a real agent session in the background (Claude Code, Codex, Antigravity or a model of your
choice), on your own server or your Mac.
After every stop an orchestrator decides: go on, answer the agent itself, or ask you. What reaches you is a card with
buttons, in one inbox on the web, the desktop app, your phone and WhatsApp.

> **Alpha.** Taskdesk is in testing and changes fast. Agents act with your real logins, files and money, so mistakes can
> cost you. Try it on a machine and accounts you can afford to lose, and read the [security model](docs/security-model.md) first.

## Get started

### Your own server, about 10 minutes (recommended)

Agents keep working around the clock, also while your computer sleeps. You need an Ubuntu 24.04 machine (4 vCPU and
8 GB RAM is a good start; DigitalOcean, Hetzner, Vultr, AWS or your own box) and a free
[Tailscale](https://tailscale.com) account. The server opens no public port: you reach it over your tailnet only.

On a fresh server, as root:

```bash
curl -fsSL https://linedesk.github.io/taskdesk-oss/install.sh | sudo bash
```

Or paste [deploy/cloud-init.yaml](deploy/cloud-init.yaml) into the "user data" field when you create the server, and
it sets itself up on first boot. Then open the address it gives you; a welcome tour connects your model account,
GitHub and the rest. Step by step, per hosting provider: [docs/deploy.md](docs/deploy.md).

### On your Mac

Paste this prompt into Claude Code (or Codex). The agent installs Taskdesk and the desktop app, connects a model and
walks you through the optional parts. It stops only for your sign-ins, keys typed into hidden prompts, and taps on
your devices.

```text
Set up Taskdesk for me: follow https://github.com/linedesk/taskdesk-oss/blob/master/docs/AGENTS-SETUP.md step by step.
Recommend the full setup. Do every step yourself; stop only for my sign-ins, my keys (I type them into hidden
prompts, never into this chat) and taps on my devices.
```

By hand: `git clone https://github.com/linedesk/taskdesk-oss.git && cd taskdesk-oss && ./scripts/install.sh`
(macOS, Node 22.18+, pnpm, Claude Code). Every step and option: [SETUP.md](SETUP.md).

### Apps

| | |
| --- | --- |
| Web | Every server and Mac install serves the full app in the browser. |
| macOS | Built and installed by `./scripts/install.sh`; it can also open your server instead of the local service. |
| Windows | [TaskdeskSetup.exe](https://github.com/linedesk/taskdesk-oss/releases/download/desktop/TaskdeskSetup.exe), updates itself. Connects to your server. |
| Linux | [Taskdesk-linux-x64.AppImage](https://github.com/linedesk/taskdesk-oss/releases/download/desktop/Taskdesk-linux-x64.AppImage) (`chmod +x`, start it), updates itself. Connects to your server. |
| iPhone and iPad | Not in the App Store yet: build it with Xcode and your own Apple ID ([docs/iphone.md](docs/iphone.md)). |
| Android | [Google Play](https://play.google.com/store/apps/details?id=dev.taskdesk.mobile): every feature of the iPhone app, the server browser's live view included; without Play the [APK](https://github.com/linedesk/taskdesk-oss/releases/tag/android-preview) ([SETUP.md](SETUP.md#6b1-android-app-optional), [docs/android.md](docs/android.md)). |

## What it does

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/shot-done-dark.png">
  <img src="assets/readme/shot-done.png" alt="A done card: the summary of a finished task with next steps to pick.">
</picture>

**Delegate, don't babysit.** A task works until it is done. You see real decisions, as cards with options, links and
the commands to run, and a done card with a summary, screenshots and one-click next steps. Keyboard first: `C` new
task, `1–9` pick an option, `E` archive, `→` next task, `⌘K` for everything.

**Agents that finish real work.** Each agent has its own browser with your saved sign-ins. Logins and payment cards
come from your password manager (1Password, Bitwarden or KeePassXC), approved by you with your fingerprint or face; the agent never sees the secret. SMS codes from
your phone, mail and calendar that stay locked until you approve, MCP connectors, commands on your computer, a
terminal in every task.

**Recurring work and Bots.** Workflows run on a schedule behind a cheap gate, so a quiet check costs no model call.
Bots are long-running agents with a job, a budget and a team, like a coworker.

**Any engine, no lock-in.** Claude Code, OpenAI Codex, Google Antigravity, OpenRouter (any model), Ollama, LM Studio or
any Anthropic-compatible endpoint, all with the same tools, connectors and cards, per task and switchable at any time.
When one runs out of quota, the task moves on to the next by itself and comes back later.

**Your setup stays yours.** Your CLAUDE.md files, skills, hooks and MCP servers keep working; `claude --resume <id>`
opens any task in the terminal. No telemetry, no service in between.

**For teams.** One server for several people, each with their own Linux user, accounts and keys. Shared Bots, a
manager who gets their questions, and a usage page that shows where the limits go.

## FAQ

**Is it safe?** Agents run with bypass permissions: they can change files and run commands as their user without
asking. Run Taskdesk on a machine and with accounts you trust it with. On a server, the app is reachable over your
tailnet only, every person's agents run as their own Linux user, secrets for logins, cards and protected mail need
your approval per use, and production dashboards are wiped from the browser after each turn. Details:
[docs/security-model.md](docs/security-model.md).

**Which models, and what does it cost?** Taskdesk is free and open source. You bring your own model account: a
Claude subscription or API key, a ChatGPT plan for Codex, a Google account for Antigravity, an OpenRouter key, or a
local model at no cost. Several at once work too: tasks move between them when one runs out. A server costs about 10 to 50 USD a month, depending on the provider and size.

**Does it need a Mac?** No. A Linux server with the web app, the Windows app or the phones works on its own. A Mac
adds the macOS app, computer use and Touch ID approvals.

**Can my team use it?** Yes: one server, one Tailscale login per person. See "Several people" in
[SETUP.md](SETUP.md#several-people).

**Where does my data go?** Tasks, chats and keys stay on your machine. Taskdesk talks only to the model providers and
services you turn on; the list is in [docs/security-model.md](docs/security-model.md).

## How it works

```
apps (web, desktop, phone) ──► service (Node) ──► Claude Agent SDK / Codex SDK / ACP ──► agent sessions
            ▲                       │                                                     │
            └──── cards, live ◄─────┘◄────────── taskdesk MCP tools (ask_user, report_done, …) ◄┘
```

`server/` is the service (Node 22, runs TypeScript directly), `web/` the React app, `electron/` the desktop shell,
`ios/` and `android/` the phone apps, `kit/` the connector and key layer. [CLAUDE.md](CLAUDE.md) is the full map of
the code, written for coding agents and useful for people too.

## Contribute

`TASKDESK_INSTALL_HERE=1 ./scripts/install.sh` runs your checkout, `pnpm watch` rebuilds the UI on save,
`pnpm typecheck && pnpm test` before you commit. See [CONTRIBUTING.md](CONTRIBUTING.md). Questions and ideas:
[Discussions](https://github.com/linedesk/taskdesk-oss/discussions). Security issues: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © Sauerbier & Gutberlet GmbH and contributors. The name and logo are covered by [TRADEMARK.md](TRADEMARK.md). <!-- private-scan: allow copyright holder -->

Third-party packages keep their own licenses. One to know: the WhatsApp chat uses [Baileys](https://github.com/WhiskeySockets/Baileys), which depends on `libsignal` (GPL-3.0). npm installs it on your machine; Taskdesk ships no binary that contains it. If you redistribute Taskdesk with WhatsApp included, check what GPL-3.0 asks of you, or turn WhatsApp off (`TASKDESK_WHATSAPP=off`).

Taskdesk is not affiliated with Anthropic or OpenAI. It uses the Claude Agent SDK and the Codex SDK, which have their own terms; you need your own Claude (or other provider) account to use it.
