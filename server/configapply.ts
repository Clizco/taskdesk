// taskdesk.json at install (docs/outside-agents.md): the settings an outside agent wrote for a new server, applied as
// the person through the settings register (settingsapi.ts setSetting) at the service's first start and again whenever
// the file changes. The server's admin put the file there as root (install-server.sh copies /etc/taskdesk/taskdesk.json,
// root-only, to <data>/taskdesk.json for the service), so it is the person's decision: approve-level settings apply
// directly; never-level ones (the Mac guard, join codes, a password in the clear) stay refused and are logged.
//
// Idempotent: the file's hash and the person are kept in <data>/config-applied.json, with what applied, what was already
// so, and what was refused and why (never a value). The same file again does nothing; a changed file applies again.
// Secret settings never take a value from the file (it may come from cloud user data, which every process on some
// clouds can read): `secrets` names a key, read from TASKDESK_SECRET_<NAME> in the service's environment, the
// installer's <data>/taskdesk-secrets.env (removed after a full apply) or the key store (`taskdesk secret set <NAME>`).
// `agentKey` makes one agent key for the person once; the key goes into <data>/config-agent-key (0600) for the
// installer to print once to root's terminal and delete.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type Ctx, LOCAL_CTX } from './ctx.ts';
import { DATA_DIR } from './store.ts';
import { getPerson, isMultiplayer, listPeople } from './people.ts';
import { checkConfig, parseConfig, type TaskdeskConfig } from '../kit/lib/config.mjs';
import { getSecret } from '../kit/lib/secrets.mjs';
import { findSetting } from './settingsreg.ts';
import { currentValue, setSetting } from './settingsapi.ts';
import { listKeys, mintKey } from './agentkeys.ts';

export const configFile = () => process.env.TASKDESK_CONFIG_FILE?.trim() || path.join(DATA_DIR, 'taskdesk.json');
const resultFile = () => path.join(DATA_DIR, 'config-applied.json');
const secretsFile = () => path.join(DATA_DIR, 'taskdesk-secrets.env');
export const agentKeyFile = () => path.join(DATA_DIR, 'config-agent-key');

export type ConfigResult = {
  at: number;
  hash: string;
  person: string | null;
  /** The file as a whole was refused (not JSON, a wrong field): nothing applied. */
  errors: string[];
  applied: string[];
  unchanged: string[];
  refused: { id: string; why: string }[];
  /** Waits for something (the first person of a shared server): tried again every minute. */
  waiting?: string;
  agentKey?: { id: string; name: string; at: number };
};

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
function readResult(): ConfigResult | null {
  try {
    return JSON.parse(fs.readFileSync(resultFile(), 'utf8')) as ConfigResult;
  } catch {
    return null;
  }
}
function writeResult(r: ConfigResult) {
  fs.mkdirSync(path.dirname(resultFile()), { recursive: true });
  fs.writeFileSync(`${resultFile()}.tmp`, JSON.stringify(r, null, 2), { mode: 0o600 });
  fs.renameSync(`${resultFile()}.tmp`, resultFile());
}

/** KEY=VALUE lines of the installer's secrets file (no quotes needed; a value never goes to a log). */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const m = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

/** A named secret: the service's environment, the installer's file, then the key store. Null when nowhere. */
export function secretValue(name: string, file: Record<string, string>, env = process.env, store: (n: string) => string | null = safeGet): string | null {
  const full = name.startsWith('TASKDESK_SECRET_') ? name : `TASKDESK_SECRET_${name}`;
  return env[full]?.trim() || file[full]?.trim() || file[name]?.trim() || store(name) || null;
}
function safeGet(name: string): string | null {
  try {
    return getSecret(name);
  } catch {
    return null;
  }
}

/** Whose settings: the file's person, else (several people) the first admin, else (one person) the local person. */
export function configPerson(cfg: TaskdeskConfig): { person: string | null } | { waiting: string } | { error: string } {
  if (!isMultiplayer()) return { person: null };
  if (cfg.person) return getPerson(cfg.person) ? { person: cfg.person } : { waiting: `the person "${cfg.person}" is not on this server yet` };
  const admin = listPeople().find((p) => p.admin);
  return admin ? { person: admin.id } : { waiting: 'the first person of this server (it is added at the end of the install)' };
}
const ctxOf = (person: string | null): Ctx => (person ? { person, actor: { kind: 'person', person } } : LOCAL_CTX);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

let running: Promise<ConfigResult | null> | null = null;
/** Applies the config file when it is new or changed (or still waiting). Returns the result, or null without a file. */
export function applyConfig(opts: { force?: boolean } = {}): Promise<ConfigResult | null> {
  running ??= applyOnce(opts).finally(() => (running = null));
  return running;
}

