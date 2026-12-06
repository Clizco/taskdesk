// The setup checklist (docs/onboarding-research.md): a fixed list of setup items, coded here. Each item's state comes
// from a real check where one exists (`detect` in routes/setup.ts), plus a small file per person for what a check
// cannot see: "skipped", and "done" with who did it (the setup agent or the person). The definitions and `resolve`
// are pure (tested in setupitems.test.ts); the web draws them (web/SetupChecklist.tsx), and the setup agent gets the
// open ones in its prompt (setupPrompt.ts) and ticks them with `POST /api/setup-items/<id>`.
import { CATALOG } from '../web/connectorCatalog.ts';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './store.ts';

export type ItemId = 'model' | 'github' | 'place' | 'desktop' | 'folders' | 'connectors' | 'chrome' | 'logins' | 'mail' | 'cua' | 'dictation' | 'mac' | 'iphone' | 'whatsapp' | 'awake' | 'notify';
export type ItemState = 'done' | 'todo' | 'skipped' | 'declined' | 'na';
export type DoneBy = 'agent' | 'person' | 'detected';
export type Platform = 'mac' | 'server';

export type SetupItem = {
  id: ItemId;
  title: string;
  /** One line: what it gives. */
  about: string;
  /** Not needed for a working Taskdesk; the checklist says "Optional". */
  optional?: boolean;
  /** Optional, but most people want it: the checklist says "Recommended" instead of "Optional". */
  recommended?: boolean;
  /** Only where its prerequisites can exist. Elsewhere the item is not shown at all. */
  only?: Platform;
  /** The manual path: the Settings section that does it (web `SettingsId`), and short steps. */
  manual: { open?: string; label: string; steps: string[]; terminal?: 'github' };
  /** For the setup agent: what it does, what the person still does, and how it checks. */
  agent: { how: string; you: string; check: string };
};

