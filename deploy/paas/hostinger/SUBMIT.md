# Hostinger VPS: Docker Manager

Hostinger's Docker Manager deploys a compose file from a URL (Docker Manager › Compose › Compose from URL; https://www.hostinger.com/support/12040815-how-to-deploy-your-first-container-with-hostinger-docker-manager/). There is no template format of its own: the compose files in this repository are the templates.

- Tailscale: `https://raw.githubusercontent.com/taskdeskdev/taskdesk/master/docker/compose.yaml`. Works without any input: the sign-in link is in the container's logs. With an auth key: set `TS_AUTHKEY` in the project's environment before Deploy (or edit the YAML preview).
- Taskdesk network: `https://raw.githubusercontent.com/taskdeskdev/taskdesk/master/docker/compose.mesh.yaml`. Needs `TASKDESK_MESH_HOST` (the VPS's public IPv4 with dashes plus `.sslip.io`, e.g. `203-0-113-7.sslip.io`, or a domain of yours pointing at it); without it the deploy stops with that message. Ports 443/tcp and 3478/udp must be open in the VPS firewall (hPanel › VPS › Security › Firewall), and nothing else on the VPS may use 443 (no Traefik or other web stack from the catalog).

Whether Docker Manager shows an editor for environment variables is not documented; the YAML preview before Deploy can be edited, so `TASKDESK_MESH_HOST` can be written into it there.

## Deploy button (for the README or the website)

Hostinger documents a button that opens Docker Manager with a compose URL (https://www.hostinger.com/support/deploy-on-hostinger-button):

```
https://www.hostinger.com/docker-hosting?compose_url=https://raw.githubusercontent.com/taskdeskdev/taskdesk/master/docker/compose.yaml
```

Putting it on taskdesk.dev or in the README is outward-facing: only with the maintainers' OK (and a referral code, if the team has one).

## Catalog

Hostinger's "One Click Deploy" catalog has no documented public submission process (December 2026). Ask Hostinger's partner team if wanted; until then Compose from URL and the button are the way.
