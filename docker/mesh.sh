#!/usr/bin/env bash
# The Taskdesk network in the container (TASKDESK_NETWORK=mesh, docs/mesh.md and docs/deploy.md "Run with Docker"):
# the same parts as scripts/server/mesh.sh on a server install, without root and without systemd. Sourced by
# docker/entrypoint.sh and docker/taskdesk-join; nothing here runs on its own.
#
#   Headscale   in this container as the user taskdesk, state in /srv/taskdesk/headscale, CLI socket
#               /run/taskdesk/headscale.sock (0700 folder). It is the only thing that listens on a public port:
#                 TASKDESK_MESH_TLS=proxy (default): plain HTTP on 0.0.0.0:8080 behind the platform's reverse proxy
#                   (Coolify, Dokploy, Easypanel: Traefik or Caddy), which ends TLS for TASKDESK_MESH_HOST and passes
#                   the HTTP upgrades of the control protocol (/ts2021) and of the relay (/derp) through.
#                 TASKDESK_MESH_TLS=acme: HTTPS on 0.0.0.0:8443 with its own Let's Encrypt certificate (TLS-ALPN-01),
#                   for a plain Docker host without a proxy: publish 443:8443.
#               Its relay (DERP) is at https://TASKDESK_MESH_HOST/derp; STUN on 3478/udp (publish it for direct
#               connections; without it devices still connect through the relay).
#   The node    tailscaled in userspace (no root, no TUN), logged in with a tagged one-time key; `serve` hands port 80
#               (the web UI, Taskdesk's unix socket) and 5272 (the phone listener) to devices on the network, with the
#               device's person in Tailscale-User-Login. Its socket is the default one, so `tailscale whois` works.
#   Who         single person: Headscale user owner@taskdesk.invalid (SOLO_USER in server/mesh.ts) and
#               TASKDESK_ALLOWED_LOGINS=owner@taskdesk.invalid (server/identity.ts): only the owner's devices are let
#               in. Every device reaches only the server (tag:taskdesk), never another device.

# shellcheck disable=SC2034  # (used by the scripts that source this file)
MESH_DIR=/srv/taskdesk/headscale
MESH_NODE_DIR=/srv/taskdesk/mesh-node
MESH_SOCK=/run/taskdesk/headscale.sock
MESH_CONF=$MESH_DIR/config.yaml
MESH_NAME=taskdesk.mesh.internal
MESH_OWNER=owner@taskdesk.invalid

mesh_hs() { headscale -c "$MESH_CONF" "$@"; }

# The public name: TASKDESK_MESH_HOST as a plain host name; a URL (Coolify's SERVICE_URL_*) is cut to its host.
mesh_host() {
  local h="${TASKDESK_MESH_HOST:-}"
  h="${h#*://}"
  h="${h%%/*}"
  h="${h%%:*}"
  h="$(printf '%s' "$h" | tr '[:upper:]' '[:lower:]')"
  printf '%s' "$h" | grep -Eq '^[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$' || return 1
  printf '%s\n' "$h"
}

# mesh_config <host> <tls>: Headscale's config (written at every start; the state stays in $MESH_DIR).
mesh_config() {
  local host="$1" tls="$2" listen tlsconf
  if [ "$tls" = acme ]; then
    listen=0.0.0.0:8443
    tlsconf="acme_url: https://acme-v02.api.letsencrypt.org/directory
acme_email: \"\"
tls_letsencrypt_hostname: $host
tls_letsencrypt_cache_dir: $MESH_DIR/cache
tls_letsencrypt_challenge_type: TLS-ALPN-01"
  else
    listen=0.0.0.0:8080
    tlsconf="tls_letsencrypt_hostname: \"\"
tls_cert_path: \"\"
tls_key_path: \"\""
  fi
  mkdir -p "$MESH_DIR"
  chmod 0700 "$MESH_DIR"
  cat >"$MESH_CONF" <<EOF
# Written by the container's entrypoint (docker/mesh.sh) at every start; change the environment, not this file.
server_url: https://$host
listen_addr: $listen
metrics_listen_addr: 127.0.0.1:9098
grpc_listen_addr: 127.0.0.1:50443
grpc_allow_insecure: false
noise:
  private_key_path: $MESH_DIR/noise_private.key
prefixes:
  v4: 100.88.0.0/16  # private-scan: allow the network's own address range, not a host
  v6: fd7a:115c:a1e0:7a5d::/64
  allocation: random
derp:
  server:
    enabled: true
    region_id: 999
    region_code: taskdesk
    region_name: Taskdesk
    verify_clients: true
    stun_listen_addr: 0.0.0.0:3478
    private_key_path: $MESH_DIR/derp_server_private.key
    automatically_add_embedded_derp_region: true
  urls: []
  paths: []
  auto_update_enabled: false
disable_check_updates: true
node:
  expiry: 0
database:
  type: sqlite
  sqlite:
    path: $MESH_DIR/db.sqlite
    write_ahead_log: true
$tlsconf
log:
  level: info
policy:
  mode: file
  path: $MESH_DIR/policy.hujson
dns:
  magic_dns: true
  base_domain: mesh.internal
  override_local_dns: false
  nameservers:
    global: []
unix_socket: $MESH_SOCK
unix_socket_permission: "0700"
logtail:
  enabled: false
EOF
  # The same rule as scripts/server/mesh.sh: devices reach the server only, never one another.
  cat >"$MESH_DIR/policy.hujson" <<'EOF'
// Written by the container's entrypoint (docker/mesh.sh). Devices reach the Taskdesk server only (tag:taskdesk).
{
  "tagOwners": { "tag:taskdesk": [] },
  "acls": [
    { "action": "accept", "src": ["autogroup:member"], "dst": ["tag:taskdesk:*"] }
  ]
}
EOF
}

# The id of a Headscale user, made when missing.
mesh_user_id() {
  local id
  id="$(mesh_hs users list -o json | jq -r --arg u "$1" '.[]? | select(.name == $u) | .id')"
  [ -n "$id" ] || id="$(mesh_hs users create "$1" -o json | jq -r .id)"
  printf '%s\n' "$id"
}

# How many devices the owner has on the network.
mesh_owner_devices() {
  mesh_hs nodes list -o json 2>/dev/null | jq --arg u "$MESH_OWNER" '[.[]? | select((.user.name // "") == $u)] | length'
}

# A one-time join code for one of the owner's devices (30 minutes), with a QR code for the phone app.
mesh_join_code() {
  local host control key code
  host="$(mesh_host)" || { echo "TASKDESK_MESH_HOST is not a host name" >&2; return 1; }
  control="https://$host"
  key="$(mesh_hs preauthkeys create --user "$(mesh_user_id "$MESH_OWNER")" --expiration 30m -o json | jq -r .key)"
  if [ -z "$key" ] || [ "$key" = null ]; then echo "Headscale made no key" >&2; return 1; fi
  code="taskdesk://join?control=$(jq -rn --arg v "$control" '$v|@uri')&target=$(jq -rn --arg v "$MESH_NAME:80" '$v|@uri')&key=$key"
  printf '\nJoin code (one device, valid 30 minutes). Paste it into the desktop app'\''s start page, or scan the QR code\nwith the phone app:\n\n  %s\n\n' "$code"
  node -e 'require("/opt/taskdesk/app/node_modules/qrcode").toString(process.argv[1], { type: "terminal", small: true }).then((s) => process.stdout.write(s + "\n"))' "$code" 2>/dev/null || true
  printf 'A new code any time: docker exec <container> taskdesk-join (or the app: Settings › Taskdesk network)\n\n'
}