/** The checklist, in its order. */
export const SETUP_ITEMS: SetupItem[] = [
  {
    id: 'model',
    title: 'Model account',
    about: 'The account the agents think with: Claude, Codex, OpenRouter or a local model.',
    manual: { open: 'accounts', label: 'Open accounts', steps: ['Settings › Accounts (⇧A)', 'Add a Claude account, or add another provider (Codex, OpenRouter, Ollama, LM Studio).'] },
    agent: {
      how: 'Check `GET /api/setup` (login) and `GET /api/providers`. With no account: a Claude login needs the person (`claude setup-token` in the embedded terminal, or the Accounts page); another provider\'s key goes into the key store only (`taskdesk secret set <NAME>`, hidden input), then add the provider.',
      you: 'Sign in to Claude, or type an API key into a hidden prompt',
      check: '`GET /api/providers`: the provider\'s status is ok; one short test turn answers',
    },
  },
  {
    id: 'place',
    title: 'Where agents run',
    optional: true,
    about: 'This computer, or a server that keeps working while this computer sleeps.',
    manual: { open: 'places', label: 'Open places', steps: ['Settings › Places (⇧P)', 'Keep this computer, or add a server over SSH. For a server of its own, see docs/AGENTS-SETUP.md.'] },
    agent: {
      how: 'Mac: ask once whether this Mac is enough or a server should run the agents; for a server, give the person the prompt of docs/AGENTS-SETUP.md (or run it with SSH access you were given) and add the place (`POST /api/places`). Server: nothing to do.',
      you: 'Choose; for a server: rent a VM and sign in to Tailscale',
      check: '`GET /api/places`: the place is online',
    },
  },
  {
    id: 'desktop',
    title: 'Desktop app',
    optional: true,
    about: 'The Taskdesk desktop app for Mac and Windows: its own window, keys and Chrome next to it. Recommended over the browser tab.',
    manual: {
      label: 'Show steps',
      steps: [
        'Windows: download and run TaskdeskSetup.exe (github.com/linedesk/taskdesk-oss/releases/download/desktop/TaskdeskSetup.exe), then enter your server\'s address. It updates itself.',
        'Mac: git clone https://github.com/linedesk/taskdesk-oss.git ~/Source/taskdesk, then in that folder ./scripts/install.sh (agents on this computer) or TASKDESK_URL=https://<your server> ./scripts/install.sh (agents on a server). Open ~/Applications/Taskdesk.app.',
        'The item ticks itself the first time the app opens Taskdesk.',
      ],
    },
    agent: {
      how: 'Windows (only with a server): give the person the installer link (github.com/linedesk/taskdesk-oss/releases/download/desktop/TaskdeskSetup.exe); on the first start it asks for this server\'s https address. Mac: the app is ~/Applications/Taskdesk.app (install.sh makes it); if it is missing, run `./scripts/install.sh` in ~/.taskdesk/app, then `open ~/Applications/Taskdesk.app`. Server: while the Mac is paired, run the install on it with `run_on_mac` (clone to ~/Source/taskdesk if missing, then `TASKDESK_URL=<this server\'s https address> ./scripts/install.sh`); else give the person that one command for their Mac\'s terminal. Taskdesk records the first request from the app.',
      you: 'Windows: run the installer and enter the server address. Mac: nothing when agents run on it; for a server, paste one command into the Terminal',
      check: '`GET /api/setup-items`: desktop is done (Taskdesk saw a request from the desktop app)',
    },
  },
  {
    id: 'github',
    title: 'GitHub',
    optional: true,
    recommended: true,
    about: 'Agents clone your repos, push branches and open pull requests as you. It is also how you report a Taskdesk bug or idea best: an agent opens the issue and, when it can, the fix as a pull request.',
    manual: {
      terminal: 'github',
      label: 'Sign in to GitHub',
      steps: ['Sign in to GitHub opens a terminal here. Press Enter, then open github.com/login/device on any device and type the code it shows.', 'Agents then use that login for git and the GitHub CLI, also for Taskdesk bug reports and fixes (Report a bug, ⇧Q).'],
    },
    agent: {
      how: 'Check `gh auth status`. When it is not signed in, put the sign-in on a command card for the person: `gh auth login --hostname github.com --git-protocol https --web --scopes workflow && gh auth setup-git` (the person presses Enter in the terminal and types the one-time code at github.com/login/device). Never ask for a token in the chat.',
      you: 'Type a one-time code at github.com/login/device',
      check: '`gh auth status` shows the login; `GET /api/setup-items`: github done',
    },
  },
  {
    id: 'folders',
    title: 'Folders and repos',
    optional: true,
    about: 'The folders tasks start in: your git repos under ~/Source.',
    manual: { label: 'Show steps', steps: ['Clone your repos into ~/Source (gh repo clone <owner>/<repo> ~/Source/<repo>).', 'New tasks pick the folder by themselves (Auto), or you pick one.'] },
    agent: {
      how: 'Ask which repos the person works on (one card, input). Clone each into ~/Source with `gh repo clone` (sign in to GitHub first with `gh auth login` in the embedded terminal if needed).',
      you: 'Name the repos; sign in to GitHub once',
      check: '`GET /api/setup`: folders ≥ 1; `git -C ~/Source/<repo> status` works',
    },
  },
  {
    id: 'connectors',
    title: 'Connectors',
    optional: true,
    about: 'GitHub, Linear, Google, Slack, Notion, … for every agent.',
    manual: { open: 'connectors', label: 'Open connectors', steps: ['Settings › Connectors', 'Click Connect next to a service; sign in, or paste its key into the hidden field.'] },
    agent: {
      how: `Ask which services the person uses: one card with \`multi: true\`, the most used ones of Taskdesk's list as options (${CATALOG.filter((e) => e.popular).map((e) => e.title).join(', ')}), and an input field for others (the full list: ${CATALOG.filter((e) => !e.popular).map((e) => e.title).join(', ')}, or any other service). Add each with the kit: \`taskdesk add <id>\`, ids: ${CATALOG.map((e) => `${e.title} = \`${e.add}\``).join(', ')}; other services: \`taskdesk search <service>\`. Keys only through the key store (\`taskdesk secret set <NAME>\` on a command card with \`secret: true\`). Browser sign-ins: the Connectors page (Connect) or the server browser.`,
      you: 'Sign in per service, or type a key into a hidden prompt',
      check: '`taskdesk doctor` shows each connector ready',
    },
  },
  {
    id: 'chrome',
    title: 'Chrome for agents',
    optional: true,
    about: 'Agents check their work in your real Chrome, with your tabs and sign-ins.',
    only: 'mac',
    manual: { label: 'Show steps', steps: ['Install Google Chrome (google.com/chrome).', 'In Chrome open chrome://inspect/#remote-debugging and turn it on (Chrome 144 or newer).', 'In a terminal: taskdesk add chrome-devtools. Click Allow in Chrome when the first agent connects.'] },
    agent: {
      how: 'Check that Google Chrome is installed (the person installs it when not). Add the connector: `taskdesk add chrome-devtools`. The person opens chrome://inspect/#remote-debugging once and switches it on; open that page for them in Chrome. Then make one `chrome-devtools` call (list the pages): the person clicks Allow in Chrome once. Fallback only when this fails: the Claude in Chrome extension (SETUP.md section 4).',
      you: 'Switch on remote debugging in Chrome once and click Allow when Chrome asks',
      check: '`GET /api/setup-items`: chrome done (Chrome installed and the connector added); one `chrome-devtools` list_pages call works',
    },
  },
  {
    id: 'logins',
    title: 'Passwords',
    optional: true,
    recommended: true,
    about: 'Agents sign in and pay with logins and cards from your password manager (1Password, Bitwarden or KeePassXC), without ever seeing them. You decide which ones need your OK each time.',
    only: 'server',
    manual: {
      open: 'passwords',
      label: 'Open passwords',
      steps: [
        'In your password manager: a vault (Bitwarden: a folder or collection, KeePassXC: a group) with the logins agents may use. Keep your payment cards in another vault.',
        'Settings › Passwords: pick 1Password, Bitwarden or KeePassXC and add the vault with its read-only credential (1Password: a service-account token, Bitwarden: an API key and the master password, KeePassXC: the .kdbx path and password). It fills at once (free).',
        'Vaults that should ask you each time (and your cards): mobile app › Settings › Protected › Website logins. You approve each one with your fingerprint or face.',
        'Sites with "Sign in with Google" (or Microsoft, Apple): keep that account\'s login in a vault too, or sign in to it once in the server browser (⇧B).',
      ],
    },
    agent: {
      how: 'Explain in one card what this gives: agents sign in to websites (login_fill, login_otp) and pay (card_fill) with items from their password manager (Bitwarden or Vaultwarden, 1Password, or a KeePass file); the agent never sees a password or card number. Two tiers, one sentence each: free vaults fill at once; on-request vaults ask the person on the phone or the computer each time (fingerprint or face). Payment cards only in an on-request vault. The quickest start is a free vault set up in the browser, Settings › Passwords, with the manager the person uses: 1Password (a read-only service account for one vault, 1Password › Developer › Service accounts, developer.1password.com/docs/service-accounts/get-started), Bitwarden or Vaultwarden (the account\'s API key and master password; best a separate account for agents; the vault is a folder or collection) or KeePassXC (a .kdbx on the server, its password, a group). The fields are hidden; never ask for a token or password in the chat. On-request vaults and cards: the mobile app (Settings › Protected › Website logins), or the setup command of docs/logins.md "Setup" on a Mac. Sites that sign in with Google, Microsoft or Apple need that provider\'s login: in a vault, or signed in once in the server browser (⇧B). No password manager wanted: manual sign-ins in the server browser (⇧B) need nothing now: say so and mark the item done.',
      you: 'Make a vault for agents in your password manager; type its read-only credential into hidden fields',
      check: '`login_list` lists at least one login and `card_list` the cards when there are some (never print a secret)',
    },
  },
  {
    id: 'mail',
    title: 'Mail and calendar',
    about: 'Gmail and Google Calendar or Microsoft 365 for the agents. On a server the protected kind: the sign-in lives only on your phone, and each task asks you there once.',
    optional: true,
    manual: {
      open: 'connectors',
      label: 'Open connectors',
      steps: [
        'Server (recommended): mobile app › Settings › Protected › Add Google or Microsoft account. Pick read only or with writing.',
        'Or an open connector: taskdesk search google (or ms365), then taskdesk add <name>, and sign in.',
      ],
    },
    agent: {
      how: 'Ask which mail and calendar the person uses (Google or Microsoft, which addresses). Server with the phone paired: recommend protected connectors (the sign-in stays in the phone Keychain, each task asks once with fingerprint or face, read only or with writing): the person adds the account on the phone under Settings › Protected; nothing to install here. Else (a Mac, no phone, or they want it always on): an open connector through the kit (`taskdesk search google` / `ms365`, `taskdesk add <name> --account <a>`), sign-in in the browser.',
      you: 'Sign in to the mail account (in the mobile app for the protected kind)',
      check: '`GET /api/setup-items`: mail done (a Google or Microsoft connector, or a protected account); one read-only call (list the calendars) works',
    },
  },
  {
    id: 'cua',
    title: 'Computer use (Cua Driver)',
    optional: true,
    about: 'Agents use the apps on this Mac in the background, without taking your mouse. Mac only for now.',
    only: 'mac',
    manual: { label: 'Show steps', steps: ['Cua Driver comes with Taskdesk\'s install. If it is missing, run ./scripts/install.sh again.', 'In a terminal: cua-driver permissions grant. It walks you through Accessibility and Screen Recording for Cua Driver in System Settings › Privacy & Security.', 'Then: taskdesk add cua-driver.'] },
    agent: {
      how: 'Cua Driver is installed by Taskdesk\'s install.sh (CuaDriver.app in /Applications). If `cua-driver` is missing, run install.sh again, or the official installer (`/bin/bash -c "$(curl -fsSL https://cua.ai/driver/install.sh)" -- --no-connect --no-test`). Add its connector (`taskdesk add cua-driver`). Read the two permissions with `cua-driver permissions status --json`; when one is off, run `cua-driver permissions grant` (opens a guide window).',
      you: 'Switch on Accessibility and Screen Recording for Cua Driver once in System Settings',
      check: '`GET /api/mac-permissions`: accessibility and screenRecording are true; `GET /api/setup-items`: cua done',
    },
  },
  {
    id: 'dictation',
    title: 'Dictation',
    about: 'Hold fn and speak: the text is typed where your cursor is, in any app. It runs on this computer.',
    only: 'mac',
    optional: true,
    manual: { label: 'Show steps', steps: ['Dictation comes with Taskdesk\'s install (whisper.cpp and a clean-up model, about 3 GB). If it is missing, run ./scripts/install.sh again.', 'System Settings › Keyboard: "Press 🌐 key to" → Do Nothing.', 'Allow Accessibility, Input Monitoring and Microphone for Taskdesk (the welcome tour has a screen for it).'] },
    agent: {
      how: 'Check `GET /api/dictate` (installed). When it is not, run `./scripts/install.sh` again in the Taskdesk checkout (it downloads the models; wait for it). Then tell the person to set System Settings › Keyboard › "Press 🌐 key to" to Do Nothing, hold fn once and speak. The permissions are the welcome tour\'s screen; point to it when one is off.',
      you: 'Set the 🌐 key to Do Nothing; hold fn and say a sentence',
      check: '`GET /api/dictate`: installed true; the person says the test sentence appeared',
    },
  },
  {
    id: 'mac',
    title: 'Pair your computer',
    optional: true,
    about: 'Agents on the server can run things on your computer, after your OK. Needs a Mac for now.',
    only: 'server',
    manual: { open: 'mac', label: 'Open Your computer', steps: ['On your Mac, in the Taskdesk folder: TASKDESK_URL=<this server> ./scripts/install.sh', 'Settings › Your computer (⇧D) here: trust it.'] },
    agent: {
      how: 'Pairing works with a Mac only for now: first ask whether the person uses a Mac. No Mac (Windows, Linux): mark the item `{"action": "decline", "note": "needs a Mac for now"}` and say so in one line. With a Mac: give the person the one install command for it (with this server\'s URL), then wait for the Mac in `GET /api/mac` and ask them to trust it (⇧D).',
      you: 'With a Mac: run one command on it; one click to trust it',
      check: '`GET /api/mac`: online; one harmless `run_on_mac` (kit.doctor) works',
    },
  },
  {
    id: 'iphone',
    title: 'Mobile app',
    optional: true,
    about: 'Answer cards from your phone, approve sign-ins, payments and jobs on your computer, and get a push when a task needs you.',
    manual: {
      open: 'iphone',
      label: 'Show QR code',
      steps: [
        'iPhone: the app is not in the App Store yet. TestFlight, if your team offers it, or build it on a Mac with Xcode (SETUP.md, "iPhone and iPad app"): iPhone on the cable, then pnpm mobile:install in ~/Source/taskdesk.',
        'Android: a preview APK on github.com/linedesk/taskdesk-oss/releases/tag/android-preview (docs/android.md). Allow installs from that source, then open it.',
        'Tailscale on the phone, in the same tailnet.',
        'Settings › Mobile app (⇧I): scan the QR code with the phone\'s camera.',
      ],
    },
    agent: {
      how: 'Android: point to the preview APK on the release android-preview (docs/android.md; Play Store comes later). iPhone: TestFlight when the team has it, else: Check that the Mac has Xcode with the iOS platform and xcodegen (`brew install xcodegen`); install what is missing (through `run_on_mac` on a server). The person plugs the phone in, unlocked, with Developer Mode on; then run `pnpm mobile:install` in their Taskdesk checkout on the Mac (`TASKDESK_TEAM=<their Apple team id>` and `TASKDESK_BUNDLE_ID=<a bundle id of theirs>` when the default one is taken; on a server add `TASKDESK_PAIR=skip`). Then get the pairing link (`GET /api/mobile/pair`) and show it as a QR code on a card (media). Push needs their own APNs key (`scripts/push-key.sh`, they type it).',
      you: 'iPhone: TestFlight, or sign in to Xcode with your Apple ID, plug in the iPhone and allow Developer Mode; then scan the QR code',
      check: 'The phone shows up (`GET /api/setup-items`: iphone done) and a test push arrives',
    },
  },
  {
    id: 'whatsapp',
    title: 'WhatsApp agent',
    about: 'Talk to an agent on WhatsApp, on a number of your own.',
    optional: true,
    manual: { open: 'whatsapp', label: 'Open WhatsApp', steps: ['Link a number of your own as a WhatsApp linked device (QR code).', 'Add your own number to the allowlist.'] },
    agent: {
      how: 'Start the link (`POST /api/whatsapp/link`; the QR code also in `GET /api/whatsapp/status`) and show the QR code on a card (the `qrFile` as media). The allowlist is the person\'s own step in the app: tell them where (never set it yourself).',
      you: 'Scan the QR code in WhatsApp; add your own number to the allowlist',
      check: '`GET /api/whatsapp`: linked, state connected, allowed ≥ 1',
    },
  },
  {
    id: 'awake',
    title: 'Keep awake',
    about: 'This computer does not sleep while a task works, also with the lid closed.',
    only: 'mac',
    optional: true,
    manual: { open: 'general', label: 'Open settings', steps: ['Settings › General: turn on Keep the computer awake (⇧W).'] },
    agent: {
      how: 'Turn on keep awake (`POST /api/settings` with keepAwake: true); if the sudoers rule is missing, put its one command on a card for the person (it needs their password).',
      you: 'Type your computer password once',
      check: '`GET /api/settings`: keepAwake true; `GET /api/awake` ready',
    },
  },
  {
    id: 'notify',
    title: 'Notifications',
    optional: true,
    about: 'A notification when a task needs you.',
    manual: { open: 'notifications', label: 'Open notifications', steps: ['Settings › Notifications: allow notifications in this browser or the desktop app.', 'On the phone: allow them when the mobile app asks.'] },
    agent: {
      how: 'This needs a click in the person\'s browser: ask them to open Settings › Notifications and allow them. With the phone paired, send a test push (`POST /api/push/test`).',
      you: 'Click Allow once',
      check: 'The person sees the test notification',
    },
  },
];

