// Location sharing (location.ts, routes/location.ts, the `location` tool, the card): off by default, only the latest
// position per person, dropped when turned off, never in task events; the phone listener allows the calls; an agent
// shares less at once and asks with a card for more, and only the person's own click turns it on.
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

const store = await import('./store.ts');
const loc = await import('./location.ts');
const { callApi, locationTools } = await import('./tools.ts');
const { allowed } = await import('./mobile.ts');
const { locationAppend } = await import('./runner.ts');
const ctx = (p: string) => ({ person: p, actor: { kind: 'person' as const, person: p } });
const agentOf = (t: { id: string }, p: string) => ({ person: p, actor: { kind: 'agent' as const, taskId: t.id, person: p } });
const NOW = Date.now();
const fix = { lat: 48.1371234, lon: 11.5753891, accuracy: 12, place: 'Marienplatz 1, Munich', city: 'Munich, Germany', at: NOW };
const read = async (taskId: string) => {
  const [tool] = locationTools(taskId, 'Ann');
  const r = await tool.handler({});
  return r.content[0].text;
};
const ask = (taskId: string) => store.getEvents(taskId).find((e) => e.kind === 'ask' && e.proposal?.kind === 'location' && !e.answered) as Extract<ReturnType<typeof store.getEvents>[number], { kind: 'ask' }> | undefined;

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
  const r = await callApi(ctx('ann'), 'POST', '/api/location', fix);
  assert.equal(r.status, 409);
  assert.equal(fs.existsSync(loc.locationFile('ann')), false);
  const t = store.createTask({ prompt: 'Where can I eat?', cwd: dir, model: 'opus', owner: 'ann' } as never);
  assert.match(await read(t.id), /does not share their location/);
  assert.equal(locationAppend(t), '', 'no prompt line while off');
});

test('the person turns it on; the phone sends; only the latest position at the precision is kept, per person', async () => {
  const on = await callApi(ctx('ann'), 'POST', '/api/location/settings', { mode: 'open', precision: 'exact' });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.equal((on.body as { mode: string }).mode, 'open');
  assert.equal((await callApi(ctx('ann'), 'POST', '/api/location/settings', { mode: 'always' })).status, 400);
  assert.equal((await callApi(ctx('ann'), 'POST', '/api/location', { ...fix, lat: 200 })).status, 400);
  const sent = await callApi(ctx('ann'), 'POST', '/api/location', fix);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const older = await callApi(ctx('ann'), 'POST', '/api/location', { ...fix, lat: 52.5, at: NOW - 60_000 });
  assert.equal((older.body as { kept: boolean }).kept, false, 'a late, older position does not replace the newer one');
  const s = (await callApi(ctx('ann'), 'GET', '/api/location')).body as { fix: { lat: number; place: string } };
  assert.equal(s.fix.lat, 48.13712);
  assert.equal(s.fix.place, 'Marienplatz 1, Munich');
  // Kept in Ann's own folder, private to the service.
  const file = loc.locationFile('ann');
  assert.ok(file.includes(path.join('people', 'ann')));
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  // Bob's is his own and still off.
  assert.equal(((await callApi(ctx('bob'), 'GET', '/api/location')).body as { mode: string }).mode, 'off');
  // City level coarsens the kept position at once.
  await callApi(ctx('ann'), 'POST', '/api/location/settings', { precision: 'city' });
  const c = (await callApi(ctx('ann'), 'GET', '/api/location')).body as { fix: { lat: number; lon: number; place: string; accuracy: number } };
  assert.deepEqual([c.fix.lat, c.fix.lon, c.fix.place, c.fix.accuracy], [48.1, 11.6, 'Munich, Germany', 10000]);
});

test('the tool: the place, coordinates and age, one activity row without the position, and the prompt line', async () => {
  const t = store.createTask({ prompt: 'How long to the station?', cwd: dir, model: 'opus', owner: 'ann' } as never);
  const text = await read(t.id);
  assert.match(text, /Place: Munich, Germany/);
  assert.match(text, /Coordinates: 48\.1, 11\.6/);
  assert.match(text, /accurate to about 10 km/);
  assert.match(text, /Measured: just now/);
  await read(t.id);
  const rows = store.getEvents(t.id).filter((e) => e.kind === 'activity' && e.act === 'location');
  assert.equal(rows.length, 1, 'two reads in a row: one row');
  // The position is in no task event.
  assert.ok(!JSON.stringify(store.getEvents(t.id)).includes('48.1'));
  assert.match(locationAppend(t), /# Location[\s\S]*`location`/);
  // A Bot with a team, or a task others follow: no position, no prompt line.
  const team = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'ann' } as never);
  store.updateTask(team.id, { followers: ['bob'] } as never);
  assert.match(await read(team.id), /Other people read this task/);
  assert.equal(locationAppend(store.getTask(team.id)!), '');
});

