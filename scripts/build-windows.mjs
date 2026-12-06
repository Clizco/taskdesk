#!/usr/bin/env node
// Builds the Taskdesk desktop app for Windows (also Linux) from the Electron of node_modules, the way install.sh builds
// the Mac app: Electron's own files, its executable renamed to Taskdesk (on Windows with our icon and version info,
// rcedit), our electron/ files as its app. The folder runs as it is (unzip it anywhere, start Taskdesk.exe); the
// installer (Windows) installs it per person and keeps it up to date (electron/updater.cjs). The app is only a window
// on a Taskdesk server; the address comes from the start page or `Taskdesk.exe --server=https://…`.
//
//   node scripts/build-windows.mjs [--out dist-desktop] [--version X.Y.Z] [--smoke] [--zip] [--installer] [--appimage]
//   node scripts/build-windows.mjs --fingerprint
//
// Run it on the platform it builds for (pnpm installs that platform's Electron). --version sets the app's version
// (default: package.json's). --zip packs the folder (Taskdesk-<platform>-<arch>.zip, with the tar of Windows 10+ or
// zip on Linux). --smoke starts the built app once (TASKDESK_SMOKE=1: it draws its first page and quits) and fails
// when it did not. --installer (Windows) makes the Squirrel installer in <out>/installer: TaskdeskSetup.exe, and the
// RELEASES file and full .nupkg the updates come from (.github/workflows/desktop-release.yml publishes them).
// Code signing: with WINDOWS_CERT_FILE (a .pfx) and WINDOWS_CERT_PASSWORD set, the installer and every .exe in it are
// signed (signtool, timestamped); without them it is unsigned and SmartScreen warns on the first start.
// --appimage (Linux) makes <out>/Taskdesk-linux-<arch>.AppImage: the one file Linux users run, which updates itself
// from the same releases (electron/appimage.cjs); with --smoke it is started once too.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const platform = process.platform;
if (platform === 'darwin') {
  console.error('On a Mac, ./scripts/install.sh builds and installs the app.');
  process.exit(1);
}
const exeName = platform === 'win32' ? 'Taskdesk.exe' : 'taskdesk';
const electronExe = platform === 'win32' ? 'electron.exe' : 'electron';
const outRoot = path.resolve(root, opt('--out') || 'dist-desktop');
const name = `Taskdesk-${platform}-${process.arch}`;
const out = path.join(outRoot, name);

const electronDir = path.dirname(require.resolve('electron/package.json'));

// --fingerprint: one hash of what the app is made of (its electron/ files, icons, this script, Electron's version).
// The release workflow publishes a new version only when it differs from the newest release's.
if (args.includes('--fingerprint')) {
  const { createHash } = await import('node:crypto');
  const h = createHash('sha256');
  const files = [
    ...fs.readdirSync(path.join(root, 'electron')).filter((f) => !/\.test\.cjs$/.test(f) && /\.(cjs|html)$/.test(f)).sort().map((f) => `electron/${f}`),
    'assets/Taskdesk.ico',
    'assets/Taskdesk.png',
    'scripts/build-windows.mjs',
  ];
  for (const f of files) h.update(`${f}\0`).update(fs.readFileSync(path.join(root, f))).update('\0');
  h.update(`electron@${JSON.parse(fs.readFileSync(path.join(electronDir, 'package.json'), 'utf8')).version}`);
  console.log(h.digest('hex').slice(0, 16));
  process.exit(0);
}
const dist = path.join(electronDir, 'dist');
if (!fs.existsSync(path.join(dist, electronExe))) {
  // pnpm can skip Electron's download (its build script, from the store's cache): fetch it now.
  const r = spawnSync(process.execPath, [path.join(electronDir, 'install.js')], { stdio: 'inherit' });
  if (r.status !== 0 || !fs.existsSync(path.join(dist, electronExe))) {
    console.error(`Electron for ${platform} is not in node_modules: node node_modules/electron/install.js`);
    process.exit(1);
  }
}

