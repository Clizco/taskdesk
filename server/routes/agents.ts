// Outside agents (docs/outside-agents.md): agent keys and what a key's agent calls besides the app's own API.
//   GET  /api/agent-keys                 the person's keys (names and dates, never a key)
//   POST /api/agent-keys {name}          make one; the answer holds the key, the only time it is shown. The person only:
//                                        an agent asking is refused (level never), whatever it holds.
//   POST /api/agent-keys/<id>/revoke     revoke one (the person, or an agent: taking reach away is free)
//   GET  /api/agent/whoami               who the caller acts as (an outside agent sees its key and task)
//   GET  /api/agent/tools                the tools of `taskdesk mcp` (name, description, input schema), from tools.ts
//   POST /api/agent/mcp                  those tools as an MCP server (JSON-RPC, one message or a batch)
//   GET  /api/agent/messages?since=ms    what reached the caller's task since then: the person's messages, the answers
//                                        to its settings cards, its open cards
import type { Ctx } from '../ctx.ts';
import { type Router, json, readBody } from './router.ts';
import { byAgent } from '../settingsapi.ts';
import { keyOfCtx, listKeys, mintKey, revokeKey } from '../agentkeys.ts';
import { getEvents, getTask } from '../store.ts';

/** The taskdesk tools an outside agent's key gets: the same definitions a Taskdesk session has (tools.ts). */
export const AGENT_TOOLS = ['settings_get', 'settings_set', 'api_list', 'api'] as const;

const who = (ctx: Ctx) => ctx.person ?? null;

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const parts = url.pathname.split('/').filter(Boolean);
    const method = req.method ?? 'GET';
    if (parts[1] === 'agent-keys') {
      if (parts.length === 2 && method === 'GET') return json(res, 200, { keys: listKeys(who(ctx)) });
      if (parts.length === 2 && method === 'POST') {
        if (byAgent(ctx)) {
          return json(res, 403, {
            refused: true,
            level: 'never',
            error: 'Only the person makes agent keys: a key lets an outside agent act for them, so an agent never makes one, not even with an approval.',
            where: 'Settings › Agent access',
          });
        }
        const body = await readBody(req);
        try {
          const { key, row } = mintKey(who(ctx), body.name);
          return json(res, 200, { key, ...row, note: 'Copy it now: Taskdesk shows it only this once.' });
        } catch (e) {
          return json(res, 400, { error: (e as Error).message });
        }
      }
      if (parts.length === 4 && parts[3] === 'revoke' && method === 'POST') {
        return revokeKey(who(ctx), parts[2]) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'No such key.' });
      }
      return false;
    }
    if (parts[1] !== 'agent') return false;
    const task = ctx.via ? getTask(ctx.via) : undefined;
    if (parts[2] === 'whoami' && method === 'GET') {
      const key = keyOfCtx(ctx);
      return json(res, 200, {
        agent: byAgent(ctx),
        person: ctx.person,
        task: task ? { id: task.id, title: task.title } : null,
        key: key ? { id: key.id, name: key.name } : null,
      });
    }
    const needTask = () => json(res, 403, { error: 'Only an agent calls this: an outside agent with its key (Authorization: Bearer tdak_…), or a task\'s agent.' });
    if (parts[2] === 'tools' && method === 'GET') {
      if (!task) return needTask();
      const { handleMcp } = await import('../runner.ts');
      const r = (await handleMcp(task.id, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, AGENT_TOOLS)) as { result?: { tools: unknown[] } };
      return json(res, 200, { tools: r.result?.tools ?? [] });
    }
    if (parts[2] === 'mcp' && method === 'POST') {
      if (!task) return needTask();
      const { handleMcp } = await import('../runner.ts');
      const body = (await readBody(req)) as unknown;
      const batch = Array.isArray(body) ? body : [body];
      const out = (await Promise.all(batch.map((m) => handleMcp(task.id, m as Parameters<typeof handleMcp>[1], AGENT_TOOLS)))).filter((x) => x !== null);
      if (!out.length) {
        res.writeHead(202).end();
        return true;
      }
      return json(res, 200, Array.isArray(body) ? out : out[0]);
    }
    if (parts[2] === 'messages' && method === 'GET') {
      if (!task) return needTask();
      const since = Number(url.searchParams.get('since') ?? 0) || 0;
      const evs = getEvents(task.id);
      const messages = evs
        .filter((e) => e.at > since && e.kind === 'user' && e.by !== 'agent')
        .map((e) => ({ id: e.id, at: e.at, from: e.kind === 'user' && e.by === 'person' ? 'person' : 'taskdesk', text: e.kind === 'user' ? e.text : '' }));
      const open = evs
        .filter((e) => e.kind === 'ask' && !e.answered && !e.closed)
        .map((e) => ({ id: e.id, at: e.at, question: e.kind === 'ask' ? e.question : '' }));
      return json(res, 200, { messages, open, now: Date.now() });
    }
    return false;
  });
}
