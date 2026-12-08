# Dokploy: templates

Two blueprints, laid out as in https://github.com/Dokploy/templates (`blueprints/<id>/` with `docker-compose.yml`, `template.toml`, `meta.json` and the logo):

- `blueprints/taskdesk`: the Taskdesk network (no Tailscale account). The domain in `template.toml` routes Traefik to Headscale on port 8080 only; `3478/udp` is published (the first line `# dokploy: allow-host-ports …` is the repository's marker for that).
- `blueprints/taskdesk-tailscale`: Tailscale inside the container, `domains = []`, no port.

## Use it now (no catalog needed)

Dokploy › Project › Create Service › Compose, then paste `docker-compose.yml`, or Compose › Advanced › Import with the template's Base64 (the repository's preview app makes it). Then:

- Taskdesk network: Domains › Add Domain on service `taskdesk`, port 8080, **your own domain with HTTPS on** (Let's Encrypt). The generated `traefik.me` domain is plain HTTP and does not work: devices need TLS. Set `TASKDESK_MESH_HOST` in Environment to the same name, Deploy, and read the join code in the logs.
- Tailscale: set `TS_AUTHKEY` in Environment (or leave it empty and open the sign-in link in the logs), Deploy.

Steps for people: docs/deploy.md, "Dokploy".

## Submit to the catalog (outward-facing: only with the maintainers' OK)

Rules: the repository's README and CONTRIBUTING.md, and its `build-scripts/validate-docker-compose.ts` (no `container_name`, no `networks`, host ports only with the `allow-host-ports` marker).

1. Pin the image (`:latest` → the newest release `X.Y.Z`) and set `version` in each `meta.json` to it.
2. Fork https://github.com/Dokploy/templates, copy one blueprint folder to `blueprints/` (one template per PR), run `node build-scripts/generate-meta.js --check`. Do not edit the root `meta.json` (generated).
3. Test it in a real Dokploy with the PR's preview (Base64 import) as the PR template asks: deploy, join a device with the code from the logs, open Taskdesk. Untested PRs are closed.
4. Open the PR; then the second blueprint in its own PR.