test('an agent: state only over the API, never sends a position; less sharing at once', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'ann' } as never);
  const g = await callApi(agentOf(t, 'ann'), 'GET', '/api/location');
  assert.equal(g.status, 200);
  assert.equal((g.body as { fix?: unknown }).fix, undefined, 'the position only through the tool');
  assert.equal((await callApi(agentOf(t, 'ann'), 'POST', '/api/location', fix)).status, 403);
  // Bob cannot reach Ann's: his request reads his own.
  assert.equal(((await callApi(ctx('bob'), 'GET', '/api/location')).body as { fix: unknown }).fix, null);
  const off = await callApi(agentOf(t, 'ann'), 'POST', '/api/location/settings', { mode: 'off' });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  const s = (await callApi(ctx('ann'), 'GET', '/api/location')).body as { mode: string; fix: unknown };
  assert.deepEqual([s.mode, s.fix], ['off', null]);
  assert.ok(!fs.readFileSync(loc.locationFile('ann'), 'utf8').includes('48.1'), 'turned off: the position is gone from disk');
  assert.ok(store.getEvents(t.id).some((e) => e.kind === 'activity' && e.act === 'location' && e.text === 'Location sharing turned off'));
});

test('an agent asks to turn it on: a card; the agent cannot answer it; the person\'s click turns it on', async () => {
  const t = store.createTask({ prompt: 'Remind me when I am at the office', cwd: dir, model: 'opus', owner: 'ann' } as never);
  const r = await callApi(agentOf(t, 'ann'), 'POST', '/api/location/settings', { mode: 'background', why: 'For reminders by place.' });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  assert.equal(((await callApi(ctx('ann'), 'GET', '/api/location')).body as { mode: string }).mode, 'off', 'still off');
  const card = ask(t.id)!;
  assert.ok(card);
  assert.equal(card.options[0].reply, 'location-background', 'the asked mode first');
  assert.match(card.context ?? '', /For reminders by place\./);
  // The tool asks the same way, and only once while the card is open.
  const [tool] = locationTools(t.id, 'Ann');
  assert.match((await tool.handler({ share: 'open' })).content[0].text, /still open/);
  // Not the agent, not another person.
  assert.equal((await callApi(agentOf(t, 'ann'), 'POST', `/api/tasks/${t.id}/reply`, { text: 'location-background', askId: card.id })).status, 403);
  assert.equal((await callApi({ ...ctx('ann'), via: t.id }, 'POST', `/api/tasks/${t.id}/reply`, { text: 'location-background', askId: card.id })).status, 403);
  assert.equal(((await callApi(ctx('ann'), 'GET', '/api/location')).body as { mode: string }).mode, 'off');
  const yes = await callApi(ctx('ann'), 'POST', `/api/tasks/${t.id}/reply`, { text: 'location-background', askId: card.id });
  assert.equal(yes.status, 200, JSON.stringify(yes.body));
  const s = (await callApi(ctx('ann'), 'GET', '/api/location')).body as { mode: string; precision: string; since: number };
  assert.deepEqual([s.mode, s.precision], ['background', 'city']);
  assert.ok(s.since > 0);
  assert.ok(store.getEvents(t.id).some((e) => e.kind === 'activity' && e.act === 'location' && /on: also in the background, city level/.test(e.text)));
  // More precision from an agent is a card again; less is at once.
  const more = await callApi(agentOf(t, 'ann'), 'POST', '/api/location/settings', { precision: 'exact' });
  assert.equal(more.status, 202);
  const card2 = ask(t.id)!;
  const no = await callApi(ctx('ann'), 'POST', `/api/tasks/${t.id}/reply`, { text: 'location-no', askId: card2.id });
  assert.equal(no.status, 200);
  assert.equal(((await callApi(ctx('ann'), 'GET', '/api/location')).body as { precision: string }).precision, 'city', 'Not now keeps it');
  const less = await callApi(agentOf(t, 'ann'), 'POST', '/api/location/settings', { mode: 'open' });
  assert.equal(less.status, 200);
  assert.equal(((await callApi(ctx('ann'), 'GET', '/api/location')).body as { mode: string }).mode, 'open');
});

test('sharesLess: off and city level are less; on, background and exact are more', () => {
  const was = { mode: 'open', precision: 'city' } as const;
  assert.equal(loc.sharesLess(was, { mode: 'off', precision: 'exact' }), true);
  assert.equal(loc.sharesLess(was, { mode: 'open', precision: 'city' }), true);
  assert.equal(loc.sharesLess(was, { mode: 'background', precision: 'city' }), false);
  assert.equal(loc.sharesLess(was, { mode: 'open', precision: 'exact' }), false);
  assert.equal(loc.sharesLess({ mode: 'off', precision: 'city' }, { mode: 'open', precision: 'city' }), false);
  assert.equal(loc.sharesLess({ mode: 'background', precision: 'exact' }, { mode: 'open', precision: 'city' }), true);
});

test('locationText: an old position says it may be out of date; on without a position says so', () => {
  const s = { mode: 'background' as const, precision: 'exact' as const, since: NOW, fix: { lat: 1, lon: 2, accuracy: 30, at: NOW - 7 * 3600_000 } };
  assert.match(loc.locationText(s, 'Ann', NOW), /7 h ago.*may be out of date/);
  assert.match(loc.locationText({ ...s, fix: null }, 'Ann', NOW), /no position has arrived yet/);
});
