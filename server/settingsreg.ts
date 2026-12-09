// The settings register (docs/settings-api.md): every setting of Taskdesk in one list, so an agent (and later an outside
// agent with a key) can read and change each one through one API, `settings_get` / `settings_set` and
// `GET /api/settings/all`, `POST /api/settings/set`. Pure: an entry says what the setting is, who it belongs to, where it
// shows in Settings, and how far an agent may go (its level). Reading and writing go through the same API routes the app's
// buttons call (`read` / `write` give the call; settingsapi.ts runs it in process as the person), so every rule of a
// route (checks, admins, side effects) stays in one place.
//
// Levels, for a change an agent makes (the person's own change always applies):
//   free     the agent sets it directly.
//   approve  the change waits on a card in the agent's task (and the phone, like every card that needs the person) that
//            shows the exact change (old → new, a secret only as "a new value"); the person's click applies it.
//   never    no agent, not even with an approval (the Mac guard, a password in the clear): the answer says why and where
//            the person does it.
// A level may depend on the change (`level` as a function): adding a sensitive site is free, removing one waits for the
// person; turning "run without asking" off is free, on waits.
//
// Why which level: refusals that exist for trust (who can reach or command the agent, new devices, allowlists, pairing,
// running without asking, how a vault releases its logins) → approve; refusals only because "an agent should not touch a
// secret" it holds anyway (a messenger bot's token) → free; money → approve.

export type Level = 'free' | 'approve' | 'never';
/** person: each person's own. admin: the server's (on a shared server only an admin). device: lives on one device only
 *  (the browser's local storage, the phone app's own settings): no server value, so no agent can read or set it. */
export type Scope = 'person' | 'admin' | 'device';
export type SettingType =
  | { kind: 'bool' }
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'number'; min?: number; max?: number }
  | { kind: 'string'; max?: number }
  | { kind: 'list' }
  | { kind: 'object' }
  /** a one-time action (sync now, import): the value is its argument (or true); nothing to read */
  | { kind: 'action' };
/** Where Taskdesk runs and who asks: some settings exist only on a server, only on a computer, only with several people
 *  (`only`); some exist but cannot be changed here (`available`): an admin's setting for someone who is not one, a provider
 *  key on a server for one person (keys go into its env file), a messenger turned off on this server. */
export type Env = {
  server: boolean;
  mp: boolean;
  /** The person (for an agent: its task's owner) is an admin here; always true with one person. */
  admin: boolean;
  /** Messengers turned off on this server (`TASKDESK_WHATSAPP=off`, `TASKDESK_TELEGRAM=off`, …). */
  off: string[];
};
/** Why a setting that exists here cannot be changed here, and where it is done instead. */
export type Unavailable = { why: string; where?: string };
export type Only = 'server' | 'computer' | 'mp';
export type Params = Record<string, string>;
export type ApiReq = { method: 'GET' | 'POST' | 'DELETE'; path: string; body?: Record<string, unknown> };
export type ReadReq = { path: string; pick: (body: any, p: Params) => unknown };

export type Setting = {
  /** Dotted and stable. A segment `<name>` is a parameter (`providers.<provider>.key`); `<name...>` takes the rest (a site). */
  id: string;
  title: string;
  /** Plain words: what it does. */
  description: string;
  type: SettingType;
  scope: Scope;
  /** The Settings section it shows in (web/Settings.tsx SettingsId) and its row there (web/settingssearch.ts SETTINGS_INDEX). */
  section: string;
  label?: string;
  level: Level | ((from: unknown, to: unknown) => Level);
  /** Why it is approve or never (shown to the agent and on the card). */
  why?: string;
  /** never: where the person does it. */
  where?: string;
  /** The value is a secret: never shown (settings_get says only whether it is set; the card says "a new value"). */
  secret?: true;
  /** Fields of POST /api/settings this entry covers (settingsreg.test.ts checks every field has one). */
  fields?: string[];
  only?: Only[];
  /** Whether it can be changed here (null: yes). Checked with `availableHere`, the one rule for both `only` and this. */
  available?: (env: Env, p: Params) => Unavailable | null;
  /** Parameter values to list in settings_get (providers, messengers); without it a parametric entry lists as its pattern. */
  each?: (env: Env) => ReadReq | string[];
  read?: (p: Params, env: Env) => ReadReq;
  write?: (value: any, p: Params, env: Env, from: unknown) => ApiReq | ApiReq[];
  /** The route decides with the caller's own rights (a Bot's settings: its own budget rule, the budget card). */
  asCaller?: true;
};

const bool: SettingType = { kind: 'bool' };
const str = (max = 200): SettingType => ({ kind: 'string', max });
const oneOf = (...values: string[]): SettingType => ({ kind: 'enum', values });
const action: SettingType = { kind: 'action' };
const SETTINGS = '/api/settings';
const enc = encodeURIComponent;

/** A field of the person's settings file through POST /api/settings (one field per request, as the app sends it). */
function field(id: string, f: string, type: SettingType, title: string, description: string, more: Partial<Setting> & { section: string }): Setting {
  return {
    id,
    title,
    description,
    type,
    scope: 'person',
    level: 'free',
    fields: [f],
    read: () => ({ path: SETTINGS, pick: (s) => s?.[f] }),
    write: (v) => ({ method: 'POST', path: SETTINGS, body: { [f]: v } }),
    ...more,
  };
}

const MESSENGERS = ['telegram', 'slack', 'discord', 'email'];
const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
/** A list change that lets anyone new in waits for the person; taking someone out is free. */
const addsWaits = (from: unknown, to: unknown): Level => (asList(to).some((x) => !asList(from).includes(x)) ? 'approve' : 'free');
/** A list change that takes something out waits for the person (sensitive sites: fewer wiped sign-ins); adding is free. */
const removesWaits = (from: unknown, to: unknown): Level => (asList(from).some((x) => !asList(to).includes(x)) ? 'approve' : 'free');
const VAULT_ORDER = ['free', 'approval', 'never'];
/** A messenger turned off on this server: its routes answer 404, so nothing can be set. */
const messengerOn = (id: (p: Params) => string) => (env: Env, p: Params): Unavailable | null =>
  env.off.includes(id(p)) ? { why: `${id(p)} is turned off on this server.`, where: `The server's settings: an admin removes TASKDESK_${id(p).toUpperCase()}=off` } : null;

