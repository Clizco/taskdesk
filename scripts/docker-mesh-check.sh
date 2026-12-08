#!/usr/bin/env bash
# End to end check of the container image's Taskdesk network (TASKDESK_NETWORK=mesh, docker/mesh.sh) behind a reverse
# proxy, the way Coolify, Dokploy and Easypanel run it:
#
#   scripts/docker-mesh-check.sh [image]        (default taskdesk:pr; CI: .github/workflows/container.yml)
#   PROXY=caddy scripts/docker-mesh-check.sh    (Caddy instead of Traefik: Coolify can use either)
#
#   proxy   Traefik (Coolify, Dokploy, Easypanel) or Caddy ends TLS for mesh.test with a throwaway CA and forwards to
#           Headscale on the container's port 8080; nothing else of the container is reachable.
#   owner   a Tailscale client joins with the join code the container prints in its log and is forced through the
#           relay (DERP) behind the proxy: the web UI answers it as the owner (200).
#   other   a client of another Headscale user reaches the node (the access rule lets every member reach the server)
#           but Taskdesk refuses it (403): only the owner's login comes in (TASKDESK_ALLOWED_LOGINS).
#   join    `docker exec … taskdesk-join` prints a fresh code.
#   restart the container comes back on the same network (Headscale's and the node's state are in the volume), the
#           owner's device gets in again, and no new join code goes into the log (the owner has a device).
#
# Everything it starts carries the name tdmesh-<pid>-* and goes at the end (containers with their volumes, network,
# temp folder), also on failure.
set -euo pipefail
IMAGE="${1:-taskdesk:pr}"
PROXY="${PROXY:-traefik}"
TRAEFIK=traefik:v3.6.25
CADDY=caddy:2.10.2
TAILSCALE=tailscale/tailscale:v1.104.7
N="tdmesh-$$"
TMP="$(mktemp -d)"
HOST=mesh.test
TS_SOCK=/tmp/tailscaled.sock  # where the tailscale/tailscale image's tailscaled listens

