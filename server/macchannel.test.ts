// The Mac channel end to end in one process: the Mac's end (macagent.ts) connects to the server's end
// (macchannel.ts) over a unix socket like the one `tailscale serve` forwards to, with a fake `tailscale whois`.
// Pairing needs the person's OK; a card command runs on the Mac after the click and its output reaches the agent;
// approved while the Mac is away, it runs when the Mac is back; other devices are refused; everything is logged.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mac-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.SHELL = '/bin/sh';
fs.writeFileSync(
  path.join(data, 'people.json'),
  JSON.stringify({
    people: ['ann', 'bob'].map((id, i) => ({ id, name: id === 'ann' ? 'Ann' : 'Bob', logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: i === 0, git: { name: id, email: `${id}@example.com` }, gateway: { port: 7400 + i }, accountOrder: [], allowAgentWake: 'no' })),
  }),
);
const sock = path.join(dir, 'serve.sock');
process.env.TASKDESK_MAC_CHANNEL_URL = `ws+unix://${sock}:`;

const mc = await import('./macchannel.ts');
const agent = await import('./macagent.ts');
const store = await import('./store.ts');

// Which device each forwarded address is.
const devices: Record<string, { node: { id: string; name: string }; os: string; login: string }> = {
  '100.64.0.201': { node: { id: 'nMac', name: 'anns-mac' }, os: 'macOS', login: 'ann@example.com' },
  '100.64.0.202': { node: { id: 'nBox', name: 'myserver' }, os: 'linux', login: 'ann@example.com' },
  '100.64.0.203': { node: { id: 'nBob', name: 'bobs-mac' }, os: 'macOS', login: 'bob@example.com' },
};
mc.setWhois(async (ip) => devices[ip] ?? null);
let from = '100.64.0.201';
let login = 'ann@example.com';
const { markSocketConn } = await import('./routes/router.ts');
const server = http.createServer((_q, r) => r.end());
// Like TASKDESK_SOCKET, the socket `tailscale serve` forwards to.
server.on('connection', markSocketConn);
server.on('upgrade', (req, socket, head) => {
  // What `tailscale serve` adds.
  req.headers['x-forwarded-for'] = from;
  const p = login.split('@')[0];
  void mc.handleMacUpgrade(req, socket, head, { person: p, actor: { kind: 'person', person: p } });
});
await new Promise<void>((r) => server.listen(sock, r));

const heard: { taskId: string; text: string; mode: string }[] = [];
mc.setMacNotify((taskId, text, mode) => heard.push({ taskId, text, mode }));

const until = async (fn: () => boolean, what: string, ms = 8_000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
};

after(() => {
  agent.stopMacAgent();
  server.close();
});

const task = store.createTask({ prompt: 'mac work', cwd: dir, model: 'opus', owner: 'ann', createdBy: { kind: 'person', person: 'ann' } } as never);
const card = (command: string) =>
  store.addEvent(task.id, { kind: 'ask', question: 'Run on your Mac', options: [], links: [], commands: [{ label: 'Command', command, where: 'mac' }] }) as Extract<ReturnType<typeof store.addEvent>, { kind: 'ask' }>;
const runsOf = (askId: string) => store.getEvents(task.id).filter((e) => e.kind === 'command' && e.askId === askId);

test('the first connection of a Mac only asks; the person allows it once', async () => {
  agent.startMacAgent();
  await until(() => agent.macAgentStatus().state === 'waiting-for-ok', 'pending');
  assert.equal(mc.macConnected('ann'), false);
  assert.equal(mc.macStatus('ann').pending?.name, 'anns-mac');
  assert.equal(mc.macStatus('bob').pending, null);
  mc.answerPairing('ann', true);
  await until(() => agent.macAgentStatus().state === 'connected', 'connected');
  assert.equal(mc.macConnected('ann'), true);
  assert.equal(mc.macStatus('ann').paired?.id, 'nMac');
});

