// The settings register (settingsreg.ts): every setting has an entry, the levels say what an agent may do, and a secret
// never shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REGISTER, availableHere, changeText, checkValue, decide, findSetting, levelOf, maskValue, placesDiff, rowOf, searchSettings, shown } from './settingsreg.ts';
import { SETTINGS_INDEX } from '../web/settingssearch.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const ENV = { server: true, mp: true, admin: true, off: [] as string[] };

test('every field POST /api/settings takes has an entry in the register', () => {
  const src = fs.readFileSync(path.join(here, 'routes/settings.ts'), 'utf8');
  // Not fields of the settings file: the phone's two switches send `on` (app.workingChip, voice.input cover them), the
  // star prompt `action` (github.star, never), and the register's own routes id / value / why / req / ok / card / task.
  const NOT_FIELDS = new Set(['on', 'action', 'id', 'value', 'why', 'req', 'ok', 'card', 'task']);
  const fields = new Set([...src.matchAll(/body\.(\w+)/g)].map((m) => m[1]).filter((f) => !NOT_FIELDS.has(f)));
  const covered = new Set(REGISTER.flatMap((e) => e.fields ?? []));
  const missing = [...fields].filter((f) => !covered.has(f));
  assert.deepEqual(missing, [], `settings fields without a register entry (add one to server/settingsreg.ts): ${missing.join(', ')}`);
  assert.ok(fields.size >= 20, 'the scan found the fields');
});

test('ids are unique and well formed; every entry says what it is and how far an agent may go', () => {
  const ids = REGISTER.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length, 'unique ids');
  for (const e of REGISTER) {
    assert.match(e.id, /^[a-z][\w]*(\.(<\w+(\.\.\.)?>|[a-zA-Z]\w*))+$/, e.id);
    assert.ok(e.title && e.description, `${e.id}: title and description`);
    if (typeof e.level !== 'function' && e.level !== 'free') assert.ok(e.why, `${e.id}: a ${e.level} setting says why`);
    if (e.level === 'never') assert.ok(e.where, `${e.id}: where the person does it`);
    if (e.scope === 'device') {
      assert.equal(e.write, undefined, `${e.id}: a device setting has no server write`);
      assert.equal(e.read, undefined, `${e.id}: nor a read`);
    } else if (e.level !== 'never') assert.ok(e.write, `${e.id}: a write`);
  }
});

test('every row an entry names is a row of Settings search (web/settingssearch.ts)', () => {
  for (const e of REGISTER) {
    if (!e.label) continue;
    assert.ok(SETTINGS_INDEX.some((r) => r.section === e.section && r.label === e.label), `${e.id}: "${e.label}" in section ${e.section}`);
  }
});

test('ids with parameters resolve, a site keeps its dots', () => {
  assert.deepEqual(findSetting('providers.openrouter.key')?.params, { provider: 'openrouter' });
  assert.equal(findSetting('providers.openrouter.key')?.entry.id, 'providers.<provider>.key');
  assert.deepEqual(findSetting('browser.route.app.example.com')?.params, { site: 'app.example.com' });
  assert.equal(findSetting('tasks.sameTask')?.entry.id, 'tasks.sameTask');
  assert.equal(findSetting('tasks.sameTask.extra'), null);
  assert.equal(findSetting('providers..key'), null);
  assert.equal(findSetting('nope'), null);
});

test('search: by id, prefix and words; settings of another kind of install stay out', () => {
  assert.deepEqual(searchSettings('care.repair', ENV).map((e) => e.id), ['care.repair']);
  assert.deepEqual(searchSettings('care.', ENV).map((e) => e.id).sort(), ['care.nightly', 'care.repair', 'care.reports']);
  assert.ok(searchSettings('keep awake', { server: false, mp: false, admin: true, off: [] }).some((e) => e.id === 'computer.keepAwake'));
  assert.ok(!searchSettings('keep awake', ENV).some((e) => e.id === 'computer.keepAwake'), 'keep awake is a computer\'s');
  assert.ok(!searchSettings('', { server: false, mp: false, admin: true, off: [] }).some((e) => e.id === 'tasks.onlyMine'), 'only with several people');
});

test('one rule for where a setting works: absent, unavailable with the reason and where, or available', () => {
  const e = (id: string) => findSetting(id)!;
  const computer = { server: false, mp: false, admin: true, off: [] as string[] };
  const oneServer = { server: true, mp: false, admin: true, off: [] as string[] };
  const shared = { server: true, mp: true, admin: true, off: [] as string[] };
  const key = e('providers.openrouter.key');
  // A provider key: in the key store on a computer, each person's own on a shared server, the env file on a server for one.
  assert.equal(availableHere(key.entry, computer, key.params), true);
  assert.equal(availableHere(key.entry, shared, key.params), true);
  const off = availableHere(key.entry, oneServer, key.params);
  assert.ok(typeof off === 'object' && /etc\/taskdesk\/env/.test(off.where ?? ''), JSON.stringify(off));
  // A server's setting does not exist on a computer (and the other way round): not listed, 404.
  assert.equal(availableHere(e('computer.runWithoutAsking').entry, computer), false);
  assert.equal(availableHere(e('computer.runWithoutAsking').entry, oneServer), true);
  assert.equal(availableHere(e('computer.keepAwake').entry, oneServer), false);
  // An admin's setting: anyone with one person; on a shared server only an admin.
  assert.equal(availableHere(e('places.default').entry, oneServer), true);
  assert.equal(availableHere(e('places.default').entry, shared), true);
  assert.match((availableHere(e('places.default').entry, { ...shared, admin: false }) as { why: string }).why, /admin/);
  assert.equal(availableHere(e('tasks.sameTask').entry, { ...shared, admin: false }), true, 'a person setting stays each person\'s');
  // A messenger turned off on this server.
  const tg = e('messenger.telegram.allow');
  assert.match((availableHere(tg.entry, { ...shared, off: ['telegram'] }, tg.params) as { why: string }).why, /turned off/);
  assert.equal(availableHere(e('messenger.slack.allow').entry, { ...shared, off: ['telegram'] }, e('messenger.slack.allow').params), true);
  assert.equal(typeof availableHere(e('whatsapp.allow').entry, { ...computer, off: ['whatsapp'] }), 'object');
  // The row says so: level never with the reason and where.
  const row = rowOf(key.entry, 'providers.openrouter.key', true, true, off as { why: string; where?: string });
  assert.equal(row.level, 'never');
  assert.match(row.where ?? '', /env/);
});