export const REGISTER: Setting[] = [
  // General
  field('person.name', 'name', str(40), 'Your name', 'The name the agents and the orchestrator use for you.', { section: 'general', label: 'Your name', scope: 'admin' }),
  {
    id: 'setup.onboarded', title: 'Welcome tour done', description: 'Whether the welcome tour is over (false shows it again on the next load).', type: bool, scope: 'person', level: 'free', section: 'general', label: 'Welcome tour', fields: ['onboarded'],
    read: () => ({ path: SETTINGS, pick: (s) => s?.onboardedAt != null }),
    write: (v) => ({ method: 'POST', path: SETTINGS, body: { onboarded: v } }),
  },
  field('computer.keepAwake', 'keepAwake', bool, 'Keep the computer awake while tasks work', 'The computer does not sleep (lid closed too) while a task works.', { section: 'general', label: 'Keep the computer awake while tasks work', scope: 'admin', only: ['computer'] }),
  field('computer.keepAwakeServer', 'awakeServer', bool, 'Also while the server runs tasks here', 'Keep awake also while the server runs sessions or commands on this computer.', { section: 'general', label: 'Also while the server runs tasks here', scope: 'admin', only: ['computer'] }),
  field('computer.keepAwakeComputerUse', 'awakeComputerUse', bool, 'Also while an agent uses this computer', 'Keep awake also while an agent uses this computer\'s apps or Chrome (until a minute after its last call).', { section: 'general', label: 'Also while an agent uses this computer', scope: 'admin', only: ['computer'] }),
  {
    id: 'app.features', title: 'Features', description: 'Which side products show: an object of feature → true/false (a missing one is automatic). Merged into what is set.', type: { kind: 'object' }, scope: 'person', level: 'free', section: 'features', label: 'Features', fields: ['features'],
    read: () => ({ path: SETTINGS, pick: (s) => s?.features ?? {} }),
    write: (v) => ({ method: 'POST', path: SETTINGS, body: { features: v } }),
  },
  // Behavior
  field('voice.input', 'voice', bool, 'Voice input', 'The mic and voice messages in the apps (off for someone who dictates with another tool).', { section: 'behavior', label: 'Voice input' }),
  field('bots.show', 'bots', bool, 'Show Bots', 'Bots in the sidebar and their pages (off hides them; they keep waking up).', { section: 'behavior', label: 'Show Bots' }),
  field('tasks.namesInAppLanguage', 'namesInAppLanguage', bool, 'Task names in the app\'s language', 'New tasks are named in the app\'s language, not in the language they are written in.', { section: 'behavior', label: 'Task names in the app\'s language' }),
  field('context.fullContext', 'fullContext', bool, 'Compact at 1M', 'Tasks keep the whole 1M context window instead of compacting at 400k.', { section: 'behavior', label: 'Compact at' }),
  field('app.workingChip', 'workingChip', bool, 'Working as its own tab', 'Working is its own tab and chip, not below Needs you.', { section: 'behavior', label: 'Working as its own tab' }),
  field('tasks.sameTask', 'sameTask', bool, 'Follow-ups in the same task', 'Follow-ups stay in their task: no split cards, next steps of kind "new" become "here".', { section: 'behavior', label: 'Follow-ups in the same task' }),
  field('tasks.quietFyi', 'quietFyi', bool, 'Scheduled runs decide what needs you', 'A scheduled run with only an FYI stays quiet instead of landing in Needs you.', { section: 'behavior', label: 'Scheduled runs decide what needs you' }),
  field('tasks.smartOrder', 'smartOrder', bool, 'Smart order', 'Needs you is sorted by what matters most, not by time.', { section: 'behavior', label: 'Smart order' }),
  field('tasks.onlyMine', 'onlyMine', bool, 'Only my tasks', 'Show only my own tasks (no Mine / Everyone switch).', { section: 'behavior', label: 'Only my tasks', only: ['mp'] }),
  field('app.bringToFront', 'bringToFront', bool, 'Bring Taskdesk to the front when a task needs you', 'The desktop app comes to the front and opens a task that newly needs you.', { section: 'behavior', label: 'Bring Taskdesk to the front when a task needs you' }),
  field('app.language', 'language', oneOf('en', 'de'), 'Language', 'The language of the web and desktop app.', { section: 'behavior' }),
  {
    id: 'app.sidebar', title: 'Sidebar order', description: 'How the sidebar lists tasks: { sort: list|groups|folders, folders: [names], taskFolders: {taskId: folder} }.', type: { kind: 'object' }, scope: 'person', level: 'free', section: 'behavior', fields: ['sidebar'],
    read: () => ({ path: SETTINGS, pick: (s) => s?.sidebar }),
    write: (v) => ({ method: 'POST', path: SETTINGS, body: { sidebar: v } }),
  },
  field('app.appsBoxClosed', 'appsBoxClosed', bool, 'Apps box closed', 'The box that offers the phone and desktop apps stays closed.', { section: 'general' }),
  // Models
  {
    id: 'models.default', title: 'New tasks use', description: 'The provider and model new tasks start on: { provider, model }, or "auto" for Automatic.', type: { kind: 'object' }, scope: 'person', level: 'free', section: 'accounts', label: 'New tasks use',
    read: () => ({ path: SETTINGS, pick: (s) => s?.use ?? 'auto' }),
    write: (v) => ({ method: 'POST', path: '/api/use', body: v === 'auto' ? { provider: 'auto', move: false } : { ...(v as object), move: false } }),
  },
  field('models.routeMode', 'routeMode', oneOf('economy', 'balanced', 'quality'), 'Automatic leans to', 'How much Automatic leans to the stronger model.', { section: 'accounts', label: 'Automatic leans to' }),
  {
    id: 'models.fallback', title: 'Your subscriptions', description: 'The order of your subscriptions for Automatic and when one runs out: { order: [provider ids], by: order|room }.', type: { kind: 'object' }, scope: 'person', level: 'free', section: 'accounts', label: 'Your subscriptions', fields: ['fallback'],
    read: () => ({ path: SETTINGS, pick: (s) => s?.fallback }),
    write: (v) => ({ method: 'POST', path: SETTINGS, body: { fallback: v } }),
  },
  {
    id: 'providers.<provider>.key', title: 'Provider key', description: 'The API key of a provider (OpenRouter, a custom endpoint). Never shown; settings_get says whether one is set. An empty value removes it.', type: str(500), scope: 'person', secret: true, section: 'accounts', label: 'Add a provider',
    level: 'approve', why: 'A key decides which account (and whose money) your agents run on.',
    // A server for one person keeps provider keys only in its env file (root only): the app cannot set them there.
    available: (env) =>
      env.server && !env.mp
        ? { why: 'On a server for one person, provider keys live in the server\'s env file, which only its admin (root) changes.', where: 'The server\'s /etc/taskdesk/env: add TASKDESK_SECRET_<KEY NAME>=<key> and restart Taskdesk (⇧A shows the key name)' }
        : null,
    each: () => ({ path: '/api/providers', pick: (b) => (b?.providers ?? []).filter((p: { key?: string }) => p.key).map((p: { id: string }) => p.id) }),
    read: (p) => ({ path: '/api/providers', pick: (b) => !!(b?.providers ?? []).find((x: { id: string }) => x.id === p.provider)?.ready }),
    write: (v, p) => ({ method: 'POST', path: `/api/providers/${enc(p.provider)}/key`, body: { value: v } }),
  },
  {
    id: 'providers.<provider>.baseUrl', title: 'Provider address', description: 'Where a local or custom provider is reached (its base URL).', type: str(500), scope: 'admin', section: 'accounts', label: 'Custom endpoint',
    level: 'approve', why: 'The address receives every prompt and file your agents send to that provider.',
    each: () => ({ path: '/api/providers', pick: (b) => (b?.providers ?? []).filter((p: { editableUrl?: boolean }) => p.editableUrl).map((p: { id: string }) => p.id) }),
    read: (p) => ({ path: '/api/providers', pick: (b) => (b?.providers ?? []).find((x: { id: string }) => x.id === p.provider)?.baseUrl }),
    write: (v, p) => ({ method: 'POST', path: `/api/providers/${enc(p.provider)}`, body: { baseUrl: v } }),
  },
  {
    id: 'providers.<provider>.models', title: 'Provider models', description: 'The models a provider offers in the model picker (a list of model ids).', type: { kind: 'list' }, scope: 'admin', level: 'free', section: 'accounts',
    each: () => ({ path: '/api/providers', pick: (b) => (b?.providers ?? []).filter((p: { id: string }) => p.id !== 'claude').map((p: { id: string }) => p.id) }),
    read: (p) => ({ path: '/api/providers', pick: (b) => (b?.providers ?? []).find((x: { id: string }) => x.id === p.provider)?.models }),
    write: (v, p) => ({ method: 'POST', path: `/api/providers/${enc(p.provider)}`, body: { models: v } }),
  },
  {
    id: 'providers.<provider>.name', title: 'Provider name', description: 'The name a provider shows with.', type: str(60), scope: 'admin', level: 'free', section: 'accounts',
    read: (p) => ({ path: '/api/providers', pick: (b) => (b?.providers ?? []).find((x: { id: string }) => x.id === p.provider)?.name }),
    write: (v, p) => ({ method: 'POST', path: `/api/providers/${enc(p.provider)}`, body: { name: v } }),
  },
  {
    id: 'accounts.active', title: 'Claude account in use', description: 'The Claude account new sessions use (its email); a switch at a limit happens by itself.', type: str(200), scope: 'person', level: 'free', section: 'accounts', label: 'Claude accounts',
    read: () => ({ path: '/api/accounts', pick: (b) => (Array.isArray(b) ? b : b?.accounts ?? []).find((a: { active?: boolean }) => a.active)?.email ?? null }),
    write: (v) => ({ method: 'POST', path: '/api/accounts/switch', body: { email: v } }),
  },
  {
    id: 'accounts.order', title: 'Claude account order', description: 'The order your Claude accounts are used in (account ids or emails).', type: { kind: 'list' }, scope: 'person', level: 'free', section: 'accounts', label: 'Claude accounts', only: ['mp'],
    write: (v) => ({ method: 'POST', path: '/api/accounts/order', body: { order: v } }),
  },
  {
    id: 'accounts.<account>.sharing', title: 'Who owns and shares a Claude account', description: 'An account\'s owner and the people it is shared with: { owner?, sharedWith?: [person ids] }.', type: { kind: 'object' }, scope: 'admin', section: 'accounts', label: 'Claude accounts', only: ['mp'],
    level: 'approve', why: 'Sharing an account lets other people spend its limits.',
    write: (v, p) => ({ method: 'POST', path: `/api/accounts/${enc(p.account)}/sharing`, body: v }),
  },
  {
    id: 'accounts.<account>.cap', title: 'Usage cap of a Claude account', description: 'How far others may use an account: { fiveHour?: percent, sevenDay?: percent } or null for none.', type: { kind: 'object' }, scope: 'admin', section: 'accounts', label: 'Claude accounts', only: ['mp'],
    level: 'approve', why: 'The cap decides how much of a paid account others may use.',
    write: (v, p) => ({ method: 'POST', path: `/api/accounts/${enc(p.account)}/cap`, body: v ?? {} }),
  },
  {
    id: 'usage.plan.<account>', title: 'Plan of a subscription', description: 'The plan an account is on (for the cost on the Usage page), or null when unknown.', type: str(40), scope: 'admin', level: 'free', section: 'usage', label: 'Subscriptions',
    write: (v, p) => ({ method: 'POST', path: '/api/usage/plan', body: { account: p.account, plan: v } }),
  },
  // Where agents run
  {
    id: 'places.default', title: 'Default place', description: 'Where new tasks run: a place id, "auto", or "mac" for this machine.', type: str(80), scope: 'admin', level: 'free', section: 'places', label: 'Places',
    read: () => ({ path: '/api/places', pick: (b) => (Array.isArray(b) ? b : []).find((x: { default?: boolean }) => x.default)?.id ?? 'mac' }),
    write: (v) => ({ method: 'POST', path: '/api/places/default', body: { place: v } }),
  },
  {
    id: 'places.ssh', title: 'Places over SSH', description: 'The other machines agents run on: a list of { name, ssh } (ssh: a host alias or user@host). Set the whole list: new ones are added, missing ones removed.', type: { kind: 'list' }, scope: 'admin', section: 'places', label: 'Places',
    level: (from, to) => (sshOf(to).some((x) => !sshOf(from).includes(x)) ? 'approve' : 'free'), why: 'A new place runs your agents, with your code and keys, on another machine.',
    read: () => ({ path: '/api/places', pick: (b) => (Array.isArray(b) ? b : []).filter((x: { ssh?: string }) => x.ssh).map((x: { id: string; name: string; ssh: string }) => ({ id: x.id, name: x.name, ssh: x.ssh })) }),
    write: (v, _p, _e, from) => placesDiff(from, v),
  },
  {
    id: 'computer.useMac', title: 'Use my computer for tasks', description: 'When new turns go to your paired computer: off, busy (when the server is busy) or prefer.', type: oneOf('off', 'busy', 'prefer'), scope: 'person', level: 'free', section: 'mac', label: 'Use my computer for tasks', only: ['server'], fields: ['useMac'],
    read: () => ({ path: SETTINGS, pick: (s) => s?.useMac }),
    write: (v) => ({ method: 'POST', path: SETTINGS, body: { useMac: v } }),
  },
  {
    id: 'computer.pairing', title: 'Pair a computer', description: 'Answer a computer that asks to pair: { allow: true|false, mac?: its id }.', type: { kind: 'object' }, scope: 'person', section: 'mac', label: 'Paired computers', only: ['server'],
    level: (_f, to) => ((to as { allow?: unknown })?.allow === true ? 'approve' : 'free'), why: 'A paired computer can run your agents\' commands as you; an agent must never pair a machine it controls.',
    read: () => ({ path: '/api/mac', pick: (b) => ({ paired: (b?.macs ?? []).map((m: { id: string; name: string }) => ({ id: m.id, name: m.name })), asking: (b?.pendingList ?? (b?.pending ? [b.pending] : [])).map((m: { id: string; name: string }) => ({ id: m.id, name: m.name })) }) }),
    write: (v) => ({ method: 'POST', path: '/api/mac/pairing', body: v as Record<string, unknown> }),
  },
  {
    id: 'computer.runWithoutAsking', title: 'Run on my computer without asking', description: 'Agents\' commands on your computer run without a card each time.', type: bool, scope: 'person', section: 'mac', label: 'Run on my computer without asking', only: ['server'],
    level: (_f, to) => (to === true ? 'approve' : 'free'), why: 'Without asking, every agent command runs on your computer without you seeing it first.',
    read: () => ({ path: '/api/mac', pick: (b) => b?.auto?.on }),
    write: (v) => ({ method: 'POST', path: '/api/mac/auto', body: { on: v } }),
  },
  {
    id: 'computer.primary', title: 'Default computer', description: 'Which paired computer is the default (its id), when you have several.', type: str(80), scope: 'person', level: 'free', section: 'mac', label: 'Paired computers', only: ['server'],
    read: () => ({ path: '/api/mac', pick: (b) => b?.primaryId ?? null }),
    write: (v) => ({ method: 'POST', path: '/api/mac/primary', body: { mac: v } }),
  },
  {
    id: 'computer.guard', title: 'Computer guard', description: 'Every job on your Mac needs your approval with Touch ID or the phone.', type: bool, scope: 'person', section: 'mac', label: 'Computer guard', only: ['server'],
    level: 'never', why: 'The guard is what keeps a hacked server or agent off your Mac: only you change it, confirmed with Touch ID on the Mac itself.', where: 'Settings › Your computer › Computer guard (Touch ID on the Mac)',
    read: () => ({ path: '/api/mac', pick: (b) => b?.guard?.on ?? false }),
  },
  // Connectors
  {
    id: 'connectors.folders', title: 'Connectors per folder', description: 'Which connectors the sessions of a folder get: { rules: [{ folder, servers: [names] }], default: [names] | null (all) }.', type: { kind: 'object' }, scope: 'person', level: 'free', section: 'connectors', label: 'Per folder',
    read: () => ({ path: '/api/connectors', pick: (b) => ({ rules: b?.rules ?? [], default: b?.default ?? null }) }),
    write: (v) => ({ method: 'POST', path: '/api/connectors', body: v as Record<string, unknown> }),
  },
  // Server browser
  {
    id: 'browser.sensitiveSites', title: 'Sensitive sites', description: 'Sites whose sign-ins in the server browser are wiped after use (production dashboards). The whole list.', type: { kind: 'list' }, scope: 'admin', section: 'browser', only: ['server'],
    level: removesWaits, why: 'Taking a site off the list keeps its sign-in in the server browser for every later task.',
    read: () => ({ path: '/api/browser/sensitive', pick: (b) => b?.sites ?? [] }),
    write: (v) => ({ method: 'POST', path: '/api/browser/sensitive', body: { sites: v } }),
  },
  {
    id: 'browser.route.<site...>', title: 'Exit of a site', description: 'Which exit the server browser uses for a site (e.g. "careful"); "default" for the default exit.', type: str(80), scope: 'person', level: 'free', section: 'browser', only: ['server'],
    each: () => ({ path: '/api/browser/routes', pick: (b) => Object.keys(b?.sites ?? {}) }),
    read: (p) => ({ path: '/api/browser/routes', pick: (b) => b?.sites?.[p.site] ?? 'default' }),
    write: (v, p) => ({ method: 'POST', path: '/api/browser/routes', body: { site: p.site, exit: v } }),
  },
  // Updates
  {
    id: 'update.channel', title: 'Update channel', description: 'Which releases this Taskdesk follows: stable, beta or edge (on a server only an admin).', type: oneOf('stable', 'beta', 'edge'), scope: 'admin', level: 'free', section: 'care', label: 'Channel',
    read: (_p, env) => (env.server ? { path: '/api/server-update', pick: (b) => b?.channel } : { path: '/api/version', pick: (b) => b?.channel }),
    write: (v, _p, env) => (env.server ? { method: 'POST', path: '/api/server-update', body: { channel: v } } : { method: 'POST', path: '/api/update-channel', body: { channel: v } }),
  },
  {
    id: 'update.auto', title: 'Update automatically', description: 'The server installs new releases of its channel by itself.', type: bool, scope: 'admin', level: 'free', section: 'care', label: 'Update automatically', only: ['server'],
    read: () => ({ path: '/api/server-update', pick: (b) => b?.auto }),
    write: (v) => ({ method: 'POST', path: '/api/server-update', body: { auto: v } }),
  },
  // Care
  {
    id: 'care.repair', title: 'Repair failures at once', description: 'The first failure of a scheduled job starts a repair turn in its task.', type: bool, scope: 'person', level: 'free', section: 'care', label: 'Repair failures at once',
    read: () => ({ path: '/api/care', pick: (b) => b?.settings?.repair }),
    write: (v) => ({ method: 'POST', path: '/api/care/settings', body: { repair: v } }),
  },
  {
    id: 'care.reports', title: 'Report problems in Taskdesk', description: 'Failures caused by Taskdesk go upstream: issue, issue+pr or off.', type: oneOf('issue', 'issue+pr', 'off'), scope: 'person', level: 'free', section: 'care', label: 'Report problems in Taskdesk',
    read: () => ({ path: '/api/care', pick: (b) => b?.settings?.reports }),
    write: (v) => ({ method: 'POST', path: '/api/care/settings', body: { reports: v } }),
  },
  {
    id: 'care.nightly', title: 'Nightly care', description: 'The nightly care run (updates, the failure log, memory upkeep).', type: bool, scope: 'person', level: 'free', section: 'care', label: 'Nightly care',
    read: () => ({ path: '/api/care', pick: (b) => b?.nightly?.on }),
    write: (v) => ({ method: 'POST', path: '/api/care/settings', body: { nightly: v } }),
  },
  {
    id: 'bugReports.offers', title: 'Offer a report when Taskdesk hits an error', description: 'Taskdesk offers to send a bug report to the Taskdesk team after an error (nothing leaves without your click on the offer).', type: bool, scope: 'person', section: 'care', label: 'Offer a report when Taskdesk hits an error',
    level: 'approve', why: 'Bug reports leave this machine; whether Taskdesk offers them is your call.',
    read: () => ({ path: '/api/bug-reports', pick: (b) => b?.offers }),
    write: (v) => ({ method: 'POST', path: '/api/settings/bug-offers', body: { on: v } }),
  },
  {
    id: 'github.star', title: 'Star Taskdesk on GitHub', description: 'Stars the Taskdesk repository with your GitHub login.', type: action, scope: 'person', section: 'care', label: 'GitHub',
    level: 'never', why: 'A star speaks for you on GitHub: only your own click.', where: 'The star prompt, or the tickbox next to Sign in to GitHub',
  },
  // Memory
  field('memory.mode', 'memory', oneOf('taskdesk', 'native', 'off'), 'How agents remember', 'Taskdesk\'s one memory for every engine, each engine its own, or none.', { section: 'memory', label: 'How agents remember' }),
  // Bots
  {
    id: 'bot.<task>', title: 'Bot settings', description: 'A Bot\'s settings (POST /api/tasks/<task>/bot): { name, face, job, company, unit, budget, level, metric, team, manager, notify }. A higher budget from an agent becomes a card the person approves.', type: { kind: 'object' }, scope: 'person', level: 'free', section: 'behavior', asCaller: true,
    read: (p) => ({ path: `/api/tasks/${enc(p.task)}/bot`, pick: (b) => b?.bot ?? null }),
    write: (v, p) => ({ method: 'POST', path: `/api/tasks/${enc(p.task)}/bot`, body: v as Record<string, unknown> }),
  },
  // Personal assistant
  {
    id: 'whatsapp.allow', title: 'Who may write to the assistant (WhatsApp)', description: 'The phone numbers that reach your agent on WhatsApp. The whole list.', type: { kind: 'list' }, scope: 'person', section: 'whatsapp', label: 'Who may write to the assistant',
    level: addsWaits, why: 'Every number on the list can command your agent.',
    available: messengerOn(() => 'whatsapp'),
    read: () => ({ path: '/api/whatsapp/status', pick: (b) => b?.allow ?? [] }),
    write: (v) => ({ method: 'POST', path: '/api/whatsapp/allow', body: { numbers: v } }),
  },
  {
    id: 'whatsapp.invite', title: 'Share this WhatsApp number', description: 'A one-time code that lets another person of this server talk to their own agent through your number.', type: action, scope: 'person', section: 'whatsapp', label: 'Share this number', only: ['mp'],
    level: 'never', why: 'The code lets another number into the chat: it goes only to you, never through an agent.', where: 'Settings › Personal assistant › WhatsApp › Share this number',
  },
  {
    id: 'messenger.<messenger>.setup', title: 'Connect a messenger bot', description: 'Connects the assistant to your own Telegram / Slack / Discord bot or mailbox: the fields its page asks for (token; Slack botToken + appToken; email address, password, servers).', type: { kind: 'object' }, scope: 'person', level: 'free', secret: true, section: 'chats', label: 'Personal assistant',
    each: () => MESSENGERS,
    available: messengerOn((p) => p.messenger),
    read: (p) => ({ path: `/api/channels/${enc(p.messenger)}`, pick: (b) => b?.state === 'connected' || !!b?.bot }),
    write: (v, p) => ({ method: 'POST', path: `/api/channels/${enc(p.messenger)}/setup`, body: v as Record<string, unknown> }),
  },
  {
    id: 'messenger.<messenger>.allow', title: 'Who may write to the assistant', description: 'The accounts (ids, addresses) that reach your agent on this messenger. The whole list.', type: { kind: 'list' }, scope: 'person', section: 'chats', label: 'Personal assistant',
    level: addsWaits, why: 'Every account on the list can command your agent.',
    each: () => MESSENGERS,
    available: messengerOn((p) => p.messenger),
    read: (p) => ({ path: `/api/channels/${enc(p.messenger)}`, pick: (b) => b?.allow ?? [] }),
    write: (v, p) => ({ method: 'POST', path: `/api/channels/${enc(p.messenger)}/allow`, body: { ids: v } }),
  },
  {
    id: 'messenger.<messenger>.link', title: 'Link your messenger account', description: 'Makes a one-time code; the account that sends it to the bot is linked to you. The code shows on the messenger\'s Settings page.', type: action, scope: 'person', section: 'chats', label: 'Personal assistant',
    level: 'approve', why: 'Whoever sends the code can command your agent.',
    available: messengerOn((p) => p.messenger),
    write: (_v, p) => ({ method: 'POST', path: `/api/channels/${enc(p.messenger)}/link` }),
  },
  {
    id: 'messenger.<messenger>.unlink', title: 'Disconnect a messenger', description: 'Disconnects the bot or mailbox and forgets its token.', type: action, scope: 'person', level: 'free', section: 'chats', label: 'Personal assistant',
    available: messengerOn((p) => p.messenger),
    write: (_v, p) => ({ method: 'POST', path: `/api/channels/${enc(p.messenger)}/unlink` }),
  },
  // Inbox
  {
    id: 'inbox.rules', title: 'Inbox sorting rules', description: 'Your words for how the Inbox sorts conversations (what needs you, what is done).', type: str(20000), scope: 'person', section: 'features', label: 'Inbox',
    level: 'approve', why: 'The rules decide what gets archived without you: a mail an agent read must never change them by itself.',
    read: () => ({ path: '/api/inbox', pick: (b) => b?.rules ?? '' }),
    write: (v) => ({ method: 'POST', path: '/api/inbox/rules', body: { rules: v } }),
  },
  {
    id: 'inbox.drafts', title: 'Inbox drafts', description: 'Whether each new conversation gets a draft at once, and on which model: { on, provider?, model? }.', type: { kind: 'object' }, scope: 'person', level: 'free', section: 'features', label: 'Inbox',
    read: () => ({ path: '/api/inbox', pick: (b) => (b?.auto ? { on: b.auto.on, provider: b.auto.provider, model: b.auto.model } : null) }),
    write: (v) => ({ method: 'POST', path: '/api/inbox/auto', body: v as Record<string, unknown> }),
  },
  {
    id: 'inbox.sync', title: 'Read the Inbox now', description: 'Reads Gmail and Slack now (Taskdesk also does every 2 minutes).', type: action, scope: 'person', level: 'free', section: 'features', label: 'Inbox',
    write: () => ({ method: 'POST', path: '/api/inbox/sync' }),
  },
  {
    id: 'issues.linearImport', title: 'Import from Linear', description: 'Imports the Linear workspace\'s issues into To-dos; the value is a list of team keys, or true for all.', type: action, scope: 'admin', level: 'free', section: 'general',
    write: (v) => ({ method: 'POST', path: '/api/issues/import/linear', body: Array.isArray(v) ? { teams: v } : {} }),
  },
  // Setup checklist
  {
    id: 'setup.<item>', title: 'Setup checklist item', description: 'Ticks an item of the setup checklist: done, undone, skip, decline or unskip.', type: oneOf('done', 'undone', 'skip', 'decline', 'unskip'), scope: 'person', level: 'free', section: 'general',
    each: () => ({ path: '/api/setup-items', pick: (b) => (b?.items ?? []).map((i: { id: string }) => i.id) }),
    read: (p) => ({ path: '/api/setup-items', pick: (b) => (b?.items ?? []).find((x: { id: string }) => x.id === p.item)?.state ?? null }),
    write: (v, p) => ({ method: 'POST', path: `/api/setup-items/${enc(p.item)}`, body: { action: v } }),
  },
  // Taskdesk network
  {
    id: 'network.joinCode', title: 'Add a device to the Taskdesk network', description: 'A join code that lets a new computer or phone into this server\'s network.', type: action, scope: 'person', section: 'places', label: 'Add a device', only: ['server'],
    level: 'never', why: 'A join code lets a new device into your network as you: it goes only to you, never through an agent.', where: 'Settings › Where agents run › Taskdesk network › Add a device',
  },
  // Passwords
  {
    id: 'passwords.<vault>.level', title: 'Vault level', description: 'How a Taskdesk vault gives logins to agents: free (at once), approval (each time) or never.', type: oneOf(...VAULT_ORDER), scope: 'person', section: 'passwords', label: 'Your vaults', only: ['server'],
    level: (from, to) => (VAULT_ORDER.indexOf(String(to)) < VAULT_ORDER.indexOf(String(from)) || from === undefined ? 'approve' : 'free'), why: 'A lower level lets agents use the vault\'s logins without asking you.',
    each: () => ({ path: '/api/passwords', pick: (b) => (b?.vaults ?? []).map((v: { slug: string }) => v.slug) }),
    read: (p) => ({ path: '/api/passwords', pick: (b) => (b?.vaults ?? []).find((v: { slug: string }) => v.slug === p.vault)?.level }),
    write: (v, p) => ({ method: 'POST', path: '/api/passwords/level', body: { slug: p.vault, level: v } }),
  },
  {
    id: 'passwords.showInClear', title: 'Show a password in the clear', description: 'Shows a saved password or code as text.', type: action, scope: 'person', section: 'passwords', label: 'Your vaults', only: ['server'],
    level: 'never', why: 'Agents sign in with login_fill and never see a password; only you reveal one.', where: 'Settings › Passwords, on the login itself',
  },
  // Agent access (agentkeys.ts, docs/outside-agents.md)
  {
    id: 'agentAccess.newKey', title: 'Make an agent key', description: 'A key that lets an outside agent (Claude Code or Codex on your computer, an agent that sets up your server) act for you with the same rights as a task\'s agent.', type: action, scope: 'person', section: 'agents', label: 'Agent keys',
    level: 'never', why: 'A key lets an outside agent act for you: only you make one, never an agent, not even with an approval.', where: 'Settings › Agent access › New key (or `taskdesk agent-key new <name>` in your own terminal)',
  },
  {
    id: 'agentAccess.revoke', title: 'Revoke an agent key', description: 'Revokes one agent key by its id (settings_get agentAccess.keys lists them): it stops working at once.', type: str(40), scope: 'person', level: 'free', section: 'agents', label: 'Agent keys',
    write: (v) => ({ method: 'POST', path: `/api/agent-keys/${enc(String(v))}/revoke` }),
  },
  {
    id: 'agentAccess.keys', title: 'Agent keys', description: 'The outside agents\' keys: id, name, when made and last used (never a key).', type: { kind: 'list' }, scope: 'person', section: 'agents', label: 'Agent keys',
    level: 'never', why: 'The list is read only: a new key only by you (agentAccess.newKey), a revoke through agentAccess.revoke.', where: 'Settings › Agent access',
    read: () => ({ path: '/api/agent-keys', pick: (b) => b?.keys ?? [] }),
  },
  // Only on a device (the browser's local storage or the phone app's own settings): nothing on the server to read or set.
  ...([
    ['device.autoNext', 'Open the next task after Archive or a reminder', 'behavior'],
    ['device.shortcutHints', 'Shortcut hints', 'behavior'],
    ['device.sound', 'Sound when a task needs you', 'behavior'],
    ['device.openLinks', 'Open links in', 'behavior'],
    ['device.notifications', 'Notifications', 'general'],
  ] as const).map(([id, title, section]): Setting => ({
    id,
    title,
    description: `${title}: kept on each device (this browser or the phone app), so every device can differ.`,
    type: bool,
    scope: 'device',
    level: 'never',
    section,
    label: title,
    why: 'It lives only on the device (the browser\'s local storage or the phone app): the server has no value to read or change.',
    where: `Settings › ${section === 'general' ? 'General' : 'Behavior'}, on each device`,
  })),
];

