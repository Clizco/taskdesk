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
# TASKDESK_NETWORK=mesh: the Taskdesk network instead of a Tailscale account (docker/mesh.sh): Headscale and the
# server's own node in this container, only for the owner's devices (owner@taskdesk.invalid). Needs TASKDESK_MESH_HOST
# (the public name the platform's proxy, or Headscale's own certificate with TASKDESK_MESH_TLS=acme, answers on).
# Prints a join code while the owner has no device yet; then `taskdesk-join` or the app's Settings make the next ones.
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
# tailscaled lets a non-root caller `serve` to a unix socket only when `sudo --list tailscale` works for it (Tailscale's
# "local admin" check). Here the caller is tailscaled's own user, which can already do all tailscaled can, so a
# `sudo` that answers exactly that question with yes, on tailscaled's PATH only, unlocks it (docker/tailscaled-sudo).
TSD_PATH="/usr/local/lib/taskdesk/tailscaled-path:$PATH"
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
    PATH="$TSD_PATH" tailscaled --tun=userspace-networking --statedir="$TS_STATE_DIR" --socket="$TS_SOCK" --port=0 >>"$TS_STATE_DIR/tailscaled.log" 2>&1 &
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
  mesh)
    # shellcheck source=docker/mesh.sh
    . /usr/local/lib/taskdesk/mesh.sh
    unset TS_AUTHKEY
    MESH_HOST="$(mesh_host)" || die "TASKDESK_NETWORK=mesh needs TASKDESK_MESH_HOST: the public name of this server's Headscale (e.g. taskdesk.example.com or 203-0-113-7.sslip.io), not '${TASKDESK_MESH_HOST:-}'"
    MESH_TLS="${TASKDESK_MESH_TLS:-proxy}"
    case "$MESH_TLS" in
      proxy) HS_LOCAL=http://127.0.0.1:8080 ;;
      # Headscale's own certificate is for the public name only, so the node goes out and back in by that name.
      acme) HS_LOCAL="https://$MESH_HOST" ;;
      *) die "TASKDESK_MESH_TLS must be proxy or acme, not '$MESH_TLS'" ;;
    esac
    if [ -n "${TASKDESK_ALLOWED_LOGINS:-}" ] && [ "$TASKDESK_ALLOWED_LOGINS" != "$MESH_OWNER" ]; then
      log "TASKDESK_ALLOWED_LOGINS is ignored on the Taskdesk network: only the owner's devices ($MESH_OWNER) come in"
    fi
    mesh_config "$MESH_HOST" "$MESH_TLS"
    headscale -c "$MESH_CONF" serve >>"$MESH_DIR/headscale.log" 2>&1 &
    PIDS+=($!)
    for _ in $(seq 1 100); do mesh_hs users list >/dev/null 2>&1 && break; sleep 0.2; done
    mesh_hs users list >/dev/null 2>&1 || die "Headscale did not start (its log: $MESH_DIR/headscale.log)"
    log "Headscale up for https://$MESH_HOST ($([ "$MESH_TLS" = acme ] && echo "its own certificate on 8443" || echo "behind the platform's proxy on 8080"))"

    mkdir -p "$MESH_NODE_DIR"
    PATH="$TSD_PATH" tailscaled --tun=userspace-networking --statedir="$MESH_NODE_DIR" --socket="$TS_SOCK" --port="${TASKDESK_MESH_NODE_PORT:-41642}" --no-logs-no-support >>"$MESH_NODE_DIR/tailscaled.log" 2>&1 &
    PIDS+=($!)
    for _ in $(seq 1 100); do [ -S "$TS_SOCK" ] && tailscale status --json >/dev/null 2>&1 && break; sleep 0.2; done
    state="$(tailscale status --json 2>/dev/null | jq -r '.BackendState // empty' || true)"
    if [ "$state" != Running ]; then
      key="$(mesh_hs preauthkeys create --user "$(mesh_user_id taskdesk)" --tags tag:taskdesk --expiration 10m -o json | jq -r .key)"
      keyf="$(mktemp)"
      printf '%s' "$key" >"$keyf"
      rc=0
      tailscale up --login-server="$HS_LOCAL" --auth-key="file:$keyf" --hostname=taskdesk --accept-dns=false --timeout=90s || rc=$?
      rm -f "$keyf"
      unset key
      if [ "$rc" != 0 ]; then
        [ "$MESH_TLS" = acme ] && log "with TASKDESK_MESH_TLS=acme the node goes through https://$MESH_HOST: does that name point at this host, with 443/tcp published to the container's 8443 (Let's Encrypt checks it there)?"
        die "the server's node could not join its own network (tailscaled's log: $MESH_NODE_DIR/tailscaled.log, Headscale's: $MESH_DIR/headscale.log)"
      fi
    fi
    NAME="$MESH_NAME"
    export TASKDESK_MESH_CONTROL="https://$MESH_HOST" TASKDESK_MESH_NAME="$MESH_NAME" TASKDESK_HEADSCALE_BIN=/usr/local/bin/taskdesk-headscale
    export TASKDESK_ALLOWED_LOGINS="$MESH_OWNER"
    export TASKDESK_PUBLIC_HOSTS="${TASKDESK_PUBLIC_HOSTS:+$TASKDESK_PUBLIC_HOSTS,}$MESH_NAME"
    # The phone listener answers on 127.0.0.1 behind the node (server/mobile.ts) and needs the phone's token.
    export TASKDESK_MOBILE=1
    log "on the Taskdesk network as $MESH_NAME ($(tailscale ip -4 2>/dev/null | head -1)); only the owner's devices come in"
    ;;
  none)
    unset TASKDESK_SOCKET TS_AUTHKEY
    log "TASKDESK_NETWORK=none: no Tailscale, the service answers only inside this container (127.0.0.1:$TASKDESK_PORT)"
    ;;
  *) die "TASKDESK_NETWORK must be tailscale, mesh or none, not '$NETWORK'" ;;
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
elif [ "$NETWORK" = mesh ]; then
  for _ in $(seq 1 150); do [ -S "$TASKDESK_SOCKET" ] && break; sleep 0.2; done
  [ -S "$TASKDESK_SOCKET" ] || die "the service did not open $TASKDESK_SOCKET"
  # Plain HTTP inside the network: WireGuard already encrypts it end to end, as on a server install.
  tailscale serve --bg --http=80 "unix:$TASKDESK_SOCKET" >/dev/null || die "tailscale serve (web UI) failed"
  tailscale serve --bg --http=5272 http://127.0.0.1:5272 >/dev/null || die "tailscale serve (phone listener) failed"
  log "web UI and phone listener on the Taskdesk network; open it with the desktop app or the phone app"
  # Devices need https://<host> to reach Headscale and its relay. The node inside talks to Headscale directly, so check
  # the public way once and say plainly when it does not work yet (a platform domain without HTTPS, a missing route).
  (
    for _ in $(seq 1 20); do
      if curl -fsS -m 10 -o /dev/null "$TASKDESK_MESH_CONTROL/health"; then log "$TASKDESK_MESH_CONTROL answers: devices can join"; exit 0; fi
      sleep 15
    done
    log "warning: $TASKDESK_MESH_CONTROL/health does not answer over HTTPS yet. Give this container's port 8080 the domain $MESH_HOST with HTTPS on in the platform (or TASKDESK_MESH_TLS=acme and publish 443:8443); devices cannot join before that"
  ) &
  PIDS+=($!)
  # A join code in the log until the owner's first device is in (each one works for 30 minutes, so a fresh one then).
  (
    while n="$(mesh_owner_devices 2>/dev/null)"; [ "${n:-0}" = 0 ]; do
      mesh_join_code | sed 's/^/[taskdesk] /' || true
      sleep 1800
    done
  ) &
  PIDS+=($!)
fi

# Ends with the service: a crash restarts the container (restart: unless-stopped), not a half-running one.
code=0
wait "$NODE_PID" || code=$?
for p in "${PIDS[@]}"; do kill -TERM "$p" 2>/dev/null || true; done
exit "$code"