/** The order on a server: what a fresh server needs first (a model, GitHub, the password manager, the phone), then
 *  the rest in the list's order. */
export const SERVER_FIRST: ItemId[] = ['model', 'github', 'logins', 'iphone'];

export const itemsFor = (platform: Platform, list: SetupItem[] = SETUP_ITEMS) => {
  const here = list.filter((i) => !i.only || i.only === platform);
  if (platform !== 'server') return here;
  const rank = (i: SetupItem) => (SERVER_FIRST.includes(i.id) ? SERVER_FIRST.indexOf(i.id) : SERVER_FIRST.length);
  return here.map((i, n) => ({ i, n })).sort((a, b) => rank(a.i) - rank(b.i) || a.n - b.n).map((x) => x.i);
};
export const isItemId = (id: string): id is ItemId => SETUP_ITEMS.some((i) => i.id === id);

/** What a real check found. `na`: the prerequisite is missing here (with the reason). */
export type Detected = { ok: boolean; detail?: string; na?: string };
/** The stored part: what no check can see. */
export type Stored = {
  skipped: Partial<Record<ItemId, number>>;
  /** "No, I don't need it": the person turned the item down (shown as not wanted; the agent never offers it again). */
  declined?: Partial<Record<ItemId, number>>;
  done: Partial<Record<ItemId, { by: 'agent' | 'person'; at: number; note?: string }>>;
  /** The person's setup task (the session that sets up the rest), kept so the app can show the checklist next to it. */
  task?: string;
  /** When Taskdesk first saw a request from the desktop app (Electron) of this person: the `desktop` item. */
  desktopAt?: number;
};
export type ItemStatus = { id: ItemId; state: ItemState; by?: DoneBy; detail?: string; at?: number };

