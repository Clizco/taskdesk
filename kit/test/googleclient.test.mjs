import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { builtinSecret, googleClient, GOOGLE_KEYS } from '../lib/googleclient.mjs'

const shipped = JSON.parse(fs.readFileSync(new URL('../google-client.json', import.meta.url), 'utf8'))
const none = () => null
const on = { TASKDESK_GOOGLE_CLIENT: 'on' }

test('google-client.json: an iOS client for the phone app and a Desktop client with its secret', () => {
  assert.match(shipped.phone, /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/)
  assert.match(shipped.desktop.id, /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/)
  assert.notEqual(shipped.phone, shipped.desktop.id)
  assert.match(shipped.desktop.secret, /^GOCSPX-/)
})

test("builtinSecret: Taskdesk's Desktop client while the person stored neither key", () => {
  assert.equal(builtinSecret('GOOGLE_OAUTH_CLIENT_ID', none, on), shipped.desktop.id)
  assert.equal(builtinSecret('GOOGLE_OAUTH_CLIENT_SECRET', none, on), shipped.desktop.secret)
  assert.equal(builtinSecret('LINEAR_API_KEY', none, on), null)
})

test('until Google verified the clients (live: false) nobody gets them unless TASKDESK_GOOGLE_CLIENT=on', () => {
  assert.equal(typeof shipped.live, 'boolean')
  if (shipped.live) return
  assert.equal(googleClient({}), null)
  assert.equal(builtinSecret('GOOGLE_OAUTH_CLIENT_ID', none, {}), null)
  assert.equal(builtinSecret('GOOGLE_OAUTH_CLIENT_SECRET', none, {}), null)
  assert.equal(googleClient(on).phone, shipped.phone)
})

test('builtinSecret: never half of each client', () => {
  for (const own of GOOGLE_KEYS) {
    const stored = (n) => (n === own ? 'mine' : null)
    for (const k of GOOGLE_KEYS) assert.equal(builtinSecret(k, stored, on), null, `${own} stored, ${k}`)
  }
})

test('TASKDESK_GOOGLE_CLIENT=off turns the defaults off', () => {
  assert.equal(googleClient({ TASKDESK_GOOGLE_CLIENT: 'off' }), null)
  assert.equal(builtinSecret('GOOGLE_OAUTH_CLIENT_ID', none, { TASKDESK_GOOGLE_CLIENT: 'OFF' }), null)
  assert.equal(googleClient(on).phone, shipped.phone)
})
