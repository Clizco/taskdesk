// taskdesk.json at install (configapply.ts): applied as the person once per version of the file, never-level settings
// refused and listed, secret settings only from the server's own keys (never from the file), one agent key made once,
// and no secret in config-applied.json or the log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-configapply-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_KIT_SECRETS = 'file';
process.env.TASKDESK_KIT_HOME = path.join(dir, 'kit');

const { applyConfig, agentKeyFile, configFile, parseEnvFile, secretValue } = await import('./configapply.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { getSettings } = await import('./settings.ts');
const { listKeys, verifyKey } = await import('./agentkeys.ts');
const { checkConfig, looksSecret } = await import('../kit/lib/config.mjs');

const write = (cfg: unknown) => fs.writeFileSync(configFile(), JSON.stringify(cfg));
// A made-up key, built at run time so no scanner takes it for a real one.
const SECRET = [['sk', 'or', 'v1'].join('-'), 'config', 'x'.repeat(24)].join('-');
const { isServer } = await import('./mode.ts');
// A server for one person keeps provider keys in /etc/taskdesk/env (settingsreg.ts availableHere): the file cannot set
// one there. CI runs this on a computer and with TASKDESK_MODE=server.
const keysInEnvFile = isServer() && !(await import('./people.ts')).isMultiplayer();

function capture<T>(fn: () => Promise<T>): Promise<{ out: T; log: string }> {
  const orig = [console.log, console.error];
  let log = '';
  console.log = (...a: unknown[]) => void (log += `${a.join(' ')}\n`);
  console.error = console.log;
  return fn().then(
    (out) => (([console.log, console.error] = orig), { out, log }),
    (e) => {
      [console.log, console.error] = orig;
      throw e;
    },
  );
}

test('the check refuses a value that looks like a key and unknown fields; secrets name keys', () => {
  assert.equal(checkConfig({ settings: { 'tasks.sameTask': true } }).ok, true);
  assert.match(checkConfig({ settings: { 'providers.x.key': SECRET } }).errors.join(), /secrets/);
  assert.match(checkConfig({ setting: {} }).errors.join(), /unknown field/);
  assert.match(checkConfig({ secrets: { 'providers.x.key': 'lower' } }).errors.join(), /key name/);
  assert.equal(checkConfig({ secrets: { 'providers.x.key': 'OR_KEY' }, agentKey: { name: 'VPS agent' } }).ok, true);
  assert.equal(looksSecret('en'), false);
  assert.equal(looksSecret('tdak_abc'), true);
  assert.deepEqual(parseEnvFile('TASKDESK_SECRET_A="x y"\n# c\nB=z\n'), { TASKDESK_SECRET_A: 'x y', B: 'z' });
  assert.equal(secretValue('A', { TASKDESK_SECRET_A: 'from-file' }, {}, () => null), 'from-file');
  assert.equal(secretValue('A', {}, { TASKDESK_SECRET_A: 'from-env' }, () => 'store'), 'from-env');
  assert.equal(secretValue('A', {}, {}, () => 'store'), 'store');
});

test('applies as the person, refuses never-level and secret values, makes one key once, idempotent', async () => {
  const added = await callApi(LOCAL_CTX, 'POST', '/api/providers', { kind: 'openrouter' });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const pid = (added.body as { id: string }).id;
  fs.writeFileSync(path.join(dir, 'data', 'taskdesk-secrets.env'), `TASKDESK_SECRET_OR_KEY=${SECRET}\n`, { mode: 0o600 });
  write({
    settings: { 'tasks.sameTask': true, 'bugReports.offers': false, 'github.star': true, 'no.such.setting': 1 },
    secrets: { [`providers.${pid}.key`]: 'OR_KEY', 'tasks.smartOrder': 'NOPE' },
    agentKey: { name: 'VPS agent' },
  });
  const { out: r, log } = await capture(() => applyConfig());
  assert.ok(r);
  assert.deepEqual(r.errors, []);
  assert.ok(r.applied.includes('tasks.sameTask'), JSON.stringify(r));
  // An approve-level setting applies directly: the admin wrote the file as root.
  assert.ok(r.applied.includes('bugReports.offers'));
  assert.equal(getSettings().sameTask, true);
  assert.equal(getSettings().bugOffers, false);
  const why = Object.fromEntries(r.refused.map((x) => [x.id, x.why]));
  assert.match(why['github.star'], /GitHub/);
  assert.match(why['no.such.setting'], /No setting/);
  assert.match(why['tasks.smartOrder'], /not a secret/);
  if (keysInEnvFile) {
    // Refused with where it goes, and the installer's copy stays (nothing given to the install is lost).
    assert.ok(!r.applied.includes(`providers.${pid}.key`), JSON.stringify(r));
    assert.match(why[`providers.${pid}.key`], /\/etc\/taskdesk\/env/);
    assert.equal(fs.existsSync(path.join(dir, 'data', 'taskdesk-secrets.env')), true);
    fs.rmSync(path.join(dir, 'data', 'taskdesk-secrets.env'));
  } else {
    assert.ok(r.applied.includes(`providers.${pid}.key`), JSON.stringify(r));
    // The key is in its store now: the installer's copy is gone.
    assert.equal(fs.existsSync(path.join(dir, 'data', 'taskdesk-secrets.env')), false);
  }
  // Nothing wrote the value anywhere else.
  const applied = fs.readFileSync(path.join(dir, 'data', 'config-applied.json'), 'utf8');
  assert.ok(!applied.includes(SECRET) && !log.includes(SECRET));
  const key = fs.readFileSync(agentKeyFile(), 'utf8').trim();
  assert.equal(fs.statSync(agentKeyFile()).mode & 0o777, 0o600);
  assert.equal(verifyKey(key)?.name, 'VPS agent');
  assert.ok(!applied.includes(key) && !log.includes(key));
  assert.equal(listKeys(null).filter((k) => k.by === 'config').length, 1);

  // The same file again: nothing runs (a change the person made since stays).
  await callApi(LOCAL_CTX, 'POST', '/api/settings', { sameTask: false });
  const again = await applyConfig();
  assert.equal(again?.hash, r.hash);
  assert.equal(getSettings().sameTask, false);

  // A changed file applies again: what is already so is "unchanged", and no second key.
  write({ settings: { 'tasks.sameTask': true, 'bugReports.offers': false }, agentKey: { name: 'VPS agent' } });
  const third = await applyConfig();
  assert.ok(third);
  assert.deepEqual(third.applied, ['tasks.sameTask']);
  assert.deepEqual(third.unchanged, ['bugReports.offers']);
  assert.equal(listKeys(null).filter((k) => k.by === 'config').length, 1, 'the key is made once');
  assert.equal(third.agentKey?.id, r.agentKey?.id);
});

test('a file that is not JSON or holds a key is refused as a whole', async () => {
  fs.writeFileSync(configFile(), '{ not json');
  const r = await applyConfig();
  assert.match(r!.errors[0], /not JSON/);
  write({ settings: { 'tasks.sameTask': true, 'app.language': SECRET } });
  const s = await applyConfig();
  assert.match(s!.errors.join(), /looks like a key/);
  assert.deepEqual(s!.applied, []);
  assert.ok(!fs.readFileSync(path.join(dir, 'data', 'config-applied.json'), 'utf8').includes(SECRET));
});