/** One item's state: a passing check wins (done, by whoever marked it, else "detected"), then a mark, then "no", then a skip. */
export function resolveOne(id: ItemId, det: Detected | undefined, stored: Stored): ItemStatus {
  if (det?.na) return { id, state: 'na', detail: det.na };
  const mark = stored.done[id];
  if (det?.ok) return { id, state: 'done', by: mark?.by ?? 'detected', detail: det.detail, ...(mark ? { at: mark.at } : {}) };
  if (mark) return { id, state: 'done', by: mark.by, detail: mark.note ?? det?.detail, at: mark.at };
  if (stored.declined?.[id]) return { id, state: 'declined', detail: det?.detail, at: stored.declined[id] };
  if (stored.skipped[id]) return { id, state: 'skipped', detail: det?.detail, at: stored.skipped[id] };
  return { id, state: 'todo', detail: det?.detail };
}

export const resolve = (items: SetupItem[], detected: Partial<Record<ItemId, Detected>>, stored: Stored): ItemStatus[] => items.map((i) => resolveOne(i.id, detected[i.id], stored));

/** The items the setup agent still has to do: open, not skipped, not marked. */
export const openItems = (items: SetupItem[], statuses: ItemStatus[]) => items.filter((i) => statuses.find((s) => s.id === i.id)?.state === 'todo');

