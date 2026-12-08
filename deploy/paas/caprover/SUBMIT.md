# CapRover: one-click app (Tailscale only)

`taskdesk.yml` is a one-click app in CapRover's current format (`captainVersion: 5`, https://github.com/caprover/one-click-apps; it passes that repository's `npm run validate_apps` and prettier check, December 2026). It runs Taskdesk with Tailscale inside the container and `notExposeAsWebApp: 'true'`: CapRover's nginx never routes to it.

## What works and what does not

CapRover runs every app as a Docker Swarm service and reads only a few compose keys (`image`, `environment`, `ports`, `volumes`, `depends_on`, `hostname`, `command`, `entrypoint`, `cap_add`; https://caprover.com/docs/deployments/other/docker-compose). So:

- **Tailscale mode: works in principle.** The image needs no privileges, no TUN device and no published port (userspace Tailscale, outbound only), and both volumes are named volumes. Not tried on a real CapRover yet.
- **Hardening is ignored:** `cap_drop` and `security_opt: no-new-privileges` are dropped, so the container keeps Docker's default capabilities. The service still runs as the unprivileged user `taskdesk`, and the image has no setuid or setgid files, so it cannot gain root inside the container; the default capabilities stay unused. Say so in the app's text (done).
- **No Taskdesk network template here.** It would need CapRover's domain for the app with HTTPS turned on by hand after the deploy (CapRover issues the certificate only then, and devices cannot join before), plus 3478/udp through Swarm's routing mesh. Both may work (CapRover's nginx passes HTTP upgrades with websocket support on), but nothing of it was tried. Use Coolify, Dokploy or Easypanel for the Taskdesk network, or `docker/compose.mesh.yaml` on a plain host.

## Use it now

CapRover › Apps › One-Click Apps/Databases › the last entry ">> TEMPLATE <<", paste `taskdesk.yml`, Next, fill in the variables, Deploy. Steps for people: docs/deploy.md, "CapRover".

## Submit (outward-facing: only with the maintainers' OK)

1. Try it on a real CapRover first (deploy, sign in to Tailscale, open Taskdesk on the tailnet).
2. Set `defaultValue` of `$$cap_taskdesk_version` to the newest release.
3. Fork https://github.com/caprover/one-click-apps, add `public/v5/apps/taskdesk.yml` and the logo `public/v5/logos/taskdesk.png` (web/public/icon-512.png), run `npm run validate_apps`, `npm run formatter-write`, `npm run build`, open the PR.
