#!/usr/bin/env bash
# taskdesk.json at install (docs/outside-agents.md, "Set up a server with taskdesk.json"). Run as root by bootstrap.sh
# and install-server.sh; safe to run again.
#
#   config.sh stage <file | base64 | JSON>   check it and keep it root-only as /etc/taskdesk/taskdesk.json (0600); the
#                                            values of the keys its `secrets` section names (TASKDESK_SECRET_<NAME> in
#                                            the environment) go into /etc/taskdesk/taskdesk-secrets.env (0600), never
#                                            printed
#   config.sh deploy <data dir> <user>       hand both to the service: <data>/taskdesk.json and
#                                            <data>/taskdesk-secrets.env (owned by <user>, 0600); the service applies
#                                            the file as the person (server/configapply.ts) and deletes the secrets file
#                                            once every key is stored
#   config.sh report <data dir> [seconds]    waits for <data>/config-applied.json, prints what applied and what was
#                                            refused, and prints an agent key the file asked for once (then deletes it)
set -euo pipefail

ETC="${TASKDESK_ETC:-/etc/taskdesk}"
CFG=$ETC/taskdesk.json
SECRETS=$ETC/taskdesk-secrets.env

ok() { printf '  \033[32m✓\033[0m %s\n' "$1"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$1"; }
die() { printf '  \033[31m✗\033[0m %s\n' "$1" >&2; exit 1; }

stage() {
  local src="${1:-}" tmp
  [ -n "$src" ] || die "config.sh stage: a file, base64 or JSON"
  command -v jq >/dev/null || die "jq is missing"
  tmp="$(mktemp)"
  trap 'rm -f "$tmp" "$tmp.env"' RETURN
  chmod 600 "$tmp"
  if [ -f "$src" ]; then cat "$src" >"$tmp"
  elif [ "${src:0:1}" = "{" ]; then printf '%s' "$src" >"$tmp"
  elif ! printf '%s' "$src" | base64 -d >"$tmp" 2>/dev/null; then die "TASKDESK_CONFIG is not a file, JSON or base64"
  fi
  jq -e 'type == "object"' "$tmp" >/dev/null 2>&1 || die "taskdesk.json is not a JSON object"
  # The full check (keys in values, unknown fields) when the kit is here; the service checks again either way.
  local kit
  kit="$(cd "$(dirname "$0")/../.." && pwd)/kit/bin/taskdesk"
  if [ -f "$kit" ] && command -v node >/dev/null; then
    node "$kit" config check "$tmp" | sed 's/^/  /'
    [ "${PIPESTATUS[0]}" = 0 ] || die "taskdesk.json: fix the errors above"
  fi
  install -d -m 0700 "$ETC"
  install -m 0600 -o root -g root "$tmp" "$CFG"
  ok "taskdesk.json kept root-only in $CFG"
  # The keys it names: from the environment into a root-only file, never into the log.
  : >"$tmp.env"
  chmod 600 "$tmp.env"
  local name var n=0 missing=()
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    var="TASKDESK_SECRET_$name"
    if [ -n "${!var:-}" ]; then
      printf '%s=%s\n' "$var" "${!var}" >>"$tmp.env"
      n=$((n + 1))
    else
      missing+=("$var")
    fi
  done < <(jq -r '.secrets // {} | to_entries[] | .value | select(type == "string")' "$tmp" | sort -u)
  if [ "$n" -gt 0 ]; then
    install -m 0600 -o root -g root "$tmp.env" "$SECRETS"
    ok "$n key(s) for taskdesk.json kept root-only until the service stored them"
  fi
  [ "${#missing[@]}" = 0 ] || warn "not in the environment: ${missing[*]} (the service looks for them in its key store)"
}

deploy() {
  local data="${1:?data dir}" user="${2:?user}"
  [ -f "$CFG" ] || return 0
  if ! cmp -s "$CFG" "$data/taskdesk.json" 2>/dev/null; then
    install -m 0600 -o "$user" -g "$user" "$CFG" "$data/taskdesk.json"
    ok "taskdesk.json handed to the service (it applies it as the person within a minute)"
  fi
  if [ -s "$SECRETS" ]; then
    install -m 0600 -o "$user" -g "$user" "$SECRETS" "$data/taskdesk-secrets.env"
    rm -f "$SECRETS"
    ok "its keys handed to the service (stored in its key store, then the file is deleted)"
  fi
}

report() {
  local data="${1:?data dir}" wait="${2:-60}"
  local res="$data/config-applied.json" key="$data/config-agent-key"
  [ -f "$data/taskdesk.json" ] || return 0
  for _ in $(seq 1 "$wait"); do
    [ -f "$res" ] && [ "$res" -nt "$data/taskdesk.json" ] && ! jq -e '.waiting' "$res" >/dev/null 2>&1 && break
    sleep 1
  done
  if [ ! -f "$res" ]; then
    warn "taskdesk.json not applied yet (journalctl -u taskdesk | grep config)"
    return 0
  fi
  local waiting
  waiting="$(jq -r '.waiting // empty' "$res")"
  if [ -n "$waiting" ]; then
    warn "taskdesk.json waits for $waiting"
    return 0
  fi
  jq -r '"  taskdesk.json: \(.applied | length) applied, \(.unchanged | length) unchanged, \(.refused | length) refused" ,
    (.errors[]? | "  ✗ \(.)"), (.refused[]? | "  ! \(.id): \(.why)")' "$res"
  [ -s "$key" ] || return 0
  # Only to a terminal, never into a log (bootstrap.sh logs its output, cloud-init has none): else root-only on disk.
  if [ -z "${TASKDESK_CONFIG_NO_TTY:-}" ] && { : >/dev/tty; } 2>/dev/null; then
    {
      echo
      echo "  The agent key taskdesk.json asked for (shown once, now; keep it like a password):"
      echo
      printf '    %s\n' "$(cat "$key")"
      echo
      echo "  On the computer the outside agent runs on: TASKDESK_URL=<this server's address> TASKDESK_AGENT_KEY=<the key>"
      echo "  (docs/outside-agents.md). Revoke it any time in Settings › Agent access."
    } >/dev/tty
    rm -f "$key"
    ok "agent key shown above (not in any log)"
  else
    install -d -m 0700 "$ETC"
    install -m 0600 -o root -g root "$key" "$ETC/agent-key"
    rm -f "$key"
    ok "agent key kept root-only: sudo cat $ETC/agent-key (then delete it: sudo rm $ETC/agent-key)"
  fi
}

case "${1:-}" in
  stage) shift; stage "$@" ;;
  deploy) shift; deploy "$@" ;;
  report) shift; report "$@" ;;
  *) echo "usage: config.sh stage <file|base64|JSON> | deploy <data> <user> | report <data> [seconds]" >&2; exit 2 ;;
esac
