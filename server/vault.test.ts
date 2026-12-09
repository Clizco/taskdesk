import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-vault-'));
const v = await import('./vault.ts');
const { allowed, vaultRoute } = await import('./mobile.ts');
const { callSummary } = await import('./vaultmcp.ts');

const TOKEN = 'eyJ0eXAiOiJKV1QiLCJhbGciOiJSUzI1NiJ9.fake-access-token';

function fresh(write = false) {
  v._reset();
  return v.addAccount('alice', 'microsoft', 'Someone@Live.de', { write }); // private-scan: allow sample consumer-mail address
}

test('accounts: one per address, each with its own connector name', () => {
  const a = fresh();
  assert.equal(a.email, 'someone@live.de'); // private-scan: allow sample consumer-mail address
  assert.equal(a.connector, 'microsoft-someone');
  assert.equal(v.addAccount('alice', 'microsoft', 'someone@live.de', { write: true }).id, a.id); // private-scan: allow sample consumer-mail address
  assert.equal(v.findAccount('alice', 'someone@live.de')?.write, true); // private-scan: allow sample consumer-mail address
  assert.equal(v.addAccount('alice', 'google', 'me@acme.example').connector, 'google-acme');
  assert.equal(v.addAccount('alice', 'google', 'x@gmail.com', { label: 'Privat' }).connector, 'google-privat'); // private-scan: allow sample consumer-mail address
  assert.equal(v.connectorName('google', 'a@b.example', undefined, ['google-b']), 'google-b-2');
  assert.throws(() => v.addAccount('alice', 'yahoo', 'x@y.z'));
  assert.equal(v.accountOfConnector('alice', 'google-acme')?.email, 'me@acme.example');
  assert.equal(v.accountOfConnector('bob', 'google-acme'), undefined);
});

test('a request waits for the phone; approve gives a time-boxed access, the token never leaves memory', async () => {
  const acc = fresh();
  const g = v.request({ person: 'alice', taskId: 't1', taskTitle: 'Steuer', account: acc, reason: 'Find the tax office letter', minutes: 15 });
  assert.equal(g.mode, 'read');
  const waiting = v.waitFor(g.id, 5000);
  v.approve('alice', g.id, TOKEN, 3600, 'Mail.Read');
  const after = await waiting;
  assert.equal(after?.state, 'active');
  assert.ok(after!.until! - Date.now() <= 15 * 60_000 + 50);
  assert.equal(v.accessOf(g.id)?.token, TOKEN);
  assert.ok(!fs.readFileSync(v._file, 'utf8').includes(TOKEN));
  assert.ok(!JSON.stringify(v.grantsOf('alice')).includes(TOKEN));
  assert.throws(() => v.end('bob', g.id));
  // Read covers read only; the grant is this task's only.
  assert.equal(v.activeGrant('t1', acc.id, 'read')?.id, g.id);
  assert.equal(v.activeGrant('t1', acc.id, 'write'), undefined);
  assert.equal(v.activeGrant('t2', acc.id, 'read'), undefined);
  v.end('alice', g.id);
  assert.equal(v.accessOf(g.id), null);
});

test('write needs an account added with writing on', () => {
  const ro = fresh(false);
  assert.throws(() => v.request({ person: 'alice', taskId: 't1', taskTitle: 'x', account: ro, mode: 'write', reason: 'send a mail' }), /may only be read/);
  const rw = fresh(true);
  const g = v.request({ person: 'alice', taskId: 't1', taskTitle: 'x', account: rw, mode: 'write', reason: 'send a mail' });
  v.approve('alice', g.id, TOKEN, 3600);
  assert.equal(v.activeGrant('t1', rw.id, 'read')?.id, g.id);
  assert.equal(v.activeGrant('t1', rw.id, 'write')?.id, g.id);
});

test('the access ends at the shorter of the request and the token lifetime', () => {
  const acc = fresh();
  const g = v.request({ person: 'alice', taskId: 't1', taskTitle: 'x', account: acc, reason: 'read one mail', minutes: 60 });
  v.approve('alice', g.id, TOKEN, 600);
  assert.ok(g.until! - Date.now() <= 9 * 60_000 + 50);
  v.sweep(g.until! + 1);
  assert.equal(v.getGrant(g.id)?.state, 'ended');
});

test('a restart forgets every token: approved grants are over, open requests stay open', async () => {
  const acc = fresh();
  const g = v.request({ person: 'alice', taskId: 't1', taskTitle: 'x', account: acc, reason: 'read one mail' });
  v.approve('alice', g.id, TOKEN, 3600);
  const open = v.request({ person: 'alice', taskId: 't2', taskTitle: 'y', account: acc, reason: 'read another mail' });
  const again = await import(`./vault.ts?again=${Date.now()}`);
  assert.equal(again.getGrant(g.id)?.state, 'ended');
  assert.equal(again.getGrant(g.id)?.endedBy, 'restart');
  assert.equal(again.getGrant(open.id)?.state, 'pending');
  // Approved after the restart: the access works as always.
  again.approve('alice', open.id, TOKEN, 3600);
  assert.equal(again.accessOf(open.id)?.token, TOKEN);
});