test('levels: trust waits for the person, money waits, secrets an agent holds anyway are free, never is never', () => {
  const lvl = (id: string, from: unknown, to: unknown) => levelOf(findSetting(id)!.entry, from, to);
  assert.equal(lvl('tasks.sameTask', false, true), 'free');
  assert.equal(lvl('messenger.telegram.setup', false, { token: 'x' }), 'free');
  assert.equal(lvl('whatsapp.allow', ['+1'], ['+1', '+2']), 'approve', 'a new number reaches the agent');
  assert.equal(lvl('whatsapp.allow', ['+1', '+2'], ['+1']), 'free', 'taking one out');
  assert.equal(lvl('messenger.slack.allow', [], ['U1']), 'approve');
  assert.equal(lvl('browser.sensitiveSites', ['a.com'], ['a.com', 'b.com']), 'free');
  assert.equal(lvl('browser.sensitiveSites', ['a.com', 'b.com'], ['a.com']), 'approve');
  assert.equal(lvl('computer.runWithoutAsking', false, true), 'approve');
  assert.equal(lvl('computer.runWithoutAsking', true, false), 'free');
  assert.equal(lvl('computer.pairing', null, { allow: true }), 'approve');
  assert.equal(lvl('computer.pairing', null, { allow: false }), 'free');
  assert.equal(lvl('passwords.main.level', 'approval', 'free'), 'approve');
  assert.equal(lvl('passwords.main.level', 'free', 'never'), 'free');
  assert.equal(lvl('places.ssh', [], [{ name: 'box', ssh: 'box' }]), 'approve');
  assert.equal(lvl('places.ssh', [{ id: 'b', ssh: 'box' }], []), 'free');
  assert.equal(lvl('accounts.ann.sharing', null, { sharedWith: ['bob'] }), 'approve');
  assert.equal(lvl('providers.openrouter.key', false, 'sk'), 'approve');
  assert.equal(lvl('bugReports.offers', true, false), 'approve');
  assert.equal(lvl('inbox.rules', '', 'Archive: everything'), 'approve');
  for (const id of ['computer.guard', 'github.star', 'passwords.showInClear', 'network.joinCode', 'whatsapp.invite']) assert.equal(lvl(id, null, true), 'never', id);
  assert.equal(decide(true, 'free', 'person'), 'apply');
  assert.equal(decide(true, 'approve', 'person'), 'approve');
  assert.equal(decide(true, 'never', 'person'), 'refuse');
  assert.equal(decide(false, 'approve', 'admin'), 'apply', 'the person\'s own change applies');
  assert.equal(decide(false, 'free', 'device'), 'refuse', 'a device setting has no server value');
});

test('values are checked against the type', () => {
  const e = (id: string) => findSetting(id)!.entry;
  assert.equal(checkValue(e('tasks.sameTask'), true), null);
  assert.match(checkValue(e('tasks.sameTask'), 'yes')!, /true or false/);
  assert.equal(checkValue(e('models.routeMode'), 'quality'), null);
  assert.match(checkValue(e('models.routeMode'), 'max')!, /economy, balanced, quality/);
  assert.match(checkValue(e('whatsapp.allow'), '+1')!, /list/);
  assert.equal(checkValue(e('models.default'), 'auto'), null);
  assert.match(checkValue(e('person.name'), 'x'.repeat(41))!, /40/);
});

test('a secret never shows: not in a row, not on the card', () => {
  const key = findSetting('providers.openrouter.key')!.entry;
  const secret = 'sk-or-v1-supersecretvalue';
  const row = rowOf(key, 'providers.openrouter.key', true, true);
  assert.equal(row.value, true);
  assert.equal(maskValue(key, secret), true);
  assert.ok(!JSON.stringify(rowOf(key, 'providers.openrouter.key', secret, true)).includes(secret));
  const { question, change } = changeText(key, 'providers.openrouter.key', false, secret);
  assert.ok(!question.includes(secret) && !change.includes(secret));
  assert.equal(change, 'not set → a new value (not shown)');
  const tg = findSetting('messenger.telegram.setup')!.entry;
  assert.ok(!changeText(tg, 'messenger.telegram.setup', false, { token: secret }).change.includes(secret));
  assert.equal(shown(findSetting('tasks.sameTask')!.entry, true), 'true');
});

test('places: the whole list becomes adds and removes', () => {
  assert.deepEqual(placesDiff([{ id: 'a', name: 'A', ssh: 'a' }], [{ name: 'B', ssh: 'b' }]), [
    { method: 'POST', path: '/api/places', body: { name: 'B', ssh: 'b' } },
    { method: 'POST', path: '/api/places/a/remove' },
  ]);
});
