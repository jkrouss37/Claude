// Builds dist/ (installable site) and dist/buddy-bets.html (everything in one file).
import { createHash } from "node:crypto";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const shared = (dev) => ({
  entryPoints: { app: path.join(root, "src/main.tsx") }, bundle: true, format: "esm", target: ["es2022", "safari16"], jsx: "automatic",
  minify: !dev, legalComments: "none", define: { "process.env.NODE_ENV": dev ? '"development"' : '"production"' }, logLevel: "warning",
});
const SCRIPT = '<script type="module" src="/src/main.tsx"></script>';

async function page() {
  const html = await readFile(path.join(root, "index.html"), "utf8");
  if (!html.includes(SCRIPT)) throw new Error("index.html no longer has the expected script tag");
  return html;
}

/** The Worker, in one file, with the scoring code it shares with the app. Written beside dist, never into the public site. */
export async function buildServer() {
  await esbuild.build({ entryPoints: [path.join(root, "hosting/worker.js")], outfile: path.join(root, "dist-server/worker.js"), bundle: true, format: "esm", target: "es2022", platform: "neutral", legalComments: "none", logLevel: "warning" });
}
export async function build({ dev = false } = {}) {
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  await cp(path.join(root, "public"), dist, { recursive: true });
  await cp(path.join(root, "examples"), path.join(dist, "examples"), { recursive: true });
  const r = await esbuild.build({ ...shared(dev), outdir: dist, entryNames: dev ? "[name]" : "[name]-[hash]", assetNames: "fonts/[name]-[hash]", loader: { ".woff": "file" }, sourcemap: dev, metafile: true });
  const files = Object.keys(r.metafile.outputs).map((f) => path.relative(dist, path.resolve(f)).split(path.sep).join("/")).filter((f) => !f.endsWith(".map"));
  const js = files.find((f) => f.endsWith(".js"));
  const css = files.find((f) => f.endsWith(".css"));
  const html = (await page()).replace(SCRIPT, () => `<script type="module" src="./${js}"></script>`).replace("</head>", () => `<link rel="stylesheet" href="./${css}">\n</head>`);
  await writeFile(path.join(dist, "index.html"), html);

  const shell = ["./", ...files.map((f) => `./${f}`), "./manifest.webmanifest", "./icon.svg", "./icon-192.png"];
  const version = createHash("sha256").update(html).update(JSON.stringify(shell)).digest("hex").slice(0, 12);
  const sw = await readFile(path.join(root, "scripts/sw.template.js"), "utf8");
  await writeFile(path.join(dist, "sw.js"), sw.replace("__VERSION__", version).replace('["__SHELL__"]', JSON.stringify(shell)));

  const one = await esbuild.build({ ...shared(dev), outdir: dist, loader: { ".woff": "dataurl" }, write: false });
  const text = (ext) => one.outputFiles.find((f) => f.path.endsWith(ext)).text;
  const icon = Buffer.from(await readFile(path.join(root, "public/icon.svg"))).toString("base64");
  const single = (await page())
    .replace(/<link rel="manifest"[^>]*>\n/, "").replace(/<link rel="apple-touch-icon"[^>]*>\n/, "").replace("./icon.svg", `data:image/svg+xml;base64,${icon}`)
    .replace("</head>", () => `<style>${text(".css")}</style>\n</head>`)
    .replace(SCRIPT, () => `<script type="module">${text(".js").replace(/<\/script/gi, "<\\/script")}</script>`);
  await writeFile(path.join(dist, "buddy-bets.html"), single);
  return { js, css, files: await readdir(dist), kb: Math.round(Buffer.byteLength(single) / 1024) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--server")) { await buildServer(); console.log("Built dist-server/worker.js"); process.exit(0); }
  const r = await build();
  console.log(`Built dist/ (${r.js}, ${r.css}) and dist/buddy-bets.html (${r.kb} KB)`);
}
