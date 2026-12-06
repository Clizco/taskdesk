const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { appImageName, pickAppImage, ownImage, writeChecked, setupLinux } = require('./appimage.cjs');

const SHA = 'a'.repeat(64);
const asset = (name, extra = {}) => ({ name, size: 100, digest: `sha256:${SHA}`, browser_download_url: `https://github.com/o/r/releases/download/x/${name}`, ...extra });
const rel = (tag, assets = [asset('Taskdesk-linux-x64.AppImage')], extra = {}) => ({ tag_name: tag, draft: false, prerelease: false, assets, ...extra });

test('appImageName names the file per arch', () => {
  assert.equal(appImageName('x64'), 'Taskdesk-linux-x64.AppImage');
  assert.equal(appImageName('arm64'), 'Taskdesk-linux-arm64.AppImage');
});

test('pickAppImage takes the newest desktop release with this arch’s AppImage and its digest', () => {
  const list = [
    rel('v0.3.0'), // the service, not the app
    rel('desktop'), // the rolling download link
    rel('desktop-v0.1.12'),
    rel('desktop-v0.1.20', [asset('RELEASES')]), // Windows only (older releases)
    rel('desktop-v0.1.19', [asset('Taskdesk-linux-arm64.AppImage')]), // another arch
    rel('desktop-v0.1.18', [asset('Taskdesk-linux-x64.AppImage', { digest: null })]), // no digest: no check possible
    rel('desktop-v0.1.17', [asset('Taskdesk-linux-x64.AppImage', { browser_download_url: 'http://evil.example/x' })]),
    rel('desktop-v0.1.16', undefined, { draft: true }),
    rel('desktop-v0.1.15', undefined, { prerelease: true }),
    rel('desktop-v0.1.13'),
  ];
  assert.deepEqual(pickAppImage(list, '0.1.10', 'x64'), { version: '0.1.13', url: 'https://github.com/o/r/releases/download/x/Taskdesk-linux-x64.AppImage', size: 100, sha256: SHA });
  assert.equal(pickAppImage(list, '0.1.10', 'arm64').version, '0.1.19');
  assert.equal(pickAppImage(list, '0.1.13', 'x64'), null);
  assert.equal(pickAppImage(null, '0.1.0'), null);
});

test('ownImage: only an absolute $APPIMAGE that is there', () => {
  assert.equal(ownImage({ APPIMAGE: '/opt/Taskdesk.AppImage' }, () => true), '/opt/Taskdesk.AppImage');
  assert.equal(ownImage({ APPIMAGE: 'Taskdesk.AppImage' }, () => true), null);
  assert.equal(ownImage({ APPIMAGE: '/gone' }, () => false), null);
  assert.equal(ownImage({}, () => true), null);
});

async function* chunksOf(...parts) {
  for (const p of parts) yield Buffer.from(p);
}

test('writeChecked swaps the file only when size and SHA-256 match', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-appimage-'));
  const target = path.join(dir, 'Taskdesk.AppImage');
  const tmp = path.join(dir, '.Taskdesk.AppImage.update');
  fs.writeFileSync(target, 'old');
  const body = 'new version';
  const sha256 = crypto.createHash('sha256').update(body).digest('hex');
  const seen = [];
  await writeChecked({ chunks: chunksOf('new ', 'version'), tmp, target, size: body.length, sha256, onBytes: (n) => seen.push(n) });
  assert.equal(fs.readFileSync(target, 'utf8'), body);
  assert.equal(fs.statSync(target).mode & 0o777, 0o755);
  assert.deepEqual(seen, [4, body.length]);
  assert.equal(fs.existsSync(tmp), false);

  await assert.rejects(writeChecked({ chunks: chunksOf('evil versio'), tmp, target, size: body.length, sha256 }), /SHA-256/);
  await assert.rejects(writeChecked({ chunks: chunksOf('short'), tmp, target, size: body.length, sha256 }), /of 11 bytes/);
  await assert.rejects(writeChecked({ chunks: chunksOf('new version and more'), tmp, target, size: body.length, sha256 }), /bigger/);
  assert.equal(fs.readFileSync(target, 'utf8'), body, 'a bad download never replaces the file');
  assert.equal(fs.existsSync(tmp), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('setupLinux: a copy that is no AppImage does not update itself', async () => {
  const u = setupLinux({ app: { isPackaged: true }, net: {}, env: {}, auto: false });
  assert.equal(u.state(), 'off');
  assert.equal(await u.now(), 'off');
});

test('setupLinux: check downloads the new AppImage and swaps it in', { skip: process.platform !== 'linux' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-appimage-'));
  const image = path.join(dir, 'Taskdesk.AppImage');
  fs.writeFileSync(image, 'old');
  const body = Buffer.from('the new AppImage');
  const sha = crypto.createHash('sha256').update(body).digest('hex');
  const list = [rel('desktop-v0.2.5', [asset(appImageName(), { size: body.length, digest: `sha256:${sha}`, browser_download_url: 'https://x/new' })])];
  const net = {
    fetch: async (url) =>
      url === 'https://x/new'
        ? { ok: true, status: 200, body: chunksOf(body) }
        : { ok: true, status: 200, headers: { get: () => null }, json: async () => list },
  };
  const states = [];
  const progress = [];
  const u = setupLinux({ app: { isPackaged: true, getVersion: () => '0.2.4' }, net, env: { APPIMAGE: image }, auto: false, onChange: (s) => states.push(s), onProgress: (p) => progress.push(p) });
  assert.equal(u.state(), 'idle');
  assert.equal(await u.check(), true);
  assert.deepEqual(states, ['checking', 'downloading', 'ready']);
  assert.equal(u.version(), '0.2.5');
  assert.deepEqual(progress.at(-1), { received: body.length, total: body.length });
  assert.equal(fs.readFileSync(image, 'utf8'), 'the new AppImage');
  fs.rmSync(dir, { recursive: true, force: true });
});