test('an open request never runs out; it closes when its task is archived, deleted or handed over', () => {
  const acc = fresh();
  const g = v.request({ person: 'alice', taskId: 't1', taskTitle: 'x', account: acc, reason: 'read one mail' });
  v.sweep(Date.now() + 12 * 3600_000);
  assert.equal(v.getGrant(g.id)?.state, 'pending');
  assert.equal(v.pendingGrant('t1', acc.id, 'read')?.id, g.id);
  const other = v.request({ person: 'alice', taskId: 't2', taskTitle: 'y', account: acc, reason: 'read another mail' });
  assert.equal(v.endTaskGrants('t1'), 1);
  assert.equal(v.getGrant(g.id)?.state, 'expired');
  assert.equal(v.getGrant(g.id)?.endedBy, 'task');
  assert.throws(() => v.approve('alice', g.id, TOKEN, 3600), /expired already/);
  assert.equal(v.getGrant(other.id)?.state, 'pending');
});

test('providers: sign-in scopes per mode, personal Microsoft accounts on the consumers authority', () => {
  const [ms, g] = v.providers({ TASKDESK_VAULT_MICROSOFT_CLIENT_ID: 'abc', TASKDESK_VAULT_GOOGLE_CLIENT_ID: '123-abc.apps.googleusercontent.com' });
  assert.match(ms.tokenUrl, /\/consumers\//);
  assert.ok(ms.signIn.read.includes('offline_access') && ms.signIn.read.includes('Files.Read') && !ms.signIn.read.includes('ReadWrite'));
  assert.ok(ms.signIn.write.includes('Mail.Send'));
  assert.equal(g.redirectUri, 'com.googleusercontent.apps.123-abc:/oauthredirect');
  assert.ok(g.access.read.includes('drive.readonly') && !g.access.read.includes('auth/drive '));
  assert.deepEqual(v.providers({ TASKDESK_GOOGLE_CLIENT: 'off' }), []);
});

test("providers: Taskdesk's own Google client once live, the server's own wins, off turns it off", () => {
  const file = JSON.parse(fs.readFileSync(new URL('../kit/google-client.json', import.meta.url), 'utf8'));
  const shipped = file.phone;
  // Not verified by Google yet: no Google without a client of the server's own.
  if (!file.live) assert.deepEqual(v.providers({}), []);
  const on = { TASKDESK_GOOGLE_CLIENT: 'on' };
  const [g] = v.providers(on);
  assert.equal(g.id, 'google');
  assert.equal(g.clientId, shipped);
  assert.equal(g.redirectUri, `com.googleusercontent.apps.${shipped.replace(/\.apps\.googleusercontent\.com$/, '')}:/oauthredirect`);
  assert.equal(v.providers(on, 'android')[0].clientId, shipped);
  assert.equal(v.providers({ TASKDESK_VAULT_GOOGLE_CLIENT_ID: '123-own.apps.googleusercontent.com' })[0].clientId, '123-own.apps.googleusercontent.com');
  assert.deepEqual(v.providers({ TASKDESK_VAULT_GOOGLE_CLIENT_ID: 'off' }), []);
  assert.deepEqual(v.providers({ TASKDESK_GOOGLE_CLIENT: 'off' }), []);
});

test('providers: the Android app gets its own redirects', () => {
  const env = { TASKDESK_VAULT_MICROSOFT_CLIENT_ID: 'abc', TASKDESK_VAULT_GOOGLE_CLIENT_ID: '123-ios.apps.googleusercontent.com', TASKDESK_APNS_TOPIC: 'com.example.ios' };
  const [ms, g] = v.providers(env, 'android');
  assert.equal(ms.redirectUri, 'msauth.dev.taskdesk.mobile://auth');
  assert.equal(g.redirectUri, 'com.googleusercontent.apps.123-ios:/oauthredirect');
  const [ms2, g2] = v.providers({ ...env, TASKDESK_ANDROID_PACKAGE: 'com.example.android', TASKDESK_VAULT_GOOGLE_ANDROID_CLIENT_ID: '456-and.apps.googleusercontent.com' }, 'android');
  assert.equal(ms2.redirectUri, 'msauth.com.example.android://auth');
  assert.equal(g2.clientId, '456-and.apps.googleusercontent.com');
  assert.equal(g2.redirectUri, 'com.googleusercontent.apps.456-and:/oauthredirect');
  assert.equal(v.providers(env)[0].redirectUri, 'msauth.com.example.ios://auth');
});

test('call summary for the phone: tool and its first arguments, no account noise', () => {
  assert.equal(callSummary('search_drive_files', { user_google_email: 'x@y', query: 'Steuer 2025', page_size: 10 }), 'search_drive_files (query: Steuer 2025, page_size: 10)');
});

test('calls from before connectors come out in the new form (tool, ok/error)', async () => {
  fs.writeFileSync(v._file, JSON.stringify({ accounts: {}, grants: [{ id: 'grant_old', person: 'alice', taskId: 't', taskTitle: 'x', account: 'a', access: 'read', reason: 'r', minutes: 5, createdAt: 1, state: 'ended', calls: [{ at: 2, path: 'v1.0/me/messages', status: 200, bytes: 9 }, { at: 3, path: 'v1.0/me/x', status: 401, bytes: 1 }] }] }));
  const again = await import(`./vault.ts?old=${Date.now()}`);
  const g = again.getGrant('grant_old');
  assert.equal(g?.mode, 'read');
  assert.deepEqual(g?.calls, [{ at: 2, tool: 'v1.0/me/messages', status: 'ok' }, { at: 3, tool: 'v1.0/me/x', status: 'error' }]);
});

test('approve exists only on the phone listener, not in the app API allowlist', async () => {
  assert.equal(allowed('POST', ['api', 'vault', 'grants', 'x', 'approve']), false);
  v._reset();
  const g = v.request({ person: '', taskId: 't1', taskTitle: 'x', account: v.addAccount('', 'microsoft', 'a@b.example'), reason: 'read one mail' });
  const res = await new Promise<{ status: number; body: string }>((resolve) => {
    const srv = http.createServer((req, r) => vaultRoute({ person: null, actor: { kind: 'system' } }, req, r, 'POST', ['api', 'vault', 'grants', g.id, 'approve']));
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as { port: number }).port;
      const req = http.request({ port, method: 'POST', host: '127.0.0.1', headers: { 'content-type': 'application/json' } }, (r) => {
        let b = '';
        r.on('data', (c) => (b += c));
        r.on('end', () => {
          srv.close();
          resolve({ status: r.statusCode ?? 0, body: b });
        });
      });
      req.end(JSON.stringify({ accessToken: TOKEN, expiresIn: 3600 }));
    });
  });
  assert.equal(res.status, 200);
  assert.ok(!res.body.includes(TOKEN));
  assert.equal(v.getGrant(g.id)?.state, 'active');
});

