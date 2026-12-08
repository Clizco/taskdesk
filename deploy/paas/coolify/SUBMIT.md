# Coolify: service templates

Two templates, laid out as in the Coolify repository:

- `templates/compose/taskdesk.yaml`: the Taskdesk network (no Tailscale account). Coolify's domain for the service reaches Headscale on port 8080 only; 3478/udp is published for STUN.
- `templates/compose/taskdesk-tailscale.yaml`: Tailscale inside the container, no domain, no port.
- `svgs/taskdesk.svg`: the logo.

## Use it now (no catalog needed)

Coolify › Project › New resource › Docker Compose Empty, paste one of the two files, Save, then:

- Taskdesk network: give the `taskdesk` service a domain **with `https://`** (port 8080 is in the file), Deploy, and read the join code in the logs.
- Tailscale: set `TS_AUTHKEY` in Environment Variables (or leave it empty and open the sign-in link in the logs), Deploy.

Steps for people: docs/deploy.md, "Coolify".

## Submit to the catalog (outward-facing: only with the maintainers' OK)

Format and rules: https://coolify.io/docs/get-started/contribute/service and https://coolify.io/docs/knowledge-base/docker/compose (magic variables `SERVICE_URL_<SERVICE>_<PORT>`, required inputs `${VAR:?}`), examples in https://github.com/coollabsio/coolify/tree/next/templates/compose (`cloudflare-ddns.yaml` keeps `cap_drop` and `security_opt`; `netbird.yaml` publishes a UDP port).

1. Pin the image: replace `:latest` with the newest release (`ghcr.io/taskdeskdev/taskdesk:X.Y.Z`); the catalog takes no `latest` tags.
2. The docs PR first, in https://github.com/coollabsio/coolify-docs: `content/docs/services/taskdesk.mdx` (title, description, category) and the logo in `public/images/services/`.
3. Then the template PR in https://github.com/coollabsio/coolify against the current `release/v4.x` branch: the two files to `templates/compose/`, the logo to `svgs/`. Do not edit `templates/service-templates.json` (generated).
4. Check before you open it: the eligibility rule (the project needs at least 1,000 GitHub stars) and whether external template contributions are open again (paused at the time of writing, December 2026).
