# syntax=docker/dockerfile:1
# Taskdesk in server mode as a container image (ghcr.io/taskdeskdev/taskdesk). How to run it: docs/deploy.md, "Run with Docker".
#
# Safe by default: the service listens on 127.0.0.1 inside the container only, as on every server install, and the
# image publishes no HTTP port. People reach it through Tailscale, which runs inside the container (userspace
# networking: no root, no /dev/net/tun) and puts the web UI on the tailnet with `tailscale serve`, only for the
# Tailscale logins in TASKDESK_ALLOWED_LOGINS (by default the login that owns the node). Or, without a Tailscale
# account, TASKDESK_NETWORK=mesh: the Taskdesk network (docs/mesh.md), Headscale in this container and the server's
# own node on it; the platform's proxy reaches only Headscale, devices join with a one-time code (taskdesk-join).
# Never put a public reverse proxy in front of the web UI: Taskdesk has no password of its own, the network is the
# login (docs/security-model.md).

# Tailscale's own static binaries, from its official image.
FROM tailscale/tailscale:v1.104.7 AS tailscale

# Dependencies and the web UI build. The server imports a few devDependencies (marked, qrcode), so it keeps the whole
# install, as scripts/install-server.sh does; Electron's binary is never downloaded.
FROM node:22-bookworm-slim AS build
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
FROM node:22-bookworm-slim
# Claude Code for the agents: empty = the version in deploy/claude-code-version (what every server install runs).
ARG CLAUDE_CODE_VERSION=
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl git jq openssh-client procps tini \
    && rm -rf /var/lib/apt/lists/*
# GitHub CLI (the welcome tour signs in to GitHub with it), from GitHub's apt repository.
RUN curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /usr/share/keyrings/githubcli-archive-keyring.gpg \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
      > /etc/apt/sources.list.d/github-cli.list \
    && apt-get update && apt-get install -y --no-install-recommends gh && rm -rf /var/lib/apt/lists/*
COPY --from=tailscale /usr/local/bin/tailscale /usr/local/bin/tailscaled /usr/local/bin/
# Headscale for TASKDESK_NETWORK=mesh (the Taskdesk network, docs/mesh.md): the same pinned version and SHA-256 as a
# server install (scripts/install-headscale.sh).
COPY scripts/install-headscale.sh /tmp/install-headscale.sh
RUN /tmp/install-headscale.sh && rm /tmp/install-headscale.sh

# The service user (uid 10001). The node image's own `node` user goes, so no other login user is left.
RUN userdel -r node 2>/dev/null; groupadd --gid 10001 taskdesk \
    && useradd --uid 10001 --gid 10001 --comment taskdesk --create-home --home-dir /home/taskdesk --shell /bin/bash taskdesk \
    && install -d -o taskdesk -g taskdesk -m 0750 /srv/taskdesk /srv/taskdesk/data /srv/taskdesk/tailscale \
    && install -d -o taskdesk -g taskdesk -m 0700 /run/taskdesk \
    && install -d -o taskdesk -g taskdesk -m 0755 /run/tailscale \
    && install -d -m 1777 /run/lock/taskdesk-heavy \
    && find / -xdev -type f -perm /6000 -exec chmod a-s {} +
# (The last step drops every setuid/setgid bit: nothing in the image can gain root, also on platforms that ignore
# no-new-privileges, such as Easypanel and CapRover.)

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
COPY --chmod=0755 docker/mesh.sh /usr/local/lib/taskdesk/mesh.sh
COPY --chmod=0755 docker/taskdesk-join /usr/local/bin/taskdesk-join
COPY --chmod=0755 docker/taskdesk-headscale /usr/local/bin/taskdesk-headscale
COPY --chmod=0755 docker/tailscaled-sudo /usr/local/lib/taskdesk/tailscaled-path/sudo

ENV TASKDESK_MODE=server \
    TASKDESK_DATA=/srv/taskdesk/data \
    TASKDESK_PORT=5270 \
    TASKDESK_CLAUDE=/usr/local/bin/claude \
    TASKDESK_SOCKET=/run/taskdesk/http.sock \
    TASKDESK_BROWSER=off \
    TASKDESK_MOBILE=0 \
    DISABLE_AUTOUPDATER=1 \
    NODE_ENV=production \
    HOME=/home/taskdesk \
    SHELL=/bin/bash

USER taskdesk
WORKDIR /opt/taskdesk/app
# /srv/taskdesk: tasks, settings, tokens and Tailscale's state. /home/taskdesk: the agents' home (repos, ~/.claude).
VOLUME ["/srv/taskdesk", "/home/taskdesk"]
# No EXPOSE: the web UI is never published (see the top of this file). Only with TASKDESK_NETWORK=mesh does a port
# go out, and it is Headscale's (8080 behind the platform's proxy, or 8443 with its own certificate), never the UI.
HEALTHCHECK --interval=30s --timeout=5s --start-period=300s --retries=3 \
  CMD curl -fsS -o /dev/null -H 'Host: 127.0.0.1' "http://127.0.0.1:${TASKDESK_PORT}/" || exit 1
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/taskdesk-entrypoint"]
