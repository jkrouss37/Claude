// Local server: serves dist/ and passes season stats through /data, as the live site does.
import { createReadStream, watch } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "./build.mjs";
import { api } from "../hosting/api.js";
import { localDb } from "./local-db.mjs";
import { source } from "./sources.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1]; };
const dist = path.resolve(arg("dir", path.join(root, "dist")));
const port = Number(arg("port", process.env.PORT ?? 5173));
const host = arg("host", "127.0.0.1");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff": "font/woff", ".webmanifest": "application/manifest+json", ".json": "application/json", ".csv": "text/csv", ".txt": "text/plain; charset=utf-8", ".wasm": "application/wasm", ".map": "application/json", ".gz": "application/gzip" };

// Point this at a folder of saved files to work without the internet.
const saved = process.env.BUDDY_DATA_DIR;
const held = new Map();
// Buddy linking works between browsers on this computer. It is forgotten when the server stops, unless BUDDY_DB names a file.
const db = localDb(process.env.BUDDY_DB);
async function call(req, res, name) {
  let body = "";
  for await (const d of req) { body += d; if (body.length > 40_000) break; }
  const r = await api(new Request("http://local/", { method: req.method, headers: req.headers, ...(req.method === "POST" ? { body } : {}) }), db, name);
  res.writeHead(r.status, Object.fromEntries(r.headers)).end(await r.text());
}
if (process.argv.includes("--watch")) {
  await build({ dev: true });
  let t;
  for (const d of ["src", "public"]) watch(path.join(root, d), { recursive: true }, () => { clearTimeout(t); t = setTimeout(() => build({ dev: true }).then(() => console.log("Rebuilt. Refresh the page.")).catch((e) => console.error(e.message)), 120); });
}

async function data(name, res) {
  const url = source(name);
  if (!url) { res.writeHead(404).end(); return; }
  let body = held.get(name);
  if (!body) {
    if (saved) body = await readFile(path.join(saved, name)).catch(() => null);
    else { const r = await fetch(url).catch(() => null); body = r?.ok ? Buffer.from(await r.arrayBuffer()) : null; }
    if (!body) { res.writeHead(saved ? 404 : 502).end(); return; }
    held.set(name, body);
    setTimeout(() => held.delete(name), 3600e3).unref();
  }
  res.writeHead(200, { "content-type": "application/gzip", "cache-control": "no-store" }).end(body);
}

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    if (url.pathname.startsWith("/api/")) return void (await call(req, res, url.pathname.slice(5)));
    if (req.method === "GET" && url.pathname.startsWith("/data/")) return void (await data(url.pathname.slice(6), res));
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405).end(); return; }
    let file = path.join(dist, path.normalize(decodeURIComponent(url.pathname)));
    if (file !== dist && !file.startsWith(dist + path.sep)) { res.writeHead(403).end(); return; }
    if ((await stat(file).catch(() => null))?.isDirectory()) file = path.join(file, "index.html");
    if (!(await stat(file).catch(() => null))) { res.writeHead(404, { "content-type": "text/plain" }).end("Not found"); return; }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-cache", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
      "content-security-policy": "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" });
    if (req.method === "HEAD") { res.end(); return; }
    createReadStream(file).pipe(res);
  } catch { res.writeHead(400).end(); }
}).listen(port, host, () => {
  console.log(`Buddy Bets is at http://${host === "0.0.0.0" ? "localhost" : host}:${port}`);
});
