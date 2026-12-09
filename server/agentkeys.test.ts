// Agent keys (agentkeys.ts, docs/outside-agents.md) on one computer: a key is stored only as a hash, verifies, revokes;
// a request with it acts as the person's agent (via its own task), never as the person; an approve-level change lands as
// a card in the key's task, the person's answer is kept there for the outside agent (no session starts); only the person
// makes a key; wrong keys are limited per source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-agentkeys-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const keys = await import('./agentkeys.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { getSettings } = await import('./settings.ts');

const fakeReq = (auth: string[] | null, remote = '127.0.0.1') => ({
  rawHeaders: auth ? auth.flatMap((a) => ['Authorization', a]) : ['Host', '127.0.0.1'],
  headers: {},
  socket: { remoteAddress: remote },
}) as unknown as Parameters<typeof keys.keyAuth>[0];

test('a key is stored only as a hash, verifies, and stops working when revoked', () => {
  const { key, row } = keys.mintKey(null, '  Laptop   Claude Code ');
  assert.match(key, /^tdak_[A-Za-z0-9_-]{12}_[A-Za-z0-9_-]{43}$/);
  assert.equal(row.name, 'Laptop Claude Code');
  const file = path.join(dir, 'data', 'agent-keys.json');
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(!text.includes(key.slice(-43)), 'the secret is not in the file');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(keys.verifyKey(key)?.id, row.id);
  assert.equal(keys.verifyKey(`${key.slice(0, -1)}${key.endsWith('A') ? 'B' : 'A'}`), null, 'a changed secret fails');
  assert.equal(keys.verifyKey('tdak_nope'), null);
  assert.deepEqual(keys.listKeys(null).map((k) => k.name), ['Laptop Claude Code']);
  assert.ok(!JSON.stringify(keys.listKeys(null)).includes('hash'));
  assert.equal(keys.revokeKey(null, row.id), true);
  assert.equal(keys.verifyKey(key), null);
  assert.equal(keys.revokeKey(null, row.id), false);
  assert.throws(() => keys.mintKey(null, ''), /name/);
  assert.throws(() => keys.mintKey(null, 'x'.repeat(61)), /name/);
});

test('a request with a key acts as the agent of the key\'s own task, made on first use and listed only while it waits', () => {
  keys.clearFailuresForTest();
  const { key } = keys.mintKey(null, 'Provisioner');
  assert.equal(keys.keyAuth(fakeReq(null)), null, 'no key: the usual rules');
  const a = keys.keyAuth(fakeReq([`Bearer ${key}`]));
  assert.ok(a && 'ctx' in a);
  assert.equal(a.ctx.actor.kind, 'system');
  assert.ok(a.ctx.via, 'an agent: via its task');
  const task = store.getTask(a.ctx.via!)!;
  assert.equal(task.title, 'Outside agent: Provisioner');
  assert.deepEqual(task.outside, { key: a.key.id, name: 'Provisioner' });
  assert.equal(task.quiet, true);
  assert.equal(task.status, 'input');
  const again = keys.keyAuth(fakeReq([`Bearer ${key}`]));
  assert.ok(again && 'ctx' in again && again.ctx.via === task.id, 'one task per key');
  assert.ok(keys.listKeys(null).find((k) => k.name === 'Provisioner')?.lastUsedAt);
  // Two Authorization headers: refused, never one of them picked.
  const two = keys.keyAuth(fakeReq([`Bearer ${key}`, `Bearer ${key}`]));
  assert.ok(two && 'status' in two && two.status === 401);
});

test('wrong keys are limited per source', () => {
  keys.clearFailuresForTest();
  const wrong = `tdak_${'a'.repeat(12)}_${'b'.repeat(43)}`;
  for (let i = 0; i < 10; i++) {
    const r = keys.keyAuth(fakeReq([`Bearer ${wrong}`], '100.64.0.9'));
    assert.ok(r && 'status' in r && r.status === 401);
  }
  const r = keys.keyAuth(fakeReq([`Bearer ${wrong}`], '100.64.0.9'));
  assert.ok(r && 'status' in r && r.status === 429);
  const { key } = keys.mintKey(null, 'Other source');
  const ok = keys.keyAuth(fakeReq([`Bearer ${key}`], '100.64.0.10'));
  assert.ok(ok && 'ctx' in ok, 'another source still works');
  keys.clearFailuresForTest();
});

