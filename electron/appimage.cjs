// The Linux app's updates: Taskdesk for Linux is one AppImage file (scripts/build-windows.mjs --appimage), published in
// the same GitHub Releases as the Windows app (`desktop-v<version>`, .github/workflows/desktop-release.yml). The
// running AppImage knows its own file ($APPIMAGE, set by the AppImage runtime). The app asks GitHub's API for the
// newest release that carries an AppImage for this machine, downloads it next to its own file, checks its size and
// SHA-256 (the digest GitHub lists for every asset), and swaps it in with one rename: the running app keeps its
// mounted old image, the next start is the new version. Update Now (File › Update Now, ⇧U, ⌘K) restarts into it at
// once. A copy that is no AppImage (the zip, a dev run) does not update itself. Pure parts are tested in
// appimage.test.cjs.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { newer, REPO } = require('./updater.cjs');

const TAG = /^desktop-v(\d+)\.(\d+)\.(\d+)$/;
const EVERY = 5 * 60 * 1000; // like the Windows app and the Mac's update job

/** The AppImage's file name for a Node arch: Taskdesk-linux-x64.AppImage, Taskdesk-linux-arm64.AppImage. */
function appImageName(arch = process.arch) {
  return `Taskdesk-linux-${arch}.AppImage`;
}

/**
 * The newest desktop release newer than `current` that carries this machine's AppImage with a SHA-256 digest, as
 * {version, url, size, sha256}, else null. Drafts, prereleases and releases without the file (older ones, Windows
 * only, still uploading) do not count.
 */
function pickAppImage(releases, current, arch = process.arch) {
  const want = appImageName(arch);
  let best = null;
  for (const r of Array.isArray(releases) ? releases : []) {
    const m = TAG.exec(String(r?.tag_name || ''));
    if (!m || r.draft || r.prerelease) continue;
    const a = (r.assets || []).find((x) => x?.name === want);
    const sha256 = /^sha256:([0-9a-f]{64})$/.exec(String(a?.digest || ''))?.[1];
    const size = Number(a?.size) || 0;
    if (!a || !sha256 || !size || !/^https:\/\/|^http:\/\/127\.0\.0\.1[:/]/.test(String(a.browser_download_url || ''))) continue;
    const version = `${m[1]}.${m[2]}.${m[3]}`;
    if (!newer(version, current)) continue;
    if (!best || newer(version, best.version)) best = { version, url: a.browser_download_url, size, sha256 };
  }
  return best;
}

/** The running AppImage's own file, when this start is one, else null. */
function ownImage(env = process.env, exists = fs.existsSync) {
  const p = env.APPIMAGE;
  return p && path.isAbsolute(p) && exists(p) ? p : null;
}

/**
 * Writes the download to `tmp` and moves it over `target`: only when it has `size` bytes and SHA-256 `sha256`.
 * `chunks` yields Uint8Arrays; `onBytes(received)` reports the progress. Throws (and leaves `target` untouched) else.
 */
async function writeChecked({ chunks, tmp, target, size, sha256, onBytes = () => {} }) {
  const hash = crypto.createHash('sha256');
  let received = 0;
  const fd = fs.openSync(tmp, 'w', 0o755);
  try {
    for await (const c of chunks) {
      received += c.length;
      if (received > size) throw new Error(`the download is bigger than ${size} bytes`);
      hash.update(c);
      fs.writeSync(fd, c);
      onBytes(received);
    }
    fs.fsyncSync(fd);
  } catch (err) {
    fs.closeSync(fd);
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  fs.closeSync(fd);
  const got = hash.digest('hex');
  if (received !== size || got !== sha256) {
    fs.rmSync(tmp, { force: true });
    throw new Error(received !== size ? `got ${received} of ${size} bytes` : 'the SHA-256 does not match the release');
  }
  fs.chmodSync(tmp, 0o755);
  fs.renameSync(tmp, target); // one step: the file is always either the old or the new version
}

/**
 * The updater of the Linux AppImage, with the Windows updater's interface (updater.cjs): `state()` idle | checking |
 * downloading | ready | latest | error | off, `version()`, `now()`. `releases`: the address of the release list
 * (TASKDESK_UPDATE_RELEASES overrides it, for the CI's update check).
 */
function setupLinux({ app, net, log = () => {}, onChange = () => {}, onProgress = () => {}, repo = REPO, env = process.env, auto = true }) {
  const image = process.platform === 'linux' && app.isPackaged ? ownImage(env) : null;
  let state = image ? 'idle' : 'off';
  let version = null;
  let installWhenReady = false;
  let busy = false;
  let etag = null;
  let error = '';
  const set = (s, v) => {
    state = s;
    if (v) version = v;
    onChange(state, version);
  };
  const restart = () => {
    app.relaunch({ execPath: image, args: process.argv.slice(1) });
    app.exit(0);
  };
  if (!image) return { state: () => state, version: () => version, error: () => error, check: async () => false, now: async () => 'off' };
  const releases = env.TASKDESK_UPDATE_RELEASES || `https://api.github.com/repos/${repo}/releases?per_page=30`;

  async function check() {
    if (busy || state === 'ready') return state === 'ready';
    busy = true;
    set('checking');
    try {
      const res = await net.fetch(releases, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'Taskdesk', ...(etag ? { 'if-none-match': etag } : {}) } });
      if (res.status === 304) {
        busy = false;
        set('latest');
        return false;
      }
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      const pick = pickAppImage(await res.json(), app.getVersion());
      if (!pick) {
        etag = res.headers.get('etag'); // only a list with nothing new may answer 304 next time
        busy = false;
        set('latest');
        return false;
      }
      log('new version', pick.version, 'from', pick.url);
      set('downloading', pick.version);
      onProgress({ received: 0, total: pick.size });
      const dl = await net.fetch(pick.url, { headers: { 'user-agent': 'Taskdesk' } });
      if (!dl.ok || !dl.body) throw new Error(`the download answered ${dl.status}`);
      let last = 0;
      await writeChecked({
        chunks: dl.body,
        tmp: path.join(path.dirname(image), `.${path.basename(image)}.update`),
        target: image,
        size: pick.size,
        sha256: pick.sha256,
        onBytes: (received) => {
          if (received - last >= 512 * 1024 || received === pick.size) onProgress({ received, total: pick.size }), (last = received);
        },
      });
      busy = false;
      error = '';
      log('installed', pick.version, 'into', image);
      set('ready');
      if (installWhenReady) restart();
      return true;
    } catch (err) {
      busy = false;
      error = String(err?.code === 'EACCES' ? `cannot write next to ${image}` : err?.message || err);
      log('update failed', error);
      set('error');
      return false;
    }
  }

  if (auto) {
    setTimeout(check, 60_000); // not at the first second: the window comes first
    setInterval(check, EVERY);
  }

  return {
    state: () => state,
    version: () => version,
    error: () => error,
    check,
    // Update Now: an installed new version starts at once; else check, download, and restart when it is in place.
    now: async () => {
      if (state === 'ready') {
        restart();
        return 'restarting';
      }
      installWhenReady = true;
      const found = await check();
      if (found || busy) return 'downloading';
      installWhenReady = false;
      return state === 'latest' ? 'latest' : 'error';
    },
  };
}

module.exports = { appImageName, pickAppImage, ownImage, writeChecked, setupLinux };
