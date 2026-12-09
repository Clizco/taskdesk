// Taskdesk's own Google OAuth clients (kit/google-client.json), so no install needs a Google Cloud project of its
// own for Gmail, Calendar and Drive:
//   - `phone`: an iOS client for the public phone app (protected connectors, server/vault.ts). The Android app signs
//     in with the same client's redirect scheme (Google's Android client type has no browser redirect).
//   - `desktop`: a Desktop client for the open Google connector (workspace-mcp, kit/recipes.json `google`).
// Client IDs and an installed app's secret are public by design (they ship inside every copy), so they live in the
// repository. The person's own client always wins, and TASKDESK_GOOGLE_CLIENT=off turns the defaults off.
// They are used only once `live` is true in the file (after Google's verification of the project); until then every
// install keeps its own Google Cloud project, and TASKDESK_GOOGLE_CLIENT=on uses them anyway (tests, the team).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'google-client.json')

let cached
/**
 * The shipped clients, or null when turned off (TASKDESK_GOOGLE_CLIENT=off), not live yet (the file's `live`, unless
 * TASKDESK_GOOGLE_CLIENT=on) or the file is missing.
 */
export function googleClient(env = process.env) {
  const mode = String(env.TASKDESK_GOOGLE_CLIENT ?? '').trim().toLowerCase()
  if (mode === 'off') return null
  if (cached === undefined) {
    try {
      cached = JSON.parse(fs.readFileSync(FILE, 'utf8'))
    } catch {
      cached = null
    }
  }
  if (!cached) return null
  return cached.live === true || mode === 'on' ? cached : null
}

/** The kit's key names of the open Google connector's client (one pair: both come from the same client). */
export const GOOGLE_KEYS = ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET']

/**
 * A built-in value for a key the person has not stored: Taskdesk's Desktop client, only while neither key of the
 * pair is stored (an own client ID never runs with our secret, or the other way round). `stored(name)` reads the
 * person's own store.
 */
export function builtinSecret(name, stored, env = process.env) {
  const i = GOOGLE_KEYS.indexOf(name)
  if (i < 0) return null
  if (GOOGLE_KEYS.some((k) => stored(k) != null)) return null
  const c = googleClient(env)?.desktop
  const v = i === 0 ? c?.id : c?.secret
  return typeof v === 'string' && v ? v : null
}