test('only the person makes a key; an agent (also a key\'s) is refused with level never', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  const agent = { ...LOCAL_CTX, via: t.id };
  const r = await callApi(agent, 'POST', '/api/agent-keys', { name: 'Sneaky' });
  assert.equal(r.status, 403);
  assert.equal((r.body as { level: string }).level, 'never');
  const set = await callApi(agent, 'POST', '/api/settings/set', { id: 'agentAccess.newKey', value: true });
  assert.equal(set.status, 403);
  assert.match((set.body as { where: string }).where, /Agent access/);
  const mine = await callApi(LOCAL_CTX, 'POST', '/api/agent-keys', { name: 'Mine' });
  assert.equal(mine.status, 200);
  assert.match((mine.body as { key: string }).key, /^tdak_/);
  const list = await callApi(agent, 'GET', '/api/agent-keys');
  assert.ok(!JSON.stringify(list.body).includes((mine.body as { key: string }).key.slice(-43)), 'a list never holds a key');
  // An agent may revoke (taking reach away is free).
  const id = (mine.body as { id: string }).id;
  assert.equal((await callApi(agent, 'POST', `/api/agent-keys/${id}/revoke`)).status, 200);
});

test('an approve-level change lands as a card in the key\'s task; the answer is kept for the outside agent, no session runs', async () => {
  keys.clearFailuresForTest();
  const { key } = keys.mintKey(null, 'Laptop');
  const a = keys.keyAuth(fakeReq([`Bearer ${key}`]));
  assert.ok(a && 'ctx' in a);
  const ctx = a.ctx;
  // Free applies at once.
  assert.equal((await callApi(ctx, 'POST', '/api/settings/set', { id: 'tasks.smartOrder', value: true })).status, 200);
  assert.equal(getSettings().smartOrder, true);
  // Approve waits on a card in the key's task.
  const before = getSettings().bugOffers;
  const r = await callApi(ctx, 'POST', '/api/settings/set', { id: 'bugReports.offers', value: !before, why: 'Set up by the laptop agent' });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const card = store.getEvents(ctx.via!).find((e) => e.kind === 'ask' && e.proposal?.kind === 'setting');
  assert.ok(card && card.kind === 'ask');
  assert.equal(store.getTask(ctx.via!)?.asking, true, 'the task shows in Needs you while the card is open');
  // The agent cannot answer its own card.
  assert.equal((await callApi(ctx, 'POST', `/api/tasks/${ctx.via}/reply`, { text: 'setting-yes', askId: card.id })).status, 403);
  // The person applies it; the answer is kept in the task for the outside agent, no turn starts.
  const ok = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${ctx.via}/reply`, { text: 'setting-yes', askId: card.id });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(getSettings().bugOffers, !before);
  await new Promise((r) => setTimeout(r, 50));
  const msgs = await callApi(ctx, 'GET', '/api/agent/messages?since=0');
  const m = msgs.body as { messages: { from: string; text: string }[]; open: unknown[] };
  assert.ok(m.messages.some((x) => x.from === 'taskdesk' && /approved/.test(x.text)), JSON.stringify(m));
  assert.deepEqual(m.open, []);
  const t = store.getTask(ctx.via!)!;
  assert.equal(t.busy, false);
  assert.equal(t.sessionId, null, 'no session ran in the key\'s task');
  // whoami names the key.
  const me = (await callApi(ctx, 'GET', '/api/agent/whoami')).body as { agent: boolean; key: { name: string } };
  assert.equal(me.agent, true);
  assert.equal(me.key.name, 'Laptop');
});

test('the MCP route has exactly the four tools, with the session\'s own descriptions', async () => {
  const { key } = keys.mintKey(null, 'MCP');
  const a = keys.keyAuth(fakeReq([`Bearer ${key}`]));
  assert.ok(a && 'ctx' in a);
  const list = await callApi(a.ctx, 'POST', '/api/agent/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' } as unknown as Record<string, unknown>);
  const tools = (list.body as { result: { tools: { name: string; description: string }[] } }).result.tools;
  assert.deepEqual(tools.map((t) => t.name).sort(), ['api', 'api_list', 'settings_get', 'settings_set']);
  assert.match(tools.find((t) => t.name === 'settings_set')!.description, /Level approve/);
  const call = await callApi(a.ctx, 'POST', '/api/agent/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'settings_get', arguments: { query: 'tasks.sameTask' } } } as unknown as Record<string, unknown>);
  const text = (call.body as { result: { content: { text: string }[] } }).result.content[0].text;
  assert.equal(JSON.parse(text)[0].id, 'tasks.sameTask');
  // Not a tool of the key: refused like an unknown one.
  const ask = await callApi(a.ctx, 'POST', '/api/agent/mcp', { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'ask_user', arguments: { question: 'x' } } } as unknown as Record<string, unknown>);
  assert.ok((ask.body as { error?: unknown }).error);
  // The person (no task) gets no MCP: it needs an agent.
  assert.equal((await callApi(LOCAL_CTX, 'GET', '/api/agent/tools')).status, 403);
  assert.equal(((await callApi(a.ctx, 'GET', '/api/agent/tools')).body as { tools: unknown[] }).tools.length, 4);
});
