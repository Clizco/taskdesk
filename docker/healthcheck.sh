#!/usr/bin/env bash
# The image's HEALTHCHECK for both roles (docker/entrypoint.sh): the app answers /healthz on 127.0.0.1, the tailnet
# container is signed in and serves the web UI.
set -euo pipefail
case "$(cat /tmp/taskdesk-role 2>/dev/null || echo app)" in
  tailnet)
    tailscale status --json | jq -e '.BackendState == "Running"' >/dev/null
    tailscale serve status --json | jq -e '(.TCP // {}) | length > 0' >/dev/null
    ;;
  *) curl -fsS -o /dev/null "http://127.0.0.1:${TASKDESK_PORT:-5270}/healthz" ;;
esac