export type Action = 'done' | 'undone' | 'skip' | 'decline' | 'unskip';
export const ACTIONS: Action[] = ['done', 'undone', 'skip', 'decline', 'unskip'];
/** A change to the stored part. `by` only for done. */
/** The one item that cannot wait: without a model account no agent runs, so "later" and "no" do not apply to it. */
export const MANDATORY: ItemId = 'model';

export function applyAction(s: Stored, id: ItemId, action: Action, by: 'agent' | 'person', note?: string, now = Date.now()): Stored {
  if (id === MANDATORY && (action === 'skip' || action === 'decline')) return s;
  const skipped = { ...s.skipped };
  const declined = { ...(s.declined ?? {}) };
  const done = { ...s.done };
  if (action === 'done') {
    done[id] = { by, at: now, ...(note?.trim() ? { note: note.trim().slice(0, 200) } : {}) };
    delete skipped[id];
    delete declined[id];
  } else if (action === 'undone') delete done[id];
  else if (action === 'skip' || action === 'decline') {
    (action === 'skip' ? skipped : declined)[id] = now;
    delete (action === 'skip' ? declined : skipped)[id];
    delete done[id];
  } else {
    // unskip: back on the list, from "later" and from "no".
    delete skipped[id];
    delete declined[id];
  }
  return { ...s, skipped, declined, done };
}

