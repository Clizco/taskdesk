# Taskdesk on your own server, in one step

Your own Taskdesk server works around the clock: agents keep going while your laptop sleeps, and you answer them from
the desktop app or your phone. It runs on any cloud machine with Ubuntu 24.04 and brings its own private network,
the Taskdesk network ([docs/mesh.md](mesh.md)): no Tailscale or other account, no VPN. Your devices join it with a
one-time code; the web UI and the API are never on the public internet.

You need:

- A cloud account (DigitalOcean, AWS, Google Cloud, Vultr, Akamai (Linode), ... any provider with Ubuntu 24.04).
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

| Provider | Where | Size (4 vCPU, 8 GB) | About |
| --- | --- | --- | --- |
| DigitalOcean | [Create Droplet](https://cloud.digitalocean.com/droplets/new?image=ubuntu-24-04-x64&size=s-4vcpu-8gb) → Advanced options → Add initialization scripts | `s-4vcpu-8gb` (Basic, Regular) | $48 / month |
| AWS EC2 | [Launch instance](https://console.aws.amazon.com/ec2/home#LaunchInstances:) → Advanced details → User data | `t3.large` or bigger | ~$60 / month |
| Google Cloud | [Create instance](https://console.cloud.google.com/compute/instancesAdd) → Advanced → Management → Metadata, key `user-data` | `e2-standard-4` | ~$98 / month |
| Vultr | [Deploy](https://my.vultr.com/deploy/) → Cloud Compute → Additional features → Cloud-init user data | 4 vCPU, 8 GB | $40–48 / month |
| Akamai (Linode) | [Create Linode](https://cloud.linode.com/linodes/create) → Add user data | Linode 8 GB | $48 / month |

Prices change; check the provider. 2 vCPU and 4 GB work too, from about $24 a month. A provider firewall in front of
the machine (AWS security groups, Google Cloud's VPC firewall) must let in 22/tcp, 443/tcp, 3478/udp and 41642/udp.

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
the newest release, `:beta` the newest beta, `:X.Y.Z` one version). It is the server mode of this page for one person
on a machine that already runs Docker: a home server, a NAS, a VPS, or a Docker platform such as Coolify, Dokploy,
Easypanel, Portainer or Hostinger's Docker Manager (one-click steps below).

Taskdesk has no password of its own: the network is the login. So the web UI is never published, and the image
reaches you in one of two ways (`TASKDESK_NETWORK`):

| | Tailscale (`tailscale`, the default) | Taskdesk network (`mesh`) |
| --- | --- | --- |
| You need | a Tailscale account | nothing else; a domain or `<ip>.sslip.io` |
| You open it with | any browser on your tailnet | the desktop app or the phone app (a join code) |
| Public ports | none | Headscale only: HTTPS (behind the platform's proxy, or 443) and 3478/udp |
| Who gets in | the Tailscale logins in `TASKDESK_ALLOWED_LOGINS` (default: the node's owner) | only your own devices (`owner@taskdesk.invalid`) |

### With Tailscale

```yaml
# docker/compose.yaml
services:
  taskdesk:
    image: ghcr.io/taskdeskdev/taskdesk:latest
    restart: unless-stopped
    environment:
      TS_AUTHKEY: ${TS_AUTHKEY:-}             # one-off, pre-approved key; empty: sign in with the link in the logs
      TS_HOSTNAME: ${TS_HOSTNAME:-taskdesk}
      TASKDESK_ALLOWED_LOGINS: ${TASKDESK_ALLOWED_LOGINS:-}   # empty: the Tailscale login that owns the node
    volumes:
      - taskdesk-data:/srv/taskdesk
      - taskdesk-home:/home/taskdesk
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
    stop_grace_period: 1m
volumes:
  taskdesk-data:
  taskdesk-home:
```

```bash
docker compose up -d
docker compose logs -f taskdesk   # the sign-in link (without TS_AUTHKEY), then: open https://taskdesk.<tailnet>.ts.net/
```

Turn on HTTPS certificates in your tailnet once (Tailscale admin console › DNS), then open the address from the logs
on a device in your tailnet. The welcome tour connects your model account and GitHub, as on any server.

### With the Taskdesk network (no Tailscale account)

The same network as a server install's ([mesh.md](mesh.md)), inside the container: Headscale (the network's
coordination server and relay) and the server's own node, both as the unprivileged user. Headscale is the only thing
with a public port; the web UI and the phone listener are only on the network, for your own devices.

- **Behind a platform's reverse proxy** (Coolify, Dokploy, Easypanel; `TASKDESK_MESH_TLS=proxy`, the default): give
  the container's port **8080** a domain **with HTTPS**, set `TASKDESK_MESH_HOST` to that name, and publish
  `3478/udp`. The proxy must pass HTTP upgrades through (Traefik and Caddy do, nothing to set).
- **On a plain Docker host** (`TASKDESK_MESH_TLS=acme`): Headscale gets its own Let's Encrypt certificate.
  [`docker/compose.mesh.yaml`](../docker/compose.mesh.yaml) publishes `443:8443/tcp` and `3478/udp`:

```bash
TASKDESK_MESH_HOST=203-0-113-7.sslip.io docker compose -f compose.mesh.yaml up -d   # your IPv4 with dashes, or your domain
docker compose -f compose.mesh.yaml logs -f taskdesk                                # the join code and its QR code
```

The log shows a join code (one device, 30 minutes) with a QR code, and a fresh one every 30 minutes until your first
device is in. Paste it into the desktop app's start page, or scan it with the phone app. A new code any time:
`docker exec <container> taskdesk-join` (or `taskdesk-join` in the platform's terminal for the container), or the
app's Settings › Taskdesk network once one device is in. The log also says when `https://<TASKDESK_MESH_HOST>` answers;
devices cannot join before it does.

### One click on Docker platforms

Ready-made templates are in [`deploy/paas/`](../deploy/paas) (each folder has a `SUBMIT.md` with the platform's own
format and how to submit it to its catalog). Until they are in the catalogs, paste them:

#### Coolify

Project › New resource › Docker Compose Empty, paste
[`taskdesk.yaml`](../deploy/paas/coolify/templates/compose/taskdesk.yaml) (Taskdesk network) or
[`taskdesk-tailscale.yaml`](../deploy/paas/coolify/templates/compose/taskdesk-tailscale.yaml). Taskdesk network: set
the service's domain with `https://` (port 8080 is in the file), Deploy, open the logs for the join code. Tailscale:
put `TS_AUTHKEY` in Environment Variables (or use the sign-in link in the logs), Deploy.

#### Dokploy

Create Service › Compose, paste [`blueprints/taskdesk/docker-compose.yml`](../deploy/paas/dokploy/blueprints/taskdesk/docker-compose.yml),
then Domains › Add Domain: service `taskdesk`, port 8080, **your own domain with HTTPS** (the generated `traefik.me`
domain is plain HTTP and does not work), and `TASKDESK_MESH_HOST` in Environment to the same name. Deploy, open the
logs for the join code. For Tailscale: [`blueprints/taskdesk-tailscale`](../deploy/paas/dokploy/blueprints/taskdesk-tailscale).

#### Easypanel

Create the app from the [template](../deploy/paas/easypanel/templates/taskdesk) ("create from schema"), or by hand: an
App with image `ghcr.io/taskdeskdev/taskdesk`, Environment `TASKDESK_NETWORK=mesh` and
`TASKDESK_MESH_HOST=$(PRIMARY_DOMAIN)`, the service's domain on port 8080 (Easypanel's own domains have HTTPS), port
3478 UDP, volumes on `/srv/taskdesk` and `/home/taskdesk`. With a Tailscale auth key in the template it joins your
tailnet instead and gets no domain.

#### Portainer

Settings › App Templates URL:
`https://raw.githubusercontent.com/taskdeskdev/taskdesk/master/deploy/paas/portainer/templates.json`, then App
Templates › Taskdesk. Or Stacks › Add stack › Repository with `https://github.com/taskdeskdev/taskdesk` and the compose
path `docker/compose.mesh.yaml` (set `TASKDESK_MESH_HOST`; 443/tcp and 3478/udp must be free and reach the host) or
`docker/compose.yaml`.

#### Hostinger (Docker Manager)

VPS › Docker Manager › Compose › Compose from URL:
`https://raw.githubusercontent.com/taskdeskdev/taskdesk/master/docker/compose.yaml` (Tailscale: the sign-in link is in
the logs) or `…/docker/compose.mesh.yaml` (write your `TASKDESK_MESH_HOST` into the YAML preview, open 443/tcp and
3478/udp in the VPS firewall).

#### CapRover

Tailscale only: One-Click Apps › ">> TEMPLATE <<", paste [`taskdesk.yml`](../deploy/paas/caprover/taskdesk.yml). It is
not a web app in CapRover (no domain, on purpose). CapRover runs apps as Swarm services and ignores `cap_drop` and
`security_opt`; the container still runs unprivileged and the image has no setuid files. No Taskdesk network template
for CapRover: its HTTPS is turned on by hand after the deploy and it was not tried
([why](../deploy/paas/caprover/SUBMIT.md)).

### How it is protected

- **No published web UI.** The service listens on 127.0.0.1 inside the container only. Tailscale runs inside the
  container (userspace networking: no root, no `NET_ADMIN`, no `/dev/net/tun`) and hands the web UI to the network
  with `tailscale serve`. Do not add a port for it and do not put a public reverse proxy or Tailscale Funnel in front:
  whoever reaches the web UI can run commands. With the Taskdesk network the platform's domain reaches Headscale on
  8080 only, never the UI.
- **Only your logins.** `TASKDESK_ALLOWED_LOGINS` (comma list) names the Tailscale logins that may use it; without it,
  the login that owns the node. A node from a tagged auth key has no owner, so the variable is required there and the
  container does not start without it. Any other device of the tailnet gets 403. On the Taskdesk network it is always
  your own Headscale user: another user's device that reaches the node gets 403 too.
- **Not root.** Everything runs as the user `taskdesk` (uid 10001) with no Linux capabilities; the app is read only and
  no file in the image is setuid or setgid.
- **Keys from the environment or the welcome tour only.** Nothing secret is in the image. `TS_AUTHKEY` is dropped
  before the service starts, but it stays in the container's configuration (`docker inspect`), so use a one-off key.
  Agents run as the same user as the service: like on any single-person server they can read what the service reads,
  and here also Headscale's and Tailscale's state (they could add a device to the network or take the node off it).
- **Your data in two volumes:** `/srv/taskdesk` (tasks, settings, tokens, Tailscale's and Headscale's state) and
  `/home/taskdesk` (the agents' home: repositories, `~/.claude`). Back them up; a new image keeps them.

### What the container does not have (use a VM install when you need it)

| | Server install (above) | Container |
| --- | --- | --- |
| Server browser (website logins, payments, the live view) | yes | no (`TASKDESK_BROWSER=off`) |
| Several people on one server, teams, Bots of a team | yes | no: one person |
| Docker for the agents | yes | no (the Docker socket would be root on the host) |
| Updates | by itself every 5 minutes, Update now in the app | pull a new image (`docker compose pull && docker compose up -d`, or the platform's Redeploy) |
| Tailscale and Headscale as their own users | yes | no: same user as the service and the agents |
| Phone app | yes | yes (Taskdesk network: its join code; Tailscale: through the web address) |

If any of the first four matter, install on a VM as at the top of this page; it takes the same few minutes.

Without a network, `TASKDESK_NETWORK=none` starts it for a test: it then answers only inside the container
(`docker exec <container> curl -H 'Host: 127.0.0.1' http://127.0.0.1:5270/`). Build it yourself with
`docker build -t taskdesk .` in this repository; `scripts/docker-mesh-check.sh taskdesk` checks the Taskdesk network
end to end behind Traefik (or `PROXY=caddy`).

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