// 1. Electron itself, its executable renamed.
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(outRoot, { recursive: true });
fs.cpSync(dist, out, { recursive: true, verbatimSymlinks: true });
fs.renameSync(path.join(out, electronExe), path.join(out, exeName));
fs.rmSync(path.join(out, 'resources', 'default_app.asar'), { force: true });

// 2. Our app: every file of electron/ except tests (as in install.sh), the icons, and a package.json that names it.
const app = path.join(out, 'resources', 'app');
fs.mkdirSync(path.join(app, 'electron'), { recursive: true });
for (const f of fs.readdirSync(path.join(root, 'electron'))) {
  if (/\.test\.cjs$/.test(f) || !/\.(cjs|html)$/.test(f)) continue;
  fs.copyFileSync(path.join(root, 'electron', f), path.join(app, 'electron', f));
}
fs.mkdirSync(path.join(app, 'assets'), { recursive: true });
for (const f of ['Taskdesk.ico', 'Taskdesk.png']) fs.copyFileSync(path.join(root, 'assets', f), path.join(app, 'assets', f));
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = opt('--version') || pkg.version;
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`--version must be X.Y.Z (got ${version}).`);
  process.exit(1);
}
const electronVersion = JSON.parse(fs.readFileSync(path.join(electronDir, 'package.json'), 'utf8')).version;
fs.writeFileSync(
  path.join(app, 'package.json'),
  `${JSON.stringify({ name: 'taskdesk', productName: 'Taskdesk', version, description: 'Taskdesk', author: 'Taskdesk', license: pkg.license, main: 'electron/main.cjs' }, null, 2)}\n`,
);

// 2b. Windows: our icon and name in the executable (Explorer, the taskbar, Task Manager), instead of Electron's.
if (platform === 'win32') {
  const { rcedit } = await import('rcedit');
  await rcedit(path.join(out, exeName), {
    icon: path.join(root, 'assets', 'Taskdesk.ico'),
    'file-version': version,
    'product-version': version,
    'version-string': {
      ProductName: 'Taskdesk',
      FileDescription: 'Taskdesk',
      CompanyName: 'Taskdesk',
      LegalCopyright: `MIT License, Taskdesk contributors`,
      OriginalFilename: exeName,
      InternalFilename: 'Taskdesk',
    },
  });
}
console.log(`Built ${path.relative(root, out)} ${version} (Electron ${electronVersion})`);

// 3. Smoke test: the built app starts, draws its first page (the start page: no server here) and quits.
if (args.includes('--smoke')) {
  const env = { ...process.env, TASKDESK_SMOKE: '1', TASKDESK_URL: 'http://127.0.0.1:9' };
  delete env.ELECTRON_RUN_AS_NODE;
  const extra = platform === 'linux' ? ['--no-sandbox'] : [];
  const r = spawnSync(path.join(out, exeName), extra, { env, encoding: 'utf8', timeout: 90_000 });
  process.stdout.write(r.stdout || '');
  if (r.status !== 0 || !/\[smoke\] ok/.test(r.stdout || '')) {
    process.stderr.write(r.stderr || '');
    console.error(`Smoke test failed (exit ${r.status ?? r.signal}).`);
    process.exit(1);
  }
}

// 4. One file to hand on.
if (args.includes('--zip')) {
  const zip = path.join(outRoot, `${name}.zip`);
  fs.rmSync(zip, { force: true });
  // Windows' own tar (bsdtar) writes zip; on Linux zip(1).
  const r = platform === 'win32' ? spawnSync('tar', ['-a', '-c', '-f', zip, name], { cwd: outRoot, stdio: 'inherit' }) : spawnSync('zip', ['-qry', zip, name], { cwd: outRoot, stdio: 'inherit' });
  if (r.status !== 0) {
    console.error('Could not zip the app.');
    process.exit(1);
  }
  console.log(`Packed ${path.relative(root, zip)}`);
}

