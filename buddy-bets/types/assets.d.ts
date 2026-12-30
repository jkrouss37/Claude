declare module "*.css";
declare module "*/sources.mjs" { export function source(name: string): string | null; }
declare module "*/hosting/api.js" {
  interface Statement { bind(...a: unknown[]): Statement; first(): Promise<any>; all(): Promise<{ results: any[] }>; run(): Promise<{ meta: { changes: number } }> }
  export interface Db { prepare(sql: string): Statement; batch(s: Statement[]): Promise<unknown> }
  export const LIMITS: Record<"users" | "signupsPerDay" | "signupsPerIp" | "triesPerIp" | "buddies" | "asksPerDay" | "sendsPerDay" | "open", number>;
  export const FEATURES: string[];
  export interface Env { flags: Set<string>; ingestSecret?: string; correctionDays?: number; contact?: string; vapid?: object | null; pushTestOrigin?: string; fetch: (url: string, init?: object) => Promise<Response> }
  export function api(req: Request, db: Db, name: string, env?: Env): Promise<Response>;
  export function tick(db: Db, env: Env, now?: number): Promise<{ left: number }>;
}
declare module "*/hosting/grade.js" { export function sign(secret: string, body: string): Promise<string>; }
declare module "*/hosting/push.js" {
  export function encrypt(message: string, p256dh: string, auth: string, fixed?: { pair: CryptoKeyPair; salt: Uint8Array }): Promise<Uint8Array>;
  export function vapid(endpoint: string, jwk: object, contact: string, now?: number): Promise<string>;
  export function publicKey(jwk: object): string; export function b64(u: ArrayBuffer | Uint8Array): string; export function un64(s: string): Uint8Array; export function quietFor(q: object | null, now: number): number;
}
declare module "*/hosting/sleeper.js" { export function resetSleeper(): void; }
declare module "*/sources.mjs" { export function source(name: string): string | null; }
declare module "*/local-db.mjs" { export function localDb(file?: string): import("*/hosting/api.js").Db; }