function sshOf(v: unknown): string[] {
  return (Array.isArray(v) ? v : []).map((x) => (x && typeof x === 'object' ? String((x as { ssh?: unknown }).ssh ?? '') : '')).filter(Boolean);
}

/** The calls that turn the list of SSH places `from` into `to`: add the new ones, remove the missing ones. */
export function placesDiff(from: unknown, to: unknown): ApiReq[] {
  const before = (Array.isArray(from) ? from : []) as { id?: string; name?: string; ssh?: string }[];
  const after = (Array.isArray(to) ? to : []) as { id?: string; name?: string; ssh?: string }[];
  const out: ApiReq[] = [];
  for (const p of after) if (p?.ssh && !before.some((b) => b.ssh === p.ssh)) out.push({ method: 'POST', path: '/api/places', body: { name: String(p.name ?? p.ssh), ssh: String(p.ssh) } });
  for (const b of before) if (b.id && !after.some((p) => p?.ssh === b.ssh)) out.push({ method: 'POST', path: `/api/places/${enc(b.id)}/remove` });
  return out;
}

/** The entry for an id and its parameters, or null. */
export function findSetting(id: string): { entry: Setting; params: Params } | null {
  const want = String(id ?? '').trim().split('.');
  for (const entry of REGISTER) {
    // Split on dots outside a parameter (`<site...>` has dots of its own).
    const params = matchId(entry.id.match(/<[^>]+>|[^.]+/g) ?? [], want);
    if (params) return { entry, params };
  }
  return null;
}