async function applyOnce(opts: { force?: boolean }): Promise<ConfigResult | null> {
  let text: string;
  try {
    text = fs.readFileSync(configFile(), 'utf8');
  } catch {
    return null;
  }
  const last = readResult();
  const parsed = parseConfig(text);
  const base = { at: Date.now(), applied: [], unchanged: [], refused: [] } as Omit<ConfigResult, 'hash' | 'person' | 'errors'>;
  if (parsed.error) {
    const hash = sha(text);
    if (last?.hash === hash && !opts.force) return last;
    const r: ConfigResult = { ...base, hash, person: null, errors: [parsed.error] };
    console.error(`[config] ${configFile()}: ${parsed.error}`);
    writeResult(r);
    return r;
  }
  const cfg = parsed.config as TaskdeskConfig;
  const check = checkConfig(cfg);
  const who = configPerson(cfg);
  const person = 'person' in who ? who.person : null;
  const hash = sha(`${text}\n${person ?? ''}`);
  if (last && last.hash === hash && !last.waiting && !opts.force) return last;
  if (!check.ok) {
    const r: ConfigResult = { ...base, hash, person, errors: check.errors };
    console.error(`[config] ${configFile()} refused: ${check.errors.join('; ')}`);
    writeResult(r);
    return r;
  }
  if ('waiting' in who || 'error' in who) {
    const r: ConfigResult = { ...base, hash, person: null, errors: 'error' in who ? [who.error] : [], ...('waiting' in who ? { waiting: who.waiting } : {}) };
    writeResult(r);
    return r;
  }
  const ctx = ctxOf(person);
  const r: ConfigResult = { ...base, hash, person, errors: [] };
  // Settings, in the file's order (a feature on before its settings).
  for (const [id, value] of Object.entries(cfg.settings ?? {})) {
    const found = findSetting(id);
    if (found?.entry.secret) {
      r.refused.push({ id, why: 'a secret setting: name its key under "secrets" instead, the value never comes from this file' });
      continue;
    }
    try {
      const now = found && found.entry.type.kind !== 'action' ? await currentValue(ctx, id) : null;
      if (now?.known && same(now.value, value)) {
        r.unchanged.push(id);
        continue;
      }
      const out = await setSetting(ctx, id, value, undefined, { config: true });
      if (out.status < 300) r.applied.push(id);
      else r.refused.push({ id, why: whyOf(out.body) });
    } catch (e) {
      r.refused.push({ id, why: (e as Error).message });
    }
  }
  // Secret settings: the value from the server, never from the file.
  let file: Record<string, string> = {};
  try {
    file = parseEnvFile(fs.readFileSync(secretsFile(), 'utf8'));
  } catch {
    /* no installer file */
  }
  // Secrets not stored (not on the server, or refused here, e.g. a provider key on a server for one person, which lives in
  // /etc/taskdesk/env): the installer's copy stays (0600, the service's own) so nothing given to the install is lost.
  let secretsMissing = 0;
  for (const [id, name] of Object.entries(cfg.secrets ?? {})) {
    const found = findSetting(id);
    if (!found) {
      r.refused.push({ id, why: 'no such setting here' });
      continue;
    }
    if (!found.entry.secret) {
      r.refused.push({ id, why: 'not a secret setting: put its value under "settings"' });
      continue;
    }
    const value = secretValue(name, file);
    if (!value) {
      secretsMissing++;
      r.refused.push({ id, why: `the key ${name} is not on this server (TASKDESK_SECRET_${name} for the installer, or taskdesk secret set ${name})` });
      continue;
    }
    try {
      const out = await setSetting(ctx, id, value, undefined, { config: true });
      if (out.status < 300) r.applied.push(id);
      else {
        secretsMissing++;
        r.refused.push({ id, why: whyOf(out.body) });
      }
    } catch (e) {
      secretsMissing++;
      r.refused.push({ id, why: (e as Error).message });
    }
  }
  // Every secret in its real store now: the installer's copy goes.
  if (!secretsMissing && Object.keys(file).length) fs.rmSync(secretsFile(), { force: true });
  // One agent key for the person, once (also across changes of the file), while that key is not revoked.
  if (cfg.agentKey?.name) {
    const had = last?.agentKey && listKeys(person).some((k) => k.id === last.agentKey!.id) ? last.agentKey : undefined;
    if (had) r.agentKey = had;
    else {
      try {
        const { key, row } = mintKey(person, cfg.agentKey.name, 'config');
        fs.writeFileSync(agentKeyFile(), `${key}\n`, { mode: 0o600 });
        r.agentKey = { id: row.id, name: row.name, at: Date.now() };
      } catch (e) {
        r.refused.push({ id: 'agentKey', why: (e as Error).message });
      }
    }
  }
  writeResult(r);
  console.log(`[config] ${configFile()}: ${r.applied.length} applied, ${r.unchanged.length} already so, ${r.refused.length} refused${r.agentKey && r.agentKey.at >= r.at ? ', an agent key made' : ''}`);
  for (const x of r.refused) console.log(`[config] refused ${x.id}: ${x.why}`);
  return r;
}

const errorOf = (body: unknown) => (body && typeof body === 'object' && 'error' in body ? String((body as { error: unknown }).error) : 'failed');
/** A refusal with where the person does it instead (settingsapi.ts: `where` of a never or unavailable setting). */
const whyOf = (body: unknown) => {
  const where = body && typeof body === 'object' && 'where' in body ? String((body as { where: unknown }).where) : '';
  return where ? `${errorOf(body)} (${where})` : errorOf(body);
};

/** At start (after the routes are up) and then every minute: a new or changed file, or one that still waits. */
export function startConfigApply() {
  const tick = () => void applyConfig().catch((e) => console.error(`[config] ${(e as Error).message}`));
  setTimeout(tick, 2000).unref();
  let seen = '';
  setInterval(() => {
    let stamp = '';
    try {
      const st = fs.statSync(configFile());
      stamp = `${st.mtimeMs}:${st.size}`;
    } catch {
      return;
    }
    if (stamp !== seen || readResult()?.waiting) {
      seen = stamp;
      tick();
    }
  }, 60_000).unref();
}