// 4b. The AppImage (Linux): one file that runs on any distribution and updates itself (electron/appimage.cjs). It is
// the AppImage runtime (pinned below, SHA-256 checked) followed by a squashfs of an AppDir: the built app, AppRun,
// the .desktop file and the icon. Needs mksquashfs (squashfs-tools).
if (args.includes('--appimage')) {
  if (platform !== 'linux') {
    console.error('The AppImage is built on Linux.');
    process.exit(1);
  }
  // https://github.com/AppImage/type2-runtime/releases/tag/20251108 (static, needs no libfuse2).
  const RUNTIME = {
    x64: { file: 'runtime-x86_64', sha256: '2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d' },
    arm64: { file: 'runtime-aarch64', sha256: '00cbdfcf917cc6c0ff6d3347d59e0ca1f7f45a6df1a428a0d6d8a78664d87444' },
  }[process.arch];
  if (!RUNTIME) {
    console.error(`No AppImage runtime for ${process.arch}.`);
    process.exit(1);
  }
  const { createHash } = await import('node:crypto');
  const sha = (buf) => createHash('sha256').update(buf).digest('hex');
  const cached = path.join(root, 'node_modules', '.cache', 'appimage', `${RUNTIME.file}-${RUNTIME.sha256.slice(0, 12)}`);
  let runtime = fs.existsSync(cached) ? fs.readFileSync(cached) : null;
  if (!runtime || sha(runtime) !== RUNTIME.sha256) {
    const res = await fetch(`https://github.com/AppImage/type2-runtime/releases/download/20251108/${RUNTIME.file}`);
    if (!res.ok) {
      console.error(`Could not download the AppImage runtime (${res.status}).`);
      process.exit(1);
    }
    runtime = Buffer.from(await res.arrayBuffer());
    if (sha(runtime) !== RUNTIME.sha256) {
      console.error('The AppImage runtime does not match its pinned SHA-256.');
      process.exit(1);
    }
    fs.mkdirSync(path.dirname(cached), { recursive: true });
    fs.writeFileSync(cached, runtime);
  }
  const appDir = path.join(outRoot, 'Taskdesk.AppDir');
  fs.rmSync(appDir, { recursive: true, force: true });
  fs.cpSync(out, appDir, { recursive: true, verbatimSymlinks: true });
  // Chrome's sandbox needs unprivileged user namespaces (its setuid helper cannot be setuid inside an AppImage). Where
  // the system turns them off (Ubuntu 24.04's AppArmor rule, Debian's sysctl), the app starts without it; it only
  // shows the person's own Taskdesk server.
  fs.writeFileSync(
    path.join(appDir, 'AppRun'),
    `#!/bin/sh
# Taskdesk's AppImage start (scripts/build-windows.mjs --appimage).
HERE="$(dirname "$(readlink -f "$0")")"
off() { [ -r "$1" ] && [ "$(cat "$1" 2>/dev/null)" = "$2" ]; }
if off /proc/sys/kernel/apparmor_restrict_unprivileged_userns 1 || off /proc/sys/kernel/unprivileged_userns_clone 0 || off /proc/sys/user/max_user_namespaces 0; then
  exec "$HERE/taskdesk" --no-sandbox "$@"
fi
exec "$HERE/taskdesk" "$@"
`,
    { mode: 0o755 },
  );
  fs.writeFileSync(
    path.join(appDir, 'taskdesk.desktop'),
    '[Desktop Entry]\nType=Application\nName=Taskdesk\nComment=Background Claude Code agents\nExec=taskdesk %U\nIcon=taskdesk\nCategories=Development;\nStartupWMClass=Taskdesk\nTerminal=false\n',
  );
  fs.copyFileSync(path.join(root, 'assets', 'Taskdesk.png'), path.join(appDir, 'taskdesk.png'));
  fs.symlinkSync('taskdesk.png', path.join(appDir, '.DirIcon'));
  const fsImage = path.join(outRoot, 'Taskdesk.squashfs');
  fs.rmSync(fsImage, { force: true });
  const r = spawnSync('mksquashfs', [appDir, fsImage, '-root-owned', '-noappend', '-comp', 'gzip', '-quiet', '-no-progress'], { stdio: 'inherit' });
  if (r.status !== 0) {
    console.error('mksquashfs failed (apt install squashfs-tools).');
    process.exit(1);
  }
  const image = path.join(outRoot, `Taskdesk-linux-${process.arch}.AppImage`);
  fs.writeFileSync(image, Buffer.concat([runtime, fs.readFileSync(fsImage)]), { mode: 0o755 });
  fs.chmodSync(image, 0o755);
  fs.rmSync(fsImage, { force: true });
  fs.rmSync(appDir, { recursive: true, force: true });
  console.log(`AppImage: ${path.relative(root, image)}`);
  // --smoke: the AppImage itself starts too (APPIMAGE_EXTRACT_AND_RUN=1 where FUSE is missing).
  if (args.includes('--smoke')) {
    const env = { ...process.env, TASKDESK_SMOKE: '1', TASKDESK_URL: 'http://127.0.0.1:9' };
    delete env.ELECTRON_RUN_AS_NODE;
    const s = spawnSync(image, [], { env, encoding: 'utf8', timeout: 90_000 });
    process.stdout.write(s.stdout || '');
    if (s.status !== 0 || !/\[smoke\] ok/.test(s.stdout || '')) {
      process.stderr.write(s.stderr || '');
      console.error(`AppImage smoke test failed (exit ${s.status ?? s.signal}).`);
      process.exit(1);
    }
  }
}

