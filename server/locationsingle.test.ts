// Location sharing in single-user mode (one person, one computer or server): every task is the person's own, so every
// task gets the tool; the file is <data>/location.json. The limit stated in docs/location.md: an agent runs as the same
// user here, so the phone's own confirmation (withinAllowed in web/location.ts) is what keeps a server-only change from
// sharing more. The shared-server rules are in location.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-location1-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_BROWSER = 'off';
process.env.TASKDESK_RETRO = 'off';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const loc = await import('./location.ts');
const { callApi, locationTools } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { locationAppend } = await import('./runner.ts');

test('single user: the file is in the data folder; every normal task gets the tool and, while on, the line', async () => {
  assert.equal(loc.locationFile(null), path.join(data, 'location.json'));
  const t = store.createTask({ prompt: 'Lunch nearby?', cwd: dir, model: 'opus' });
  assert.equal(loc.privateToOwner(t), true);
  assert.equal(locationTools(t.id, 'Ann').length, 1);
  assert.equal(locationAppend(t), '');
  const on = await callApi(LOCAL_CTX, 'POST', '/api/location/settings', { mode: 'open' });
  assert.equal(on.status, 200);
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/location', { lat: 48.14, lon: 11.58, accuracy: 20, city: 'Munich, Germany', at: Date.now() })).status, 200);
  assert.match(locationAppend(t), /# Location/);
  const [tool] = locationTools(t.id, 'Ann');
  assert.match((await tool.handler({})).content[0].text, /Place: Munich, Germany/);
  // An incognito task never.
  const inc = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  store.updateTask(inc.id, { incognito: true } as never);
  assert.deepEqual(locationTools(inc.id, 'Ann'), []);
  // The agent (via its own task) turns it off at once; asks with a card for more.
  const off = await callApi({ ...LOCAL_CTX, via: t.id }, 'POST', '/api/location/settings', { mode: 'off' });
  assert.equal(off.status, 200);
  assert.equal(loc.getLocation(null).fix, null);
  assert.equal((await callApi({ ...LOCAL_CTX, via: t.id }, 'POST', '/api/location/settings', { mode: 'background' })).status, 202);
  assert.equal(loc.getLocation(null).mode, 'off');
});
