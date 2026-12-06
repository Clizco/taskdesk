// Which device a text is about. Two different things:
// - the viewer's own device (`clientOs`): where this page runs, so a setup step can say what works here;
// - the person's paired computer (`computerName`): Mac, Windows PC or Linux computer, from what it said when it
//   connected (macchannel.ts keeps `platform` per paired computer; missing = Mac, all older ones are Macs).
// Pure apart from `clientOs()`, which reads navigator; the server imports the words from here too. Tested in device.test.ts.

export type ClientOs = 'mac' | 'windows' | 'linux' | 'ios' | 'android' | 'other';
export type ComputerPlatform = 'mac' | 'windows' | 'linux';

/** The OS of a user agent (`platform`: navigator.platform, which tells an iPad that says "Macintosh" by its touch). */
export function osOf(ua: string, touch = false): ClientOs {
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Windows/i.test(ua)) return 'windows';
  if (/Mac OS X|Macintosh/i.test(ua)) return touch ? 'ios' : 'mac';
  if (/Linux|X11|CrOS/i.test(ua)) return 'linux';
  return 'other';
}

/** The OS of the device this page runs on. */
export function clientOs(): ClientOs {
  if (typeof navigator === 'undefined') return 'other';
  return osOf(navigator.userAgent, (navigator.maxTouchPoints ?? 0) > 1);
}

/** A computer platform from what a computer or a request says ("darwin", "win32", "macOS", …); undefined when unknown. */
export function normPlatform(x: unknown): ComputerPlatform | undefined {
  if (typeof x !== 'string') return undefined;
  const v = x.trim().toLowerCase();
  if (['mac', 'darwin', 'macos', 'osx'].includes(v)) return 'mac';
  if (['windows', 'win32', 'win'].includes(v)) return 'windows';
  if (v === 'linux') return 'linux';
  return undefined;
}

/** The paired computer by its platform: "Mac", "PC", "Linux computer"; "computer" when unknown. */
export function computerName(p?: ComputerPlatform | null): string {
  return p === 'mac' ? 'Mac' : p === 'windows' ? 'PC' : p === 'linux' ? 'Linux computer' : 'computer';
}
