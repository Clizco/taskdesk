#!/usr/bin/env bash
# The container's start (Dockerfile, ENTRYPOINT under tini). Runs as the unprivileged user `taskdesk`. One image, two
# roles, each in its own container (docker/compose.yaml):
#
#   app (default)   Taskdesk itself. It listens on 127.0.0.1:5270 inside its own network namespace (only the tasks'
#                   MCP endpoints and /healthz there: TASKDESK_TCP=mcp) and on the unix socket /run/taskdesk/http.sock
#                   (0600), which is the only way in for people. It never runs Tailscale and never sees its key.
#   tailnet         Tailscale in userspace networking (no root, no TUN device) in a container of its own. It signs in
#                   (TS_AUTHKEY_FILE, else TS_AUTHKEY, else the sign-in link it prints), writes the node's name and
#                   owner to /run/taskdesk-tailnet/tailnet.json (read only for the app) and serves
#                   https://<name>.<tailnet>.ts.net/ to the app's socket, shared through a volume. Nothing else of the
#                   app is reachable from the tailnet, and the agents cannot reach tailscaled.
#
# Who may come in: TASKDESK_ALLOWED_LOGINS on the app, else the Tailscale login that owns the node. A tagged node has
# no owner: then the variable is required and the app does not start without it (fail closed).
#
# TASKDESK_NETWORK=none (app): no tailnet. The app answers only /healthz and MCP inside its own container, for a smoke
# test. Never publish the port or put a public proxy in front: Taskdesk has no password of its own.
set -euo pipefail

log() { printf '[taskdesk] %s\n' "$*"; }
die() { printf '[taskdesk] error: %s\n' "$*" >&2; exit 1; }

APP=/opt/taskdesk/app
ROLE="${1:-app}"
SOCK_DIR=/run/taskdesk
INFO_DIR=/run/taskdesk-tailnet
INFO="$INFO_DIR/tailnet.json"
APP_SOCK="$SOCK_DIR/http.sock"

[ "$(id -u)" != 0 ] || die "do not run this image as root (it runs as the user taskdesk by itself)"
printf '%s\n' "$ROLE" >/tmp/taskdesk-role

tailnet() {
  local state_dir="${TS_STATE_DIR:-/var/lib/taskdesk-tailscale}" ts_sock=/run/tailscale/tailscaled.sock pid
  mkdir -p "$state_dir"
  tailscaled --tun=userspace-networking --statedir="$state_dir" --socket="$ts_sock" --port=0 >>"$state_dir/tailscaled.log" 2>&1 &
  pid=$!
  trap 'kill -TERM "$pid" 2>/dev/null; wait "$pid" 2>/dev/null; exit 0' TERM INT
  for _ in $(seq 1 100); do [ -S "$ts_sock" ] && break; sleep 0.2; done
  local state
  state="$(tailscale status --json 2>/dev/null | jq -r '.BackendState // empty' || true)"
  if [ "$state" != Running ]; then
    local args=(up "--hostname=${TS_HOSTNAME:-taskdesk}" --accept-dns=false)
    if [ -n "${TS_AUTHKEY_FILE:-}" ] && [ -e "$TS_AUTHKEY_FILE" ] && [ ! -r "$TS_AUTHKEY_FILE" ]; then
      die "TS_AUTHKEY_FILE=$TS_AUTHKEY_FILE is not readable for uid 10001 (chmod 0644 the file, or chgrp 10001 and chmod 0640)"
    fi
    if [ -n "${TS_AUTHKEY_FILE:-}" ] && [ -s "$TS_AUTHKEY_FILE" ]; then
      log "joining the tailnet with the key in $TS_AUTHKEY_FILE"
      args+=("--auth-key=file:$TS_AUTHKEY_FILE")
    elif [ -n "${TS_AUTHKEY:-}" ]; then
      log "joining the tailnet with TS_AUTHKEY (a key file, TS_AUTHKEY_FILE, keeps it out of the container's settings)"
      args+=("--auth-key=$TS_AUTHKEY")
    else
      log "no auth key: open the sign-in link below to add this server to your tailnet"
    fi
    tailscale "${args[@]}" || die "tailscale up failed (see above; tailscaled's log: $state_dir/tailscaled.log)"
  fi
  unset TS_AUTHKEY
  local status name
  status="$(tailscale status --json)"
  name="$(jq -r '.Self.DNSName // empty' <<<"$status" | sed 's/\.$//')"
  [ -n "$name" ] || die "no tailnet name for this node (is MagicDNS on in your tailnet?)"
  jq -c '{name: (.Self.DNSName | sub("\\.$"; "")), owner: (.User[(.Self.UserID | tostring)].LoginName // ""), tagged: (((.Self.Tags // []) | length) > 0)}' \
    <<<"$status" >"$INFO.tmp"
  mv -f "$INFO.tmp" "$INFO"
  log "tailnet name $name"
  for _ in $(seq 1 900); do [ -S "$APP_SOCK" ] && break; sleep 1; done
  [ -S "$APP_SOCK" ] || die "the app did not open $APP_SOCK (is the volume shared with the app?)"
  if tailscale serve --bg --https=443 "unix:$APP_SOCK" >/dev/null; then
    log "open https://$name/ on a device in your tailnet"
  else
    log "tailscale serve failed: turn on HTTPS certificates in the Tailscale admin console (DNS page), then restart"
  fi
  wait "$pid"
}

