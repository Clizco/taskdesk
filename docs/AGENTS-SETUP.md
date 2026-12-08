# Set up Taskdesk with your AI agent

This page is for an AI agent with a shell (Claude Code, Codex, or any other) on the person's own computer. The person
pastes the "Set up with my AI agent" prompt from taskdesk.dev; you follow this page from top to bottom. Your part is
short: install the Taskdesk desktop app, open it, and hand over. Taskdesk's own setup session does the rest, inside the
app, with its own tools and checklist.

## The prompt

```text
Set up Taskdesk for me: follow https://github.com/taskdeskdev/taskdesk/blob/master/docs/AGENTS-SETUP.md step by step.
Do every step yourself; stop only for my clicks, my sign-ins and my passwords. Never ask me for a key or password in this chat.
```

## Rules for you

- **Do it yourself.** Run every command yourself. Hand the person only what only they can do: an admin password for
  an install, a click in a system dialog, a sign-in in the app. One step at a time, with the exact click.
- **No secrets in the chat.** Never ask for a key, token or password; never print or log one. The model account is
  connected inside the app, where you never see it.
- **Stop at the hand-over** (step 5). Do not set up Taskdesk's items yourself; the setup session in the app does that.

## 1. Which system?

```bash
uname -s; uname -m
```

`Darwin`: macOS (step 2a). `Linux`: step 2b (on Linux also read `/etc/os-release`). Windows (PowerShell
`$env:OS` is `Windows_NT`): step 2c.

## 2a. macOS

```bash
dir=$(mktemp -d)
curl -fL --retry 3 -o "$dir/Taskdesk.dmg" https://github.com/taskdeskdev/taskdesk/releases/download/desktop/Taskdesk.dmg
mnt=$(hdiutil attach -nobrowse -readonly "$dir/Taskdesk.dmg" | awk -F'\t' '/\/Volumes\//{print $NF; exit}')
ditto "$mnt/Taskdesk.app" /Applications/Taskdesk.app   # when this is refused: ~/Applications instead
hdiutil detach "$mnt" -quiet; rm -rf "$dir"
open /Applications/Taskdesk.app
```

Check: `ls /Applications/Taskdesk.app` (or `~/Applications/Taskdesk.app`), and the Taskdesk window is open.

## 2b. Linux

The desktop app runs Taskdesk on this computer too. Pick by the system:

- **Debian, Ubuntu** (amd64, arm64), with the signed apt repository (it updates with the system):

  ```bash
  sudo curl -fsSLo /usr/share/keyrings/taskdesk-archive-keyring.asc https://taskdesk.dev/linux/taskdesk.asc
  sudo curl -fsSLo /etc/apt/sources.list.d/taskdesk.sources https://taskdesk.dev/linux/taskdesk.sources
  sudo apt update && sudo apt install -y taskdesk
  ```

- **Fedora, RHEL and the like** (x86_64, aarch64):

  ```bash
  sudo curl -fsSLo /etc/yum.repos.d/taskdesk.repo https://taskdesk.dev/linux/taskdesk.repo
  sudo curl -fsSLo /etc/pki/rpm-gpg/RPM-GPG-KEY-taskdesk https://taskdesk.dev/linux/taskdesk.asc
  sudo dnf install -y taskdesk
  ```

- **Anything else, or no sudo:** the AppImage (it updates itself; needs FUSE):

  ```bash
  mkdir -p ~/Applications
  curl -fL --retry 3 -o ~/Applications/Taskdesk.AppImage https://github.com/taskdeskdev/taskdesk/releases/download/desktop/Taskdesk-$(uname -m).AppImage
  chmod +x ~/Applications/Taskdesk.AppImage
  ```

`sudo` asks the person for their password in the terminal: say so, and wait. Then start it: `taskdesk-desktop &`
(the packages; never `taskdesk`, that is the command line) or `~/Applications/Taskdesk.AppImage &`.
Details: [SETUP.md](../SETUP.md), "Linux desktop app".

## 2c. Windows

```powershell
$f = "$env:TEMP\TaskdeskSetup.exe"
Invoke-WebRequest https://github.com/taskdeskdev/taskdesk/releases/download/desktop/TaskdeskSetup.exe -OutFile $f
Start-Process $f
```

The Windows app does not run Taskdesk on the computer yet: it connects to a Taskdesk server. Tell the person, then
follow "Install on a server instead" below; the app's start page takes the join code.

## 3. The person connects the model account

Tell the person, in two lines: the app opens a short welcome tour. It asks their name and how they use Taskdesk, then
connects the model account the agents think with (Claude, Codex, Antigravity, OpenRouter or a local model). The
sign-in happens in the app; you never see it. Then GitHub (optional, skippable) and a minute of keyboard practice.

Wait until the person says the tour is done. Check that the service answers (macOS and Linux):

```bash
curl -s -H 'x-taskdesk: 1' http://127.0.0.1:5270/api/setup-items | head -c 300
```

## 4. What happens next

At the end of the tour the app opens Taskdesk's setup session: an agent inside Taskdesk with a checklist next to it.
It goes through the rest with the person, one item at a time: GitHub, a server of their own (recommended, so agents
keep working while this computer sleeps; it walks them through creating one), the desktop app's Chrome, connectors,
passwords, mail, the phone app and more. Every item can be skipped.

## 5. Hand over and stop

Tell the person: "Taskdesk is installed. The rest happens in Taskdesk's setup session, in the app." Then stop. Do not
run any more setup steps from here.

## Install on a server instead

For a person who already has a server, wants one from the start, or is on Windows: Taskdesk on an Ubuntu 24.04
machine (4 vCPU and 8 GB RAM is a good start), reached through its own private network. Over root SSH:

```bash
ssh -t root@<server> 'curl -fsSL https://taskdesk.dev/install.sh | bash'
```

It takes 10 to 15 minutes and prints a join code (`taskdesk://join?…`) at the end: the person pastes it into the
desktop app's start page (File › Change Server… later). No server yet: the desktop app makes one (File › Set Up a New
Server…), or [deploy.md](deploy.md) per cloud provider, with the user data to paste. Then steps 3 to 5 as above, in
the app that shows the server.
