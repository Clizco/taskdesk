// Logins (multiplayer): the person's connector logins and stored keys, from any device (server/logins.ts).
//   GET  /api/logins            the page: connectors, keys (names only), what is broken, `catalog` (Connect a service)
//   GET  /api/logins/summary    { broken } for a badge (the last state; read once if there is none)
//   POST /api/logins/login      { name, app? } → { url }: the provider's sign-in; app: it ends in the iPhone app (a Google
//                               account: Taskdesk's own page /oauth/google/<name>, googlesignin.ts)
//   POST /api/logins/check      { connector } | { service, name } → the check, and the page again
//   POST /api/logins/secret     { service, name, value } → stores it (value on the kit's stdin), checks it
// Single-user Taskdesk has no per-person kit: { available: false }.
import { actingPerson } from '../authz.ts';
import type http from 'node:http';
import type { Router } from './router.ts';
import { json, readBody, route } from './router.ts';
import type { Ctx } from '../ctx.ts';
import { getPerson, isMultiplayer, type Person } from '../people.ts';
import { KitError, checkConnector, checkSecretItem, loginStart, setSecretItem } from '../kit.ts';
import { gatewayRedirect } from '../oauthcallback.ts';
import { lastLogins, markAppLogin, refreshLogins } from '../logins.ts';
import { forgetPersonServers } from '../mcp.ts';
import { publicHost } from './connectors.ts';
import { googleTicket } from '../googlesignin.ts';
import { CATALOG, connectedAs } from '../../web/connectorCatalog.ts';

function me(ctx: Ctx): Person | null {
  if (!isMultiplayer()) return null;
  return actingPerson(ctx) ?? null;
}
const fail = (res: http.ServerResponse, e: unknown) => json(res, e instanceof KitError && e.code === null ? 400 : 502, { error: e instanceof Error ? e.message : String(e) });
/** The most used services of the catalog (web/connectorCatalog.ts), each with the connector that has it: the phone
 *  apps' "Connect a service" (the web shows the whole catalog). Connect starts a task with GET /api/connectors/prompt. */
export const catalogFor = (names: string[]) =>
  CATALOG.filter((e) => e.popular).map((e) => ({ id: e.id, title: e.title, about: e.about, connected: connectedAs(e, names) }));
const page = async (p: Person) => {
  const l = await refreshLogins(p, { notify: false });
  return { available: true, ...l, catalog: catalogFor(l.connectors.map((c) => c.name)) };
};

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[0] !== 'api' || parts[1] !== 'logins' || parts.length > 3) return false;
    if (!isMultiplayer()) return json(res, 200, { available: false, connectors: [], secrets: [], broken: [] });
    const p = me(ctx);
    if (!p) return json(res, 403, { error: 'Forbidden' });
    const what = parts[2];
    try {
      if (!what && method === 'GET') return json(res, 200, await page(p));
      if (what === 'summary' && method === 'GET') {
        const l = lastLogins(p.id) ?? (await refreshLogins(p, { notify: false }));
        return json(res, 200, { broken: l.broken.length, at: l.at });
      }
      // GET /api/logins/redirect?name=: where a sign-in of this connector comes back to (an OAuth app of the person's
      // own must name it). The same host the sign-in itself uses (publicHost), so both always match.
      if (what === 'redirect' && method === 'GET') {
        const host = publicHost(req);
        const redirect = host ? gatewayRedirect(host, p.id, url.searchParams.get('name') ?? '') : null;
        if (!redirect) return json(res, 400, { error: host ? 'No such connector name.' : 'This server has no public name for the sign-in to come back to (TASKDESK_PUBLIC_HOSTS).' });
        return json(res, 200, { redirect });
      }
      if (what === 'login' && method === 'POST') {
        const body = await readBody(req);
        const name = String(body.name ?? '');
        const host = publicHost(req);
        if (!host) return json(res, 400, { error: 'This server has no public name for the sign-in to come back to (TASKDESK_PUBLIC_HOSTS).' });
        // A Google account the kit keeps (googlesignin.ts): the server signs in itself in the person's browser; the
        // sign-in's own redirect (localhost) is out of reach for a phone.
        const row = (lastLogins(p.id) ?? (await refreshLogins(p, { notify: false }))).connectors.find((c) => c.name === name);
        if (row?.group === 'account' && row.canLogin && row.email) {
          const t = googleTicket(p.id, name, row.email);
          if (body.app === true) markAppLogin(p.id, name);
          return json(res, 200, { url: `https://${host}/oauth/google/${encodeURIComponent(name)}?t=${t}`, ...(body.app === true ? { callbackScheme: 'taskdesk' } : {}) });
        }
        const redirect = gatewayRedirect(host, p.id, name);
        if (!redirect) return json(res, 400, { error: 'No such connector.' });
        const r = await loginStart(p, name, redirect);
        if (body.app === true) markAppLogin(p.id, name);
        return json(res, 200, { ...r, ...(body.app === true ? { callbackScheme: 'taskdesk' } : {}) });
      }
      if (what === 'check' && method === 'POST') {
        const body = await readBody(req);
        if (typeof body.connector === 'string') {
          const r = await checkConnector(p, body.connector);
          return json(res, 200, { result: r, ...(await page(p)) });
        }
        const r = await checkSecretItem(p, String(body.service ?? ''), String(body.name ?? ''));
        return json(res, 200, { result: r, ...(await page(p)) });
      }
      if (what === 'secret' && method === 'POST') {
        const body = await readBody(req, 128 * 1024);
        const service = String(body.service ?? '');
        const name = String(body.name ?? '');
        await setSecretItem(p, service, name, typeof body.value === 'string' ? body.value : '');
        forgetPersonServers(p.id);
        // A check right away when one is known (no value in the answer either way).
        const r = await checkSecretItem(p, service, name).catch(() => null);
        return json(res, 200, { ok: true, ...(r ? { result: r } : {}), ...(await page(p)) });
      }
    } catch (e) {
      return fail(res, e);
    }
    return false;
  });
}
