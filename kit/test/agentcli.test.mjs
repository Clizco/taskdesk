// The outside agent's command line (lib/agentcli.mjs): argument parsing, where it calls and with which key, the
// taskdesk.json check, and the MCP bridge against a stand-in service.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { agentCommand, mcpBridge, parseApiArgs, parseSettingsArgs, parseValue, resolveTarget, settingsText } from '../lib/agentcli.mjs'

const KEY = `tdak_${'A'.repeat(12)}_${'b'.repeat(43)}`

test('api arguments: method, path, a JSON body or - for stdin', () => {
  assert.deepEqual(parseApiArgs(['get', '/api/settings']), { method: 'GET', path: '/api/settings', body: undefined })
  assert.deepEqual(parseApiArgs(['POST', 'api/settings/set', '{"id":"a","value":1}']), { method: 'POST', path: '/api/settings/set', body: { id: 'a', value: 1 } })
  assert.deepEqual(parseApiArgs(['POST', '/api/x', '-'], () => '{"a":true}').body, { a: true })
  assert.deepEqual(parseApiArgs(['GET', '/api/x', '--server', 'https://h.example.com']).path, '/api/x')
  assert.throws(() => parseApiArgs(['FETCH', '/api/x']), /taskdesk api/)
  assert.throws(() => parseApiArgs(['POST', '/api/x', '{nope']), /JSON/)
})

test('settings arguments: get with a query, set with a JSON value or plain text and --why', () => {
  assert.deepEqual(parseSettingsArgs([]), { op: 'get', query: '' })
  assert.deepEqual(parseSettingsArgs(['get', 'keep', 'awake']), { op: 'get', query: 'keep awake' })
  assert.deepEqual(parseSettingsArgs(['models.routeMode']), { op: 'get', query: 'models.routeMode' })
  assert.deepEqual(parseSettingsArgs(['set', 'tasks.sameTask', 'true']), { op: 'set', id: 'tasks.sameTask', value: true })
  assert.deepEqual(parseSettingsArgs(['set', 'app.language', 'de', '--why', 'German team']), { op: 'set', id: 'app.language', value: 'de', why: 'German team' })
  assert.deepEqual(parseSettingsArgs(['set', 'whatsapp.allow', '["+15550100"]']).value, ['+15550100'])
  assert.throws(() => parseSettingsArgs(['set', 'x']), /settings set/)
  assert.equal(parseValue('12'), 12)
  assert.equal(parseValue('hello world'), 'hello world')
  assert.match(settingsText([{ id: 'a.b', value: true, level: 'free', scope: 'person', title: 'A' }]), /^a\.b = true {2}\[free\] {2}A$/)
})

test('where to call: TASKDESK_URL and the key, --server with the key store, the local service without a key', () => {
  assert.deepEqual(resolveTarget({ env: {} }), { url: 'http://127.0.0.1:5270', key: null })
  assert.deepEqual(resolveTarget({ env: { TASKDESK_PORT: '5271' } }).url, 'http://127.0.0.1:5271')
  assert.deepEqual(resolveTarget({ env: { TASKDESK_URL: 'https://td.example.com/', TASKDESK_AGENT_KEY: KEY } }), { url: 'https://td.example.com', key: KEY })
  assert.equal(resolveTarget({ args: ['--server', 'https://td.example.com'], env: {}, getSecret: (n) => (n === 'TASKDESK_AGENT_KEY' ? KEY : null) }).key, KEY)
  // The key store is read only when a server is named: a bare local call stays the local service's caller.
  assert.equal(resolveTarget({ env: {}, getSecret: () => KEY }).key, null)
  assert.throws(() => resolveTarget({ env: { TASKDESK_AGENT_KEY: 'nope' } }), /not an agent key/)
  assert.throws(() => resolveTarget({ env: { TASKDESK_URL: 'http://192.0.2.4:5270', TASKDESK_AGENT_KEY: KEY } }), /plain http/)
  assert.equal(resolveTarget({ env: { TASKDESK_URL: 'http://192.0.2.4:5270', TASKDESK_AGENT_KEY: KEY, TASKDESK_ALLOW_HTTP: '1' } }).key, KEY)
  assert.throws(() => resolveTarget({ env: { TASKDESK_URL: 'ftp://x' } }), /server address/)
})

