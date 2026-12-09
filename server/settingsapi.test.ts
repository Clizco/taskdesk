// The settings API (settingsapi.ts) end to end on one computer: an agent's free change applies, an approve-level change
// waits on a card the person answers (Apply or Keep), never is refused, the old routes an agent calls go the same way,
// and a secret never reaches a card, an event or settings_get.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-settingsapi-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const { callApi, taskdeskTools } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { getSettings } = await import('./settings.ts');
const { forgetPendingForTest } = await import('./settingsapi.ts');
const { isServer } = await import('./mode.ts');
// CI runs every test on a computer and with TASKDESK_MODE=server (a server for one person): some settings differ.
const server = isServer();
// A made-up key, built at run time so no scanner takes it for a real one.
const fakeKey = () => [['sk', 'or', 'v1'].join('-'), 'x'.repeat(24)].join('-');

type Ask = Extract<ReturnType<typeof store.getEvents>[number], { kind: 'ask' }>;
const cards = (id: string) => store.getEvents(id).filter((e): e is Ask => e.kind === 'ask' && e.proposal?.kind === 'setting');

test('an agent sets a free setting at once, through the tool and the HTTP route', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  const tools = taskdeskTools(t.id, () => ({ ask: null, done: null }));
  const set = tools.find((x) => x.name === 'settings_set')!;
  const r = await set.handler({ id: 'tasks.sameTask', value: true });
  assert.equal(r.isError, undefined, r.content[0].text);
  assert.match(r.content[0].text, /"applied":true/);
  assert.equal(getSettings().sameTask, true);
  const agent = { ...LOCAL_CTX, via: t.id };
  const h = await callApi(agent, 'POST', '/api/settings/set', { id: 'models.routeMode', value: 'quality' });
  assert.equal(h.status, 200, JSON.stringify(h.body));
  assert.equal(getSettings().routeMode, 'quality');
  assert.equal((await callApi(agent, 'POST', '/api/settings/set', { id: 'models.routeMode', value: 'max' })).status, 400);
  assert.equal(cards(t.id).length, 0, 'no card for a free change');
  const get = tools.find((x) => x.name === 'settings_get')!;
  const rows = JSON.parse((await get.handler({ query: 'tasks.sameTask' })).content[0].text);
  assert.deepEqual(rows.map((x: { id: string; value: unknown; level: string }) => [x.id, x.value, x.level]), [['tasks.sameTask', true, 'free']]);
});

test('an approve-level change waits on a card; the person applies it, the agent cannot', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  const agent = { ...LOCAL_CTX, via: t.id };
  assert.equal(getSettings().bugOffers, true);
  const r = await callApi(agent, 'POST', '/api/settings/set', { id: 'bugReports.offers', value: false, why: 'Too many offers' });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  assert.equal((r.body as { waiting: boolean }).waiting, true);
  assert.equal(getSettings().bugOffers, true, 'not changed yet');
  const [card] = cards(t.id);
  assert.match(card.question, /Offer a report/);
  assert.match(card.context!, /true → false/);
  assert.match(card.context!, /Too many offers/);
  // The agent answering its own card: refused.
  assert.equal((await callApi(agent, 'POST', `/api/tasks/${t.id}/reply`, { text: 'setting-yes', askId: card.id })).status, 403);
  assert.equal(getSettings().bugOffers, true);
  // The person's click applies it.
  const ok = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/reply`, { text: 'setting-yes', askId: card.id });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(getSettings().bugOffers, false);
  assert.ok(store.getEvents(t.id).some((e) => e.kind === 'activity' && e.act === 'setting' && /approved/.test(e.text)));
  assert.equal((await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/reply`, { text: 'setting-yes', askId: card.id })).status, 409);
});

test('Keep leaves it unchanged; the old route an agent calls goes through the same card; a new ask replaces the open one', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  const agent = { ...LOCAL_CTX, via: t.id };
  // The old route (reports.ts) for the same setting: the same card, not a 403 any more.
  const r = await callApi(agent, 'POST', '/api/settings/bug-offers', { on: true });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  await callApi(agent, 'POST', '/api/settings/set', { id: 'bugReports.offers', value: true });
  const open = cards(t.id).filter((c) => !c.closed && !c.answered);
  assert.equal(open.length, 1, 'one open card per setting');
  const no = await callApi(LOCAL_CTX, 'POST', '/api/settings/approve', { req: open[0].proposal!.kind === 'setting' ? (open[0].proposal as { req: string }).req : '', ok: false });
  assert.equal(no.status, 200, JSON.stringify(no.body));
  assert.equal(getSettings().bugOffers, false, 'kept as it was');
  // The person's own set applies directly, also for an approve-level setting.
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/set', { id: 'bugReports.offers', value: true })).status, 200);
  assert.equal(getSettings().bugOffers, true);
});

