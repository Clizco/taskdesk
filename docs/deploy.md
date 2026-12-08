# Taskdesk on your own server, in one step

Your own Taskdesk server works around the clock: agents keep going while your laptop sleeps, and you answer them from
the desktop app or your phone. It runs on any cloud machine with Ubuntu 24.04 and brings its own private network,
the Taskdesk network ([docs/mesh.md](mesh.md)): no Tailscale or other account, no VPN. Your devices join it with a
one-time code; the web UI and the API are never on the public internet.

You need:

- A cloud account (Hetzner, DigitalOcean, Hostinger, Vultr, Akamai (Linode), Scaleway, OVH, AWS, Google Cloud, ... any
  provider with Ubuntu 24.04).
- The Taskdesk desktop app ([Windows, Linux](https://github.com/taskdeskdev/taskdesk/releases/tag/desktop); on a Mac:
  [SETUP.md](../SETUP.md)) or the phone app, on the device you open Taskdesk on.
- A model account for the agents: a Claude subscription (recommended), or Codex, OpenRouter, ... The welcome tour
  connects it after the install.

About 15 minutes, most of it waiting.

## 1. The machine

Pick a size with **4 vCPU and 8 GB RAM** (2 vCPU / 4 GB is the least; a team wants 8 vCPU / 16 GB), **Ubuntu 24.04**,
any region near you, add your SSH key as usual, and paste [deploy/cloud-init.yaml](../deploy/cloud-init.yaml) into the
user data field as it is:

```yaml
#cloud-config
write_files:
  - path: /root/.taskdesk-bootstrap.env
    permissions: '0600'
    content: |
      TASKDESK_NETWORK=mesh
runcmd:
  - [bash, -c, 'set -a; . /root/.taskdesk-bootstrap.env; set +a; curl -fsSL https://taskdesk.dev/install.sh | bash; rm -f /root/.taskdesk-bootstrap.env']
```

Most providers take it in a "user data" or "cloud-init" field. Where the field wants a shell script instead (or
when in doubt: cloud-init runs one too), paste [deploy/user-data.sh](../deploy/user-data.sh):

```bash
#!/bin/bash
set -eu
export TASKDESK_NETWORK=mesh
curl -fsSL --retry 5 --retry-delay 10 https://taskdesk.dev/install.sh | bash
```

| Provider | Where to paste it | Size | About |
| --- | --- | --- | --- |
| DigitalOcean | [Create Droplet](https://cloud.digitalocean.com/droplets/new?image=ubuntu-24-04-x64&size=s-4vcpu-8gb) → Advanced options → Add initialization scripts | `s-4vcpu-8gb` (Basic, Regular) | $48 / month |
| Hetzner Cloud | [Console](https://console.hetzner.com/) → your project → Servers → Add server → Cloud config | CX33 (4 vCPU, 8 GB) | about €9 / month |
| Vultr | [Deploy](https://console.vultr.com/deploy/) → Cloud Compute → Additional features → Enable Cloud-Init User-Data | `vc2-4c-8gb` | $40 / month |
| Akamai (Linode) | [Create Linode](https://cloud.linode.com/linodes/create) → Add user data | Linode 8 GB (`g6-standard-4`) | $48 / month |
| Scaleway | [Console](https://console.scaleway.com/) → Instances → Create instance → Cloud-init (toggle) | 4 vCPU, 8 GB | about €35 / month |
| OVHcloud Public Cloud | [Control panel](https://www.ovh.com/manager/) → Public Cloud → Instances → Create → Post-installation script | 4 vCPU, 8 GB | check OVH |
| IONOS Cloud | Data Center Designer → the server's volume → Inspector → Cloud-Init user data | 4 vCPU, 8 GB | check IONOS |
| UpCloud | [Hub](https://hub.upcloud.com/) → Deploy a server → Initialization script ([user-data.sh](../deploy/user-data.sh)) | 4 vCPU, 8 GB | check UpCloud |
| AWS Lightsail | [Create instance](https://lightsail.aws.amazon.com/) → Linux, OS Only, Ubuntu 24.04 → Add launch script ([user-data.sh](../deploy/user-data.sh)) | 2 vCPU, 4 GB at least | from $24 / month |
| AWS EC2 | [Launch instance](https://console.aws.amazon.com/ec2/home#LaunchInstances:) → Advanced details → User data | `t3.large` or bigger | ~$60 / month |
| Google Cloud | [Create instance](https://console.cloud.google.com/compute/instancesAdd) → Advanced → Management → Metadata, key `user-data` | `e2-standard-4` | ~$98 / month |

Prices change; check the provider. 2 vCPU and 4 GB work too, from about $24 a month.

**Without a user data field** (Hostinger VPS, Contabo, IONOS VPS, netcup, Strato, any VPS with Ubuntu 24.04): create
the server with Ubuntu 24.04, open its terminal (Hostinger: hPanel → VPS → your server → Browser terminal; elsewhere
the provider's web console or `ssh root@<the IP>`) and paste the one line from
[A server you already have](#a-server-you-already-have). On Hostinger, KVM 2 (2 vCPU, 8 GB) is enough for one person,
KVM 4 (4 vCPU, 16 GB) for a team.

**Firewalls.** A provider firewall in front of the machine must let in 22/tcp, 443/tcp, 3478/udp and 41642/udp, else
your devices cannot reach the server (the usual sign: the install log says the certificate could not be fetched):

| Provider | Where |
| --- | --- |
| Hostinger | hPanel → VPS → your server → Firewall: when a firewall is on, add accept rules for the four ports |
| AWS Lightsail | the instance → Networking → IPv4 (and IPv6) firewall: add 443/tcp, 3478/udp, 41642/udp (22 is open) |
| AWS EC2 | the instance's security group → Inbound rules |
| Google Cloud | VPC network → Firewall → a rule for the instance |
| Hetzner, DigitalOcean, Vultr, Linode, Scaleway, OVH | only when you attached a cloud firewall or security group: add the four ports there |

## 2. Your join code

After 10 to 15 minutes, `ssh root@<the machine's IP>`. The login message shows a join code (`taskdesk://join?…`) and
a QR code: paste the code into the desktop app's start page, or scan the QR code with the phone app. You are in as the
server's first person and its admin. The welcome tour connects your model account and walks you through the rest:
GitHub for your repos, the server browser for sign-ins, passwords, the phone app.

A code is good for one device for 30 minutes. Every SSH login shows a fresh one until your first device joined, and
`sudo taskdesk-join` makes one any time. Your next devices: Settings › Taskdesk network in the app (C a computer, P a
phone). Someone else joins as their own person:
`sudo /srv/taskdesk/app/scripts/add-person.sh <id> --login <id>@taskdesk.invalid`, then `sudo taskdesk-join <id>`
([SETUP.md](../SETUP.md), "Several people").

Watching the install: the same SSH, `tail -f /var/log/taskdesk-bootstrap.log`.

## A server you already have

On a fresh Ubuntu 24.04 machine, over SSH:

```bash
curl -fsSL https://taskdesk.dev/install.sh | sudo bash
```

It asks nothing, installs, and prints your join code with a QR code at the end.

Before you run a script from the internet as root, read it:
[scripts/bootstrap.sh](../scripts/bootstrap.sh) (it clones this repository to `/opt/taskdesk-deploy` and runs
[scripts/install-server.sh](../scripts/install-server.sh) and [scripts/server/mesh-first.sh](../scripts/server/mesh-first.sh)).

## Your own name

The network's public name is `<the IP with dashes>.sslip.io` (a public DNS name for any address, so no domain is
needed; the certificate comes from Let's Encrypt). With a domain of yours, point an A record at the machine and add
`TASKDESK_MESH_HOST=taskdesk.example.com` to the user data's env lines (or to the one-liner:
`… | sudo TASKDESK_MESH_HOST=taskdesk.example.com bash`).

## With Tailscale instead

If you already use Tailscale, the server can live on your tailnet instead: generate an auth key at
[Tailscale › Settings › Keys](https://login.tailscale.com/admin/settings/keys) ("Pre-approved" on, "Reusable" and
"Ephemeral" off, no tags) and put `TASKDESK_NETWORK=tailscale` and `TS_AUTHKEY=tskey-auth-…` into the user data's env
lines (or `curl -fsSL https://taskdesk.dev/install.sh | sudo TS_AUTHKEY=tskey-auth-… bash`; with
`TASKDESK_NETWORK=tailscale` and no key, in a terminal, it prints a sign-in link). The web UI is then at
`https://taskdesk.<your tailnet>.ts.net/`, the tailnet's owner is the first person, and SSH goes over Tailscale SSH
([scripts/server/tailnet.sh](../scripts/server/tailnet.sh)). With Tailnet Lock on, sign the new machine afterwards. A
server keeps the network it was set up with; both can run side by side
(`sudo /opt/taskdesk-deploy/scripts/server/mesh.sh` adds the Taskdesk network to a tailnet server).

## What the install does

1. Clones Taskdesk to `/opt/taskdesk-deploy`, on the newest release (`TASKDESK_UPDATE_CHANNEL=beta` takes betas a few
   days before a release, `TASKDESK_UPDATE_CHANNEL=edge` every merge).
2. Runs [scripts/install-server.sh](../scripts/install-server.sh): Node, Claude Code, Google Chrome for the server
   browser, Docker, the systemd units, each person's agents as their own Linux user; and the base hardening
   (automatic security updates; a firewall that lets in only SSH and the network's ports 443/tcp, 3478/udp and
   41642/udp; SSH with keys only when root has an authorized key, which cloud providers put there, root keeping its
   key login; with no key at all SSH stays as it was and the install says so).
3. Runs [scripts/server/mesh-first.sh](../scripts/server/mesh-first.sh): Headscale (the network's coordination server
   and relay, public on 443/tcp and 3478/udp), the server's own node that serves the web UI to the network only, you
   as the first person (id `admin`; `TASKDESK_OWNER_ID` picks another), the login message and your join code.

Afterwards:

- **Updates come by themselves.** A timer checks every 5 minutes and installs the newest version of your channel
  (stable: releases, beta: tested builds a few days before a release, edge: every merge). A new version that restarts the service is bundled: while tasks work, at most one
  restart every 45 minutes (also for a deploy run by hand; Update now goes at once); working tasks resume after the restart. An admin changes it in the app, no root shell:
  Settings › Care › Server updates (Update now, ⇧U; the channel; pause). Agents can do the same through
  `POST /api/server-update`. By hand: `sudo /opt/taskdesk-deploy/scripts/update-server.sh`.
- **Check:** `sudo /srv/taskdesk/app/scripts/doctor-server.sh`.
- **Backups, memory limits, quiet reboots:** [SETUP.md](../SETUP.md), "Optional server scripts".

## Updates: how it fits together

The service runs as the unprivileged user `taskdesk` and never gets root, so it cannot update itself. Root does it:
`install-server.sh` installs `taskdesk-update.timer` (every 5 minutes), `taskdesk-update.path` and
`taskdesk-update.service`, which runs `scripts/update-server.sh --auto` in the root-owned deploy checkout
(`/opt/taskdesk-deploy`; a server installed from a person's own clone gets a clone of its origin there). The app only
leaves a request in `/srv/taskdesk/data/update/` (update now, channel, on/off); the path unit starts the update at once,
and the script writes its result to `/var/lib/taskdesk-update/status.json` (shown in Settings) and the last run's output
to `last.log` next to it. Nothing in the request can choose what gets installed: only merged code of the channel, never
an older commit.

A server set up before this existed has no timer yet: run `sudo /opt/taskdesk-deploy/scripts/update-server.sh` (or the
`update-server.sh` of the checkout you installed from) once. It sets the timer up even when Taskdesk is already up to
date; after that every update goes through Taskdesk. `TASKDESK_AUTO_UPDATE=0` when you run `install-server.sh` leaves
the timer off.

## Run with Docker

Taskdesk also comes as a container image, `ghcr.io/taskdeskdev/taskdesk` (linux/amd64 and linux/arm64; `:latest` is
the newest release, `:beta` the newest beta, `:X.Y.Z` one version; each is signed with cosign). It is the server mode of
this page for one person on a machine that already runs Docker (a home server, a NAS, a box with Dokploy or Coolify).
It needs a Tailscale account: the image brings no Taskdesk network.

It runs as two containers from the same image: `taskdesk` (the app and its agents) and `tailnet` (Tailscale). Use
[docker/compose.yaml](../docker/compose.yaml) as it is:

```yaml
services:
  taskdesk:
    image: ghcr.io/taskdeskdev/taskdesk:latest
    restart: unless-stopped
    environment:
      TASKDESK_ALLOWED_LOGINS: ${TASKDESK_ALLOWED_LOGINS:-}   # empty: the Tailscale login that owns the node
    volumes:
      - taskdesk-data:/srv/taskdesk
      - taskdesk-home:/home/taskdesk
      - taskdesk-sock:/run/taskdesk
      - taskdesk-tailnet:/run/taskdesk-tailnet:ro
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
  tailnet:
    image: ghcr.io/taskdeskdev/taskdesk:latest
    command: tailnet
    restart: unless-stopped
    environment:
      TS_HOSTNAME: ${TS_HOSTNAME:-taskdesk}
      TS_AUTHKEY_FILE: /run/secrets/ts_authkey
    secrets: [ts_authkey]
    volumes:
      - tailscale-state:/var/lib/taskdesk-tailscale
      - taskdesk-sock:/run/taskdesk
      - taskdesk-tailnet:/run/taskdesk-tailnet
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
secrets:
  ts_authkey:
    file: ./ts-authkey
volumes:
  taskdesk-data:
  taskdesk-home:
  taskdesk-sock:
  taskdesk-tailnet:
  tailscale-state:
```

```bash
# A one-off, pre-approved auth key (Tailscale admin console › Settings › Keys), readable for the container's user.
# Leave the file empty to sign in with the link in the logs instead.
printf '%s' 'tskey-auth-…' > ts-authkey && chmod 0644 ts-authkey
docker compose up -d
docker compose logs -f tailnet   # the sign-in link (without a key), then: open https://taskdesk.<tailnet>.ts.net/
```

Turn on HTTPS certificates in your tailnet once (Tailscale admin console › DNS), then open the address from the logs
on a device in your tailnet. The welcome tour connects your model account and GitHub, as on any server. The key is used
once at the first start; empty the file afterwards.

How it is protected:

- **No published port, one way in.** The app listens on a unix socket and on 127.0.0.1 in its own network namespace;
  that TCP port serves only the tasks' own MCP endpoints and `/healthz` (`TASKDESK_TCP=mcp`). The `tailnet` container
  runs Tailscale in userspace networking (no root, no `NET_ADMIN`, no `/dev/net/tun`) in a namespace of its own and
  serves the web UI to the app's socket, which the two share through a volume. Nothing else of the app is reachable
  from the tailnet, and the agents cannot reach Tailscale's controls. Do not add `ports:` and do not put a public
  reverse proxy or Tailscale Funnel in front: Taskdesk has no password of its own, the network is the login, and
  whoever reaches the web UI can run commands.
- **Only your logins.** `TASKDESK_ALLOWED_LOGINS` (comma list) names the Tailscale logins that may use it; without it,
  the login that owns the node. A node from a tagged auth key has no owner, so the variable is required there and the
  app does not start without it. Any other login gets 403.
- **Not root.** Both containers run as the user `taskdesk` (uid 10001) with no Linux capabilities; the app is read only.
- **The Tailscale key stays with Tailscale.** It is read from a file (`TS_AUTHKEY_FILE`, a Compose secret) in the
  `tailnet` container only; the app refuses to start when it is given one. Nothing secret is in the image. Model keys
  (or the welcome tour's sign-in) live in the app, where the agents run: like on any single-person server, agents can
  read what the service reads.
- **Your data in volumes:** `taskdesk-data` (tasks, settings, tokens), `taskdesk-home` (the agents' home: repositories,
  `~/.claude`) and `tailscale-state` (the node's identity). Back them up; a new image keeps them.

Updates: pull a new image (`docker compose pull && docker compose up -d`); the image never updates itself, and the
update timer of a normal server install is not part of it. Not in the image yet: the server browser (and with it
website logins and payments), Docker for the agents, several people on one server, and the phone app's direct
listener (the phone app works through the web address). For all of that, install on a VM as above.

`TASKDESK_NETWORK=none` starts the app alone for a test (`docker run -e TASKDESK_NETWORK=none <image>`): it then answers
only `/healthz` and MCP inside its own container. Build the image yourself with `docker build -t taskdesk .` in this
repository. Check a signature:
`cosign verify ghcr.io/taskdeskdev/taskdesk:<version> --certificate-oidc-issuer https://token.actions.githubusercontent.com --certificate-identity-regexp '^https://github.com/taskdeskdev/taskdesk/.github/workflows/container.yml@'`.

## When something is off

- **No join code in the login message:** the install is still running or stopped. `tail /var/log/taskdesk-bootstrap.log`;
  running the one-liner again is safe, it goes on where it stopped. `sudo /opt/taskdesk-deploy/scripts/server/mesh-first.sh`
  repeats only the network part.
- **The app says the code does not work:** it was used or is older than 30 minutes: `sudo taskdesk-join` for a new one.
  It cannot reach the server: 443/tcp and 3478/udp must be open (a provider firewall), and `<ip>.sslip.io` must get its
  certificate (`journalctl -u taskdesk-headscale -n 50`).
- **Install errors:** `/var/log/taskdesk-bootstrap.log`. Running the one-liner again is safe.
- **Tailscale:** the machine is not in your tailnet after 15 minutes: the key was used, expired or needs approval (device
  approval or Tailnet Lock). SSH in with the public address and run `sudo /opt/taskdesk-deploy/scripts/server/tailnet.sh`:
  it prints a sign-in link instead. A tagged machine (an auth key with tags) has no owner: run
  `sudo TASKDESK_OWNER_LOGIN=<your Tailscale login> /opt/taskdesk-deploy/scripts/server/tailnet.sh`.

Every step by hand, with all options: [SETUP.md](../SETUP.md), "Server".
