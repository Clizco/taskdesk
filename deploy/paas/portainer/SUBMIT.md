# Portainer: app templates

`templates.json` is an App Templates file (format v3, https://docs.portainer.io/advanced/app-templates/format; reference file https://github.com/portainer/templates/blob/v3/templates.json) with two stack templates (`type: 3`) that deploy the compose files in this repository:

- "Taskdesk (Taskdesk network)": `docker/compose.mesh.yaml`. Portainer has no reverse proxy of its own, so Headscale gets its own Let's Encrypt certificate (`TASKDESK_MESH_TLS=acme`) and the stack publishes 443/tcp → 8443 and 3478/udp. The one input is `TASKDESK_MESH_HOST`.
- "Taskdesk (Tailscale)": `docker/compose.yaml`, no published port.

The stack files come from the repository's default branch; Portainer needs the repository to be public (it is).

## Use it now

- Settings › General › App Templates URL: `https://raw.githubusercontent.com/taskdeskdev/taskdesk/master/deploy/paas/portainer/templates.json`, Save. Both templates then show under App Templates. (This replaces Portainer's own list in that instance.)
- Or without changing the URL: Stacks › Add stack › Repository, URL `https://github.com/taskdeskdev/taskdesk`, Compose path `docker/compose.mesh.yaml` (or `docker/compose.yaml`), the variables under Environment variables, Deploy. Or Templates › Custom › Add Custom Template with the same repository and path.

Steps for people: docs/deploy.md, "Portainer".

## Submit (outward-facing: only with the maintainers' OK)

Portainer's own list (https://github.com/portainer/templates) is curated by Portainer; there is no open submission process documented. If wanted, open an issue there first and ask whether they take the two entries (copy them from `templates.json`, give them free ids). Until then the URL above is the way.
