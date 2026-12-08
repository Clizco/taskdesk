#!/usr/bin/env bash
# The container's start (Dockerfile, ENTRYPOINT under tini). Runs as the unprivileged user `taskdesk`.
#
#  1. Tailscale (TASKDESK_NETWORK=tailscale, the default): tailscaled in userspace networking (no root, no TUN device,
#     no SOCKS or HTTP proxy, so processes in the container cannot reach the tailnet through it), signed in with
#     TS_AUTHKEY or, without one, with the sign-in link it prints. TS_AUTHKEY is dropped before anything else starts.
#  2. Who may come in: TASKDESK_ALLOWED_LOGINS, else the Tailscale login that owns this node. A tagged node has no
#     owner: then the variable is required and the container stops without it (fail closed).
#  3. The service on 127.0.0.1:5270 and the unix socket /run/taskdesk/http.sock (0600), the connector gateway when the
#     kit set one up, then `tailscale serve --https=443` to the socket: the web UI on the tailnet, never public.
#
# TASKDESK_NETWORK=none: no Tailscale. The service then answers only inside the container (127.0.0.1), for a smoke test
# or a network you wire up yourself. Never publish it with a public proxy: Taskdesk has no password of its own.
set -euo pipefail

log() { printf '[taskdesk] %s\n' "$*"; }
die() { printf '[taskdesk] error: %s\n' "$*" >&2; exit 1; }

APP=/opt/taskdesk/app
NETWORK="${TASKDESK_NETWORK:-tailscale}"
TS_STATE_DIR="${TS_STATE_DIR:-/srv/taskdesk/tailscale}"
TS_SOCK=/run/tailscale/tailscaled.sock
PIDS=()

[ "$(id -u)" != 0 ] || die "do not run this image as root (it runs as the user taskdesk by itself)"
mkdir -p "$TASKDESK_DATA" "$TS_STATE_DIR"

stop() {
  # The service first: it lets working agents finish their current step (TASKDESK_DRAIN_SECONDS), then the rest.
  log "stopping"
  [ -n "${NODE_PID:-}" ] && kill -TERM "$NODE_PID" 2>/dev/null && wait "$NODE_PID" 2>/dev/null || true
  for p in "${PIDS[@]}"; do kill -TERM "$p" 2>/dev/null || true; done
  wait || true
  exit 0
}
trap stop TERM INT

case "$NETWORK" in
  tailscale)
    tailscaled --tun=userspace-networking --statedir="$TS_STATE_DIR" --socket="$TS_SOCK" --port=0 >>"$TS_STATE_DIR/tailscaled.log" 2>&1 &
    PIDS+=($!)
    for _ in $(seq 1 100); do [ -S "$TS_SOCK" ] && tailscale status --json >/dev/null 2>&1 && break; sleep 0.2; done
    state="$(tailscale status --json 2>/dev/null | jq -r '.BackendState // empty' || true)"
    if [ "$state" != Running ]; then
      args=(up "--hostname=${TS_HOSTNAME:-taskdesk}" --accept-dns=false)
      if [ -n "${TS_AUTHKEY:-}" ]; then
        log "joining the tailnet with TS_AUTHKEY"
        args+=("--auth-key=$TS_AUTHKEY")
      else
        log "no TS_AUTHKEY: open the sign-in link below to add this server to your tailnet"
      fi
      tailscale "${args[@]}" || die "tailscale up failed (see above; tailscaled's log: $TS_STATE_DIR/tailscaled.log)"
    fi
    unset TS_AUTHKEY
    status="$(tailscale status --json)"
    NAME="$(jq -r '.Self.DNSName // empty' <<<"$status" | sed 's/\.$//')"
    [ -n "$NAME" ] || die "no tailnet name for this node (is MagicDNS on in your tailnet?)"
    tags="$(jq -r '(.Self.Tags // []) | length' <<<"$status")"
    owner="$(jq -r '.User[(.Self.UserID | tostring)].LoginName // empty' <<<"$status")"
    if [ -z "${TASKDESK_ALLOWED_LOGINS:-}" ]; then
      if [ "$tags" != 0 ] || [ -z "$owner" ] || [ "$owner" = tagged-devices ]; then
        die "this node is tagged (no owner): set TASKDESK_ALLOWED_LOGINS to the Tailscale logins that may use Taskdesk"
      fi
      TASKDESK_ALLOWED_LOGINS="$owner"
    fi
    export TASKDESK_ALLOWED_LOGINS
    export TASKDESK_PUBLIC_HOSTS="${TASKDESK_PUBLIC_HOSTS:+$TASKDESK_PUBLIC_HOSTS,}$NAME"
    log "tailnet name $NAME; allowed logins: $TASKDESK_ALLOWED_LOGINS"
    ;;
  none)
    unset TASKDESK_SOCKET TS_AUTHKEY
    log "TASKDESK_NETWORK=none: no Tailscale, the service answers only inside this container (127.0.0.1:$TASKDESK_PORT)"
    ;;
  *) die "TASKDESK_NETWORK must be tailscale or none, not '$NETWORK'" ;;
esac

# The connector gateway, once the kit set one up for this user (in systemd installs: taskdesk-gateway@taskdesk).
if [ -f "$HOME/.config/taskdesk/gateway.json" ]; then
  ( while :; do node /opt/taskdesk/kit/bin/taskdesk gateway serve || true; sleep 3; done ) &
  PIDS+=($!)
  log "connector gateway started"
fi

node "$APP/server/index.ts" &
NODE_PID=$!

if [ "$NETWORK" = tailscale ]; then
  for _ in $(seq 1 150); do [ -S "$TASKDESK_SOCKET" ] && break; sleep 0.2; done
  [ -S "$TASKDESK_SOCKET" ] || die "the service did not open $TASKDESK_SOCKET"
  if tailscale serve --bg --https=443 "unix:$TASKDESK_SOCKET" >/dev/null; then
    log "open https://$NAME/ on a device in your tailnet"
  else
    log "tailscale serve failed: turn on HTTPS certificates in the Tailscale admin console (DNS page), then restart"
  fi
fi

# Ends with the service: a crash restarts the container (restart: unless-stopped), not a half-running one.
code=0
wait "$NODE_PID" || code=$?
for p in "${PIDS[@]}"; do kill -TERM "$p" 2>/dev/null || true; done
exit "$code"
