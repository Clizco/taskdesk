'use strict';
// A sudo password for one command a card runs on the person's computer (server/macagent.ts on a Mac,
// computeragent.cjs on Linux). The person types it on the card; it comes here in that one job message and nowhere
// else. sudo gets it through an askpass helper: a small script in a folder only this user can open that asks a unix
// socket of this process for it. Without a terminal sudo uses the helper with -A, or by itself when DISPLAY is set
// (tried with sudo 1.9: SUDO_ASKPASS alone is not enough). So the command gets DISPLAY (when it has none), and that
// folder also has a `sudo` that runs the real one with -A, first on the command's PATH (`binDir`; a login shell on
// macOS may put /usr/bin first again, DISPLAY covers that and a sudo called by its full path). So it is never on a command
// line, in the command's environment, in a file or in a log; the socket answers only while that run lasts (at most a
// few times: sudo asks again after a wrong one), and `done()` closes it, deletes the folder and zeroes the bytes.
// The output that goes back is masked (`mask`), should a command ever print it. Tests: electron/askpass.test.cjs.

const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

/** sudo wanted a password and had no way to read one (no terminal, no askpass helper, or none given). */
const SUDO_NEEDS_PASSWORD = /sudo: (a terminal is required|a password is required|no tty present|no askpass program)/i;

/** How often the helper may get the password in one run (sudo asks up to three times after a wrong one). */
const MAX_ASKS = 3;
/** The longest password taken. */
const MAX_LEN = 1024;

const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/**
 * Start the helper for one run. `opts.node`: the program that runs the helper's line of JavaScript (this process's own
 * binary; the desktop app's Electron runs it as Node through ELECTRON_RUN_AS_NODE). Returns the environment for the
 * command, `mask` for its output and `done` (always call it, also after an error).
 */
async function startAskpass(password, opts = {}) {
  if (typeof password !== 'string' || !password || password.length > MAX_LEN) throw new Error('No usable password.');
  if (process.platform === 'win32') throw new Error('sudo with a password is for Mac and Linux computers.');
  let secret = Buffer.from(password, 'utf8');
  let plain = password;
  const dir = fs.mkdtempSync(path.join(opts.tmp ?? os.tmpdir(), 'td-ap-'));
  fs.chmodSync(dir, 0o700);
  const sock = path.join(dir, 's');
  const helper = path.join(dir, 'askpass');
  const realSudo = opts.sudo ?? findSudo(opts.path ?? process.env.PATH ?? '');
  let asks = 0;
  const server = net.createServer((c) => {
    if (asks >= (opts.max ?? MAX_ASKS) || !secret.length) return c.destroy();
    asks++;
    c.write(secret);
    c.end('\n');
  });
  let closed = false;
  const done = () => {
    if (closed) return;
    closed = true;
    try {
      server.close();
    } catch {}
    secret.fill(0);
    secret = Buffer.alloc(0);
    plain = '';
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  };
  try {
    await new Promise((ok, no) => {
      server.once('error', no);
      server.listen(sock, ok);
    });
    fs.chmodSync(sock, 0o600);
    const node = opts.node ?? process.execPath;
    const js = "require('net').connect(process.argv[1]).on('error',()=>process.exit(1)).pipe(process.stdout)";
    fs.writeFileSync(helper, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${shq(node)} -e ${shq(js)} ${shq(sock)}\n`, { mode: 0o700 });
    if (realSudo) fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/sh\nexec ${shq(realSudo)} -A "$@"\n`, { mode: 0o700 });
  } catch (e) {
    done();
    throw e;
  }
  return {
    env: { SUDO_ASKPASS: helper, ...(process.env.DISPLAY ? {} : { DISPLAY: ':0' }) },
    /** Goes first on the command's PATH: the `sudo` there adds -A. */
    binDir: realSudo ? dir : null,
    /** The output with the password replaced, should a command print it. */
    mask: (text) => (plain && plain.length >= 3 && text.includes(plain) ? text.split(plain).join('••••') : text),
    asks: () => asks,
    done,
  };
}

/** The real sudo on the PATH (also /usr/bin/sudo, where macOS and Linux keep it). */
function findSudo(pathVar) {
  for (const d of [...String(pathVar).split(':').filter(Boolean), '/usr/bin', '/bin']) {
    const f = path.join(d, 'sudo');
    try {
      fs.accessSync(f, fs.constants.X_OK);
      if (!path.basename(d).startsWith('td-ap-')) return f;
    } catch {}
  }
  return null;
}

module.exports = { startAskpass, SUDO_NEEDS_PASSWORD, MAX_ASKS, MAX_LEN };