test('never and device settings are refused with the reason and where', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  const agent = { ...LOCAL_CTX, via: t.id };
  const star = await callApi(agent, 'POST', '/api/settings/set', { id: 'github.star', value: true });
  assert.equal(star.status, 403);
  assert.equal((star.body as { refused: boolean }).refused, true);
  assert.match((star.body as { where: string }).where, /star prompt/);
  const dev = await callApi(LOCAL_CTX, 'POST', '/api/settings/set', { id: 'device.autoNext', value: true });
  assert.equal(dev.status, 403);
  assert.equal((await callApi(agent, 'POST', '/api/settings/set', { id: 'no.such', value: 1 })).status, 404);
  assert.equal(cards(t.id).length, 0);
});

test('a secret never reaches the card, the events, the agent or settings_get; a restart drops its request', async () => {
  const added = await callApi(LOCAL_CTX, 'POST', '/api/providers', { kind: 'openrouter' });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const id = (added.body as { id: string }).id;
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  const agent = { ...LOCAL_CTX, via: t.id };
  const secret = fakeKey();
  const r = await callApi(agent, 'POST', '/api/settings/set', { id: `providers.${id}.key`, value: secret });
  assert.ok(!JSON.stringify(r.body).includes(secret));
  const old = await callApi(agent, 'POST', `/api/providers/${id}/key`, { value: secret });
  assert.ok(!JSON.stringify(old.body).includes(secret));
  const all = await callApi(agent, 'GET', `/api/settings/all?q=providers.${id}.key`);
  assert.ok(!JSON.stringify(all.body).includes(secret));
  const row = (all.body as { settings: { secret: boolean; level: string; where?: string }[] }).settings[0];
  assert.equal(row.secret, true);
  assert.ok(!JSON.stringify(store.getEvents(t.id)).includes(secret), 'no event holds the key');
  if (server) {
    // A server for one person keeps provider keys in its env file: no card that could only fail, the same refusal for
    // the register, the old route and the person, and settings_get says so too.
    for (const x of [r, old, await callApi(LOCAL_CTX, 'POST', '/api/settings/set', { id: `providers.${id}.key`, value: secret })]) {
      assert.equal(x.status, 403, JSON.stringify(x.body));
      assert.equal((x.body as { level: string }).level, 'never');
      assert.match((x.body as { where: string }).where, /\/etc\/taskdesk\/env/);
    }
    assert.equal(row.level, 'never');
    assert.match(row.where ?? '', /\/etc\/taskdesk\/env/);
    assert.equal(cards(t.id).length, 0);
    return;
  }
  assert.equal(r.status, 202, JSON.stringify(r.body));
  // The old route an agent calls directly: the same card.
  assert.equal(old.status, 202, JSON.stringify(old.body));
  assert.equal(row.level, 'approve');
  const file = path.join(dir, 'data', 'setting-requests.json');
  assert.ok(!fs.readFileSync(file, 'utf8').includes(secret), 'the requests file holds no key');
  // A restart (the secret lived in memory only): Apply then says it is gone, nothing changes.
  forgetPendingForTest();
  const [card] = cards(t.id).filter((c) => !c.closed && !c.answered);
  const gone = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/reply`, { text: 'setting-yes', askId: card.id });
  assert.equal(gone.status, 410, JSON.stringify(gone.body));
});

test('a setting of a server exists only on a server, one of a computer only on a computer', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  const agent = { ...LOCAL_CTX, via: t.id };
  const r = await callApi(agent, 'POST', '/api/settings/set', { id: 'computer.runWithoutAsking', value: true });
  const awake = await callApi(agent, 'POST', '/api/settings/set', { id: 'computer.keepAwake', value: true });
  const listed = async (id: string) => ((await callApi(agent, 'GET', `/api/settings/all?q=${id}`)).body as { settings: { id: string }[] }).settings.some((x) => x.id === id);
  if (server) {
    // Turning "without asking" on waits for the person on a card.
    assert.equal(r.status, 202, JSON.stringify(r.body));
    assert.equal(cards(t.id).length, 1);
    assert.equal(awake.status, 404, 'keep awake is a computer\'s');
    assert.ok(await listed('computer.runWithoutAsking'));
    assert.ok(!(await listed('computer.keepAwake')));
  } else {
    // On one computer /api/mac is the Mac's own side: the setting is not here.
    assert.equal(r.status, 404, JSON.stringify(r.body));
    assert.equal(awake.status, 200, JSON.stringify(awake.body));
    assert.ok(!(await listed('computer.runWithoutAsking')));
    assert.ok(await listed('computer.keepAwake'));
  }
});
