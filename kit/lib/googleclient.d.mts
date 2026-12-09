export type GoogleClient = { live?: boolean; phone?: string; desktop?: { id?: string; secret?: string } };
export function googleClient(env?: Record<string, string | undefined>): GoogleClient | null;
export const GOOGLE_KEYS: string[];
export function builtinSecret(name: string, stored: (name: string) => string | null, env?: Record<string, string | undefined>): string | null;