log() { printf '[mesh-check] %s\n' "$*"; }
fail() { printf '[mesh-check] FAIL: %s\n' "$*" >&2; for c in taskdesk proxy owner other; do echo "--- $c"; docker logs --tail 40 "$N-$c" 2>&1 || true; done; exit 1; }
cleanup() {
  docker rm -f -v "$N-owner" "$N-other" "$N-proxy" "$N-taskdesk" >/dev/null 2>&1 || true
  docker network rm "$N" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
[ "${KEEP:-0}" = 1 ] || trap cleanup EXIT

# A throwaway CA and a certificate for mesh.test (the containers trust it through SSL_CERT_FILE).
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 2 -subj /CN=mesh-check-ca \
  -keyout "$TMP/ca.key" -out "$TMP/ca.pem" 2>/dev/null
openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj "/CN=$HOST" -keyout "$TMP/key.pem" -out "$TMP/req.pem" 2>/dev/null
printf 'subjectAltName=DNS:%s\n' "$HOST" >"$TMP/ext"
openssl x509 -req -in "$TMP/req.pem" -CA "$TMP/ca.pem" -CAkey "$TMP/ca.key" -CAcreateserial -days 2 -extfile "$TMP/ext" -out "$TMP/cert.pem" 2>/dev/null
cat >"$TMP/dynamic.yml" <<EOF
http:
  routers:
    headscale:
      rule: "Host(\`$HOST\`)"
      entryPoints: [websecure]
      service: headscale
      tls: {}
  services:
    headscale:
      loadBalancer:
        servers:
          - url: "http://$N-taskdesk:8080"
tls:
  certificates:
    - certFile: /certs/cert.pem
      keyFile: /certs/key.pem
EOF
chmod 0644 "$TMP"/*.pem "$TMP/dynamic.yml"
chmod 0755 "$TMP"

docker network create "$N" >/dev/null
log "proxy: $PROXY for https://$HOST"
case "$PROXY" in
  traefik)
    docker run -d --name "$N-proxy" --network "$N" --network-alias "$HOST" -v "$TMP:/certs:ro" "$TRAEFIK" \
      --entrypoints.websecure.address=:443 --providers.file.filename=/certs/dynamic.yml --log.level=ERROR >/dev/null ;;
  caddy)
    printf '%s {\n  tls /certs/cert.pem /certs/key.pem\n  reverse_proxy %s:8080\n}\n' "$HOST" "$N-taskdesk" >"$TMP/Caddyfile"
    chmod 0644 "$TMP/Caddyfile"
    docker run -d --name "$N-proxy" --network "$N" --network-alias "$HOST" -v "$TMP:/certs:ro" "$CADDY" \
      caddy run --config /certs/Caddyfile --adapter caddyfile >/dev/null ;;
  *) echo "PROXY must be traefik or caddy" >&2; exit 2 ;;
esac

log "taskdesk: $IMAGE with TASKDESK_NETWORK=mesh"
docker run -d --name "$N-taskdesk" --network "$N" -v "$TMP/ca.pem:/certs/ca.pem:ro" \
  -e TASKDESK_NETWORK=mesh -e TASKDESK_MESH_HOST="https://$HOST/" -e SSL_CERT_FILE=/certs/ca.pem \
  --cap-drop ALL --security-opt no-new-privileges:true "$IMAGE" >/dev/null
code=""
for _ in $(seq 1 120); do
  code="$(docker logs "$N-taskdesk" 2>&1 | grep -o 'taskdesk://join?[^ ]*' | head -1 || true)"
  [ -n "$code" ] && break
  [ "$(docker inspect -f '{{.State.Running}}' "$N-taskdesk")" = true ] || fail "the container stopped"
  sleep 2
done
[ -n "$code" ] || fail "no join code in the log"
log "join code printed in the log"
key="${code##*key=}"
case "$code" in *"control=https%3A%2F%2F$HOST"*"target=taskdesk.mesh.internal%3A80"*) ;; *) fail "join code has the wrong control or target: $code" ;; esac

# The proxy reaches Headscale only: the web UI is not on the public name.
status="$(docker run --rm --network "$N" -v "$TMP/ca.pem:/ca.pem:ro" --entrypoint curl "$IMAGE" -s -o /dev/null -w '%{http_code}' --cacert /ca.pem -H 'x-taskdesk: 1' "https://$HOST/api/me" || true)"
[ "$status" != 200 ] || fail "the web UI answers on the public name"
td_ip="$(docker inspect -f "{{(index .NetworkSettings.Networks \"$N\").IPAddress}}" "$N-taskdesk")"
if docker run --rm --network "$N" --entrypoint curl "$IMAGE" -s -m 3 -o /dev/null "http://$td_ip:5270/"; then fail "port 5270 answers from outside the container"; fi
log "the public name serves Headscale only; 5270 is closed from outside"
for _ in $(seq 1 30); do docker logs "$N-taskdesk" 2>&1 | grep -q 'answers: devices can join' && break; sleep 2; done
docker logs "$N-taskdesk" 2>&1 | grep -q 'answers: devices can join' || fail "the container did not see https://$HOST answer"
log "the container's own check of https://$HOST passed"

# client <name> <key>: a Tailscale node in its own container that may use the relay only.
client() {
  docker run -d --name "$N-$1" --network "$N" -v "$TMP/ca.pem:/certs/ca.pem:ro" \
    -e TS_AUTHKEY="$2" -e TS_EXTRA_ARGS="--login-server=https://$HOST" -e TS_HOSTNAME="$1" -e TS_USERSPACE=true \
    -e SSL_CERT_FILE=/certs/ca.pem -e TS_DEBUG_ALWAYS_USE_DERP=1 "$TAILSCALE" >/dev/null
}
# get <client>: GET /api/me on the server over the network; prints the HTTP status.
get() {
  # (stdin stays open a moment: `tailscale nc` ends the connection when its input ends)
  { printf 'GET /api/me HTTP/1.0\r\nHost: taskdesk.mesh.internal\r\nx-taskdesk: 1\r\n\r\n'; sleep 5; } \
    | timeout 20 docker exec -i "$N-$1" tailscale --socket="$TS_SOCK" nc taskdesk.mesh.internal 80 2>/dev/null | head -1 | awk '{print $2}'
}
wait_status() {
  local s=""
  for _ in $(seq 1 45); do
    s="$(get "$1" || true)"
    case "$s" in [0-9][0-9][0-9]) break ;; esac
    sleep 2
  done
  printf '%s' "$s"
}

client owner "$key"
s="$(wait_status owner)"
[ "$s" = 200 ] || fail "the owner's device got '${s:-no answer}', want 200"
relay="$(docker exec "$N-owner" tailscale --socket="$TS_SOCK" status --json | jq -r '[.Peer[] | select(.HostName == "taskdesk")][0] | "\(.Relay) \(.CurAddr)"')"
case "$relay" in "taskdesk "*) ;; *) fail "the owner's device is not on the Taskdesk relay: $relay" ;; esac
log "owner: 200 through the relay behind the proxy ($relay)"

other_key="$(docker exec "$N-taskdesk" taskdesk-headscale users create other@taskdesk.invalid -o json >/dev/null 2>&1; docker exec "$N-taskdesk" sh -c 'id=$(taskdesk-headscale users list -o json | jq -r ".[] | select(.name==\"other@taskdesk.invalid\") | .id"); taskdesk-headscale preauthkeys create --user "$id" --expiration 10m -o json' | jq -r .key)"
client other "$other_key"
s="$(wait_status other)"
[ "$s" = 403 ] || fail "another person's device got '${s:-no answer}', want 403"
log "other login: 403"

join_out="$(docker exec "$N-taskdesk" taskdesk-join)"
grep -q "taskdesk://join?" <<<"$join_out" || fail "taskdesk-join printed no code"
log "taskdesk-join prints a code"
[ "$(docker exec "$N-taskdesk" id -u)" = 10001 ] || fail "not running as uid 10001"

since="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
docker restart -t 30 "$N-taskdesk" >/dev/null
for _ in $(seq 1 90); do docker logs --since "$since" "$N-taskdesk" 2>&1 | grep -q 'web UI and phone listener' && break; sleep 2; done
s="$(wait_status owner)"
[ "$s" = 200 ] || fail "after a restart the owner's device got '${s:-no answer}', want 200"
sleep 5
if docker logs --since "$since" "$N-taskdesk" 2>&1 | grep -q 'taskdesk://join?'; then fail "a join code went into the log although the owner has a device"; fi
log "restart: same network, owner 200, no join code in the log"
log "all good"
