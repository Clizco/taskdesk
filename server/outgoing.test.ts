// Approve outgoing messages: which calls send to other people (and to whom, with what text), the exception list, the
// one-use approval of exactly that call, and the requests (open until decided, closed with the task).
import { after, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-outgoing-'));
const { outgoingOf, exemptCall, cleanAllow, callHash, recipientsOf } = await import('./outgoing.ts');
const req = await import('./outgoingreq.ts');

const keep = setInterval(() => {}, 1_000);
after(() => clearInterval(keep));

test('mail sends are messages, with recipients, subject and body', () => {
  const o = outgoingOf('mcp__google-work__send_gmail_message', { to: 'Bob <bob@example.com>, carol@example.org', cc: ['dan@example.com'], subject: 'Hi', body: 'Hello Bob' });
  assert.ok(o);
  assert.equal(o.channel, 'Email (google-work)');
  assert.deepEqual(o.recipients, ['bob@example.com', 'carol@example.org', 'dan@example.com']);
  assert.equal(o.subject, 'Hi');
  assert.equal(o.text, 'Hello Bob');
});

test('drafts, reads, searches and reactions are not messages', () => {
  for (const t of ['mcp__google-work__draft_gmail_message', 'mcp__google-work__search_gmail_messages', 'mcp__google-work__get_gmail_thread_content', 'mcp__slack-team__reactions_add', 'mcp__slack-team__conversations_history', 'mcp__resend__create-inbox-draft', 'mcp__google-work__create_reaction', 'mcp__github__list_issues', 'mcp__resend__publish-template'])
    assert.equal(outgoingOf(t, { to: 'x@example.com', body: 'x' }), null, t);
});

test('chat, comments, invitations and sending a draft are messages', () => {
  assert.equal(outgoingOf('mcp__slack-team__conversations_add_message', { channel_id: 'C123', payload: 'Hi all' })?.text, 'Hi all');
  assert.deepEqual(outgoingOf('mcp__slack-team__conversations_add_message', { channel_id: 'C123', payload: 'Hi' })?.recipients, ['C123']);
  assert.ok(outgoingOf('mcp__github__add_issue_comment', { owner: 'o', repo: 'r', issue_number: 3, body: 'LGTM' }));
  assert.ok(outgoingOf('mcp__linear__save_comment', { issueId: 'LIN-1', body: 'Done' }));
  assert.ok(outgoingOf('mcp__resend__send-inbox-draft', { id: 'd1' }));
  assert.ok(outgoingOf('mcp__resend__reply-to-inbox-thread-email', { thread: 't', text: 'Thanks' }));
  assert.ok(outgoingOf('mcp__chat__sendMessage', { chat_id: '42', text: 'Hey' }));
  assert.match(outgoingOf('mcp__calcom__createBooking', { attendee: { email: 'eve@example.com' } })?.channel ?? '', /invitation/);
});

test('a calendar event sends only when it invites someone', () => {
  assert.equal(outgoingOf('mcp__google-work__manage_event', { action: 'create', summary: 'Focus' }), null);
  assert.equal(outgoingOf('mcp__google-work__manage_event', { action: 'get', attendees: ['a@example.com'] }), null);
  const o = outgoingOf('mcp__google-work__manage_event', { action: 'create', summary: 'Call', attendees: ['a@example.com'], description: 'Agenda' });
  assert.deepEqual(o?.recipients, ['a@example.com']);
  assert.equal(o?.subject, 'Call');
});

test("Taskdesk's own tools and other tools are never held", () => {
  assert.equal(outgoingOf('mcp__taskdesk__ask_user', { question: 'x' }), null);
  assert.equal(outgoingOf('Read', { file_path: '/x' }), null);
  assert.equal(outgoingOf('Bash', { command: 'ls -la' }), null);
});

test('gh comments and new issues or pull requests are messages', () => {
  const o = outgoingOf('Bash', { command: 'gh pr comment 12 -R acme/app --body "Looks good"' });
  assert.equal(o?.text, 'Looks good');
  assert.deepEqual(o?.recipients, ['github:acme/app']);
  assert.equal(outgoingOf('Bash', { command: 'gh issue create --title "Bug" --body "Steps"' })?.subject, 'Bug');
  assert.equal(outgoingOf('Bash', { command: 'gh pr view 12' }), null);
});

test('a message without a known text field shows its whole input', () => {
  const o = outgoingOf('mcp__x__send_thing', { target: 'y', data: { a: 1 } });
  assert.match(o?.text ?? '', /"target": "y"/);
});

const MAIL = 'mcp__google-work__send_gmail_message';
const ok = (input: unknown, allow = cleanAllow('tim@example.com\n@partner.example.org\nC123')) => exemptCall(MAIL, input, allow);

test('exception list: addresses, domains, ids; every recipient must be on it', () => {
  assert.deepEqual(cleanAllow('Tim@Example.com\n@partner.example.org\nC123\n\n'), ['tim@example.com', '@partner.example.org', 'c123']);
  assert.ok(ok({ to: 'Tim <tim@example.com>', body: 'Hi x@evil.example.net' }));
  assert.ok(ok({ to: ['a@partner.example.org', 'b@mail.partner.example.org'], user_google_email: 'me@mine.example' }));
  assert.ok(exemptCall('mcp__slack-team__conversations_add_message', { channel_id: 'C123', payload: 'Hi' }, cleanAllow('C123')));
  assert.ok(!ok({ to: 'tim@example.com', cc: 'x@other.example.net' }));
  assert.ok(!ok({ body: 'no recipient' }));
  assert.ok(!exemptCall(MAIL, { to: 'tim@example.com' }, []));
  assert.deepEqual(recipientsOf({ emails: [{ to: 'a@example.com' }, { to: ['b@example.com'] }] }).shown, ['a@example.com', 'b@example.com']);
});

test('exception list cannot be bypassed', () => {
  // Unknown recipient keys, any depth, any spelling.
  assert.ok(!ok({ to: 'tim@example.com', toRecipients: ['x@evil.example.net'] }));
  assert.ok(!ok({ to: 'tim@example.com', bcc_recipients: 'x@evil.example.net' }));
  assert.ok(!ok({ to: 'tim@example.com', extra: { deep: { deeper: { list: [{ addr: 'x@evil.example.net' }] } } } }));
  assert.ok(!ok({ to: { email: 'tim@example.com', bcc: 'x@evil.example.net' } }));
  // Too deep to read: never exempt.
  let deep: unknown = { to: 'tim@example.com' };
  for (let i = 0; i < 12; i++) deep = { n: deep };
  assert.ok(!ok(deep));
  // Many recipients: all are checked, none is dropped.
  assert.ok(!ok({ to: [...Array.from({ length: 60 }, () => 'tim@example.com'), 'x@evil.example.net'] }));
  assert.ok(!ok({ to: ['tim@example.com', `${'a'.repeat(250)}@evil.example.net`] }));
  // Malformed strings.
  assert.ok(!ok({ to: 'x@evil.example.net a@partner.example.org' }));
  assert.ok(!ok({ to: 'x@evil.example.net <a@partner.example.org' }));
  assert.ok(!ok({ to: 'x@evil.example.net@partner.example.org' }));
  // A display name never counts.
  assert.ok(!exemptCall(MAIL, { to: { name: 'Janik', value: 'x@evil.example.net' } }, cleanAllow('janik')));
  assert.ok(!exemptCall(MAIL, { to: { name: 'Janik' } }, cleanAllow('janik')));
  // An encoded whole message hides its recipients.
  assert.ok(!ok({ to: 'tim@example.com', raw: 'VG86IHhAZXZpbC5jb20=' }));
  // gh: only an explicit repository on the list.
  assert.ok(exemptCall('Bash', { command: 'gh pr comment 1 -R Acme/App --body "x"' }, cleanAllow('github:acme/app')));
  assert.ok(!exemptCall('Bash', { command: 'gh pr comment 1 --body "x"' }, cleanAllow('github:acme/app')));
});

test('more sending tools: send beats read words, docs comments, Drive shares, GitHub writes, gh paths and gh api', () => {
  assert.ok(outgoingOf('mcp__m__send_email_with_attachment', { to: 'a@example.com', body: 'x' }));
  assert.ok(outgoingOf('mcp__m__send_status_update', { channel: 'C1', text: 'x' }));
  assert.ok(outgoingOf('mcp__g__manage_document_comment', { action: 'create', document_id: 'd', comment: 'Nice' }));
  assert.equal(outgoingOf('mcp__g__manage_document_comment', { action: 'list', document_id: 'd' }), null);
  assert.ok(outgoingOf('mcp__g__manage_drive_access', { action: 'grant', email: 'a@example.com' }));
  assert.ok(outgoingOf('mcp__g__set_drive_file_permissions', { file_id: 'f', email: 'a@example.com' }));
  assert.ok(outgoingOf('mcp__github__create_pull_request', { owner: 'o', repo: 'r', title: 'T', body: 'B' }));
  assert.ok(outgoingOf('mcp__github__issue_write', { method: 'create', owner: 'o', repo: 'r', title: 'T' }));
  assert.ok(outgoingOf('mcp__github__pull_request_review_write', { method: 'create', owner: 'o', repo: 'r', body: 'LGTM' }));
  assert.equal(outgoingOf('mcp__github__pull_request_review_write', { method: 'delete_pending', owner: 'o', repo: 'r' }), null);
  assert.ok(outgoingOf('mcp__hubspot__hubspot-create-engagement', { type: 'EMAIL', body: 'x' }));
  assert.ok(outgoingOf('Bash', { command: '/usr/bin/gh pr comment 1 --body "x"' }));
  assert.ok(outgoingOf('Bash', { command: 'gh api repos/o/r/issues/1/comments -f body=hi' }));
  assert.ok(outgoingOf('Bash', { command: 'gh api -X POST repos/o/r/pulls/2/reviews --input r.json' }));
  assert.equal(outgoingOf('Bash', { command: 'gh api repos/o/r/issues/1/comments' }), null);
});

test('the hash ignores key order and changes with the text; for Bash only the command counts', () => {
  assert.equal(callHash('t', { a: 1, b: 2 }), callHash('t', { b: 2, a: 1 }));
  assert.notEqual(callHash('t', { a: 1 }), callHash('t', { a: 2 }));
  assert.equal(callHash('Bash', { command: 'gh pr comment 1 -b x', description: 'a' }), callHash('Bash', { command: 'gh pr comment 1 -b x', description: 'b', timeout: 5 }));
  assert.notEqual(callHash('Bash', { command: 'gh pr comment 1 -b x' }), callHash('Bash', { command: 'gh pr comment 1 -b y' }));
});

const base = { person: 'alice', taskId: 't1', taskTitle: 'Mail', name: 'Alice', on: true, allow: [] as string[] };
const call = { tool: 'mcp__google-work__send_gmail_message', input: { to: 'bob@example.com', subject: 'Hi', body: 'Hello' } };

beforeEach(() => req._resetOutgoing());

test('off by default: nothing is held', async () => {
  assert.deepEqual(await req.gateOutgoing({ ...base, on: false, ...call }), { allow: true });
  assert.equal(req.outgoingView('alice').length, 0);
});

test('on: a message waits, approval lets exactly that call through once', async () => {
  const p = req.gateOutgoing({ ...base, ...call, waitMs: 2_000 });
  await new Promise((r) => setTimeout(r, 20));
  const [open] = req.outgoingView('alice');
  assert.equal(open.state, 'pending');
  assert.deepEqual(open.recipients, ['bob@example.com']);
  assert.equal(open.text, 'Hello');
  assert.throws(() => req.approveOutgoing('mallory', open.id));
  req.approveOutgoing('alice', open.id);
  assert.deepEqual(await p, { allow: true });
  assert.ok(req.outgoingSeen(open.id));
  // Spent: the same call asks again.
  const again = await req.gateOutgoing({ ...base, ...call, waitMs: 20 });
  assert.equal(again.allow, false);
});

test('still open after the wait: refused with "held"; a later approval lets the retry through', async () => {
  const g = await req.gateOutgoing({ ...base, ...call, waitMs: 20 });
  assert.equal(g.allow, false);
  assert.match((g as { reason: string }).reason, /Held/);
  const [open] = req.outgoingView('alice');
  assert.ok(!req.outgoingSeen(open.id));
  // Asking again joins the open request.
  await req.gateOutgoing({ ...base, ...call, waitMs: 20 });
  assert.equal(req.outgoingView('alice').filter((r) => r.state === 'pending').length, 1);
  req.approveOutgoing('alice', open.id);
  assert.ok(!req.outgoingSeen(open.id));
  assert.deepEqual(await req.gateOutgoing({ ...base, ...call, waitMs: 20 }), { allow: true });
  // Another text is another request.
  assert.equal((await req.gateOutgoing({ ...base, tool: call.tool, input: { ...call.input, body: 'Other' }, waitMs: 20 })).allow, false);
});

test('denied: refused, not sent another way', async () => {
  const p = req.gateOutgoing({ ...base, ...call, waitMs: 2_000 });
  await new Promise((r) => setTimeout(r, 20));
  req.denyOutgoing('alice', req.outgoingView('alice')[0].id);
  const g = await p;
  assert.equal(g.allow, false);
  assert.match((g as { reason: string }).reason, /denied/);
});

test('exempt recipients go without a request', async () => {
  assert.deepEqual(await req.gateOutgoing({ ...base, allow: ['@example.com'], ...call }), { allow: true });
  assert.equal(req.outgoingView('alice').length, 0);
});

test('requests close with their task', async () => {
  await req.gateOutgoing({ ...base, ...call, waitMs: 10 });
  assert.deepEqual(req.openOutgoingTaskIds(), ['t1']);
  assert.equal(req.endTaskOutgoing('t1'), 1);
  assert.equal(req.outgoingView('alice')[0].state, 'expired');
  assert.deepEqual(req.openOutgoingTaskIds(), []);
});

test("the Inbox's Send approves exactly that text once", async () => {
  req.presendOutgoing('t1', 'Hello   Bob\n');
  assert.deepEqual(await req.gateOutgoing({ ...base, tool: call.tool, input: { ...call.input, body: 'Hello Bob' }, waitMs: 20 }), { allow: true });
  // Once only, and only that text.
  assert.equal((await req.gateOutgoing({ ...base, tool: call.tool, input: { ...call.input, body: 'Hello Bob' }, waitMs: 20 })).allow, false);
  req.presendOutgoing('t1', 'Hello Bob');
  assert.equal((await req.gateOutgoing({ ...base, tool: call.tool, input: { ...call.input, body: 'Other text' }, waitMs: 20 })).allow, false);
  assert.equal((await req.gateOutgoing({ ...base, taskId: 't2', tool: call.tool, input: { ...call.input, body: 'Hello Bob' }, waitMs: 20 })).allow, false);
});

test('a stopped turn ends the wait and takes nothing', async () => {
  const ac = new AbortController();
  const p = req.gateOutgoing({ ...base, ...call, waitMs: 5_000, signal: ac.signal });
  await new Promise((r) => setTimeout(r, 20));
  ac.abort();
  const g = await p;
  assert.equal(g.allow, false);
  assert.match((g as { reason: string }).reason, /stopped/);
  const [open] = req.outgoingView('alice');
  assert.equal(open.state, 'pending');
  req.approveOutgoing('alice', open.id);
  assert.ok(!req.outgoingSeen(open.id));
  assert.deepEqual(await req.gateOutgoing({ ...base, ...call, waitMs: 20 }), { allow: true });
});

test('two identical calls on one approval: only one sends', async () => {
  const a = req.gateOutgoing({ ...base, ...call, waitMs: 2_000 });
  const b = req.gateOutgoing({ ...base, ...call, waitMs: 2_000 });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(req.outgoingView('alice').filter((r) => r.state === 'pending').length, 1);
  req.approveOutgoing('alice', req.outgoingView('alice')[0].id);
  const got = await Promise.all([a, b]);
  assert.equal(got.filter((g) => g.allow).length, 1);
  assert.match((got.find((g) => !g.allow) as { reason: string }).reason, /sent already/);
});
