# syntax=docker/dockerfile:1
# Taskdesk in server mode as a container image (ghcr.io/taskdeskdev/taskdesk). How to run it: docs/deploy.md, "Run with Docker".
#
# Safe by default: the image publishes no port. It runs as two containers (docker/compose.yaml): the app, which
# listens on a unix socket and on 127.0.0.1 in its own network namespace (that port serves only the tasks' MCP
# endpoints and /healthz, TASKDESK_TCP=mcp), and a tailnet container from the same image (command `tailnet`) that runs
# Tailscale in userspace networking and serves the web UI to the app's socket, shared through a volume, only for the
# Tailscale logins in TASKDESK_ALLOWED_LOGINS (by default the node's owner). Never put a public reverse proxy in front:
# Taskdesk has no password of its own, the network is the login (docs/security-model.md).

# Tailscale's own static binaries, from its official image.
FROM tailscale/tailscale:v1.104.7@sha256:72c1e19e0aedca96b8533bbb0b4368564410ff20b17e53b804eb6c1f04a31be4 AS tailscale

# Dependencies and the web UI build. The server imports a few devDependencies (marked, qrcode), so it keeps the whole
# install, as scripts/install-server.sh does; Electron's binary is never downloaded.
FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS build
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1 CI=1
RUN apt-get update && apt-get install -y --no-install-recommends build-essential python3 git ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack enable && corepack install
# --ignore-scripts: the root `prepare` sets git hooks (there is no .git here). The native modules are built right after.
RUN pnpm install --frozen-lockfile --ignore-scripts \
    && pnpm rebuild node-pty esbuild \
    && (chmod +x node_modules/.pnpm/node-pty@*/node_modules/node-pty/prebuilds/*/spawn-helper 2>/dev/null || true)
COPY . .
# Readable for the service user whatever the umask of the checkout it was built from; writable for nobody.
RUN pnpm exec vite build && chmod -R u+rwX,go+rX,go-w /app

# The runtime image.
FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb
# Claude Code for the agents: empty = the version in deploy/claude-code-version (what every server install runs).
ARG CLAUDE_CODE_VERSION=
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl git jq openssh-client procps tini \
    && rm -rf /var/lib/apt/lists/*
# GitHub CLI (the welcome tour signs in to GitHub with it), from GitHub's apt repository.
RUN curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /usr/share/keyrings/githubcli-archive-keyring.gpg \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
      > /etc/apt/sources.list.d/github-cli.list \
    && apt-get update && apt-get install -y --no-install-recommends gh=2.106.1 && rm -rf /var/lib/apt/lists/*
COPY --from=tailscale /usr/local/bin/tailscale /usr/local/bin/tailscaled /usr/local/bin/

# The service user (uid 10001). The node image's own `node` user goes, so no other login user is left.
RUN userdel -r node 2>/dev/null; groupadd --gid 10001 taskdesk \
    && useradd --uid 10001 --gid 10001 --create-home --home-dir /home/taskdesk --shell /bin/bash taskdesk \
    && install -d -o taskdesk -g taskdesk -m 0750 /srv/taskdesk /srv/taskdesk/data \
    && install -d -o taskdesk -g taskdesk -m 0700 /run/taskdesk /run/tailscale /var/lib/taskdesk-tailscale \
    && install -d -o taskdesk -g taskdesk -m 0755 /run/taskdesk-tailnet \
    && install -d -m 1777 /run/lock/taskdesk-heavy

# The app: root-owned, read only for the service (updates come with a new image, never from inside the container).
COPY --from=build --chown=root:root /app /opt/taskdesk/app
# The kit (connectors, gateway, `taskdesk` on the PATH) where the server expects it, and Claude Code. Both outside the
# home volume, so a new image brings new ones.
RUN cp -a /opt/taskdesk/app/kit /opt/taskdesk/kit && rm -rf /opt/taskdesk/kit/test \
    && ln -s /opt/taskdesk/kit/bin/taskdesk /usr/local/bin/taskdesk \
    && CC="${CLAUDE_CODE_VERSION:-$(tr -d '[:space:]' < /opt/taskdesk/app/deploy/claude-code-version)}" \
    && npm install -g --no-fund --no-audit "@anthropic-ai/claude-code@${CC}" \
    && npm cache clean --force && claude --version
COPY --chmod=0755 docker/entrypoint.sh /usr/local/bin/taskdesk-entrypoint
COPY --chmod=0755 docker/healthcheck.sh /usr/local/bin/taskdesk-healthcheck

ENV TASKDESK_MODE=server \
    TASKDESK_DATA=/srv/taskdesk/data \
    TASKDESK_PORT=5270 \
    TASKDESK_CLAUDE=/usr/local/bin/claude \
    TASKDESK_SOCKET=/run/taskdesk/http.sock \
    TASKDESK_TCP=mcp \
    TASKDESK_BROWSER=off \
    TASKDESK_MOBILE=0 \
    DISABLE_AUTOUPDATER=1 \
    NODE_ENV=production \
    HOME=/home/taskdesk \
    SHELL=/bin/bash

USER taskdesk
WORKDIR /opt/taskdesk/app
# Volumes (docker/compose.yaml): /srv/taskdesk (tasks, settings, tokens) and /home/taskdesk (the agents' home) for the
# app; /var/lib/taskdesk-tailscale for the tailnet container; /run/taskdesk (the app's socket) and
# /run/taskdesk-tailnet (the node's name, read only for the app) shared between the two.
# No EXPOSE: nothing in this image is meant to be published (see the top of this file).
HEALTHCHECK --interval=30s --timeout=5s --start-period=300s --retries=3 CMD ["/usr/local/bin/taskdesk-healthcheck"]
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/taskdesk-entrypoint"]
CMD ["app"]
