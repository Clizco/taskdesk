#!/usr/bin/env node
// The Linux AppImage updates itself (electron/appimage.cjs), checked for real: a copy of AppImage A starts with
// TASKDESK_UPDATE_CHECK=1, finds a newer version, downloads it, checks its SHA-256 and swaps its own file; then the
// same file starts as version B. Run it under a display (xvfb-run on CI).
//
//   node scripts/linux-update-check.mjs --a <A.AppImage> --b <B.AppImage> --version-b X.Y.Z
//       a release list on 127.0.0.1 offers B (the app's update code, with a local address instead of GitHub)
//   node scripts/linux-update-check.mjs --a <A.AppImage> --version-b X.Y.Z --live
//       the real path: A asks GitHub's API and downloads the published release (desktop-release.yml)
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const a = opt('--a');
const b = opt('--b');
const versionB = opt('--version-b');
const live = args.includes('--live');
if (!a || !versionB || (!b && !live)) {
  console.error('usage: linux-update-check.mjs --a <A.AppImage> (--b <B.AppImage> | --live) --version-b X.Y.Z');
  process.exit(2);
}
const fail = (msg) => {
  console.error(`FAIL: ${msg}`);
  process.exit(1);
};
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function run(file, env) {
  return new Promise((resolve) => {
    const e = { ...process.env, TASKDESK_URL: 'http://127.0.0.1:9', ...env };
    delete e.ELECTRON_RUN_AS_NODE;
    const p = spawn(file, [], { env: e });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    const t = setTimeout(() => p.kill('SIGKILL'), 180_000);
    p.on('close', (code) => {
      clearTimeout(t);
      resolve({ code, out });
    });
  });
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-linux-update-'));
const image = path.join(dir, `Taskdesk-linux-${process.arch}.AppImage`);
fs.copyFileSync(a, image);
fs.chmodSync(image, 0o755);
const before = sha(image);

let server = null;
const env = { TASKDESK_UPDATE_CHECK: '1' };
if (!live) {
  const body = fs.readFileSync(b);
  server = http.createServer((req, res) => {
    const port = server.address().port;
    if (req.url === '/releases') {
      res.setHeader('content-type', 'application/json');
      const asset = { name: path.basename(image), size: body.length, digest: `sha256:${sha(b)}`, browser_download_url: `http://127.0.0.1:${port}/b` };
      res.end(JSON.stringify([{ tag_name: `desktop-v${versionB}`, draft: false, prerelease: false, assets: [asset] }]));
    } else if (req.url === '/b') {
      res.setHeader('content-length', body.length);
      res.end(body);
    } else res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  env.TASKDESK_UPDATE_RELEASES = `http://127.0.0.1:${server.address().port}/releases`;
}

const check = await run(image, env);
server?.close();
process.stdout.write(check.out);
if (check.code !== 0 || !/\[update-check\] ready/.test(check.out)) fail(`the update check ended with ${check.code}`);
if (sha(image) === before) fail('the AppImage file did not change');
if (b && sha(image) !== sha(b)) fail('the AppImage is not version B');

const start = await run(image, { TASKDESK_SMOKE: '1' });
process.stdout.write(start.out);
if (start.code !== 0 || !new RegExp(`\\[smoke\\] ok: linux ${versionB.replace(/\./g, '\\.')},`).test(start.out)) fail(`the updated AppImage did not start as ${versionB}`);
fs.rmSync(dir, { recursive: true, force: true });
console.log(`OK: the AppImage updated itself to ${versionB} and starts`);