/** One POST to the phone listener's vault route. */
function phonePost(parts: string[], body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolve) => {
    const srv = http.createServer((req, r) => vaultRoute({ person: null, actor: { kind: 'system' } }, req, r, 'POST', parts));
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as { port: number }).port;
      const req = http.request({ port, method: 'POST', host: '127.0.0.1', headers: { 'content-type': 'application/json' } }, (r) => {
        let b = '';
        r.on('data', (c) => (b += c));
        r.on('end', () => {
          srv.close();
          resolve({ status: r.statusCode ?? 0, json: JSON.parse(b || '{}') });
        });
      });
      req.end(JSON.stringify(body));
    });
  });
}

test('a failed approval on the phone ends the request with why (not denied); Try again asks once more', async () => {
  assert.equal(allowed('POST', ['api', 'vault', 'grants', 'x', 'fail']), false);
  assert.equal(allowed('POST', ['api', 'vault', 'logins', 'x', 'fail']), false);
  v._reset();
  const g = v.request({ person: '', taskId: 't1', taskTitle: 'x', account: v.addAccount('', 'microsoft', 'a@b.example'), reason: 'read one mail' });
  const waiting = v.waitFor(g.id, 5000);
  const res = await phonePost(['api', 'vault', 'grants', g.id, 'fail'], { error: 'invalid_grant: AADSTS70008 the refresh token has expired' });
  assert.equal(res.status, 200);
  assert.equal(res.json.retry, false);
  const after = await waiting;
  assert.equal(after?.state, 'ended');
  assert.equal(after?.endedBy, 'error');
  assert.match(after?.error ?? '', /sign in again on the phone/);
  // A deny afterwards changes nothing.
  assert.equal(v.deny('', g.id).state, 'ended');
  const again = await phonePost(['api', 'vault', 'grants', g.id, 'retry'], {});
  const id = (again.json.grant as { id: string }).id;
  assert.notEqual(id, g.id);
  assert.equal(v.getGrant(id)?.state, 'pending');
  assert.equal(v.getGrant(id)?.retryOf, g.id);
  assert.equal((await phonePost(['api', 'vault', 'grants', g.id, 'retry'], {})).json.grant && v.grantsOf('').filter((x) => x.retryOf === g.id).length, 1);
  // A request that was denied cannot be "tried again" from the phone.
  v.deny('', id);
  assert.equal((await phonePost(['api', 'vault', 'grants', id, 'retry'], {})).status, 400);
});
