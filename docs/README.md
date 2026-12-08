# Taskdesk documentation

## Install

Pick one:

- **Your own server (recommended).** Taskdesk runs on a Linux server (Ubuntu 24.04) in your tailnet, agents keep working while your computer sleeps, and you use it from the web, the desktop app and your phone. One line or a cloud-init file: [deploy.md](deploy.md). Every detail: [SETUP.md](../SETUP.md), "Server". Already run Docker? The same server mode as a container image, over Tailscale: [deploy.md](deploy.md#run-with-docker).
- **This Mac only (not recommended).** Taskdesk, its agents and your browser all run on your Mac. We strongly advise against it: far more knobs to turn than you will want, agents stop when the Mac sleeps, and passwords, payments, protected mail and SMS codes need a server. For the full experience, use a server. Needs macOS, Node 22.18+, pnpm and one engine (Claude Code, Codex, Antigravity, an OpenRouter key or a local model): [SETUP.md](../SETUP.md).

Let a coding agent do either from one prompt: [AGENTS-SETUP.md](AGENTS-SETUP.md). How each setup is protected: [security-model.md](security-model.md).

## Concepts

- **Task:** one agent session (Claude Code, Codex, Antigravity, or a model through OpenRouter or a local server) with one goal. It runs in the background until it is done or needs you, and survives restarts.
- **Card:** how an agent stops. A **question card** asks you something (options, a text field, commands, an approval); a **done card** gives a summary, links, screenshots or a video, and next steps. Spec: [cards.md](cards.md).
- **Needs you:** the list of tasks waiting for you. Everything else works without you; the orchestrator answers the simple stops itself.
- **Scheduled** (formerly Workflows): tasks that run on a schedule, for example a daily check. They show a card only when something needs you. Set one up without an agent: turn on **Repeat** on the New task screen (⇧⌘E: every day, weekday, week, month, or your own cron, at most once an hour); the first run is now. The Scheduled page (G F) lists every schedule with its next and last run, and Run now (R), Pause/Resume (P), Edit schedule (S) and Delete (⌫ twice).
- **Places:** where an agent runs: this machine, another machine over SSH, or (from a server) your own computer (Mac, Windows or Linux). "Auto" picks one per task.
- **Connectors:** MCP servers that give agents access to other services (GitHub, Linear, Google, ...). Taskdesk's kit adds and signs them in; protected connectors need your Face ID per task.
- **Server browser:** on a server, a Chrome that agents use for web work, with a live view you can watch and click in. Website logins come from your password manager: 1Password, Bitwarden or KeePassXC ([logins.md](logins.md)); Chrome on a Mac: [chrome.md](chrome.md).
- **To-dos:** your own list, plus what done cards left for you ([todos.md](todos.md)).

## More

- [deploy.md](deploy.md): your own server in one step (cloud-init or one command), with the providers and sizes
- [security-model.md](security-model.md): who can reach Taskdesk, what agents can see, what leaves the machine
- [server-parity.md](server-parity.md): what works on a server compared with a local install
- [iphone.md](iphone.md): build the iPhone and iPad app with your own Apple ID, pair it, push (optional)
- [android.md](android.md): the Android app (on Google Play): build it, pair it, push
- [logins.md](logins.md): website logins, payment cards and SMS codes for agents
- [bots.md](bots.md), [whatsapp.md](whatsapp.md), [todos.md](todos.md)
- [care.md](care.md): how Taskdesk keeps itself healthy: updates, failures repaired at once, the nightly care run, reports to the Taskdesk project
- [RELEASING.md](RELEASING.md): versions, update channels, releases
- [maintainers/](maintainers/): for the people who build and release Taskdesk: the Android app's plan and Play release ([android.md](maintainers/android.md)), TestFlight and the App Store ([iphone.md](maintainers/iphone.md)), the voice model tests ([voice-transcription.md](maintainers/voice-transcription.md)), why agents use Chrome DevTools ([chrome.md](maintainers/chrome.md))
- [CLAUDE.md](../CLAUDE.md): the map of the code (written for coding agents, useful for people too)
- [CONTRIBUTING.md](../CONTRIBUTING.md), [SECURITY.md](../SECURITY.md)