// The file: <data>/setup-items.json (single user) or <data>/people/<person>/setup-items.json.
const fileOf = (person: string | null) => (person ? path.join(DATA_DIR, 'people', person, 'setup-items.json') : path.join(DATA_DIR, 'setup-items.json'));

export function loadStored(person: string | null): Stored {
  try {
    const raw = JSON.parse(fs.readFileSync(fileOf(person), 'utf8')) as Partial<Stored>;
    return { skipped: raw.skipped ?? {}, declined: raw.declined ?? {}, done: raw.done ?? {}, ...(typeof raw.task === 'string' ? { task: raw.task } : {}), ...(typeof raw.desktopAt === 'number' ? { desktopAt: raw.desktopAt } : {}) };
  } catch {
    return { skipped: {}, done: {} };
  }
}

export function saveStored(person: string | null, s: Stored) {
  const f = fileOf(person);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(s, null, 2));
}

/** A Google or Microsoft mail/calendar connector by its kit name (google, google-work, ms365, outlook-private, …). */
export const isMailConnector = (name: string) => /^(google|gmail|gcal|ms-?365|microsoft|outlook)(-|$)/i.test(name);

/** The desktop app's User-Agent carries "Electron/<version>" (electron/main.cjs keeps it for the main window). */
export const isDesktopAgent = (ua: string | undefined) => !!ua && /\bElectron\//.test(ua);

// People whose desktop app is already recorded: one file write per person, not one per request.
const desktopKnown = new Set<string>();

/** Called for every API request: the first request from the desktop app ticks the `desktop` item. */
export function noteClient(person: string | null, ua: string | undefined, now = Date.now()) {
  if (!isDesktopAgent(ua)) return;
  const key = person ?? '';
  if (desktopKnown.has(key)) return;
  desktopKnown.add(key);
  try {
    const s = loadStored(person);
    if (!s.desktopAt) saveStored(person, { ...s, desktopAt: now });
  } catch {
    desktopKnown.delete(key);
  }
}
