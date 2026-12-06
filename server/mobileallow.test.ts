// The phone's allowlist (mobile.ts `allowed`): the limit row may switch the account and start a re-login, nothing
// else of the accounts API (adding, sharing, order, deleting, tokens).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { allowed } = await import('./mobile.ts');
const ok = (method: string, path: string) => allowed(method, path.split('/').filter(Boolean));

test('the phone may switch the account and sign one in again', () => {
  assert.equal(ok('GET', '/api/accounts'), true);
  assert.equal(ok('POST', '/api/accounts/switch'), true);
  assert.equal(ok('POST', '/api/accounts/acct-1/relogin'), true);
});

test('the rest of the accounts API stays off the phone', () => {
  for (const [m, p] of [
    ['GET', '/api/accounts/switch'],
    ['GET', '/api/accounts/acct-1/relogin'],
    ['POST', '/api/accounts'],
    ['POST', '/api/accounts/login'],
    ['POST', '/api/accounts/order'],
    ['POST', '/api/accounts/add'],
    ['POST', '/api/accounts/add/relogin'],
    ['POST', '/api/accounts/add/x/code'],
    ['POST', '/api/accounts/acct-1/check'],
    ['POST', '/api/accounts/acct-1/sharing'],
    ['POST', '/api/accounts/acct-1/delete'],
    ['POST', '/api/accounts/acct-1/env-removed'],
    ['POST', '/api/accounts/switch/x'],
    ['POST', '/api/accounts/acct-1/relogin/x'],
    ['POST', '/api/account'],
  ] as const) assert.equal(ok(m, p), false, `${m} ${p}`);
});

test('the phone may set its own Working chip, no other setting', () => {
  assert.equal(ok('POST', '/api/settings/lean'), false, 'Lean mode is gone: it is the only mode');
  assert.equal(ok('POST', '/api/settings/working-chip'), true);
  assert.equal(ok('GET', '/api/settings/working-chip'), false);
  assert.equal(ok('POST', '/api/settings'), false);
  assert.equal(ok('POST', '/api/settings/other'), false);
});

test('the phone reads the Bots list, nothing more of the Bots API', () => {
  assert.equal(ok('GET', '/api/bots'), true);
  assert.equal(ok('POST', '/api/bots'), false);
  assert.equal(ok('GET', '/api/bots/x'), false);
});

test('the phone manages a Bot: settings, End Bot, rename, its routines', () => {
  for (const a of ['bot', 'rename', 'pause-job', 'resume-job', 'run-job']) assert.equal(ok('POST', `/api/tasks/t1/${a}`), true, a);
  for (const a of ['unschedule', 'delete', 'command', 'terminal']) assert.equal(ok('POST', `/api/tasks/t1/${a}`), false, a);
});

test('the phone reads providers and their usage limits, nothing else of the providers API', () => {
  assert.equal(ok('GET', '/api/providers'), true);
  for (const [m, p] of [
    ['POST', '/api/providers'],
    ['POST', '/api/providers/openrouter'],
    ['POST', '/api/providers/openrouter/key'],
    ['POST', '/api/providers/openrouter/delete'],
    ['POST', '/api/providers/antigravity/login'],
    ['POST', '/api/providers/openrouter/refresh'],
    ['GET', '/api/providers/openrouter/open-models'],
  ] as const) assert.equal(ok(m, p), false, `${m} ${p}`);
});

test('the phone reads the models and sets the model of a task, nothing more', () => {
  assert.equal(ok('GET', '/api/models'), true);
  assert.equal(ok('POST', '/api/models'), false);
  assert.equal(ok('GET', '/api/models/x'), false);
  assert.equal(ok('POST', '/api/tasks/t1/model'), true);
  assert.equal(ok('POST', '/api/tasks/t1/context'), false);
});

test('the phone reads the Usage page, but picks no plan', () => {
  assert.equal(ok('GET', '/api/usage'), true);
  assert.equal(ok('POST', '/api/usage'), false);
  assert.equal(ok('POST', '/api/usage/plan'), false);
  assert.equal(ok('GET', '/api/usage/plan'), false);
});
