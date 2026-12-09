// The outside agent's command line (docs/outside-agents.md): `taskdesk api`, `taskdesk settings`, `taskdesk mcp`,
// `taskdesk agent-key` and `taskdesk config check`. They call the Taskdesk service's API: with an agent key
// (TASKDESK_URL + TASKDESK_AGENT_KEY, or --server and the key store's TASKDESK_AGENT_KEY) as the person's agent, with
// exactly the rights of a task's agent; without a key the service on this computer (127.0.0.1), where the service decides
// who the caller is (the person in their own terminal, an agent inside a task: docs/local-callers.md).
// Plain Node, no dependencies.
import fs from 'node:fs'
import readline from 'node:readline'
import { checkConfig, parseConfig, secretNames } from './config.mjs'

export const DEFAULT_URL = 'http://127.0.0.1:5270'
const KEY_RE = /^tdak_[A-Za-z0-9_-]{12}_[A-Za-z0-9_-]{43}$/

export const AGENT_HELP = `Outside agents (docs/outside-agents.md): Taskdesk's settings and API from Claude Code, Codex or a script
  api <METHOD> <path> [json|-]  one call of Taskdesk's API (as the app's buttons make it; - reads the body from stdin)
  settings [get [id|prefix|words]] [--json]
                             the settings with their values and levels (free, approve, never)
  settings set <id> <json-value> [--why "…"]
                             change one: free applies, approve waits on a card the person answers, never is refused
  mcp                        an MCP server on stdin/stdout with the tools settings_get, settings_set, api_list and api
                             (claude mcp add taskdesk -- taskdesk mcp; Codex: [mcp_servers.taskdesk] command = "taskdesk")
  agent-key new <name> | list | revoke <id>
                             keys for outside agents (only the person makes one: run it in your own terminal)
  config check <file>        check a taskdesk.json before a server install uses it
  Where: TASKDESK_URL (default ${DEFAULT_URL}) or --server <url>; the key: TASKDESK_AGENT_KEY, else the key store's
  TASKDESK_AGENT_KEY (taskdesk secret set TASKDESK_AGENT_KEY); without a key: the service on this computer.`

/** Where to call and with which key. `getSecret` reads the key store (injected for tests). */
export function resolveTarget({ args = [], env = process.env, getSecret = () => null } = {}) {
  const i = args.indexOf('--server')
  const flagUrl = i >= 0 ? args[i + 1] : undefined
  const url = (flagUrl || env.TASKDESK_URL || '').trim()
  let key = (env.TASKDESK_AGENT_KEY || '').trim()
  if (!key && (url || flagUrl)) {
    try {
      key = (getSecret('TASKDESK_AGENT_KEY') || '').trim()
    } catch {
      key = ''
    }
  }
  if (key && !KEY_RE.test(key)) throw new Error('TASKDESK_AGENT_KEY is not an agent key (tdak_…): make one in Settings › Agent access.')
  const base = (url || `http://127.0.0.1:${env.TASKDESK_PORT || 5270}`).replace(/\/+$/, '')
  if (!/^https?:\/\/[^/\s]+$/i.test(base)) throw new Error(`Not a server address: ${base} (e.g. https://taskdesk.example.ts.net or ${DEFAULT_URL})`)
  // A key goes only over https, or plain http to this computer or the Taskdesk network (encrypted end to end itself).
  if (key && /^http:/i.test(base) && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(base) && !env.TASKDESK_ALLOW_HTTP) {
    throw new Error(`Refusing to send the agent key over plain http to ${base}: use https (or TASKDESK_ALLOW_HTTP=1 on a private network).`)
  }
  return { url: base, key: key || null }
}

/** One API call. `{ status, body }` (body parsed as JSON when it is). Never prints the key. */
export async function call(target, method, path, body, fetcher = fetch) {
  if (!path.startsWith('/api/')) throw new Error(`An API path starts with /api/ (got ${path})`)
  const headers = { 'x-taskdesk': '1', accept: 'application/json' }
  if (target.key) headers.authorization = `Bearer ${target.key}`
  if (body !== undefined && method !== 'GET') headers['content-type'] = 'application/json'
  let res
  try {
    res = await fetcher(`${target.url}${path}`, { method, headers, body: body !== undefined && method !== 'GET' ? JSON.stringify(body) : undefined })
  } catch (e) {
    throw new Error(`Taskdesk does not answer at ${target.url} (${e.cause?.code ?? e.message}). Is the service running? TASKDESK_URL sets another address.`)
  }
  const text = await res.text()
  let parsed = text
  try {
    parsed = text ? JSON.parse(text) : null
  } catch {
    /* plain text */
  }
  return { status: res.status, body: parsed }
}

