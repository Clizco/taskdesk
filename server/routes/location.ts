// Location sharing (location.ts, docs/location.md). Each person's own; the phone listener allows all three
// (mobile.ts), since the phone app is where the person turns it on and what sends the position.
//   GET  /api/location            the state: mode, precision, since, and for the person the latest position
//                                 (an agent gets the state only: it reads the position with the `location` tool)
//   POST /api/location/settings   {mode?, precision?, why?}: the person sets it; an agent may only share less
//                                 (off, or city level) at once, more puts a card up in its task (202, `asked`)
//   POST /api/location            {lat, lon, accuracy, at?, place?, city?}: the phone's latest position; the person
//                                 only, never an agent; 409 while sharing is off
import type { Router } from './router.ts';
import { json, readBody, route } from './router.ts';
import type { Ctx } from '../ctx.ts';
import { actingPerson } from '../authz.ts';
import { isMultiplayer } from '../people.ts';
import { getTask } from '../store.ts';
import { ownerName } from '../tools.ts';
import { agentChange, getLocation, reportFix, setSharing } from '../location.ts';
import { SHARE_MODES, PRECISIONS } from '../../web/location.ts';

const isAgent = (ctx: Ctx) => ctx.actor.kind === 'agent' || !!ctx.via;

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[1] !== 'location') return false;
    if (isMultiplayer() && !actingPerson(ctx)) return json(res, 403, { error: 'Only the person (or their own agents) reads or changes this.' });
    const person = ctx.person ?? null;
    if (parts.length === 2 && method === 'GET') {
      const s = getLocation(person);
      if (isAgent(ctx)) return json(res, 200, { mode: s.mode, precision: s.precision, since: s.since, hasFix: !!s.fix, read: 'Use the `location` tool for the position.' });
      return json(res, 200, s);
    }
    if (parts.length === 2 && method === 'POST') {
      if (isAgent(ctx)) return json(res, 403, { error: 'Only the person\'s phone sends their location.' });
      const r = reportFix(person, await readBody(req));
      return json(res, r.status, r.body);
    }
    if (parts.length === 3 && parts[2] === 'settings' && method === 'POST') {
      const body = await readBody(req);
      if (body.mode !== undefined && !SHARE_MODES.includes(body.mode as never)) return json(res, 400, { error: 'mode must be off, open or background' });
      if (body.precision !== undefined && !PRECISIONS.includes(body.precision as never)) return json(res, 400, { error: 'precision must be exact or city' });
      if (isAgent(ctx)) {
        const taskId = ctx.actor.kind === 'agent' ? ctx.actor.taskId : ctx.via!;
        const task = getTask(taskId);
        if (!task) return json(res, 400, { error: 'No task to ask in.' });
        const r = agentChange(person, taskId, ownerName(task), body);
        if (r.refused) return json(res, 403, { error: r.text });
        return json(res, r.applied ? 200 : 202, { ...(r.applied ? { ok: true } : { asked: true }), message: r.text, mode: r.state.mode, precision: r.state.precision });
      }
      const s = setSharing(person, body);
      return json(res, 200, s);
    }
    return json(res, 404, { error: 'Not found' });
  });
}