function matchId(parts: string[], want: string[]): Params | null {
  const params: Params = {};
  for (let i = 0; i < parts.length; i++) {
    const m = /^<(\w+)(\.\.\.)?>$/.exec(parts[i]);
    if (m?.[2]) {
      // `<site...>`: the rest of the id, only as the last segment.
      const rest = want.slice(i).join('.');
      if (i !== parts.length - 1 || !rest) return null;
      params[m[1]] = rest;
      return params;
    }
    if (want[i] === undefined || want[i] === '') return null;
    if (m) params[m[1]] = want[i];
    else if (parts[i] !== want[i]) return null;
  }
  return want.length === parts.length ? params : null;
}

/** The concrete id of a parametric entry: `providers.<provider>.key` + {provider: 'openrouter'}. */
export const idWith = (pattern: string, params: Params) => pattern.replace(/<(\w+)(?:\.\.\.)?>/g, (_, k: string) => params[k] ?? `<${k}>`);
export const isPattern = (id: string) => /<\w+(?:\.\.\.)?>/.test(id);

/** The one rule for where a setting works: `false` when it does not exist here at all (`only`: a server's setting on a
 *  computer, a shared server's with one person; not listed, 404), an `Unavailable` when it exists but cannot be changed
 *  here (an admin's setting on a shared server for someone who is not one, or the entry's own `available`: listed with
 *  level never and the reason, refused for the person too), else `true`. */
