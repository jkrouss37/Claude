declare module "*.css";
declare module "*/sources.mjs" { export function source(name: string): string | null; }
declare module "*/hosting/api.js" {
  interface Statement { bind(...a: unknown[]): Statement; first(): Promise<unknown>; all(): Promise<{ results: unknown[] }>; run(): Promise<{ meta: { changes: number } }> }
  export interface Db { prepare(sql: string): Statement; batch(s: Statement[]): Promise<unknown> }
  export const LIMITS: Record<"users" | "signupsPerDay" | "signupsPerIp" | "triesPerIp" | "buddies" | "asksPerDay" | "sendsPerDay" | "open", number>;
  export function api(req: Request, db: Db, name: string): Promise<Response>;
}
declare module "*/local-db.mjs" { export function localDb(file?: string): import("*/hosting/api.js").Db; }
