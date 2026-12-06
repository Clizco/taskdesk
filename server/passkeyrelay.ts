// Server mode: passkeys in the server browser go to the person's Mac (passkey.ts has the why and the scripts).
// One internal connection per profile auto-attaches to every page and frame, adds the binding and PAGE_SCRIPT, and
// answers each request with what the Mac sent. The origin comes from the calling frame itself (its execution
// context), never from the page's message.
import type { CdpCaller, CdpMux } from './cdpmux.ts';
import { applyPersona } from './uapersona.ts';
import { BINDING, DONE, PAGE_SCRIPT, parseAnswer, parsePayload, relayLogLine, relayOrigin, relayTimeout, type RelayAnswer, type RelayRequest } from './passkey.ts';

export type RelayOpts = {
  profile: string;
  /** Sends the request to the Mac; resolves with the Mac's JSON answer or an error text. */
  relay: (req: RelayRequest, timeoutMs: number) => Promise<{ output?: string; error?: string }>;
  /** Whether a Mac that can do it is connected now. */
  ready: () => boolean;
  /** A short line for the live view. */
  say: (text: string) => void;
  onLog?: (line: string) => void;
  /** The Mac persona (uapersona.ts), set on the same pages and frames this relay prepares. */
  persona?: () => Record<string, unknown> | null;
};

const ATTACH_TYPES = ['page', 'iframe'];

export class PasskeyRelay {
  /** One request at a time per profile: the Mac shows one sheet. */
  private busy = false;
  private o: RelayOpts;
  constructor(o: RelayOpts) {
    this.o = o;
  }

  /** Watches one Chrome (called at every Chrome start). */
  async watch(mux: CdpMux) {
    const { client, cdp } = await mux.caller('internal');
    client.on('close', () => {});
    cdp.on('event', (method: string, params: any, sessionId?: string) => {
      if (method === 'Target.attachedToTarget') void this.prepare(cdp, params.sessionId, params.targetInfo?.type);
      // A binding does not survive a navigation without Runtime.enable (which bot checks can see): add it again.
      else if (method === 'Page.frameNavigated' && sessionId) void cdp.call('Runtime.addBinding', { name: BINDING }, sessionId).catch(() => {});
      else if (method === 'Runtime.bindingCalled' && params?.name === BINDING && sessionId) void this.onCall(cdp, sessionId, params.executionContextId, String(params.payload ?? ''));
    });
    await cdp.call('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: ATTACH_TYPES.map((type) => ({ type })) });
  }

  /** A new page or frame: the binding, the script (now and on every new document), its own frames too. */
  private async prepare(cdp: CdpCaller, sessionId: string, type: string | undefined) {
    if (!sessionId || !type || !ATTACH_TYPES.includes(type)) return;
    try {
      // Page events only (frameNavigated). Never Runtime.enable: pages can detect it, and bot checks do.
      await cdp.call('Page.enable', {}, sessionId);
      const persona = this.o.persona?.();
      if (persona) await applyPersona(cdp, sessionId, persona);
      await cdp.call('Runtime.addBinding', { name: BINDING }, sessionId);
      await cdp.call('Page.addScriptToEvaluateOnNewDocument', { source: PAGE_SCRIPT, runImmediately: true }, sessionId);
      await cdp.call('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: [{ type: 'iframe' }] }, sessionId).catch(() => {});
      // A document already loaded gets the script now (runImmediately covers it in newer Chrome; harmless twice).
      await cdp.call('Runtime.evaluate', { expression: PAGE_SCRIPT }, sessionId).catch(() => {});
    } catch {
      // a tab that closed meanwhile
    }
  }

  private async answer(cdp: CdpCaller, sessionId: string, contextId: number, id: number, a: RelayAnswer) {
    await cdp.call('Runtime.evaluate', { expression: `globalThis[${JSON.stringify(DONE)}]?.(${id}, ${JSON.stringify(a)})`, contextId }, sessionId).catch(() => {});
  }

  private async onCall(cdp: CdpCaller, sessionId: string, contextId: number, payload: string) {
    const m = parsePayload(payload);
    if (!m || 'cancel' in m) return; // a cancel: the Mac's sheet ends by itself (its timeout or the person)
    const fail = (message: string, name = 'NotAllowedError') => this.answer(cdp, sessionId, contextId, m.id, { error: { name, message } });
    // The calling frame's own origin (location cannot be changed by the page).
    const at = await cdp.call<{ result: { value?: string } }>('Runtime.evaluate', { expression: 'location.origin', returnByValue: true, contextId }, sessionId).catch(() => null);
    const origin = relayOrigin(at?.result.value);
    if (!origin) return fail('Passkeys work only on https sites.', 'SecurityError');
    if (!this.o.ready()) {
      this.o.say('This site asks for a passkey. Passkeys in the server browser are confirmed on a paired Mac (Touch ID), and none is connected now.');
      return fail('Passkeys in the server browser are confirmed on a paired Mac, and none is connected.');
    }
    if (this.busy) return fail('A passkey request is already open on the Mac.');
    this.busy = true;
    const host = new URL(origin).host;
    this.o.say(`Confirm the passkey for ${host} on your Mac (Touch ID).`);
    this.o.onLog?.(`passkey ${m.op} for ${host}: sent to the Mac`);
    let a: RelayAnswer;
    try {
      const r = await this.o.relay({ origin, op: m.op, publicKey: m.publicKey }, relayTimeout(m.publicKey));
      a = r.error ? { error: { name: 'NotAllowedError', message: r.error } } : parseAnswer(r.output ?? '');
      this.o.onLog?.(`passkey ${m.op} for ${host}: ${'credential' in a ? 'confirmed' : `${a.error.name} ${a.error.message}`} (${relayLogLine(m.publicKey, r.output)})`);
      if ('error' in a) this.o.say(`The passkey for ${host} was not confirmed: ${a.error.message}`);
    } finally {
      // Free before the page has its answer: a site that signs in right after making the passkey asks again at once,
      // and that call can arrive before the reply to our evaluate.
      this.busy = false;
    }
    await this.answer(cdp, sessionId, contextId, m.id, a);
  }
}
