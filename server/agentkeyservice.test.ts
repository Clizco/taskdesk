// Agent keys against a real service (server/index.ts in a child process, its own data, no service sockets): the kit's
// `taskdesk settings`, `taskdesk api` and `taskdesk mcp` with a key act as the person's agent; a wrong key is 401 and
// never falls back to the caller; on a shared server the key maps to its person on any listener, and taskdesk.json
// applies as the first admin once the person exists.
import { test, after, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KIT = path.join(ROOT, 'kit', 'bin', 'taskdesk');
const sockDir = fs.mkdtempSync(path.join('/tmp', 'td-ak-'));
const children: ChildProcess[] = [];
after(() => children.forEach((c) => c.kill('SIGKILL')));

async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const port = (s.address() as net.AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

const person = (id: string, admin: boolean) => ({ id, name: id[0].toUpperCase() + id.slice(1), logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin, git: { name: id, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' });

async function startService(name: string, opts: { multiplayer?: boolean; config?: unknown; dir?: string } = {}) {
  const fresh = !opts.dir;
  const dir = opts.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), `td-ak-${name}-`));
  const home = path.join(dir, 'home');
  const peopleHome = path.join(dir, 'people');
  const td = path.join(dir, 'data');
  if (fresh) {
    for (const p of ['ann', 'bob']) fs.mkdirSync(path.join(peopleHome, `td-${p}`, 'Source'), { recursive: true });
    fs.mkdirSync(home);
    fs.mkdirSync(td);
    fs.writeFileSync(path.join(td, 'tasks.json'), '[]');
    if (opts.multiplayer) fs.writeFileSync(path.join(td, 'people.json'), JSON.stringify({ people: [person('bob', false)] }));
    if (opts.config) fs.writeFileSync(path.join(td, 'taskdesk.json'), JSON.stringify(opts.config));
    fs.writeFileSync(path.join(td, 'settings.json'), JSON.stringify({ name: 'Alex', keepAwake: false, onboardedAt: 1 }));
    fs.writeFileSync(path.join(dir, 'sudo'), '#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n', { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'taskdesk-as'), '#!/bin/bash\nexit 0\n', { mode: 0o755 });
  }
  const port = await freePort();
  const admin = path.join(sockDir, `${name}-${port}-admin.sock`);
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '', HOME: home, TASKDESK_DATA: td, TASKDESK_PORT: String(port), TASKDESK_ADMIN_SOCKET: admin,
    TASKDESK_MOBILE: '0', TASKDESK_CLAUDE: '/usr/bin/false', TASKDESK_PEOPLE_HOME: peopleHome, TASKDESK_RETRO: 'off', TASKDESK_KIT_SECRETS: 'file',
    TASKDESK_RUNAS_SUDO: path.join(dir, 'sudo'), TASKDESK_RUNAS_WRAPPER: path.join(dir, 'taskdesk-as'),
  };
  // Never the service's own sockets (CLAUDE.md): only this test's admin socket.
  const child = spawn(process.execPath, ['server/index.ts'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let log = '';
  child.stdout?.on('data', (d) => (log += d));
  child.stderr?.on('data', (d) => (log += d));
  for (let i = 0; i < 200 && !(fs.existsSync(admin) && log.includes(`127.0.0.1:${port}`)); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(log.includes(`127.0.0.1:${port}`), `service did not start:\n${log}`);
  const stop = () => new Promise<void>((r) => (child.exitCode !== null ? r() : (child.once('exit', () => r()), child.kill('SIGTERM'))));
  return { port, admin, td, dir, url: `http://127.0.0.1:${port}`, log: () => log, people: path.join(td, 'people.json'), stop };
}

function req(target: { port: number } | { socketPath: string }, method: string, p: string, headers: Record<string, string>, body?: unknown): Promise<{ status: number; json: () => any }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const r = http.request({ ...('port' in target ? { host: '127.0.0.1', port: target.port } : { socketPath: target.socketPath }), method, path: p, headers: { host: '127.0.0.1', ...headers, ...(payload ? { 'content-type': 'application/json' } : {}) } }, (res) => {
      let b = '';
      res.on('data', (d) => (b += d));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, json: () => JSON.parse(b) }));
    });
    r.on('error', reject);
    r.end(payload);
  });
}

const kit = (args: string[], env: Record<string, string>, input?: string) =>
  spawnSync(process.execPath, [KIT, ...args], { env: { PATH: process.env.PATH ?? '', HOME: os.tmpdir(), TASKDESK_KIT_SECRETS: 'file', TASKDESK_KIT_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'td-ak-kit-')), ...env }, input, encoding: 'utf8', timeout: 30_000 });

