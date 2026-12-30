// A tiny stand-in for Cloudflare D1 on Node's built-in SQLite, so the local server runs the real API code.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
export function localDb(file = ":memory:") {
  const db = new DatabaseSync(file);
  db.exec(readFileSync(new URL("../hosting/schema.sql", import.meta.url), "utf8"));
  for (const f of readdirSync(new URL("../hosting/migrations/", import.meta.url)).filter((x) => /^\d+_\w+\.sql$/.test(x) && !x.includes("_down")).sort()) db.exec(readFileSync(new URL(`../hosting/migrations/${f}`, import.meta.url), "utf8"));
  const prepare = (sql) => {
    let args = [];
    const st = {
      bind(...a) { args = a.map((x) => x ?? null); return st; },
      first: async () => db.prepare(sql).get(...args) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...args) }),
      run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    };
    return st;
  };
  return {
    prepare,
    async batch(list) { db.exec("BEGIN"); try { const r = []; for (const s of list) r.push(await s.run()); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } },
  };
}