// 5. The installer (Windows): Squirrel's Setup.exe, plus RELEASES and the full .nupkg for the updates.
if (args.includes('--installer')) {
  if (platform !== 'win32') {
    console.error('The installer is built on Windows.');
    process.exit(1);
  }
  // electron-winstaller picks its 7-Zip for this machine in its install script, which `--ignore-scripts` skips.
  const winstaller = path.dirname(require.resolve('electron-winstaller/package.json'));
  if (!fs.existsSync(path.join(winstaller, 'vendor', '7z.exe'))) {
    const r = spawnSync(process.execPath, [path.join(winstaller, 'script', 'select-7z-arch.js')], { cwd: winstaller, stdio: 'inherit' });
    if (r.status !== 0) {
      console.error('Could not set up 7-Zip for the installer.');
      process.exit(1);
    }
  }
  const { createWindowsInstaller } = await import('electron-winstaller');
  const installer = path.join(outRoot, 'installer');
  fs.rmSync(installer, { recursive: true, force: true });
  const cert = process.env.WINDOWS_CERT_FILE;
  if (cert && !fs.existsSync(cert)) {
    console.error(`WINDOWS_CERT_FILE ${cert} is not there.`);
    process.exit(1);
  }
  await createWindowsInstaller({
    appDirectory: out,
    outputDirectory: installer,
    name: 'taskdesk',
    title: 'Taskdesk',
    exe: exeName,
    version,
    authors: 'Taskdesk',
    description: 'Taskdesk: background Claude Code agents',
    setupExe: 'TaskdeskSetup.exe',
    setupIcon: path.join(root, 'assets', 'Taskdesk.ico'),
    // Apps & features shows this icon; Squirrel fetches it at install time (an https address, no file).
    iconUrl: 'https://raw.githubusercontent.com/linedesk/taskdesk-oss/master/assets/Taskdesk.ico',
    noMsi: true,
    noDelta: true, // every update is the full package: simpler, and no older package needed at build time
    ...(cert ? { signWithParams: `/a /f "${cert}" /p "${process.env.WINDOWS_CERT_PASSWORD || ''}" /fd sha256 /tr http://timestamp.digicert.com /td sha256` } : {}),
  });
  for (const f of fs.readdirSync(installer)) console.log(`Installer: ${path.relative(root, path.join(installer, f))}`);
  if (!cert) console.log('Not signed (no WINDOWS_CERT_FILE): SmartScreen warns on the first start.');
}