describe('one computer', () => {
  let svc: Awaited<ReturnType<typeof startService>>;
  let key = '';
  before(async () => {
    svc = await startService('single');
    // The person makes the key (the admin socket is the person's own on one computer).
    const r = await req({ socketPath: svc.admin }, 'POST', '/api/agent-keys', { 'x-taskdesk': '1' }, { name: 'Laptop Claude Code' });
    assert.equal(r.status, 200);
    key = r.json().key;
  });

  test('the CLI with the key: settings get and set, api, as the agent of the key\'s task', () => {
    const env = { TASKDESK_URL: svc.url, TASKDESK_AGENT_KEY: key };
    const set = kit(['settings', 'set', 'tasks.sameTask', 'true'], env);
    assert.equal(set.status, 0, set.stdout + set.stderr);
    assert.match(set.stdout, /^applied: tasks\.sameTask/);
    const get = kit(['settings', 'get', 'tasks.sameTask'], env);
    assert.match(get.stdout, /tasks\.sameTask = true {2}\[free\]/);
    const wait = kit(['settings', 'set', 'bugReports.offers', 'false', '--why', 'Set up from the laptop'], env);
    assert.equal(wait.status, 0, wait.stdout + wait.stderr);
    assert.match(wait.stdout, /^waiting: /);
    const who = kit(['api', 'GET', '/api/agent/whoami'], env);
    const me = JSON.parse(who.stdout);
    assert.equal(me.agent, true);
    assert.equal(me.key.name, 'Laptop Claude Code');
    // Making a key with a key: refused (never).
    const mint = kit(['agent-key', 'new', 'Another'], env);
    assert.equal(mint.status, 1);
    assert.match(mint.stdout, /never/);
    assert.ok(!(set.stdout + get.stdout + who.stdout + mint.stdout + mint.stderr).includes(key));
  });

  test('a wrong key is 401 and never falls back to the caller (the person on this computer)', async () => {
    const wrong = `${key.slice(0, -4)}AAAA`;
    const r = await req({ port: svc.port }, 'POST', '/api/agent-keys', { authorization: `Bearer ${wrong}`, 'x-taskdesk': '1' }, { name: 'x' });
    assert.equal(r.status, 401);
    assert.ok(!svc.log().includes(key.slice(-20)), 'the key is never logged');
  });

  test('taskdesk mcp against the service: initialize, the four tools, a call', async () => {
    const env = { TASKDESK_URL: svc.url, TASKDESK_AGENT_KEY: key };
    const lines = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'settings_get', arguments: { query: 'tasks.sameTask' } } },
    ].map((m) => JSON.stringify(m)).join('\n');
    const r = kit(['mcp'], env, `${lines}\n`);
    assert.equal(r.status, 0, r.stderr);
    const out = r.stdout.trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(out.length, 3);
    assert.equal(out[0].result.serverInfo.name, 'taskdesk');
    assert.deepEqual(out[1].result.tools.map((t: { name: string }) => t.name).sort(), ['api', 'api_list', 'settings_get', 'settings_set']);
    assert.equal(JSON.parse(out[2].result.content[0].text)[0].value, true);
  });
});

describe('a shared server', () => {
  let svc: Awaited<ReturnType<typeof startService>>;
  before(async () => {
    svc = await startService('mp', { multiplayer: true, config: { settings: { 'tasks.smartOrder': true }, agentKey: { name: 'VPS provisioner' } } });
  });

  test('the key maps to its person on the TCP port (no Tailscale login), as that person\'s agent', async () => {
    const r = await req({ socketPath: svc.admin }, 'POST', '/api/agent-keys', { 'x-taskdesk': '1', 'X-Taskdesk-Person': 'bob' }, { name: 'Bob laptop' });
    assert.equal(r.status, 200, JSON.stringify(r.json()));
    const key = r.json().key;
    // Without a key a request on the port is nobody here.
    assert.equal((await req({ port: svc.port }, 'GET', '/api/agent/whoami', { 'x-taskdesk': '1' })).status, 403);
    const me = await req({ port: svc.port }, 'GET', '/api/agent/whoami', { authorization: `Bearer ${key}` });
    assert.equal(me.status, 200);
    assert.equal(me.json().person, 'bob');
    assert.equal(me.json().agent, true);
    const set = await req({ port: svc.port }, 'POST', '/api/settings/set', { authorization: `Bearer ${key}` }, { id: 'bugReports.offers', value: false });
    assert.equal(set.status, 202, JSON.stringify(set.json()));
  });

  test('taskdesk.json waits for the first admin, then (after the install restarts the service) applies as them and makes one key', async () => {
    const result = () => JSON.parse(fs.readFileSync(path.join(svc.td, 'config-applied.json'), 'utf8'));
    for (let i = 0; i < 100 && !fs.existsSync(path.join(svc.td, 'config-applied.json')); i++) await new Promise((r) => setTimeout(r, 100));
    assert.match(result().waiting, /first person/);
    // The install adds the first person (mesh-first.sh) and restarts the service: the start applies it.
    fs.writeFileSync(svc.people, JSON.stringify({ people: [person('ann', true), person('bob', false)] }));
    await svc.stop();
    svc = await startService('mp2', { dir: svc.dir });
    for (let i = 0; i < 100 && result().waiting; i++) await new Promise((r) => setTimeout(r, 100));
    const res = result();
    assert.equal(res.person, 'ann', JSON.stringify(res));
    assert.deepEqual(res.applied, ['tasks.smartOrder']);
    const key = fs.readFileSync(path.join(svc.td, 'config-agent-key'), 'utf8').trim();
    const me = await req({ port: svc.port }, 'GET', '/api/agent/whoami', { authorization: `Bearer ${key}` });
    assert.equal(me.json().person, 'ann');
    assert.equal(me.json().key.name, 'VPS provisioner');
    assert.ok(!svc.log().includes(key), 'the key is never logged');
  });
});