app() {
  [ -z "${TS_AUTHKEY:-}${TS_AUTHKEY_FILE:-}" ] || die "the Tailscale key belongs to the tailnet container, not to the app (agents run here)"
  mkdir -p "$TASKDESK_DATA"
  case "${TASKDESK_NETWORK:-sidecar}" in
    sidecar)
      local waited=0
      until [ -s "$INFO" ]; do
        [ $((waited % 30)) = 0 ] && log "waiting for the tailnet container ($INFO)"
        sleep 1
        waited=$((waited + 1))
      done
      local name owner tagged
      name="$(jq -r '.name // empty' "$INFO")"
      owner="$(jq -r '.owner // empty' "$INFO")"
      tagged="$(jq -r '.tagged' "$INFO")"
      [[ $name =~ ^[a-z0-9.-]+$ ]] || die "bad tailnet name in $INFO"
      if [ -z "${TASKDESK_ALLOWED_LOGINS:-}" ]; then
        if [ "$tagged" = true ] || [ -z "$owner" ] || [ "$owner" = tagged-devices ]; then
          die "the tailnet node is tagged (no owner): set TASKDESK_ALLOWED_LOGINS to the Tailscale logins that may use Taskdesk"
        fi
        TASKDESK_ALLOWED_LOGINS="$owner"
      fi
      export TASKDESK_ALLOWED_LOGINS
      export TASKDESK_PUBLIC_HOSTS="${TASKDESK_PUBLIC_HOSTS:+$TASKDESK_PUBLIC_HOSTS,}$name"
      log "tailnet name $name; allowed logins: $TASKDESK_ALLOWED_LOGINS"
      ;;
    none)
      unset TASKDESK_SOCKET
      log "TASKDESK_NETWORK=none: no tailnet, the app answers only /healthz and MCP inside this container"
      ;;
    *) die "TASKDESK_NETWORK must be sidecar or none, not '${TASKDESK_NETWORK}'" ;;
  esac

  local pids=()
  # The connector gateway, once the kit set one up for this user (in systemd installs: taskdesk-gateway@taskdesk).
  if [ -f "$HOME/.config/taskdesk/gateway.json" ]; then
    ( while :; do node /opt/taskdesk/kit/bin/taskdesk gateway serve || true; sleep 3; done ) &
    pids+=($!)
    log "connector gateway started"
  fi
  node "$APP/server/index.ts" &
  local node_pid=$!
  # The service first: it lets working agents finish their current step (TASKDESK_DRAIN_SECONDS), then the rest.
  trap 'log stopping; kill -TERM "$node_pid" 2>/dev/null; wait "$node_pid" 2>/dev/null; for p in "${pids[@]}"; do kill -TERM "$p" 2>/dev/null; done; exit 0' TERM INT
  local code=0
  wait "$node_pid" || code=$?
  for p in "${pids[@]}"; do kill -TERM "$p" 2>/dev/null || true; done
  exit "$code"
}

case "$ROLE" in
  app) app ;;
  tailnet) tailnet ;;
  *) die "unknown role '$ROLE' (app or tailnet)" ;;
esac