export function availableHere(entry: Setting, env: Env, params: Params = {}): boolean | Unavailable {
  const only = entry.only ?? [];
  if (only.includes('server') && !env.server) return false;
  if (only.includes('computer') && env.server) return false;
  if (only.includes('mp') && !env.mp) return false;
  if (entry.scope === 'admin' && env.mp && !env.admin) return { why: 'Only an admin of this server changes this.', where: `An admin of this server, in Settings (${entry.label ?? entry.section})` };
  return entry.available?.(env, params) ?? true;
}
/** Does the entry exist here (a server, a computer, several people)? */
export const shownHere = (entry: Setting, env: Env) => availableHere(entry, env) !== false;
/** Why the entry cannot be changed here (with these parameters), or null when it can. */
export function unavailableHere(entry: Setting, env: Env, params: Params = {}): Unavailable | null {
  const a = availableHere(entry, env, params);
  return typeof a === 'object' ? a : null;
}

/** Entries an agent searches: by id, id prefix or words (title, description, section). Empty query: all. */
export function searchSettings(query: string | undefined, env: Env): Setting[] {
  const all = REGISTER.filter((e) => shownHere(e, env));
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return all;
  const exact = findSetting(q);
  if (exact && shownHere(exact.entry, env)) return [exact.entry];
  const prefix = all.filter((e) => e.id.toLowerCase().startsWith(q));
  if (prefix.length) return prefix;
  const words = q.split(/\s+/).filter(Boolean);
  return all.filter((e) => {
    const hay = `${e.id} ${e.title} ${e.description} ${e.section} ${e.label ?? ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Checks a value against the entry's type; null when it fits, else what is wrong. */
export function checkValue(entry: Setting, v: unknown): string | null {
  const t = entry.type;
  switch (t.kind) {
    case 'bool':
      return typeof v === 'boolean' ? null : 'value must be true or false';
    case 'enum':
      return t.values.includes(String(v)) && typeof v === 'string' ? null : `value must be one of ${t.values.join(', ')}`;
    case 'number':
      if (typeof v !== 'number' || !Number.isFinite(v)) return 'value must be a number';
      if (t.min !== undefined && v < t.min) return `value must be at least ${t.min}`;
      if (t.max !== undefined && v > t.max) return `value must be at most ${t.max}`;
      return null;
    case 'string':
      if (v === null && entry.id.startsWith('usage.plan.')) return null;
      if (typeof v !== 'string') return 'value must be a string';
      return t.max !== undefined && v.length > t.max ? `value must be at most ${t.max} characters` : null;
    case 'list':
      return Array.isArray(v) ? null : 'value must be a list';
    case 'object':
      if (entry.id === 'models.default' && v === 'auto') return null;
      if (v === null && entry.id.endsWith('.cap')) return null;
      return v && typeof v === 'object' && !Array.isArray(v) ? null : 'value must be an object';
    case 'action':
      return null;
  }
}

/** The level of this change: the entry's own, or what it says for this change. */
export const levelOf = (entry: Setting, from: unknown, to: unknown): Level => (typeof entry.level === 'function' ? entry.level(from, to) : entry.level);
/** The strictest level the entry can have (for the list: "free", "approve", or "free or approve"). */
export function levelWords(entry: Setting): string {
  if (typeof entry.level !== 'function') return entry.level;
  return 'free or approve (depends on the change)';
}

/** What an agent's set does: apply it, ask the person on a card, or refuse. The person's own set always applies. */
export function decide(byAgent: boolean, level: Level, scope: Scope): 'apply' | 'approve' | 'refuse' {
  if (scope === 'device') return 'refuse';
  if (!byAgent) return 'apply';
  return level === 'free' ? 'apply' : level === 'approve' ? 'approve' : 'refuse';
}

/** A value as the agent and the card show it; a secret only as set or not, never its text. */
export function shown(entry: Setting, v: unknown, side: 'from' | 'to' = 'from'): string {
  if (entry.secret) {
    if (side === 'to') return v === '' || v === null ? '(removed)' : 'a new value (not shown)';
    return v === true || (typeof v === 'string' && v) ? 'set' : v === undefined ? 'unknown' : 'not set';
  }
  if (v === undefined) return 'unknown';
  if (entry.type.kind === 'action') return v === true || v === undefined || v === null ? 'run it' : JSON.stringify(v);
  if (typeof v === 'string') return v === '' ? '(empty)' : v.length > 300 ? `${v.slice(0, 300)}…` : v;
  const s = JSON.stringify(v);
  return s.length > 300 ? `${s.slice(0, 300)}…` : s;
}

/** The value settings_get returns: a secret only as true/false (set or not). */
export function maskValue(entry: Setting, v: unknown): unknown {
  if (!entry.secret) return v;
  return v === undefined ? null : !!v;
}

/** The card's question and its old → new line. */
export function changeText(entry: Setting, id: string, from: unknown, to: unknown): { question: string; change: string } {
  const what = entry.title;
  const q = entry.type.kind === 'action' ? `Let the agent do this: ${what}${id !== entry.id ? ` (${id})` : ''}?` : `Change “${what}”${id !== entry.id ? ` (${id})` : ''}?`;
  const change = entry.type.kind === 'action' ? `${shown(entry, to, 'to')}` : `${shown(entry, from, 'from')} → ${shown(entry, to, 'to')}`;
  return { question: q, change };
}

/** One row of settings_get / GET /api/settings/all. */
export type SettingRow = { id: string; title: string; description: string; type: SettingType; scope: Scope; level: string; section: string; value?: unknown; why?: string; where?: string; secret?: boolean };
export function rowOf(entry: Setting, id: string, value: unknown, withValue: boolean, unavailable?: Unavailable | null): SettingRow {
  if (unavailable) return { ...rowOf(entry, id, value, withValue), level: 'never', why: unavailable.why, ...(unavailable.where ? { where: unavailable.where } : {}) };
  return {
    id,
    title: entry.title,
    description: entry.description,
    type: entry.type,
    scope: entry.scope,
    level: levelWords(entry),
    section: entry.section,
    ...(withValue && entry.scope !== 'device' && entry.type.kind !== 'action' ? { value: maskValue(entry, value) ?? null } : {}),
    ...(entry.why ? { why: entry.why } : {}),
    ...(entry.where ? { where: entry.where } : {}),
    ...(entry.secret ? { secret: true } : {}),
  };
}