/** `api <METHOD> <path> [json|-]` → { method, path, body }. */
export function parseApiArgs(args, readStdin = () => fs.readFileSync(0, 'utf8')) {
  const pos = positionals(args)
  const [m, p, raw] = pos
  const method = String(m ?? '').toUpperCase()
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method) || !p) throw new Error('taskdesk api <GET|POST|PUT|PATCH|DELETE> </api/…> [json|-]')
  const path = p.startsWith('/') ? p : `/${p}`
  let body
  if (raw !== undefined) {
    const text = raw === '-' ? readStdin() : raw
    try {
      body = JSON.parse(text)
    } catch {
      throw new Error('The body must be JSON (or - to read it from stdin).')
    }
  }
  return { method, path, body }
}

/** A setting's value from the command line: JSON when it reads as JSON, else the plain text. */
export function parseValue(raw) {
  if (raw === undefined) return undefined
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

/** `settings [get [q]] | set <id> <value> [--why w]` → { op, query } | { op, id, value, why }. */
export function parseSettingsArgs(args) {
  const pos = positionals(args)
  const i = args.indexOf('--why')
  const why = i >= 0 ? args[i + 1] : undefined
  if (!pos.length || pos[0] === 'get' || pos[0] === 'list') return { op: 'get', query: (pos[0] === 'get' || pos[0] === 'list' ? pos.slice(1) : pos).join(' ') }
  if (pos[0] === 'set') {
    if (!pos[1] || pos[2] === undefined) throw new Error('taskdesk settings set <id> <json-value> [--why "…"]')
    return { op: 'set', id: pos[1], value: parseValue(pos[2]), ...(why ? { why } : {}) }
  }
  return { op: 'get', query: pos.join(' ') }
}

const VALUE_FLAGS = new Set(['--server', '--why'])
function positionals(args) {
  return args.filter((a, i) => !(a.startsWith('--') && a.length > 2) && !VALUE_FLAGS.has(args[i - 1]))
}

const show = (v) => (typeof v === 'string' ? v : JSON.stringify(v))

/** The rows of `settings get` as text: id = value  [level] title. */
export function settingsText(rows) {
  return rows
    .map((r) => `${r.id} = ${'value' in r ? show(r.value) : '(none)'}  [${r.level}${r.scope === 'admin' ? ', admin' : ''}]  ${r.title}${r.where ? `  (${r.where})` : ''}`)
    .join('\n')
}

function out(io, status, body) {
  io.log(typeof body === 'string' ? body : JSON.stringify(body, null, 2))
  return status >= 400 ? 1 : 0
}

/**
 * Runs one of the commands. `io`: { log, error, stdin, stdout, getSecret, fetcher, env } (tests inject them).
 * Returns the exit code.
 */
export async function agentCommand(cmd, args, io = {}) {
  const env = io.env ?? process.env
  const log = io.log ?? ((s) => console.log(s))
  const error = io.error ?? ((s) => console.error(s))
  const fetcher = io.fetcher ?? fetch
  const target = () => resolveTarget({ args, env, getSecret: io.getSecret })
  const json = args.includes('--json')
  switch (cmd) {
    case 'api': {
      const { method, path, body } = parseApiArgs(args, io.readStdin)
      const r = await call(target(), method, path, body, fetcher)
      return out({ log }, r.status, r.status >= 400 ? { status: r.status, ...(r.body && typeof r.body === 'object' ? r.body : { body: r.body }) } : r.body)
    }
    case 'settings': {
      const a = parseSettingsArgs(args)
      if (a.op === 'get') {
        const r = await call(target(), 'GET', `/api/settings/all${a.query ? `?q=${encodeURIComponent(a.query)}` : ''}`, undefined, fetcher)
        if (r.status >= 400) return out({ log }, r.status, r.body)
        const rows = r.body?.settings ?? []
        log(json ? JSON.stringify(rows, null, 2) : settingsText(rows) || 'No setting matches.')
        return 0
      }
      const r = await call(target(), 'POST', '/api/settings/set', { id: a.id, value: a.value, ...(a.why ? { why: a.why } : {}) }, fetcher)
      if (json) return out({ log }, r.status, r.body)
      if (r.status === 200) log(`applied: ${a.id} = ${show(r.body?.now ?? a.value)}`)
      else if (r.status === 202) log(`waiting: ${r.body?.message ?? 'the person got a card to approve it'}`)
      else log(`${r.status === 403 ? 'refused' : 'failed'}: ${r.body?.error ?? show(r.body)}${r.body?.where ? ` (${r.body.where})` : ''}`)
      return r.status < 300 ? 0 : 1
    }
    case 'mcp':
      return mcpBridge(target(), { stdin: io.stdin ?? process.stdin, stdout: io.stdout ?? process.stdout, fetcher, error })
    case 'agent-key': {
      const [sub, ...more] = positionals(args)
      if (sub === 'list' || !sub) {
        const r = await call(target(), 'GET', '/api/agent-keys', undefined, fetcher)
        if (r.status >= 400 || json) return out({ log }, r.status, r.body)
        const keys = r.body?.keys ?? []
        log(keys.length ? keys.map((k) => `${k.id}  ${k.name}  made ${new Date(k.createdAt).toISOString().slice(0, 16)}  ${k.lastUsedAt ? `last used ${new Date(k.lastUsedAt).toISOString().slice(0, 16)}` : 'not used yet'}`).join('\n') : 'No agent keys yet: taskdesk agent-key new <name>')
        return 0
      }
      if (sub === 'new') {
        const name = more.join(' ').trim()
        if (!name) throw new Error('taskdesk agent-key new <name>   (e.g. "Laptop Claude Code")')
        const r = await call(target(), 'POST', '/api/agent-keys', { name }, fetcher)
        if (r.status >= 400) return out({ log }, r.status, r.body)
        if (json) return out({ log }, r.status, r.body)
        log(r.body.key)
        error(`Agent key "${r.body.name}" (id ${r.body.id}). Shown only this once: keep it in your agent's environment as TASKDESK_AGENT_KEY, or: taskdesk secret set TASKDESK_AGENT_KEY`)
        return 0
      }
      if (sub === 'revoke') {
        if (!more[0]) throw new Error('taskdesk agent-key revoke <id>   (ids: taskdesk agent-key list)')
        const r = await call(target(), 'POST', `/api/agent-keys/${encodeURIComponent(more[0])}/revoke`, {}, fetcher)
        return out({ log }, r.status, r.status < 400 ? `Revoked ${more[0]}.` : r.body)
      }
      throw new Error('taskdesk agent-key new <name> | list | revoke <id>')
    }
    case 'config': {
      const [sub, file] = positionals(args)
      if (sub !== 'check' || !file) throw new Error('taskdesk config check <taskdesk.json>')
      const p = parseConfig(fs.readFileSync(file, 'utf8'))
      const res = p.error ? { ok: false, errors: [p.error], warnings: [] } : checkConfig(p.config)
      if (json) log(JSON.stringify({ ...res, secrets: p.config ? secretNames(p.config) : [] }, null, 2))
      else {
        for (const e of res.errors) log(`✗ ${e}`)
        for (const w of res.warnings) log(`! ${w}`)
        if (res.ok) {
          const names = secretNames(p.config)
          log(`✓ ${file} is fine.${names.length ? ` The installer needs ${names.map((n) => `TASKDESK_SECRET_${n}`).join(', ')} in its environment (never in the file).` : ''} Whether each setting exists here is checked when it applies (config-applied.json).`)
        }
      }
      return res.ok ? 0 : 1
    }
    default:
      throw new Error(`Unknown command ${cmd}`)
  }
}

/**
 * `taskdesk mcp`: an MCP server on stdin/stdout (newline-delimited JSON-RPC) that hands every message to the service's
 * POST /api/agent/mcp, so the tools, their descriptions and their rules are exactly a task's (server/tools.ts). Answers
 * keep their order. Resolves when stdin ends.
 */
export function mcpBridge(target, { stdin, stdout, fetcher = fetch, error = () => {} }) {
  const write = (m) => stdout.write(`${JSON.stringify(m)}\n`)
  let chain = Promise.resolve()
  const rl = readline.createInterface({ input: stdin, crlfDelay: Infinity })
  rl.on('line', (line) => {
    if (!line.trim()) return
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
      return
    }
    chain = chain.then(async () => {
      const ids = (Array.isArray(msg) ? msg : [msg]).filter((m) => m && m.id !== undefined && m.id !== null).map((m) => m.id)
      try {
        const r = await call(target, 'POST', '/api/agent/mcp', msg, fetcher)
        if (r.status === 202 || r.body === null || r.body === '') return
        if (r.status >= 400) {
          const message = `Taskdesk: ${r.body?.error ?? `HTTP ${r.status}`}`
          for (const id of ids) write({ jsonrpc: '2.0', id, error: { code: -32000, message } })
          return
        }
        write(r.body)
      } catch (e) {
        error(`taskdesk mcp: ${e.message}`)
        for (const id of ids) write({ jsonrpc: '2.0', id, error: { code: -32000, message: e.message } })
      }
    })
  })
  return new Promise((resolve) => rl.on('close', () => void chain.then(() => resolve(0))))
}
