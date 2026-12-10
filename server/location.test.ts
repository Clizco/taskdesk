// Location sharing on a shared server (location.ts, routes/location.ts, the `location` tool, the card): off by default,
// only the latest position per person, dropped when turned off or too old, never in task events; the phone listener
// allows the calls; only tasks no other person can read get the tool and the prompt line; an agent shares less at once
// and asks with a card for more, and only the owner's own click turns it on. Single-user mode: locationsingle.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-location-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_BROWSER = 'off';
process.env.TASKDESK_RETRO = 'off';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
const person = (id: string) => ({ id, name: id === 'ann' ? 'Ann' : 'Bob', logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: id === 'ann', git: { name: id, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann'), person('bob')] }));
// A single-user location from before the move to several people: the migration drops it.
fs.writeFileSync(path.join(data, 'location.json'), JSON.stringify({ mode: 'open', precision: 'exact', since: 1, fix: { lat: 1, lon: 2, accuracy: 5, at: Date.now() } }));

const store = await import('./store.ts');
const loc = await import('./location.ts');
const { callApi, locationTools } = await import('./tools.ts');
const { allowed } = await import('./mobile.ts');
const { locationAppend } = await import('./runner.ts');
const { routeReply } = await import('./channels.ts');
const { runMigrations } = await import('./migrate.ts');
const ctx = (p: string) => ({ person: p, actor: { kind: 'person' as const, person: p } });
const agentOf = (t: { id: string }, p: string) => ({ person: p, actor: { kind: 'agent' as const, taskId: t.id, person: p } });
const NOW = Date.now();
const fix = { lat: 48.1371234, lon: 11.5753891, accuracy: 12, place: 'Marienplatz 1, Munich', city: 'Munich, Germany', at: NOW };
const fileOf = (p: string) => loc.locationFile(p)!;
/** Ann's assistant chat: a channel task only she can read. */
const chat = (owner = 'ann') => {
  const t = store.createTask({ prompt: 'Hi', cwd: dir, model: 'opus', owner } as never);
  store.updateTask(t.id, { channel: 'whatsapp' } as never);
  return store.getTask(t.id)!;
};
const read = async (taskId: string) => {
  const [tool] = locationTools(taskId, 'Ann');
  const r = await tool.handler({});
  return r.content[0].text;
};
const ask = (taskId: string) => store.getEvents(taskId).find((e) => e.kind === 'ask' && e.proposal?.kind === 'location' && !e.answered) as Extract<ReturnType<typeof store.getEvents>[number], { kind: 'ask' }> | undefined;

test('the move to several people drops the single-user file; a task without an owner has none', async () => {
  await runMigrations();
  assert.equal(fs.existsSync(path.join(data, 'location.json')), false);
  assert.equal(loc.locationFile(null), null);
  assert.equal(loc.getLocation(null).mode, 'off');
  assert.throws(() => loc.setSharing(null, { mode: 'open' }));
});

test('the phone listener allows the state, the settings and the position, nothing else', () => {
  assert.equal(allowed('GET', ['api', 'location']), true);
  assert.equal(allowed('POST', ['api', 'location']), true);
  assert.equal(allowed('POST', ['api', 'location', 'settings']), true);
  assert.equal(allowed('GET', ['api', 'location', 'settings']), false);
  assert.equal(allowed('DELETE', ['api', 'location']), false);
  assert.equal(allowed('POST', ['api', 'location', 'history']), false);
});

test('off by default: no position kept, the phone gets 409, the tool says so and how to ask', async () => {
  const g = await callApi(ctx('ann'), 'GET', '/api/location');
  assert.equal(g.status, 200);
  assert.deepEqual(g.body, { mode: 'off', precision: 'city', since: null, fix: null });
  assert.equal((await callApi(ctx('ann'), 'POST', '/api/location', fix)).status, 409);
  assert.equal(fs.existsSync(fileOf('ann')), false);
  const t = chat();
  assert.match(await read(t.id), /does not share their location/);
  assert.equal(locationAppend(t), '', 'no prompt line while off');
});

test('the person turns it on; the phone sends; only the latest position at the precision is kept, per person', async () => {
  const on = await callApi(ctx('ann'), 'POST', '/api/location/settings', { mode: 'open', precision: 'exact' });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.equal((await callApi(ctx('ann'), 'POST', '/api/location/settings', { mode: 'always' })).status, 400);
  assert.equal((await callApi(ctx('ann'), 'POST', '/api/location', { ...fix, lat: 200 })).status, 400);
  assert.equal((await callApi(ctx('ann'), 'POST', '/api/location', fix)).status, 200);
  const older = await callApi(ctx('ann'), 'POST', '/api/location', { ...fix, lat: 52.5, at: NOW - 60_000 });
  assert.equal((older.body as { kept: boolean }).kept, false, 'a late, older position does not replace the newer one');
  const s = (await callApi(ctx('ann'), 'GET', '/api/location')).body as { fix: { lat: number; place: string } };
  assert.equal(s.fix.lat, 48.13712);
  assert.equal(s.fix.place, 'Marienplatz 1, Munich');
  assert.ok(fileOf('ann').includes(path.join('people', 'ann')));
  assert.equal(fs.statSync(fileOf('ann')).mode & 0o777, 0o600);
  assert.equal(((await callApi(ctx('bob'), 'GET', '/api/location')).body as { mode: string }).mode, 'off');
  await callApi(ctx('ann'), 'POST', '/api/location/settings', { precision: 'city' });
  const c = (await callApi(ctx('ann'), 'GET', '/api/location')).body as { fix: { lat: number; lon: number; place: string; accuracy: number } };
  assert.deepEqual([c.fix.lat, c.fix.lon, c.fix.place, c.fix.accuracy], [48.1, 11.6, 'Munich, Germany', 10000]);
});

test('a position older than 7 days is dropped, from the disk too', () => {
  const was = JSON.parse(fs.readFileSync(fileOf('ann'), 'utf8'));
  fs.writeFileSync(fileOf('ann'), JSON.stringify({ ...was, fix: { ...was.fix, at: NOW - 8 * 86400_000 } }));
  assert.equal(loc.getLocation('ann').fix, null);
  assert.equal(JSON.parse(fs.readFileSync(fileOf('ann'), 'utf8')).fix, null);
  assert.equal(loc.getLocation('ann').mode, 'open', 'still on');
  fs.writeFileSync(fileOf('ann'), JSON.stringify(was));
});

test('only tasks no other person can read: the owner\'s channel tasks, nobody else writing or following', async () => {
  const own = chat();
  assert.equal(loc.privateToOwner(own), true);
  // A normal task: everyone of the server can read and reply (authz.ts), so no tool and no prompt line.
  const normal = store.createTask({ prompt: 'Trip plan', cwd: dir, model: 'opus', owner: 'ann' } as never);
  assert.equal(loc.privateToOwner(normal), false);
  assert.deepEqual(locationTools(normal.id, 'Ann'), []);
  assert.equal(locationAppend(normal), '');
  // Bob wrote in it, another person's agent wrote in it, or someone follows it: not private any more.
  const bobWrote = chat();
  store.addEvent(bobWrote.id, { kind: 'user', text: 'Where is Ann?', by: 'person', mode: 'continue', person: 'bob' } as never);
  assert.equal(loc.privateToOwner(bobWrote), false);
  assert.deepEqual(locationTools(bobWrote.id, 'Ann'), [], 'no tool in a session built now');
  const agentWrote = chat();
  store.addEvent(agentWrote.id, { kind: 'user', text: 'Note', by: 'agent', mode: 'continue', fromTask: 'x', fromOwner: 'bob' } as never);
  assert.equal(loc.privateToOwner(agentWrote), false);
  const followed = chat();
  store.updateTask(followed.id, { followers: ['bob'] } as never);
  assert.equal(loc.privateToOwner(store.getTask(followed.id)), false);
  // Ann's own message keeps it private.
  store.addEvent(own.id, { kind: 'user', text: 'Hi', by: 'person', mode: 'continue', person: 'ann' } as never);
  assert.equal(loc.privateToOwner(own), true);
});

test('the tool in the owner\'s chat: place, coordinates and age, one activity row without the position, the prompt line', async () => {
  const t = chat();
  const text = await read(t.id);
  assert.match(text, /Place: Munich, Germany/);
  assert.match(text, /Coordinates: 48\.1, 11\.6/);
  assert.match(text, /accurate to about 10 km/);
  assert.match(text, /Measured: just now/);
  await read(t.id);
  const [early] = locationTools(t.id, 'Ann');
  assert.equal(store.getEvents(t.id).filter((e) => e.kind === 'activity' && e.act === 'location').length, 1, 'two reads in a row: one row');
  assert.ok(!JSON.stringify(store.getEvents(t.id)).includes('48.1'), 'the position is in no task event');
  assert.match(locationAppend(t), /# Location[\s\S]*`location`/);
  // The session's tool was built while only Ann was in the task; Bob writes later: the next read is refused.
  store.addEvent(t.id, { kind: 'user', text: 'Where is she?', by: 'person', mode: 'continue', person: 'bob' } as never);
  const late = await early.handler({});
  assert.equal(late.isError, true);
  assert.match(late.content[0].text, /Other people can read this task/);
  assert.equal(locationAppend(store.getTask(t.id)!), '');
});

test('an agent: state only over the API, never sends a position; less sharing at once, only from a private task', async () => {
  const normal = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'ann' } as never);
  const g = await callApi(agentOf(normal, 'ann'), 'GET', '/api/location');
  assert.equal((g.body as { fix?: unknown }).fix, undefined, 'the position only through the tool');
  assert.equal((await callApi(agentOf(normal, 'ann'), 'POST', '/api/location', fix)).status, 403);
  // A task others can read (a teammate may be writing): not even less.
  assert.equal((await callApi(agentOf(normal, 'ann'), 'POST', '/api/location/settings', { mode: 'off' })).status, 403);
  assert.equal(((await callApi(ctx('ann'), 'GET', '/api/location')).body as { mode: string }).mode, 'open');
  const t = chat();
  const off = await callApi(agentOf(t, 'ann'), 'POST', '/api/location/settings', { mode: 'off' });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  const s = (await callApi(ctx('ann'), 'GET', '/api/location')).body as { mode: string; fix: unknown };
  assert.deepEqual([s.mode, s.fix], ['off', null]);
  assert.ok(!fs.readFileSync(fileOf('ann'), 'utf8').includes('48.1'), 'turned off: the position is gone from disk');
  assert.ok(store.getEvents(t.id).some((e) => e.kind === 'activity' && e.act === 'location' && e.text === 'Location sharing turned off'));
});

test('the card: fixed order, least sharing first, city level by default, exact only as its own button', () => {
  assert.deepEqual(loc.locationOptions({ mode: 'background', precision: 'city' }).map((o) => o.reply), ['location-open', 'location-background', 'location-no']);
  assert.deepEqual(loc.locationOptions({ mode: 'background', precision: 'exact' }).map((o) => o.reply), ['location-open', 'location-background', 'location-background-exact', 'location-no']);
  assert.deepEqual(loc.locationOptions({ mode: 'open', precision: 'exact' }).map((o) => o.reply), ['location-open', 'location-background', 'location-open-exact', 'location-no']);
  assert.deepEqual(loc.locationChoice('location-open'), { mode: 'open', precision: 'city' });
  assert.deepEqual(loc.locationChoice('location-background-exact'), { mode: 'background', precision: 'exact' });
  assert.equal(loc.locationChoice('location-no'), null);
  assert.equal(loc.locationChoice('1'), null);
});

test('an agent asks to turn it on: a card; not the agent, not via, not after someone else wrote; the owner\'s click', async () => {
  const t = chat();
  const r = await callApi(agentOf(t, 'ann'), 'POST', '/api/location/settings', { mode: 'background', precision: 'exact', why: 'For reminders by place.' });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  assert.equal(((await callApi(ctx('ann'), 'GET', '/api/location')).body as { mode: string }).mode, 'off', 'still off');
  const card = ask(t.id)!;
  assert.equal(card.options[0].reply, 'location-open', 'least sharing first');
  assert.match(card.context ?? '', /For reminders by place\./);
  // A number typed in a messenger never answers it (channels.ts leaves proposal cards to their buttons).
  const routed = routeReply(store.getEvents(t.id), '2');
  assert.equal(routed.body.askId, undefined);
  assert.equal(routed.body.text, '2');
  const [tool] = locationTools(t.id, 'Ann');
  assert.match((await tool.handler({ share: 'open' })).content[0].text, /still open/);
  assert.equal((await callApi(agentOf(t, 'ann'), 'POST', `/api/tasks/${t.id}/reply`, { text: 'location-background', askId: card.id })).status, 403);
  assert.equal((await callApi({ ...ctx('ann'), via: t.id }, 'POST', `/api/tasks/${t.id}/reply`, { text: 'location-background', askId: card.id })).status, 403);
  assert.equal((await callApi(ctx('bob'), 'POST', `/api/tasks/${t.id}/reply`, { text: 'location-background', askId: card.id })).status, 403, 'Bob cannot even reach Ann\'s chat');
  assert.equal(((await callApi(ctx('ann'), 'GET', '/api/location')).body as { mode: string }).mode, 'off');
  const yes = await callApi(ctx('ann'), 'POST', `/api/tasks/${t.id}/reply`, { text: 'location-background', askId: card.id });
  assert.equal(yes.status, 200, JSON.stringify(yes.body));
  const s = (await callApi(ctx('ann'), 'GET', '/api/location')).body as { mode: string; precision: string; since: number };
  assert.deepEqual([s.mode, s.precision], ['background', 'city'], 'the city button gives city level although the agent asked exact');
  assert.ok(store.getEvents(t.id).some((e) => e.kind === 'activity' && e.act === 'location' && /on: also in the background, city level/.test(e.text)));
  // More precision is a card again; Not now keeps it; less is at once.
  assert.equal((await callApi(agentOf(t, 'ann'), 'POST', '/api/location/settings', { precision: 'exact' })).status, 202);
  assert.equal((await callApi(ctx('ann'), 'POST', `/api/tasks/${t.id}/reply`, { text: 'location-no', askId: ask(t.id)!.id })).status, 200);
  assert.equal(((await callApi(ctx('ann'), 'GET', '/api/location')).body as { precision: string }).precision, 'city');
  assert.equal((await callApi(agentOf(t, 'ann'), 'POST', '/api/location/settings', { mode: 'open' })).status, 200);
  assert.equal(((await callApi(ctx('ann'), 'GET', '/api/location')).body as { mode: string }).mode, 'open');
});

test('a card answered after someone else wrote in the task stays open and turns nothing on', async () => {
  await callApi(ctx('ann'), 'POST', '/api/location/settings', { mode: 'off' });
  const t = chat();
  assert.equal((await callApi(agentOf(t, 'ann'), 'POST', '/api/location/settings', { mode: 'open' })).status, 202);
  const card = ask(t.id)!;
  store.addEvent(t.id, { kind: 'user', text: 'hi', by: 'person', mode: 'continue', person: 'bob' } as never);
  assert.equal((await callApi(ctx('ann'), 'POST', `/api/tasks/${t.id}/reply`, { text: 'location-open', askId: card.id })).status, 403);
  assert.equal(((await callApi(ctx('ann'), 'GET', '/api/location')).body as { mode: string }).mode, 'off');
  assert.ok(ask(t.id), 'the card stays open');
});

test('locationText: an old position says it may be out of date; on without a position says so', () => {
  const s = { mode: 'background' as const, precision: 'exact' as const, since: NOW, fix: { lat: 1, lon: 2, accuracy: 30, at: NOW - 7 * 3600_000 } };
  assert.match(loc.locationText(s, 'Ann', NOW), /7 h ago.*may be out of date/);
  assert.match(loc.locationText({ ...s, fix: null }, 'Ann', NOW), /no position has arrived yet/);
});