test('config check: fine, a key in the file, the secrets the installer needs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-cfg-'))
  const good = path.join(dir, 'good.json')
  fs.writeFileSync(good, JSON.stringify({ settings: { 'tasks.sameTask': true }, secrets: { 'providers.openrouter.key': 'OPENROUTER_KEY' } }))
  const lines = []
  assert.equal(await agentCommand('config', ['check', good], { log: (s) => lines.push(s) }), 0)
  assert.match(lines.join('\n'), /TASKDESK_SECRET_OPENROUTER_KEY/)
  const bad = path.join(dir, 'bad.json')
  // A made-up key, built at run time so no scanner takes it for a real one.
  fs.writeFileSync(bad, JSON.stringify({ settings: { 'providers.openrouter.key': ['sk', 'or', 'v1', 'abcdef'].join('-') } }))
  const out = []
  assert.equal(await agentCommand('config', ['check', bad, '--json'], { log: (s) => out.push(s) }), 1)
  assert.equal(JSON.parse(out[0]).ok, false)
})

/** A stand-in service: records each request, answers with `answer(path, body)`. */
async function fakeService(answer) {
  const seen = []
  const s = http.createServer((req, res) => {
    let b = ''
    req.on('data', (d) => (b += d))
    req.on('end', () => {
      const body = b ? JSON.parse(b) : undefined
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, x: req.headers['x-taskdesk'], body })
      const [status, out] = answer(req.url, body)
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(out === undefined ? '' : JSON.stringify(out))
    })
  })
  await new Promise((r) => s.listen(0, '127.0.0.1', r))
  return { url: `http://127.0.0.1:${s.address().port}`, seen, close: () => s.close() }
}

test('settings and api call the service with the key; a 202 says it waits for the person', async () => {
  const svc = await fakeService((url) => (url.startsWith('/api/settings/set') ? [202, { waiting: true, message: 'Not changed yet: Alex got a card.' }] : [200, { settings: [{ id: 'tasks.sameTask', value: false, level: 'free', scope: 'person', title: 'Follow-ups' }] }]))
  try {
    const env = { TASKDESK_URL: svc.url, TASKDESK_AGENT_KEY: KEY }
    const lines = []
    assert.equal(await agentCommand('settings', ['get', 'tasks.sameTask'], { env, log: (s) => lines.push(s) }), 0)
    assert.match(lines[0], /tasks\.sameTask = false/)
    assert.equal(await agentCommand('settings', ['set', 'bugReports.offers', 'false', '--why', 'noise'], { env, log: (s) => lines.push(s) }), 0)
    assert.match(lines[1], /^waiting: Not changed yet/)
    assert.equal(svc.seen[0].auth, `Bearer ${KEY}`)
    assert.equal(svc.seen[0].url, '/api/settings/all?q=tasks.sameTask')
    assert.deepEqual(svc.seen[1].body, { id: 'bugReports.offers', value: false, why: 'noise' })
    assert.equal(await agentCommand('api', ['GET', '/api/agent/whoami'], { env, log: (s) => lines.push(s) }), 0)
    assert.ok(!lines.join('\n').includes(KEY), 'the key is never printed')
  } finally {
    svc.close()
  }
})

test('mcp: every line goes to /api/agent/mcp in order, notifications get no answer, a refusal becomes a JSON-RPC error', async () => {
  let n = 0
  const svc = await fakeService((url, body) => {
    if (url !== '/api/agent/mcp') return [404, { error: 'Not found' }]
    if (body.id === undefined) return [202, undefined]
    if (body.method === 'tools/call') return [401, { error: 'This agent key does not work' }]
    n++
    return [200, { jsonrpc: '2.0', id: body.id, result: { n } }]
  })
  try {
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    let text = ''
    stdout.on('data', (d) => (text += d))
    const done = mcpBridge({ url: svc.url, key: KEY }, { stdin, stdout })
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n`)
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`)
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'api' } })}\n`)
    stdin.write('not json\n')
    stdin.end()
    assert.equal(await done, 0)
    const msgs = text.trim().split('\n').map((l) => JSON.parse(l))
    const byId = Object.fromEntries(msgs.filter((m) => m.id !== null).map((m) => [m.id, m]))
    assert.deepEqual([byId[1].result.n, byId[2].result.n], [1, 2])
    assert.match(byId[3].error.message, /does not work/)
    assert.ok(msgs.some((m) => m.id === null && m.error.code === -32700))
    assert.equal(msgs.length, 4, 'nothing for the notification')
    assert.ok(svc.seen.every((r) => r.auth === `Bearer ${KEY}`))
  } finally {
    svc.close()
  }
})