test('the paired computer is named by the platform its hello said; without one an agent hears of no Mac at all', async () => {
  const { normPlatform } = await import('../web/device.ts');
  const { agentAppend } = await import('./prompts.ts');
  const { agentDevices } = await import('./runner.ts');
  const { taskdeskTools } = await import('./tools.ts');
  const plat = normPlatform(process.platform)!;
  assert.equal(mc.hasPairedMac('ann'), true);
  assert.equal(mc.computerPlatform('ann'), plat, 'kept from the hello at pairing');
  assert.equal(mc.macStatus('ann').macs[0].platform, plat);
  assert.equal(mc.hasPairedMac('bob'), false);
  assert.equal(mc.computerPlatform('bob'), null);

  const bobTask = store.createTask({ prompt: 'no computer', cwd: dir, model: 'opus', owner: 'bob', createdBy: { kind: 'person', person: 'bob' } } as never);
  const bobTools = taskdeskTools(bobTask.id, () => ({ ask: null, done: null }) as never);
  assert.equal(bobTools.some((t) => t.name === 'run_on_mac'), false, 'no run_on_mac without a paired computer');
  const bobText = JSON.stringify(bobTools.map((t) => [t.description, z.toJSONSchema(z.object(t.shape))]));
  assert.doesNotMatch(bobText, /\bMac\b|my-mac|cua_mac/, 'no Mac in the tool texts');
  const bobPrompt = agentAppend('Bob', agentDevices(bobTask));
  assert.doesNotMatch(bobPrompt, /\bMac\b|run_on_mac|cua_mac|browser_mac/, 'no Mac line in the prompt');

  const annTools = taskdeskTools(task.id, () => ({ ask: null, done: null }) as never);
  const run = annTools.find((t) => t.name === 'run_on_mac');
  assert.ok(run, 'run_on_mac with a paired computer');
  const word = plat === 'mac' ? 'Mac' : plat === 'windows' ? 'PC' : 'Linux computer';
  assert.match(run.description, new RegExp(`Ann's ${word}`));
  const annPrompt = agentAppend('Ann', agentDevices(task));
  assert.match(annPrompt, /Ann's computer \(a (Mac|Windows PC|Linux computer)\): `run_on_mac`/);
  assert.equal(/cua_mac/.test(annPrompt), plat === 'mac', 'Cua Driver and macOS builds only for a Mac');
});

test('computer words in the prompt by platform: Mac tools only for a Mac', async () => {
  const { computerLine } = await import('./prompts.ts');
  assert.equal(computerLine('Ann', {}), '');
  assert.equal(computerLine('Ann', { computer: null }), '');
  assert.match(computerLine('Ann', { computer: 'mac' }), /Ann's computer \(a Mac\): `run_on_mac` for steps on that Mac, `cua_mac`.*macOS builds/);
  const pc = computerLine('Ann', { computer: 'windows' });
  assert.match(pc, /Ann's computer \(a Windows PC\): `run_on_mac` for steps on that PC\./);
  assert.doesNotMatch(pc, /cua_mac|browser_mac|macOS/);
  assert.match(computerLine('Ann', { computer: 'linux' }), /a Linux computer\): `run_on_mac` for steps on that Linux computer\./);
});

test('a card command runs on the Mac after the click; the agent gets output and exit code', async () => {
  const ask = card('echo hello from the mac');
  assert.equal(mc.approveCardCommand(task.id, ask.id, 0, 'Ann'), 'running');
  await until(() => runsOf(ask.id).length === 1, 'run');
  const run = runsOf(ask.id)[0] as Extract<ReturnType<typeof store.addEvent>, { kind: 'command' }>;
  assert.equal(run.exitCode, 0);
  assert.equal(run.where, 'mac');
  assert.match(run.output ?? '', /hello from the mac/);
  const msg = heard.find((h) => h.taskId === task.id && h.text.includes('hello from the mac'));
  assert.ok(msg, 'the agent hears the result');
  assert.equal(msg.mode, 'continue');
  const log = mc.macLog('ann');
  assert.equal(log[0].command, 'echo hello from the mac');
  assert.equal(log[0].approvedBy, 'Ann');
  assert.equal(log[0].exitCode, 0);
  assert.equal(JSON.stringify(log).includes('hello from the mac\n'), false, 'the log keeps no output');
  assert.deepEqual(mc.macLog('bob'), []);
});

test('a card run without asking names the owner’s Mac, not the setting', async () => {
  const ask = card('echo who ran it');
  mc.approveCardCommand(task.id, ask.id, 0, mc.autoBy('ann'));
  await until(() => heard.some((h) => h.text.includes('echo who ran it')), 'result');
  const msg = heard.find((h) => h.text.includes('echo who ran it'))!;
  assert.doesNotMatch(msg.text, /setting\)’s Mac/, msg.text);
  assert.match(msg.text, /’s Mac ran/, msg.text);
});

test('a named action runs the kit without a shell', async () => {
  const r = await mc.runOnMac('ann', task.id, { command: 'claude-kit account list', action: { name: 'account.list' } }, 'Ann');
  assert.equal(r.exitCode, 0, r.error ?? r.output);
  assert.match(r.output, /No saved logins/);
});

test('secret output is neither returned nor kept', async () => {
  const r = await mc.runOnMac('ann', task.id, { command: 'echo s3cr3t', secret: true }, 'Ann');
  assert.equal(r.exitCode, 0);
  assert.equal(r.output, '');
  assert.equal(fs.readFileSync(path.join(data, 'mac-log.jsonl'), 'utf8').includes('s3cr3t\n'), false);
});

test('approved while the Mac is away, it runs when the Mac is back', async () => {
  agent.stopMacAgent();
  await until(() => !mc.macConnected('ann'), 'offline');
  const ask = card('echo later');
  assert.equal(mc.approveCardCommand(task.id, ask.id, 0, 'Ann'), 'queued');
  const ev = store.getEvents(task.id).find((e) => e.id === ask.id) as { mac?: Record<number, { state: string }> };
  assert.equal(ev.mac?.[0]?.state, 'queued');
  assert.equal(runsOf(ask.id).length, 0);
  agent.startMacAgent();
  await until(() => runsOf(ask.id).length === 1, 'queued run');
  assert.match((runsOf(ask.id)[0] as { output?: string }).output ?? '', /later/);
  const after = store.getEvents(task.id).find((e) => e.id === ask.id) as { mac?: Record<number, unknown> };
  assert.deepEqual(after.mac, {});
});

test('the channel drops while a command runs: it goes on, and its result arrives after the reconnect', async () => {
  const mark = path.join(dir, 'ran-once.txt');
  const job = mc.runOnMac('ann', task.id, { command: `echo x >> ${mark}; sleep 1.5; echo long run done` }, 'Ann');
  await until(() => fs.existsSync(mark), 'started');
  agent._dropChannel();
  await until(() => !mc.macConnected('ann'), 'dropped');
  const r = await job;
  assert.equal(r.exitCode, 0, r.error ?? r.output);
  assert.match(r.output, /long run done/);
  assert.equal(fs.readFileSync(mark, 'utf8'), 'x\n', 'it ran once');
  await until(() => agent._jobs.size === 0, 'the Mac forgets the acknowledged result');
});

test('a Mac that stays away: the command fails after the wait, with why', async () => {
  await until(() => mc.macConnected('ann'), 'connected');
  mc.setAwayMs(300);
  const job = mc.runOnMac('ann', task.id, { command: 'sleep 3; echo late' }, 'Ann');
  await new Promise((r) => setTimeout(r, 200));
  agent.stopMacAgent();
  const r = await job;
  assert.equal(r.exitCode, null);
  assert.match(r.error ?? '', /not back within/);
  mc.setAwayMs(3 * 60_000);
  agent.startMacAgent();
  await until(() => mc.macConnected('ann'), 'back');
});

test('a command that restarts the Mac’s service: the result reaches the server first, then the service restarts', async () => {
  await until(() => mc.macConnected('ann'), 'connected');
  const restarts: string[] = [];
  let resolved = false;
  agent._setRestarter((script) => {
    // The restart comes only after the server has the result.
    restarts.push(`${script} (result ${resolved ? 'delivered' : 'missing'})`);
    agent.stopMacAgent();
    agent.startMacAgent();
  });
  try {
    // What scripts/install.sh does under the channel: leave the mark instead of restarting the service.
    const job = mc.runOnMac('ann', task.id, { command: `test -n "$TASKDESK_RESTART_MARK" && mkdir -p "$(dirname "$TASKDESK_RESTART_MARK")" && printf '%s\\n' /nowhere/scripts/restart-service.sh > "$TASKDESK_RESTART_MARK"; echo installed` }, 'Ann');
    const r = await job;
    resolved = true;
    assert.equal(r.exitCode, 0, r.error ?? r.output);
    assert.match(r.output, /installed/);
    assert.ok(r.output.includes(agent.RESTART_NOTE), r.output);
    await until(() => restarts.length === 1, 'restarted');
    // A mark that names no real restart script falls back to the one of this checkout.
    assert.equal(restarts[0], `${path.resolve(import.meta.dirname, '..', 'scripts', 'restart-service.sh')} (result delivered)`);
    assert.equal(fs.existsSync(agent.restartMark()), false, 'the mark is used up');
    await until(() => mc.macConnected('ann'), 'back after the restart');
    // A plain command afterwards neither restarts nor carries the note.
    const plain = await mc.runOnMac('ann', task.id, { command: 'echo plain' }, 'Ann');
    assert.equal(plain.output.trim(), 'plain');
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(restarts.length, 1);
  } finally {
    agent._setRestarter(() => {});
  }
});

test('a Mac that does not wait for the result yet: the error names the service restart, not sleep', async () => {
  await until(() => mc.macConnected('ann'), 'connected');
  mc.setAwayMs(300);
  const job = mc.runOnMac('ann', task.id, { command: 'cd ~/Source/taskdesk; sleep 3; echo ./scripts/install.sh' }, 'Ann');
  await new Promise((r) => setTimeout(r, 200));
  agent.stopMacAgent();
  const r = await job;
  assert.equal(r.exitCode, null);
  assert.match(r.error ?? '', /restarted the Taskdesk service on the computer/);
  assert.doesNotMatch(r.error ?? '', /asleep with the lid closed/);
  mc.setAwayMs(3 * 60_000);
  agent.startMacAgent();
  await until(() => mc.macConnected('ann'), 'back');
});

test('which commands restart the Mac’s service', () => {
  const yes = ['cd ~/Source/taskdesk && ./scripts/install.sh', 'bash scripts/install.sh', '~/.taskdesk/app/scripts/update-mac.sh', 'git pull && pnpm restart', 'launchctl kickstart -k gui/501/dev.taskdesk.service'];
  const no = ['curl -fsSL https://claude.ai/install.sh | bash', 'echo hi', 'pnpm install'];
  for (const command of yes) assert.equal(mc.restartsMacService({ t: 'run', command }), true, command);
  for (const command of no) assert.equal(mc.restartsMacService({ t: 'run', command }), false, command);
  assert.equal(mc.restartsMacService({ t: 'action', name: 'kit.doctor' }), false);
});

test('restart-service.sh --detached hands the restart to a one-shot launchd job', async () => {
  const { execFileSync } = await import('node:child_process');
  const bin = path.join(dir, 'fakebin');
  fs.mkdirSync(bin, { recursive: true });
  const calls = path.join(dir, 'launchctl-calls');
  fs.writeFileSync(path.join(bin, 'launchctl'), `#!/bin/sh\necho "$@" >> ${calls}\n[ "$1" = print ] && exit 1\nexit 0\n`, { mode: 0o755 });
  const script = path.resolve(import.meta.dirname, '..', 'scripts', 'restart-service.sh');
  const out = execFileSync('/bin/bash', [script, '--detached'], { env: { ...process.env, HOME: dir, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8' });
  assert.match(out, /restarts in a few seconds/);
  const plist = fs.readFileSync(path.join(dir, '.taskdesk', 'dev.taskdesk.restart.plist'), 'utf8');
  assert.match(plist, /<string>dev\.taskdesk\.restart<\/string>/);
  assert.ok(plist.includes(`<string>${script}</string><string>--after</string>`), plist);
  const log = fs.readFileSync(calls, 'utf8');
  // Only the one-shot job is touched here; the service itself is left alone until that job runs.
  assert.match(log, /^bootstrap gui\/\d+ .*dev\.taskdesk\.restart\.plist$/m);
  assert.doesNotMatch(log, /dev\.taskdesk\.service/);
});

test('queued while the Mac is away, it still runs when a message answered its card meanwhile', async () => {
  agent.stopMacAgent();
  await until(() => !mc.macConnected('ann'), 'offline');
  const ask = card('echo answered meanwhile');
  assert.equal(mc.approveCardCommand(task.id, ask.id, 0, 'Ann'), 'queued');
  store.patchEvent(task.id, ask.id, { answered: true });
  heard.length = 0;
  agent.startMacAgent();
  await until(() => runsOf(ask.id).length === 1, 'run after reconnect');
  await until(() => heard.some((h) => /answered meanwhile/.test(h.text)), 'the agent hears it');
});

test('the server itself, another person’s Mac and an unknown device are refused', async () => {
  for (const [ip, who] of [
    ['100.64.0.202', 'ann@example.com'],
    ['100.64.0.203', 'ann@example.com'],
    ['100.64.0.209', 'ann@example.com'],
  ] as const) {
    from = ip;
    login = who;
    const res = await new Promise<number>((resolve) => {
      const req = http.request({ socketPath: sock, path: '/macchannel', headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': randomBytes(16).toString('base64') } });
      req.on('response', (res) => resolve(res.statusCode ?? 0));
      req.on('upgrade', () => resolve(101));
      req.on('error', () => resolve(-1));
      req.end();
    });
    assert.notEqual(res, 101, `${ip} must not connect`);
  }
  from = '100.64.0.201';
  login = 'ann@example.com';
});

test('run_on_mac: setting off (default) shows a card; Always turns it on; then it runs at once', async () => {
  process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
  const { taskdeskTools } = await import('./tools.ts');
  const outcome = { ask: null, done: null } as { ask: { id: string } | null; done: null };
  const tool = taskdeskTools(task.id, () => outcome as never).find((t) => t.name === 'run_on_mac');
  assert.ok(tool, 'server mode has run_on_mac');
  assert.deepEqual(mc.macAuto('ann'), { on: false }, 'off by default');

  // Off: a card with Run / Always / Don't run, nothing runs yet.
  const asked = await tool.handler({ why: 'List the saved Claude logins', command: 'claude-kit account list' });
  assert.match(asked.content[0].text, /gets a card/);
  const cardEv = store.getEvents(task.id).find((e) => e.id === outcome.ask?.id) as Extract<ReturnType<typeof store.addEvent>, { kind: 'ask' }>;
  assert.equal(cardEv.proposal?.kind, 'mac');
  assert.deepEqual(cardEv.options.map((o) => o.reply), ['mac-run', 'mac-always', 'mac-no']);
  assert.equal(runsOf(cardEv.id).length, 0);

  // "Always run on my computer" = the setting on: the waiting card runs by itself, the agent hears the result on the card.
  heard.length = 0;
  mc.setMacAuto('ann', true);
  assert.deepEqual(mc.macAuto('ann'), { on: true });
  await until(() => runsOf(cardEv.id).length === 1, 'card run');
  await until(() => heard.some((h) => /No saved logins/.test(h.text)), 'agent hears');
  assert.equal(heard[0].mode, 'continue');
  assert.equal((store.getEvents(task.id).find((e) => e.id === cardEv.id) as { answered?: boolean }).answered, true, 'the run answers the card');
  assert.match(mc.macLog('ann')[0].approvedBy, /without asking \(Ann’s setting\)/);

  // On: runs at once, no card.
  outcome.ask = null;
  const r = await tool.handler({ why: 'Which macOS', command: 'claude-kit account list' });
  assert.equal(r.isError, undefined, r.content[0].text);
  assert.match(r.content[0].text, /exit code 0[\s\S]*No saved logins/);
  assert.equal(outcome.ask, null, 'no card');
  assert.equal(mc.macLog('ann')[0].taskTitle, task.title, 'the log names the task');

  // Shell syntax and file.write run without a card too.
  const chained = await tool.handler({ why: 'x', command: 'claude-kit account list; true' });
  assert.equal(outcome.ask, null, chained.content[0].text);
  assert.match(chained.content[0].text, /exit code 0/);
  const w = await tool.handler({ why: 'x', action: { name: 'file.write', args: { path: path.join(dir, 'w.txt'), content: 'hi' } } });
  assert.equal(outcome.ask, null, w.content[0].text);
  assert.equal(fs.readFileSync(path.join(dir, 'w.txt'), 'utf8'), 'hi');

  const bad = await tool.handler({ why: 'x', action: { name: 'account.rm', args: { account: '--all' } } });
  assert.equal(bad.isError, true);
  mc.setMacAuto('ann', false);
});

test('run_on_mac with the setting on while the Mac is away: it waits and runs when the Mac is back', async () => {
  const { taskdeskTools } = await import('./tools.ts');
  const outcome = { ask: null, done: null } as { ask: { id: string } | null; done: null };
  const tool = taskdeskTools(task.id, () => outcome as never).find((t) => t.name === 'run_on_mac')!;
  mc.setMacAuto('ann', true);
  agent.stopMacAgent();
  await until(() => !mc.macConnected('ann'), 'offline');
  const r = await tool.handler({ why: 'later', command: 'echo back again' });
  assert.match(r.content[0].text, /offline now/);
  const id = outcome.ask!.id;
  assert.equal(runsOf(id).length, 0);
  agent.startMacAgent();
  await until(() => runsOf(id).length === 1, 'run after reconnect');
  assert.match((runsOf(id)[0] as { output?: string }).output ?? '', /back again/);
  mc.setMacAuto('ann', false);
});

test('the setting is each person’s own', () => {
  mc.setMacAuto('ann', true);
  assert.equal(mc.macAuto('bob').on, false);
  assert.equal(mc.macAutoRuns('bob', { command: 'sw_vers' }), false);
  assert.equal(mc.macAutoRuns('ann', { command: 'sw_vers' }), true);
  mc.setMacAuto('ann', false);
});

test('run_on_mac closes an older card that waited for the same command', async () => {
  const { taskdeskTools } = await import('./tools.ts');
  mc.setMacAuto('ann', true);
  const old = card('echo same command');
  const tool = taskdeskTools(task.id, () => ({ ask: null, done: null }) as never).find((t) => t.name === 'run_on_mac')!;
  const r = await tool.handler({ why: 'Again, without the card', command: 'echo same command' });
  assert.match(r.content[0].text, /Closed the older card/);
  const ev = store.getEvents(task.id).find((e) => e.id === old.id) as { answered?: boolean; closed?: string };
  assert.equal(ev.answered, true);
  assert.match(ev.closed ?? '', /Ran without the card/);
  mc.setMacAuto('ann', false);
});

test('a paired Mac never counts for another person', () => {
  assert.equal(mc.macConnected('bob'), false);
});

test('pairing step 1: the Mac’s nonce and logins key reach the iPhone through the server', async () => {
  const sig = await import('./macguardsig.ts');
  const { generateKeyPairSync } = await import('node:crypto');
  const pub = (generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(-65).toString('base64');
  const nonce = Buffer.alloc(16, 5).toString('base64');
  await until(() => mc.macHasCap('ann', 'guard-pair2'), 'mac connected');
  const r = await mc.guardCall('ann', { t: 'guard-pair-begin', commit: sig.pairCommit(pub, nonce) }, 5_000, 'guard-pair2');
  assert.equal(r.ok, true, String(r.error));
  assert.equal(typeof r.macNonce, 'string');
  assert.ok('loginsKey' in r, 'the logins key (null without a helper) is passed on');
});

test('the Mac guard state in the hello: off and unpaired here; without the Touch ID helper the server cannot even ask to switch it', async () => {
  await until(() => mc.macConnected('ann'), 'mac connected');
  const g = mc.macGuardOf('ann');
  assert.deepEqual({ on: g?.on, paired: g?.paired, phone: g?.phone }, { on: false, paired: false, phone: undefined });
  assert.equal(mc.macHasCap('ann', 'guard-set'), false);
  const r = await mc.guardCall('ann', { t: 'guard-set', on: false }, 5_000, 'guard-set');
  assert.equal(r.ok, false);
  assert.match(r.error ?? '', /too old/);
});

test('while the Mac is offline the apps still see what its guard said last (display only, never for checks)', async () => {
  await until(() => mc.macConnected('ann'), 'mac connected');
  const live = mc.macGuardShown('ann');
  assert.equal(live?.live, true);
  const id = mc.macGuardOf('ann')?.mac;
  agent.stopMacAgent();
  await until(() => !mc.macConnected('ann'), 'mac gone');
  assert.equal(mc.macGuardOf('ann'), null, 'checks see no guard while the Mac is offline');
  const last = mc.macGuardShown('ann');
  assert.deepEqual({ live: last?.live, on: last?.on, paired: last?.paired, mac: last?.mac }, { live: false, on: false, paired: false, mac: id });
  // A Mac that said "on, this iPhone paired" stays shown that way while it sleeps (also across a restart: mac.json).
  const file = path.join(data, 'mac.json');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  saved.lastGuard.ann = { ...saved.lastGuard.ann, on: true, paired: true, phone: 'A'.repeat(88) };
  fs.writeFileSync(file, JSON.stringify(saved));
  assert.deepEqual({ on: mc.macGuardShown('ann')?.on, paired: mc.macGuardShown('ann')?.paired }, { on: true, paired: true });
  assert.equal(mc.macGuardOf('ann'), null);
  mc.unpair('ann');
  assert.equal(mc.macGuardShown('ann'), null, 'removing the Mac forgets it');
});

test('every message the Mac\'s website-logins end sends by itself reaches the server (ITEMS_EVENTS)', async () => {
  const { ITEMS_EVENTS } = await import('./macchannel.ts');
  const src = ['macitemlogins.ts', 'macagent.ts'].map((f) => fs.readFileSync(path.join(import.meta.dirname, f), 'utf8')).join('\n');
  const sent = new Set([...src.matchAll(/t: '(items-[a-z-]+)'/g)].map((m) => m[1]));
  // items-result answers a call (its own path); the rest go to itemsonmac.ts.
  sent.delete('items-result');
  for (const t of sent) assert.ok(ITEMS_EVENTS.includes(t), `${t} is sent by the Mac but not forwarded`);
});

test('a second Mac pairs next to the first; both stay paired, the first stays the default; Refuse keeps one quiet; Forget per Mac', async () => {
  devices['100.64.0.204'] = { node: { id: 'nAir', name: 'anns-air' }, os: 'macOS', login: 'ann@example.com' };
  const reconnectFrom = async (ip: string) => {
    agent.stopMacAgent();
    await until(() => agent.macAgentStatus().state === 'off', 'agent stopped');
    from = ip;
    agent.startMacAgent();
  };
  // The first Mac is paired.
  await reconnectFrom('100.64.0.201');
  await until(() => agent.macAgentStatus().state === 'waiting-for-ok', 'first Mac asks');
  mc.answerPairing('ann', true);
  await until(() => mc.macConnected('ann', 'nMac'), 'first Mac paired');
  // The second Mac asks; the person allows it as another Mac.
  await reconnectFrom('100.64.0.204');
  await until(() => mc.macStatus('ann').pending?.id === 'nAir', 'second Mac asks');
  mc.answerPairing('ann', true, 'nAir');
  await until(() => mc.macConnected('ann', 'nAir'), 'second Mac paired');
  const st = mc.macStatus('ann');
  assert.deepEqual(st.macs.map((m) => m.id).sort(), ['nAir', 'nMac']);
  assert.equal(st.paired?.id, 'nMac', 'the first Mac stays the default');
  assert.equal(st.primaryId, 'nMac');
  // A Mac is found by name; the default when none is named.
  const air = mc.resolveMac('ann', 'anns-air');
  assert.ok(air.ok && air.id === 'nAir');
  const def = mc.resolveMac('ann');
  assert.ok(def.ok && def.id === 'nMac');
  assert.equal(mc.resolveMac('ann', 'nothing-like-it').ok, false);
  // The first Mac comes back: it is still paired, without a question.
  await reconnectFrom('100.64.0.201');
  await until(() => mc.macConnected('ann', 'nMac'), 'first Mac back');
  assert.equal(mc.macStatus('ann').pending, null, 'no new question');
  // Make the second one the default, then forget it alone: the first becomes the default again.
  mc.setPrimaryMac('ann', 'nAir');
  assert.equal(mc.macStatus('ann').primaryId, 'nAir');
  mc.unpair('ann', 'nAir');
  assert.deepEqual(mc.macStatus('ann').macs.map((m) => m.id), ['nMac']);
  assert.equal(mc.macStatus('ann').primaryId, 'nMac');
  // Forgetting the last Mac alone leaves none (it must not come back from the old single-Mac field).
  mc.unpair('ann', 'nMac');
  assert.deepEqual(mc.macStatus('ann').macs, []);
  assert.equal(mc.macStatus('ann').paired, null);
  // Forget all starts over: the Mac may ask again.
  agent.stopMacAgent();
  mc.unpair('ann');
  from = '100.64.0.201';
  agent.startMacAgent();
  await until(() => mc.macStatus('ann').pending?.id === 'nMac', 'asks again after Forget');
  agent.stopMacAgent();
  mc.unpair('ann');
});
