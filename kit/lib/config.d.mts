export const CONFIG_MAX_BYTES: number;
export const KEY_NAME: RegExp;
export type TaskdeskConfig = { settings?: Record<string, unknown>; secrets?: Record<string, string>; person?: string; agentKey?: { name: string } };
export function looksSecret(v: unknown): boolean;
export function parseConfig(text: unknown): { config?: unknown; error?: string };
export function checkConfig(config: unknown): { ok: boolean; errors: string[]; warnings: string[] };
export function secretNames(config: unknown): string[];
