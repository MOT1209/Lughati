/** The gateway's reply shape and small helpers shared by handler.ts, admin.ts and health.ts. */
export interface Reply {
  status: number;
  body: unknown;
}

export const reply = (status: number, body: unknown): Reply => ({ status, body });
export const fail = (status: number, error: string, extra: Record<string, unknown> = {}): Reply => reply(status, { error, ...extra });
export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
