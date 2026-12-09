// taskdesk.json (docs/outside-agents.md): the settings an outside agent writes for a new server before or during the
// install. The service applies it as the person at its first start and again when the file changes
// (server/configapply.ts); `taskdesk config check <file>` checks it first. This file is the one check both use: pure,
// no dependencies (the server imports it, kit/lib/config.d.mts has its types).
//
// {
//   "settings": { "<setting id>": <value>, … },     ids and values as settings_get lists them (docs/settings-api.md)
//   "secrets":  { "<setting id>": "<KEY_NAME>", … }, a secret setting's value comes from the server, never from this
//                                                    file: TASKDESK_SECRET_<KEY_NAME> given to the installer, or the
//                                                    key store (`taskdesk secret set <KEY_NAME>`)
//   "person":   "<person id>",                       whose settings (several people: default the first admin)
//   "agentKey": { "name": "<name>" }                 make one agent key for that person at install (printed once)
// }

export const CONFIG_MAX_BYTES = 256 * 1024
const TOP = new Set(['$schema', 'version', 'settings', 'secrets', 'person', 'agentKey'])
const ID = /^[A-Za-z][A-Za-z0-9_.:@+/-]{0,199}$/
export const KEY_NAME = /^[A-Z][A-Z0-9_]{0,99}$/
const PERSON = /^[a-z0-9][a-z0-9_-]{0,39}$/i

/** A string that looks like a key or token (they go under "secrets", never into the file). */
export function looksSecret(v) {
  if (typeof v !== 'string') return false
  const s = v.trim()
  if (/^(sk-|sk_|tdak_|tdc1_|ghp_|gho_|ghs_|github_pat_|xox[abposr]-|xapp-|AIza|pk_live_|rk_live_|glpat-|op_|ops_)/.test(s)) return true
  return /^[A-Za-z0-9_-]{32,}$/.test(s) || /^[A-Za-z0-9+/]{40,}={0,2}$/.test(s)
}

/** Every string inside a value (for looksSecret). */
function strings(v, out = [], depth = 0) {
  if (depth > 6) return out
  if (typeof v === 'string') out.push(v)
  else if (Array.isArray(v)) for (const x of v) strings(x, out, depth + 1)
  else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out, depth + 1)
  return out
}

/** Reads the file's text as JSON. `{ config }` or `{ error }`. */
export function parseConfig(text) {
  if (typeof text !== 'string') return { error: 'taskdesk.json: no text' }
  if (Buffer.byteLength(text) > CONFIG_MAX_BYTES) return { error: `taskdesk.json is larger than ${CONFIG_MAX_BYTES / 1024} KB` }
  try {
    return { config: JSON.parse(text) }
  } catch (e) {
    return { error: `taskdesk.json is not JSON: ${e.message}` }
  }
}

/**
 * Checks a parsed taskdesk.json. `errors`: it is refused as a whole. `warnings`: it applies, but look at these. Whether
 * each id exists and its value fits is checked by the server at apply (config-applied.json says it per setting), since
 * the settings differ between a server and a computer.
 */
export function checkConfig(config) {
  const errors = []
  const warnings = []
  if (!config || typeof config !== 'object' || Array.isArray(config)) return { ok: false, errors: ['taskdesk.json must be one JSON object'], warnings }
  for (const k of Object.keys(config)) if (!TOP.has(k)) errors.push(`unknown field "${k}" (fields: settings, secrets, person, agentKey)`)
  const settings = config.settings ?? {}
  const secrets = config.secrets ?? {}
  if (typeof settings !== 'object' || Array.isArray(settings) || settings === null) errors.push('"settings" must be an object of setting id → value')
  if (typeof secrets !== 'object' || Array.isArray(secrets) || secrets === null) errors.push('"secrets" must be an object of setting id → key name')
  if (!errors.length) {
    for (const [id, v] of Object.entries(settings)) {
      if (!ID.test(id)) errors.push(`settings: "${id}" is not a setting id (e.g. "tasks.sameTask"; settings_get lists them)`)
      if (v === undefined) errors.push(`settings.${id}: no value`)
      if (strings(v).some(looksSecret)) errors.push(`settings.${id}: looks like a key or token. Secret values never go into this file: name the key under "secrets" and give it to the installer as TASKDESK_SECRET_<NAME>`)
      if (id in secrets) errors.push(`"${id}" is both in settings and in secrets`)
    }
    for (const [id, name] of Object.entries(secrets)) {
      if (!ID.test(id)) errors.push(`secrets: "${id}" is not a setting id`)
      if (typeof name !== 'string' || !KEY_NAME.test(name)) errors.push(`secrets.${id}: "${String(name)}" is not a key name (A-Z, 0-9 and _, e.g. OPENROUTER_KEY)`)
    }
  }
  if (config.person !== undefined && (typeof config.person !== 'string' || !PERSON.test(config.person))) errors.push('"person" must be a person id (e.g. "admin")')
  if (config.agentKey !== undefined) {
    const n = config.agentKey?.name
    if (!config.agentKey || typeof config.agentKey !== 'object' || typeof n !== 'string' || !n.trim() || n.trim().length > 60) errors.push('"agentKey" must be { "name": "<1 to 60 characters>" }')
  }
  if (!Object.keys(settings ?? {}).length && !Object.keys(secrets ?? {}).length && !config.agentKey) warnings.push('nothing to apply: no settings, secrets or agentKey')
  return { ok: errors.length === 0, errors, warnings }
}

/** The key names a config's secrets section needs, for the installer (TASKDESK_SECRET_<NAME>). */
export function secretNames(config) {
  const s = config?.secrets
  if (!s || typeof s !== 'object') return []
  return [...new Set(Object.values(s).filter((n) => typeof n === 'string' && KEY_NAME.test(n)))]
}
