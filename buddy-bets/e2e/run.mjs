// Drives the built app in Chrome: every main flow, three screen sizes, accessibility basics, offline.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { access, cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { chromium } from "playwright";
import { roadmap } from "./roadmap.mjs";

const root = path.resolve(import.meta.dirname, "..");
const shots = path.join(root, "docs/screenshots");
const tmp = await mkdtemp(path.join(os.tmpdir(), "buddy-bets-"));
await mkdir(shots, { recursive: true });
const PORT = 5287;
const URL_ = `http://127.0.0.1:${PORT}/`;
// Real 2026 stats through week 16. Week 17 is moved a few days ahead, so it's always still to come.
const nfl = path.join(tmp, "nfl");
await mkdir(nfl);
for (const f of ["games", "injuries-2026", "rosters-2026", "stats-2026"]) {
  let b = await readFile(path.join(root, `tests/fixtures/nfl/${f}.csv.gz`));
  if (f === "games") { const day = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10); b = gzipSync(gunzipSync(b).toString().split("\n").map((l) => { const c = l.split(","); if (c[2] === "17") c[4] = day; return c.join(","); }).join("\n")); }
  await writeFile(path.join(nfl, `${f}.csv.gz`), b);
}
// Stands in for a browser maker's push service.
const pushed = [];
const pushBox = http.createServer(async (q, r) => { const parts = []; for await (const d of q) parts.push(d); pushed.push({ path: q.url, headers: q.headers, body: Buffer.concat(parts) }); r.writeHead(q.url.includes("gone") ? 410 : 201).end(); });
await new Promise((ok) => pushBox.listen(5299, "127.0.0.1", ok));
await cp(path.join(root, "tests/fixtures/sleeper"), path.join(tmp, "sleeper"), { recursive: true });
const SITE_ENV = { INGEST_SECRET: "e2e-secret", BUDDY_PUSH_ORIGIN: "http://127.0.0.1:5299", BUDDY_SLEEPER_DIR: path.join(tmp, "sleeper"), BUDDY_TICK_MS: "700", BUDDY_MANY_SIGNUPS: "1", BUDDY_TEST: "1" };
const server = spawn(process.execPath, [path.join(root, "scripts/serve.mjs"), "--port", String(PORT)], { cwd: root, env: { ...process.env, ...SITE_ENV, BUDDY_DATA_DIR: nfl } });
server.stderr.on("data", (d) => { if (!/ExperimentalWarning|trace-warnings/.test(String(d))) console.error(String(d)); });
await new Promise((ok) => server.stdout.once("data", ok));
const browser = await chromium.launch({ channel: "chromium" });
const problems = [];
const results = [];
const only = process.argv[2];

async function fresh(o = {}) {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce", ...o });
  await c.grantPermissions(["clipboard-read", "clipboard-write"], { origin: URL_ }).catch(() => {});
  const p = await c.newPage();
  p.on("console", (m) => { if ((m.type() === "error" || m.type() === "warning") && !m.location().url.includes("/api/") && !/data\/\w+-2027\.|favicon\.ico/.test(m.location().url)) problems.push(`${m.text()} ${m.location().url}`); });
  p.on("pageerror", (e) => problems.push(e.message));
  p.setDefaultTimeout(8000);
  await p.goto(URL_);
  return p;
}
async function check(name, f) {
  if (only && !name.includes(only)) return;
  try { await f(); results.push([true, name]); console.log(`pass  ${name}`); } catch (e) { results.push([false, name]); if (process.env.DEBUG) for (const [i, c] of browser.contexts().entries()) for (const q of c.pages()) { await q.screenshot({ path: `/tmp/fail-${i}.png` }).catch(() => {}); console.log(i, q.url(), (await q.evaluate(() => document.body.innerText).catch(() => '')).slice(0, 900)); } console.log(`FAIL  ${name}\n      ${String(e.message).split("\n").slice(0, 14).join("\n      ")}`); }
}
const btn = (p, name, exact = false) => p.getByRole("button", { name, exact });
const tab = (p, name) => p.getByRole("navigation").getByRole("link", { name }).click();
const quiet = (p) => p.waitForFunction(() => !document.querySelector(".toast span"));
const snap = async (p, name, full = false) => { await quiet(p); await p.evaluate(() => { if (!document.querySelector("dialog[open]")) document.activeElement?.blur(); }); await p.screenshot({ path: path.join(shots, name), fullPage: full }); };
const priced = (p) => p.waitForFunction(() => document.querySelectorAll(".matchup").length > 0 && document.querySelector(".board .odds"));
const demo = async (p) => { await btn(p, "Try demo").click(); await priced(p); };
const odds = async (p) => (await p.locator(".odds").allInnerTexts()).map((x) => x.trim());
const review = (p) => btn(p, /Review challenge/).click();
const share = async (p) => { await review(p); await btn(p, "Create and share").click(); };
const openRow = async (p, name = /Change the line: Kez Arrowood against Nico Farraday, Receiving yards/) => { await btn(p, name).click(); };
const setLine = async (p, v) => { await p.fill("#line", v); };
const openKez = async (p) => { await openRow(p); await btn(p, "Change players in the builder").click(); await p.locator(".sidebox.a li").first().waitFor(); await p.locator(".odds").first().waitFor(); };

await check("paste two rosters, add projections, price a matchup from nothing", async () => {
  const p = await fresh();
  await btn(p, "Add your roster").first().click();
  await btn(p, "Paste").click();
  await p.getByLabel("Roster text").fill("QB Testy McPass BUF\nWR Handsy Catcher MIA\nBench\nRB Benny Rusher KC");
  await btn(p, "Check players").click();
  await p.getByLabel("Roster name").fill("Alpha");
  await p.getByLabel("Owner").fill("Jordan");
  await btn(p, "Save roster").click();
  await btn(p, "Add a friend's roster").click();
  await btn(p, "Type", true).click();
  await btn(p, "Start a blank roster").click();
  await p.getByLabel("Player 4 name").fill("Other Receiver");
  await p.getByLabel("Owner").fill("Sam");
  await btn(p, "Save roster").click();
  await p.getByText("Every player needs a name and a position").waitFor();
  for (const i of [6, 5, 3, 2, 1]) await btn(p, `Remove player ${i}`).click();
  await btn(p, "Save roster").click();
  await tab(p, "Matchups");
  await p.getByText("No odds without projections").waitFor();
  assert.equal(await p.locator(".odds").count(), 0);
  await tab(p, "Builder");
  await p.locator(".sidebox.a").getByRole("button", { name: "Add a player" }).click();
  await btn(p, /Handsy Catcher/).click(); await btn(p, "Done").click();
  await p.locator(".sidebox.b").getByRole("button", { name: "Add a player" }).click();
  await btn(p, /Other Receiver/).click(); await btn(p, "Done").click();
  assert.equal(await p.locator(".odds").count(), 0);
  for (const [mean, sd] of [["70", "30"], ["55", ""]]) {
    await btn(p, /^Add numbers for/).first().click();
    await p.getByLabel("Receiving yards projection").fill(mean);
    if (sd) await p.getByLabel("Receiving yards spread").fill(sd); else await btn(p, /Fill missing spreads/).click();
    await btn(p, "Save", true).click();
  }
  assert.equal((await odds(p)).length, 2);
  await p.getByText("Projection only").first().waitFor();
});

await check("CSV import, bad CSV and roster file round trip", async () => {
  const p = await fresh();
  await btn(p, "Add your roster").first().click();
  await btn(p, "CSV").click();
  await writeFile(path.join(tmp, "bad.csv"), "foo,bar\n1,2\n");
  await p.getByLabel("Choose a CSV").setInputFiles(path.join(tmp, "bad.csv"));
  await p.getByText("No player name column").waitFor();
  await p.getByLabel("Choose a CSV").setInputFiles(path.join(root, "examples/red-zone.csv"));
  await p.locator(".edit-rows li").first().waitFor();
  assert.equal(await p.locator(".edit-rows li").count(), 8);
  await btn(p, "Save roster").click();
  await p.getByText("8 of 8 for week 17").first().waitFor();
  await p.getByLabel("Import roster file").setInputFiles(path.join(root, "examples/red-zone.json"));
  await p.getByText("Red Zone imported").waitFor();
  await writeFile(path.join(tmp, "bad.json"), '{"kind":"nope"}');
  await p.getByLabel("Import roster file").setInputFiles(path.join(tmp, "bad.json"));
  await p.getByText(/Not imported/).waitFor();
});

const audit = () => {
  const out = [];
  const lum = (c) => { const v = c.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const rgb = (s) => (s.match(/[\d.]+/g) ?? []).map(Number);
  const scope = document.querySelector("dialog[open]") ?? document;
  const bar = document.querySelector("header.top").getBoundingClientRect(); const body = document.querySelector("main").getBoundingClientRect();
  if (bar.width < innerWidth - 1 || body.top < bar.bottom - 1 || body.width < Math.min(innerWidth, 1192) - 1) out.push(`layout broke: header ${Math.round(bar.width)}, main ${Math.round(body.width)} at ${Math.round(body.top)}`);
  for (const l of document.querySelectorAll("nav, .row, .controls, .title-row")) { const k = [...l.children].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect()); k.forEach((r, i) => { const q = k[i + 1]; if (q && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 4 && q.left < r.right - 2 && q.right > r.left + 2) out.push(`overlap in ${l.className || l.tagName}`); }); }
  if (document.documentElement.scrollWidth > innerWidth) out.push(`page is ${document.documentElement.scrollWidth}px wide in ${innerWidth}: ${[...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.tabs, .seg, .shots, .scroll')).slice(0, 3).map((e) => e.outerHTML.slice(0, 90)).join(' | ')}`);
  for (const e of scope.querySelectorAll("button, a[href], input, select, textarea, summary")) {
    const r = e.getBoundingClientRect(); if (!r.width || e.closest(".skip")) continue;
    const name = e.getAttribute("aria-label") || e.labels?.[0]?.textContent || e.textContent; if (!name?.trim()) out.push(`no name: ${e.outerHTML.slice(0, 80)}`);
    const box = e.type === "checkbox" || e.type === "radio" ? e.closest("label").getBoundingClientRect() : r; if (box.height < 43.5) out.push(`small target ${Math.round(box.width)}x${Math.round(box.height)}: ${name?.trim().slice(0, 40)}`);
  }
  for (const e of scope.querySelectorAll("main *, nav *, dialog *, aside *")) {
    if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || !e.getClientRects().length || e.closest(".sr, svg, option, :disabled, .hero, .mini-hero, .nameplate")) continue;
    let bg = null; const over = []; for (let n = e; n; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.length === 3 || c[3] === 1) { bg = c; break; } if (c[3] > 0) over.unshift(c); } bg ??= [246, 244, 235]; for (const c of over) bg = bg.slice(0, 3).map((v, i) => v * (1 - c[3]) + c[i] * c[3]);
    const a = lum(rgb(getComputedStyle(e).color)); const b = lum(bg ?? [246, 244, 235]); const k = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); if (k < 4.5) out.push(`contrast ${k.toFixed(2)}: ${e.textContent.trim().slice(0, 30)}`);
    if (parseFloat(getComputedStyle(e).fontSize) < 12) out.push(`tiny text: ${e.textContent.trim().slice(0, 30)}`);
  }
  return [...new Set(out)];
};
const shot = (n) => path.join(root, "tests/fixtures/shots", n);
await check("rosters list players by projected fantasy points", async () => {
  const p = await fresh(); await demo(p); await p.goto(`${URL_}#rosters`); await btn(p, "Edit Red Zone").click(); await p.locator(".fpts").first().waitFor();
  const lists = () => p.evaluate(() => [...document.querySelectorAll(".slots")].map((u) => [...u.querySelectorAll(".fpts")].map((x) => parseFloat(x.textContent))));
  for (const l of await lists()) { assert.ok(l.length); assert.deepEqual(l, [...l].sort((a, b) => b - a)); }
  assert.deepEqual(await p.evaluate(audit), []); await snap(p, "phone-roster.png");
  for (const width of [320, 1280]) { await p.setViewportSize({ width, height: 860 }); assert.deepEqual(await p.evaluate(audit), []); } await snap(p, "desktop-roster.png");
  const last = await p.locator(".slots").first().locator("li b").last().innerText(); await btn(p, `Projections for ${last}`).click(); await p.getByLabel("Receiving yards projection").fill("900"); await btn(p, /^Save/).click(); await p.waitForFunction((n) => document.querySelector(".slots li b").textContent === n, last);
});

await check("one matchup screenshot fills both real rosters and suggests bets", async () => {
  const p = await fresh();
  const asked = []; p.on("request", (r) => asked.push(r.url()));
  await btn(p, "Add your roster").first().click();
  await writeFile(path.join(tmp, "fake.png"), "not a picture");
  await p.getByLabel("Choose screenshots").setInputFiles(path.join(tmp, "fake.png")); await p.getByText("Use a PNG, JPG or WEBP image").waitFor();
  await writeFile(path.join(tmp, "big.png"), Buffer.alloc(12_500_000, 1));
  await p.getByLabel("Choose screenshots").setInputFiles(path.join(tmp, "big.png")); await p.getByText("over 12 MB").waitFor();
  await p.getByLabel("Choose screenshots").setInputFiles(shot("two-teams.png"));
  await p.getByText("Found two teams").waitFor({ timeout: 60000 });
  const names = () => p.locator(".edit-rows li > input:first-child").evaluateAll((x) => x.map((i) => i.value));
  assert.deepEqual(await names(), ["Josh Allen", "Jahmyr Gibbs", "Bijan Robinson", "Ja'Marr Chase", "CeeDee Lamb", "Trey McBride", "Amon-Ra St. Brown", "Cameron Dicker"]);
  await p.getByText("could also be Brian Robinson").waitFor();
  await btn(p, "Use the other side").click(); assert.equal((await names())[0], "Joe Burrow"); await btn(p, "Use the other side").click();
  await snap(p, "phone-screenshot-review.png");
  await btn(p, "Save and check the other team").click(); await p.getByText("other team from your screenshots").waitFor(); assert.equal((await names())[1], "Christian McCaffrey");
  await p.getByLabel("Owner").fill("Sam"); await btn(p, "Save roster").click();
  await tab(p, "Matchups"); await priced(p); await p.getByText("Based on NFL stats through week 16").waitFor();
  assert.ok((await p.locator(".matchup").count()) >= 8);
  await snap(p, "phone-real-matchups.png");
  await p.locator(".matchup").first().click(); assert.equal((await odds(p)).length, 2); await p.getByText("How this was priced").click(); await p.getByText("last 10 games this season").waitFor();
  assert.ok(asked.every((u) => u.startsWith(URL_) || u.startsWith("blob:") || u.startsWith("data:")), "stayed on this site");
  assert.ok(!(await p.evaluate(() => JSON.stringify(localStorage))).includes("data:image"));
});

await check("single-roster screenshots in two styles, with bench", async () => {
  for (const n of ["dark-list.png", "light-short.png"]) {
    const p = await fresh(); await btn(p, "Add your roster").first().click(); await p.getByLabel("Choose screenshots").setInputFiles(shot(n)); await p.getByText("Found 10 players").waitFor({ timeout: 60000 }); await btn(p, "Save roster").click(); await p.getByText("8 active, 2 bench").waitFor(); await p.getByText("10 of 10 for week 17").waitFor();
  }
});

await check("several screenshots at once, one more later, and a bad file in the mix", async () => {
  const p = await fresh(); await btn(p, "Add your roster").first().click();
  await p.getByLabel("Choose screenshots").setInputFiles([shot("scroll-top.png"), path.join(tmp, "fake.png"), shot("scroll-bottom.png")]);
  await p.getByText("Found 10 players").waitFor({ timeout: 60000 }); await p.getByText("fake.png: Use a PNG").waitFor(); assert.equal(await p.locator(".shots img").count(), 2); assert.equal(await p.locator(".edit-rows li").count(), 10);
  await p.locator(".edit-rows li").nth(0).getByLabel("Player 1 slot").selectOption("SF");
  await p.getByLabel("Add more screenshots").setInputFiles(shot("two-teams.png")); await p.getByText("Found two teams, with 8 more players").waitFor({ timeout: 60000 });
  assert.equal(await p.locator(".edit-rows li").count(), 10); assert.equal(await p.getByLabel("Player 1 slot").inputValue(), "SF"); assert.deepEqual(await p.evaluate(audit), []); await snap(p, "phone-many-screenshots.png");
  await btn(p, "Save and check the other team").click(); await p.getByText("other team from your screenshots").waitFor(); assert.equal(await p.locator(".shots img").count(), 3); assert.equal(await p.locator(".edit-rows li").count(), 8); assert.ok(await p.locator(".shots img").first().evaluate((i) => i.naturalWidth > 0));
});

// Two people on two devices. Nothing here touches the live site.
const wake = async (p) => { await p.waitForTimeout(5200); await p.evaluate(() => window.dispatchEvent(new Event("focus"))); await p.waitForTimeout(250); };
async function join(name, link) { const p = await fresh(); await p.goto(link ?? `${URL_}#buddies`); if (link) await p.getByText("invited you to compete").waitFor(); await p.getByLabel("Username").fill(name); await btn(p, link ? /^Join / : "Claim username").click(); const code = await p.locator(".recovery").innerText(); await p.getByLabel("I saved it").check(); await btn(p, "Continue").click(); return { p, code }; }
const inviteUrl = async (p) => { await btn(p, "+ Invite buddy").click(); await p.waitForFunction(() => document.querySelector("input[readonly]")?.value.includes("#join-")); return p.getByLabel("Your invite link").inputValue(); };
const linked = (p, n) => btn(p, `Challenge ${n}`, true);
const uid = Math.random().toString(36).slice(2, 7);
const N = (n) => `${n}_${uid}`;
const teamUp = async (p, wk) => { await tab(p, "Rosters"); await btn(p, "Add your roster").first().click(); await btn(p, "Paste").click(); await p.getByLabel("Roster text").fill("WR Ja'Marr Chase CIN\nWR Justin Jefferson MIN\nWR CeeDee Lamb DAL"); await btn(p, "Check players").click(); await btn(p, "Save roster").click(); await p.getByText("3 of 3").waitFor(); if (wk) await p.locator(".mini", { hasText: "Week" }).locator("select").selectOption(wk); await tab(p, "Builder"); };
const put = async (p, k, ...ns) => { await p.locator(`.sidebox.${k}`).getByRole("button", { name: /Add (another|a player)/ }).click(); for (const n of ns) await btn(p, n).last().click(); await btn(p, "Done").click(); };

await check("linking: claim, invite, join, refresh, restore, replace link, share fallbacks", async () => {
  const { p: a, code } = await join(N("Jordan"));
  await a.getByText("Send an invite link or request a buddy").waitFor(); await snap(a, "phone-buddies-empty.png");
  const link = await inviteUrl(a); assert.deepEqual(await a.evaluate(audit), []);
  // Share cancelled is silent; share broken falls back to copying; copy blocked leaves the link selectable.
  await a.evaluate(() => { Object.defineProperty(navigator, "share", { configurable: true, value: async () => { throw new DOMException("x", window.__share ?? "AbortError"); } }); });
  await btn(a, "Close").click(); await btn(a, "+ Invite buddy").click(); await btn(a, "Send invite").click(); await a.waitForTimeout(200); assert.equal(await a.locator(".toast span").count(), 0);
  await a.evaluate(() => { window.__share = "NotAllowedError"; }); await btn(a, "Send invite").click(); await a.getByText(/copied/i).waitFor(); assert.equal(await a.evaluate(() => navigator.clipboard.readText()), link);
  await a.evaluate(() => { Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("no"); } } }); document.execCommand = () => false; }); await quiet(a); await btn(a, "Copy link").click(); await a.locator(".toast span").waitFor(); assert.ok(!/copied/i.test(await a.locator(".toast span").innerText())); await btn(a, "Close").click();
  assert.equal(await a.locator(".roll > li").count(), 0, "copying a link never adds anyone");
  const { p: b, code: codeB } = await join(N("Sam"), link); await linked(b, N("Jordan")).waitFor(); await b.reload(); await linked(b, N("Jordan")).waitFor(); await a.reload(); await linked(a, N("Sam")).waitFor(); assert.equal(await a.locator(".player").count(), 1);
  await b.goto("about:blank"); await b.goto(link); await b.getByText("You're already linked with").waitFor(); assert.equal(await btn(b, "Link up").count(), 0); await btn(b, "Dismiss").click();
  await a.goto("about:blank"); await a.goto(link); await a.getByText("your own invite link").waitFor(); await btn(a, "Dismiss").click();
  const c = await fresh(); await c.goto(`${URL_}#buddies`); await btn(c, "I already have one").click(); await c.getByLabel("Username").fill(N("sam")); await c.getByLabel("Recovery code").fill("nope"); await btn(c, "Get back in").click(); await c.getByText("don't match").waitFor(); await c.getByLabel("Recovery code").fill(codeB); await btn(c, "Get back in").click(); await linked(c, N("Jordan")).waitFor(); assert.equal(await c.locator(".player").count(), 1);
  await btn(a, "+ Invite buddy").click(); await btn(a, "Replace invite link").click(); await a.getByText("The old link will stop working").waitFor(); await btn(a, "Replace link", true).click(); await a.waitForFunction((old) => { const v = document.querySelector("input[readonly]")?.value; return v && v !== old && v.includes("#join-"); }, link); await btn(a, "Close").click(); await linked(a, N("Sam")).waitFor();
  const d = await fresh(); await d.goto(link); await d.getByText(/replaced or mistyped/).waitFor(); assert.equal(await btn(d, /^Join/).count(), 0); await snap(d, "phone-invite-expired.png");
  assert.ok(code !== codeB);
  await a.getByText("Account", { exact: true }).click(); await btn(a, "Sign out").click(); await btn(a, "Sign out").last().click(); await btn(a, "Claim username").waitFor(); assert.ok(!(await a.evaluate(() => JSON.stringify(localStorage))).includes(N("Sam")));
});

await check("linking: requests by username, decline, ask again, accept, errors and retry", async () => {
  const { p: a } = await join(N("Asker")); const { p: b } = await join(N("Target"));
  const ask = async (n) => { if (!(await a.locator("dialog[open]").count())) await btn(a, "+ Invite buddy").click(); await a.getByLabel("Or enter their username").fill(n); await btn(a, "Send request").click(); };
  await ask("nobody_here"); await a.getByText("Nobody has that username").waitFor(); await ask("x!"); await a.getByText("Usernames are 3 to 20").waitFor(); await ask(N("Asker")); await a.locator("dialog .err").waitFor();
  await ask(N("target")); await a.locator("dialog").getByText(`Waiting for ${N("Target")}`).waitFor(); await btn(a, "Close").click(); await a.getByText(`Waiting for ${N("Target")}`).waitFor(); assert.equal(await a.locator(".player").count(), 0);
  await wake(b); await b.getByText("wants to connect").waitFor(); await b.getByRole("navigation").getByLabel(/request|waiting/).filter({ visible: true }).first().waitFor(); await snap(b, "phone-request.png"); assert.deepEqual(await b.evaluate(audit), []);
  await b.goto(`${URL_}#matchups`); await b.goto(`${URL_}#buddies`);
  await btn(b, `Decline ${N("Asker")}`).click(); await b.getByText("No new requests").waitFor(); assert.equal(await b.locator(".player").count(), 0);
  await wake(a); await ask(N("target")); await btn(a, "Close").click(); await wake(b);
  await b.route("**/api/**", (r) => r.abort()); await btn(b, `Accept ${N("Asker")}`).click(); await b.locator(".roll .err").waitFor(); await b.getByText("wants to connect").waitFor();
  await b.unroute("**/api/**"); await btn(b, "Try again").click(); await btn(b, `Retry accepting ${N("Asker")}`).dblclick().catch(() => {}); await linked(b, N("Asker")).waitFor(); assert.equal(await b.locator(".player").count(), 1); await wake(a); await linked(a, N("Target")).waitFor();
  await ask(N("target")); await a.locator("dialog .err, .toast span").first().waitFor(); assert.equal(await a.locator(".player").count(), 1);
});

await check("two phones: a 2v1 sent as side B, shared score, correction, unlinking", async () => {
  const { p: a } = await join(N("Jo")); const { p: b } = await join(N("Al"), await inviteUrl(a)); await btn(a, "Close").click(); await wake(a);
  await linked(a, N("Al")).click(); await a.getByText("Challenging").waitFor(); await teamUp(a, "16"); await a.getByText("Challenging").waitFor();
  await put(a, "a", /Ja'Marr Chase/, /CeeDee Lamb/); await put(a, "b", /Justin Jefferson/); await setLine(a, "+34.5"); await review(a);
  assert.equal(await a.getByLabel("Send to", { exact: true }).locator("option:checked").innerText(), N("Al")); await a.getByRole("group", { name: "Your side" }).getByRole("button").nth(1).click(); await a.locator(".bigside.b > small", { hasText: N("Jo") }).waitFor(); assert.deepEqual(await a.evaluate(audit), []); await snap(a, "phone-send.png");
  // Lost connection: nothing is claimed as sent and the draft stays.
  await a.route("**/api/**", (r) => r.abort()); await btn(a, `Send to ${N("Al")}`).click(); await a.locator("dialog .err").waitFor(); assert.ok(await btn(a, `Send to ${N("Al")}`).isDisabled()); await a.waitForFunction(() => JSON.parse(localStorage.getItem("buddy-bets.state")).challenges.filter((c) => c.status === "draft").length === 1);
  await a.unroute("**/api/**"); await wake(a);
  // The send lands but its answer is lost: the app looks before trying again, so it never goes twice.
  let cut = true; await a.route("**/api/send", async (r) => { if (cut) { cut = false; await r.fetch(); await r.abort(); } else await r.continue(); });
  await btn(a, `Send to ${N("Al")}`).click(); await a.getByText(`Waiting for ${N("Al")} to answer`).waitFor(); await a.unroute("**/api/send");
  await wake(b); await b.waitForTimeout(500); assert.equal(await b.evaluate(() => JSON.parse(localStorage.getItem("buddy-bets.state")).challenges.length), 1, "sent once");
  await b.goto(`${URL_}#buddies`); await btn(b, "Open challenge").click(); await b.getByText(`${N("Jo")} sent you this. You have Ja'Marr Chase + CeeDee Lamb`).waitFor(); assert.match(await b.locator(".ticket").innerText(), /A \+34\.5/); assert.equal(await b.locator(".ticket .rule").innerText(), await a.locator(".ticket .rule").innerText()); await snap(b, "phone-incoming.png"); assert.deepEqual(await b.evaluate(audit), []);
  await btn(b, "Accept", true).click(); await b.getByText("Accepted", { exact: true }).waitFor(); assert.equal(await btn(b, "Delete").count(), 0);
  await wake(a); await btn(a, "Enter final stats").click(); await btn(a, "Fill from NFL stats").click(); await a.getByText("Filled in from NFL stats").waitFor(); await btn(a, "Check stats").click(); await btn(a, `Yes, send to ${N("Al")}`).click(); await a.getByText(`It counts once ${N("Al")} confirms`).waitFor();
  await wake(b); await btn(b, "Confirm result").click(); await b.locator(".ticket .status.settled").waitFor(); await wake(a); await a.locator(".ticket .status.settled").waitFor(); const said = async (p) => (await p.locator(".bigside.won").innerText()).split("\n")[0]; assert.equal(await said(a), await said(b)); await snap(a, "phone-settled.png");
  const score = async (p) => { await p.goto(`${URL_}#matchups`); await p.goto(`${URL_}#buddies`); await p.locator(".points > b").first().waitFor(); return (await p.locator(".points > b").first().innerText()).split("–").map((x) => x.trim()); };
  const s1 = await score(a); assert.deepEqual(s1, [...(await score(b))].reverse()); assert.deepEqual([...s1].sort(), ["0", "10"]);
  // Correct it so the other side wins; the score follows once both agree.
  await tab(a, "Challenges"); await a.locator(".slip").first().click(); await btn(a, "Correct the result").click(); const y = a.getByLabel("Receiving yards"); const flip = (await a.locator(".bigside.a.won").count()) > 0; await y.nth(0).fill(flip ? "0" : "300"); await y.nth(1).fill("0"); await y.nth(2).fill(flip ? "300" : "0"); await a.getByLabel("Reason for the correction").fill("Stat change"); await btn(a, "Check stats").click(); await btn(a, `Yes, send to ${N("Al")}`).click(); await a.getByText(`It counts once ${N("Al")} confirms`).waitFor();
  await wake(b); await tab(b, "Challenges"); await b.locator(".slip").first().click(); await btn(b, "Confirm result").click(); await btn(b, "Confirm result").waitFor({ state: "hidden" }); await wake(a); assert.deepEqual(await score(a), [...s1].reverse()); assert.deepEqual(await score(b), s1);
  // One offer left unanswered and one accepted, then unlink.
  const offer = async (line) => { await linked(a, N("Al")).click(); await tab(a, "Builder"); await setLine(a, line); await review(a); await btn(a, `Send to ${N("Al")}`).click(); await a.getByText(`Waiting for ${N("Al")} to answer`).waitFor(); await a.goto(`${URL_}#buddies`); };
  await offer("10.5"); await wake(b); await b.goto(`${URL_}#buddies`); await btn(b, "Open challenge").click(); await btn(b, "Accept", true).click(); await b.getByText("Accepted", { exact: true }).waitFor(); await offer("12.5"); await wake(b);
  const kinds = async (p) => { await p.waitForTimeout(500); return p.evaluate(() => JSON.parse(localStorage.getItem("buddy-bets.state")).challenges.map((c) => c.remote?.state ?? "local").sort()); }; assert.deepEqual(await kinds(b), ["accepted", "sent", "settled"]);
  await snap(a, "phone-buddies.png"); await a.setViewportSize({ width: 1280, height: 860 }); await snap(a, "desktop-buddies.png"); assert.deepEqual(await a.evaluate(audit), []); await a.setViewportSize({ width: 390, height: 844 });
  await a.context().setOffline(true); await a.evaluate(() => window.dispatchEvent(new Event("online"))); await a.getByText("You're offline").waitFor(); await a.getByText(N("Al")).first().waitFor(); assert.ok(await btn(a, `Unlink ${N("Al")}`).isDisabled()); await snap(a, "phone-buddies-offline.png"); await a.context().setOffline(false); await a.getByText("You're offline").waitFor({ state: "hidden" });
  await btn(a, `Unlink ${N("Al")}`).click(); await a.getByText("Unanswered offers are withdrawn").waitFor(); await btn(a, `Unlink ${N("Al")}`).last().click(); await a.getByText("Send an invite link or request").waitFor(); await wake(b); await wake(a);
  for (const p of [a, b]) assert.ok(!(await kinds(p)).includes("sent") && (await kinds(p)).includes("accepted") && (await kinds(p)).includes("settled"), (await kinds(p)).join());
  await a.goto(`${URL_}#matchups`); assert.equal(await a.locator(".recipient").count(), 0);
});

await check("a draft made before linking comes back after signing up", async () => {
  const p = await fresh(); await teamUp(p); await put(p, "a", /Ja'Marr Chase/); await put(p, "b", /Justin Jefferson/); await setLine(p, "7.5"); await review(p); await btn(p, "Save and pick a username").click();
  await p.getByLabel("Username").fill(N("Late")); await btn(p, "Claim username").click(); await p.getByLabel("I saved it").check(); await btn(p, "Continue").click(); await btn(p, "Back to your draft").click(); await p.locator("dialog").getByText("Link a buddy").waitFor(); await btn(p, "Close").click(); assert.match(await p.locator(".ticket").innerText(), /A \+7\.5/);
});

await check("back, refresh and restored place on a phone", async () => {
  const p = await fresh(); await demo(p); await btn(p, "Yards", true).click(); await priced(p); const row = p.locator(".matchup").nth(4); await row.scrollIntoViewIfNeeded(); const y = await p.evaluate(() => scrollY); await row.click(); assert.ok(await p.locator(".board.editing").count()); assert.ok(await btn(p, /All matchups/).evaluate((e) => e === document.activeElement)); await setLine(p, "3.25");
  await p.reload(); await p.locator(".board.editing").waitFor(); assert.equal(await p.inputValue("#line"), "+3.25");
  await p.goBack(); await p.locator(".board:not(.editing)").waitFor(); await p.waitForTimeout(200); assert.equal(await btn(p, "Yards", true).getAttribute("aria-pressed"), "true"); assert.equal(await p.locator('.matchup[aria-pressed="true"]').count(), 1);
  await row.click(); await setLine(p, "4"); await btn(p, /All matchups/).click(); await p.locator(".board:not(.editing)").waitFor(); await p.waitForTimeout(200); assert.ok(await p.evaluate(() => document.activeElement.classList.contains("matchup"))); assert.ok(y >= 0 && (await p.evaluate(() => scrollY)) > 0);
  await row.click(); await tab(p, "Matchups"); await p.locator(".board:not(.editing)").waitFor();
});

await check("long names, one roster, and a removed demo", async () => {
  const p = await fresh({ viewport: { width: 320, height: 640 } }); await btn(p, "Add your roster").first().click(); await btn(p, "Paste").click(); await p.getByLabel("Roster text").fill("WR Ja'Marr Chase CIN\nWR Amon-Ra St. Brown DET"); await btn(p, "Check players").click(); await p.getByLabel("Roster name").fill("The Extraordinarily Long Winded Touchdown Syndicate"); await p.getByLabel("Owner").fill("Bartholomew Featherstonehaugh"); await btn(p, "Save roster").click(); await tab(p, "Matchups"); await p.getByText("Now add your friend's roster").waitFor(); assert.deepEqual(await p.evaluate(audit), []); await snap(p, "small-one-team.png");
  const over = await p.evaluate(() => { const h = document.querySelector(".helmet").getBoundingClientRect(); const n = document.querySelector(".team .nm").getBoundingClientRect(); return n.top < h.bottom - 6 && n.left < h.right; }); assert.ok(!over, "name covers the helmet");
  const d = await fresh(); await demo(d); await d.goto(`${URL_}#rosters`); await btn(d, "Remove demo").click(); await d.goto(`${URL_}#matchups`); await btn(d, "Try demo").waitFor(); assert.ok(!(await d.locator("header").innerText()).toUpperCase().includes("DEMO"));
});

await check("upgrading from the previous live build keeps everything", async () => {
  const old = process.env.OLD_BUILD; if (!old) { console.log("      skipped: set OLD_BUILD to a folder holding the previous build"); return; }
  await access(path.join(old, "index.html")); const dir = path.join(tmp, "site"); await symlink(old, dir); const srv = spawn(process.execPath, [path.join(root, "scripts/serve.mjs"), "--port", "5288", "--dir", dir], { cwd: root, env: { ...process.env, BUDDY_DATA_DIR: path.join(root, "tests/fixtures/nfl") } }); await new Promise((ok) => srv.stdout.once("data", ok));
  try {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 } }); const p = await c.newPage(); p.on("pageerror", (e) => problems.push(e.message)); const u = "http://127.0.0.1:5288/"; await p.goto(u); await btn(p, /Try (the )?demo/).click(); await p.locator(".card, .matchup").first().waitFor(); if (await p.locator(".matchup").count()) { await p.locator(".matchup").first().click(); await btn(p, /Review challenge/).click(); } await btn(p, "Save draft").first().click(); await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForTimeout(900);
    const oldCache = (await p.evaluate(() => caches.keys()))[0]; const before = await p.evaluate(() => { const s = JSON.parse(localStorage.getItem("buddy-bets.state")); return JSON.stringify([s.rosters, s.challenges]); });
    await rm(dir); await symlink(path.join(root, "dist"), dir);
    await p.reload(); await p.waitForTimeout(1500); await p.reload(); await p.goto(`${u}#matchups`); await p.locator(".hero").waitFor({ state: "attached" }); await priced(p);
    assert.equal(await p.evaluate(() => { const s = JSON.parse(localStorage.getItem("buddy-bets.state")); return JSON.stringify([s.rosters, s.challenges]); }), before);
    for (let i = 0; ; i++) { const now = await p.evaluate(() => caches.keys()); if (now.length === 1 && now[0] !== oldCache) break; assert.ok(i < 60, "new files never replaced the old ones"); await p.waitForTimeout(250); } await c.setOffline(true); await p.reload(); await p.locator(".hero").waitFor(); await p.goto(`${u}#challenges`); await p.locator(".slip").first().waitFor(); assert.equal((await p.evaluate(() => caches.keys())).length, 1);
  } finally { srv.kill(); }
});

await check("typed names are corrected, typed numbers are kept, missing players explained", async () => {
  const p = await fresh(); await btn(p, "Add your roster").first().click(); await btn(p, "Paste").click(); await p.waitForTimeout(1200);
  await p.getByLabel("Roster text").fill("WR Justin Jeferson MIN\nQB Testy McPass BUF"); await btn(p, "Check players").click();
  assert.equal(await p.getByLabel("Player 1 name").inputValue(), "Justin Jefferson"); await p.getByText("Read as “Justin Jeferson”").waitFor(); await p.getByText("Not found among 2026 players").waitFor();
  await btn(p, "Save roster").click(); await p.getByText("1 of 2 for week 17").waitFor(); await btn(p, "Edit My team").click(); await p.getByText("season stats").waitFor();
  await btn(p, "Projections for Justin Jefferson").click(); await p.getByLabel("Receiving yards projection").fill("99"); await btn(p, "Save", true).click(); await p.waitForTimeout(500); await p.reload(); await btn(p, "Edit My team").click(); await p.waitForTimeout(800); await btn(p, "Projections for Justin Jefferson").click(); assert.equal(await p.getByLabel("Receiving yards projection").inputValue(), "99");
});

await check("stat line calculator scores, compares, loads real games and gives chances", async () => {
  const p = await fresh(); await p.goto(`${URL_}#calculator`);
  const A = p.getByRole("region", { name: "Line A" }); const B = p.getByRole("region", { name: "Line B" });
  await A.getByLabel("Receiving yards").fill("104"); await A.getByLabel("Receptions").fill("7"); await A.getByLabel("Receiving TDs").fill("1"); await A.getByLabel("Fumbles lost").fill("1");
  await A.getByText("21.4 points").first().waitFor(); await A.getByText("17.9 points").waitFor(); await A.getByText("14.4 points").waitFor();
  await B.getByLabel("Receiving yards").fill("90"); await B.getByLabel("Receptions").fill("8"); await p.getByText("Line A wins by 4.4 pts").waitFor();
  await p.getByLabel("Head start for Line A").fill("-4.4"); await p.getByText("Dead even").waitFor(); await btn(p, "Swap").click(); assert.equal(await p.getByLabel("Head start for Line A").inputValue(), "4.4");
  await A.getByLabel("Receptions").fill("2.5"); await p.getByText("Use a whole number").waitFor(); await btn(p, "Clear").click();
  await A.getByLabel("Player (optional)").fill("Ja'Marr Chase"); await A.getByLabel("Load a real game").selectOption("16"); assert.notEqual(await A.getByLabel("Targets").inputValue(), ""); await A.getByText(/to reach .* in week 17 against BAL/).waitFor();
  const bad = await p.evaluate(audit); assert.deepEqual(bad, []); await snap(p, "phone-calculator.png", true);
});

await check("a finished week settles from NFL stats", async () => {
  const p = await fresh(); await btn(p, "Add your roster").first().click(); await btn(p, "Paste").click(); await p.getByLabel("Roster text").fill("WR Ja'Marr Chase CIN\nWR Justin Jefferson MIN"); await btn(p, "Check players").click(); await btn(p, "Save roster").click(); await p.getByText("2 of 2").waitFor();
  await p.locator(".mini", { hasText: "Week" }).locator("select").selectOption("16"); await tab(p, "Builder");
  for (const [k, n] of [["a", /Ja'Marr Chase/], ["b", /Justin Jefferson/]]) { await p.locator(`.sidebox.${k}`).getByRole("button", { name: "Add a player" }).click(); await btn(p, n).last().click(); await btn(p, "Done").click(); }
  await p.locator(".odds").first().waitFor(); await share(p); await btn(p, "Close").click(); await btn(p, /accepts/).click(); await btn(p, "Enter final stats").click(); await btn(p, "Fill from NFL stats").click(); await p.getByText("Filled in from NFL stats").waitFor();
  assert.equal(await p.getByLabel("Receiving yards").nth(0).inputValue(), "30"); assert.equal(await p.getByLabel("Receiving yards").nth(1).inputValue(), "59"); await btn(p, "Check and settle").click(); await btn(p, "Yes, record it").click(); await p.locator(".ticket .status.settled").waitFor();
});

await check("without a text reader, the screenshot falls back to typing and says so", async () => {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p = await c.newPage();
  p.on("pageerror", (e) => problems.push(e.message));
  await p.goto(pathToFileURL(path.join(root, "dist/buddy-bets.html")).href);
  await btn(p, "Add your roster").first().click();
  await p.getByText("can't read pictures by itself").waitFor();
  await p.getByLabel("Choose screenshots").setInputFiles(path.join(root, "public/icon-192.png"));
  await p.getByText("nothing was filled in").waitFor();
  assert.deepEqual(await p.locator(".edit-rows li > input:first-child").evaluateAll((x) => x.map((i) => i.value)), ["", "", ""]);
});

await check("board shows 1v1 and 2v1, filters, bench and search", async () => {
  const p = await fresh(); await demo(p);
  await snap(p, "phone-matchups.png");
  const who = () => p.locator(".matchup .score").allInnerTexts();
  assert.ok((await who()).some((x) => x.includes(" + ")) && (await who()).some((x) => !x.includes(" + ")));
  assert.ok(!(await who()).join().includes("Quarrant"));
  assert.ok((await p.locator(".aline").allInnerTexts()).every((x) => /^A [+-]?[\d.]+/.test(x)), "every line is side A's, signed");
  await btn(p, "2 vs 1", true).click(); assert.ok((await who()).some((x) => x.includes(" + ")));
  await btn(p, "Points", true).click(); await priced(p); assert.ok((await p.locator(".matchup .kind").allInnerTexts()).every((x) => /point|ppr|fantasy/i.test(x)), (await p.locator(".matchup .kind").allInnerTexts()).join());
  await btn(p, "Suggested", true).click(); await btn(p, "Filters").click();
  const show = p.getByLabel("Show"); for (const v of await show.locator("option").allInnerTexts()) { await show.selectOption(v); await p.locator(".matchup, .empty").first().waitFor(); }
  await show.selectOption("Suggested"); await p.getByLabel("Bench").check(); await p.getByLabel("Search players").fill("quarrant"); await priced(p);
  assert.ok((await p.locator(".matchup").allInnerTexts()).every((x) => x.includes("Quarrant")));
  await p.getByLabel("Search players").fill("zzz"); await p.getByText("No matchups fit").waitFor(); await btn(p, "Clear filters").last().click(); await priced(p);
});

await check("the line accepts any number and reprices, with no bogus odds on bad input", async () => {
  const p = await fresh(); await demo(p); await openKez(p);
  assert.deepEqual(await odds(p), ["+100", "+100"]);
  const chance = async () => parseFloat((await p.locator(".price.a .chance").innerText()).replace(/[<>]/, ""));
  const seen = {};
  for (const v of ["29.5", "34.5", "34.125", "0", "-7.75"]) { await setLine(p, v); seen[v] = await chance(); }
  assert.ok(seen["34.5"] > seen["29.5"] && seen["34.125"] <= seen["34.5"] && seen["34.125"] > seen["0"] && seen["0"] > seen["-7.75"], JSON.stringify(seen));
  await setLine(p, "34.125"); assert.equal(await p.inputValue("#line"), "34.125"); await p.locator("#line").blur(); assert.equal(await p.inputValue("#line"), "+34.125");
  for (const v of ["", "abc", "NaN", "Infinity", "-", "1.2.3"]) { await setLine(p, v); assert.equal(await p.locator(".odds").count(), 0, v); assert.equal(await p.locator("#line-help.err").count(), 1, v); }
  await setLine(p, "999999999999"); assert.deepEqual(await odds(p), ["Near lock", "Long shot"]); await p.locator(".chance", { hasText: ">99.9%" }).first().waitFor();
  await setLine(p, "-1e30"); assert.deepEqual(await odds(p), ["Long shot", "Near lock"]);
  await setLine(p, "30"); await p.locator(".push", { hasText: /Push/i }).waitFor();
  await setLine(p, "34.5"); const before = await odds(p);
  await btn(p, "Swap sides").click(); assert.equal(await p.inputValue("#line"), "-34.5"); assert.deepEqual(await odds(p), before.reverse());
  await btn(p, /Use fair line/).click(); assert.equal(await p.inputValue("#line"), "-29.5");
  await btn(p, "Raise the line by 5").click(); assert.equal(await p.inputValue("#line"), "-24.5");
  await p.getByLabel("Slide the line").focus(); await p.keyboard.press("ArrowRight"); assert.notEqual(await p.inputValue("#line"), "-24.5");
  await btn(p, "Reverse the line's sign").click(); assert.ok(Number(await p.inputValue("#line")) > 0); await p.getByText("Odds at other lines").click(); const box = await p.locator(".fieldchart svg").boundingBox(); await p.locator(".fieldchart svg").click({ position: { x: box.width * 0.8, y: 60 } }); assert.ok(Math.abs(Number(await p.inputValue("#line")) % 1) !== undefined); assert.equal(Number(await p.inputValue("#line")) * 2 % 1, 0);
  await p.getByText("How this was priced").click(); await p.getByText("Moved from quote").waitFor(); await p.getByText("Demo projections are invented.").waitFor();
});

await check("group matchups, stat switches and unavailable states", async () => {
  const p = await fresh(); await demo(p); await openKez(p);
  const add = async (k, ...names) => { await p.locator(`.sidebox.${k}`).getByRole("button", { name: /Add (another|a player)/ }).click(); for (const n of names) await btn(p, new RegExp(n)).last().click(); await btn(p, "Done").click(); };
  await add("a", "Jalen Thistle"); assert.equal((await odds(p)).length, 2); await p.getByText("Projection only").first().waitFor();
  await add("b", "Bo Estermann"); assert.equal((await odds(p)).length, 2);
  await btn(p, "Remove Bo Estermann").click(); await add("a", "Rory Pemberline"); assert.equal(await p.locator(".sidebox.a li").count(), 3); assert.equal((await odds(p)).length, 2);
  await p.locator("#stat").selectOption("fpPPR"); const ppr = await p.locator(".sidebox.a .total b").innerText(); await p.locator("#stat").selectOption("fpStd"); assert.notEqual(await p.locator(".sidebox.a .total b").innerText(), ppr);
  await p.locator("#stat").selectOption("longRec"); await p.getByText("projected best").first().waitFor();
  await p.locator("#stat").selectOption("passYds"); await p.getByText(/isn't available for/).waitFor(); assert.equal(await p.locator(".odds").count(), 0);
  await p.locator("#stat").selectOption("recYds");
  await p.locator(".sidebox.a").getByRole("button", { name: "Add another" }).click();
  await btn(p, "Goal Line", true).click(); assert.ok(await btn(p, /Nico Farraday/).last().isDisabled());
  await btn(p, "Red Zone", true).click(); assert.ok(await btn(p, /Owen Brakefield/).isDisabled()); await p.keyboard.press("Escape");
  await p.locator(".mini", { hasText: "Week" }).locator("select").selectOption("9"); await p.getByText(/Projections needed/).waitFor();
});

await check("quote plus a chosen spread gives the reference prices", async () => {
  const p = await fresh(); await demo(p); await openKez(p);
  await p.locator(".mini", { hasText: "Week" }).locator("select").selectOption("9");
  await p.locator("summary", { hasText: "Book quote" }).click();
  await p.getByLabel("Side A line (yds)").fill("29.5"); await p.getByLabel("Source").fill("Test"); await p.getByLabel("Side A price").fill("-110");
  await btn(p, "Use this quote").click(); await p.getByText("Enter both American prices").waitFor();
  await p.getByLabel("Side B price").fill("-110"); await p.getByLabel(/Assumed spread/).fill("25"); await btn(p, "Use this quote").click();
  await p.getByText("Reference only").first().waitFor();
  await setLine(p, "34.5"); assert.deepEqual(await odds(p), ["-138", "+138"]);
  await setLine(p, "24.5"); assert.deepEqual(await odds(p), ["+138", "-138"]);
  await setLine(p, "29.5"); assert.deepEqual(await odds(p), ["+100", "+100"]);
});

await check("challenge: share, accept, lock, settle, correct, revise, void, standings", async () => {
  const p = await fresh(); await demo(p); await openKez(p); await setLine(p, "34.5");
  await snap(p, "phone-builder.png", true);
  await share(p);
  const card = await p.getByLabel("Card").inputValue(); assert.match(card, /BUDDY BETS/); assert.match(card, /No money/);
  await snap(p, "phone-share.png");
  const code = await p.getByLabel("Challenge code").inputValue();
  await btn(p, "Copy").first().click(); assert.equal(await p.evaluate(() => navigator.clipboard.readText()), card);
  const [dl] = await Promise.all([p.waitForEvent("download"), btn(p, "Download").last().click()]); await dl.saveAs(path.join(tmp, "c.json")); assert.equal(await readFile(path.join(tmp, "c.json"), "utf8"), code);
  await btn(p, "Close").click();
  const locked = await p.locator(".bigside .nums").allInnerTexts();
  await btn(p, "Demo friend accepts").click(); assert.equal(await btn(p, "Edit", true).count(), 0);
  await tab(p, "Rosters"); await btn(p, "Edit Red Zone").click(); await btn(p, "Projections for Kez Arrowood").click(); await p.getByLabel("Receiving yards projection").fill("120"); await btn(p, "Save", true).click();
  await tab(p, "Challenges"); await p.locator(".slip").first().click();
  assert.deepEqual(await p.locator(".bigside .nums").allInnerTexts(), locked);
  await btn(p, "Enter final stats").click(); await btn(p, "Check and settle").click(); assert.ok((await p.getByText("Enter a number. Use 0 if there were none.").count()) === 2);
  const y = p.getByLabel("Receiving yards"); await y.nth(0).fill("60"); await y.nth(1).fill("94"); await p.getByText("You win by 0.5").waitFor();
  await p.getByLabel("Where the stats came from").fill("Box score"); await btn(p, "Check and settle").click(); await btn(p, "Yes, record it").click(); await p.getByText("You win", { exact: true }).waitFor();
  await btn(p, "Correct the result").click(); await p.getByLabel("Receiving yards").nth(1).fill("95"); await p.getByLabel("Reason for the correction").fill("Stat change"); await btn(p, "Check and settle").click(); await btn(p, "Yes, record it").click(); await p.getByText("Demo friend wins", { exact: true }).waitFor();
  await p.getByText("Rules and history").click(); await p.getByText(/Was 60 to 94/).waitFor();
  await btn(p, "New revision").click(); await setLine(p, "35"); await share(p); await btn(p, "Close").click(); await btn(p, "Void", true).click(); await btn(p, "Void challenge").click(); await p.getByText("Give a reason for voiding").waitFor(); await p.getByLabel("Reason").fill("Postponed"); await btn(p, "Void challenge").click(); await p.getByText("Voided: Postponed").waitFor();
  await p.goto(`${URL_}#results`); await btn(p, "Demo", true).click();
  const row = (await p.locator("tbody tr", { hasText: "Demo friend" }).innerText()).split(/\s+/).slice(-6); assert.deepEqual(row, ["10", "1", "0", "0", "1", "0"]);
  await btn(p, "Your challenges").click(); await p.getByText("No results yet").waitFor();
  await p.reload(); await tab(p, "Challenges"); await p.locator(".slip").first().waitFor(); assert.equal(await p.locator(".slip").count(), 2);
  const q = await fresh(); await tab(q, "Challenges"); await btn(q, "Import a challenge").click(); await q.getByLabel("Challenge code").fill("{oops"); await btn(q, "Import", true).click(); await q.getByText("isn't valid JSON").waitFor();
  await q.getByLabel("Challenge code").fill(code); await btn(q, "Import", true).click(); await q.locator(".slip").first().waitFor(); assert.equal(await q.locator(".slip").count(), 1);
});

await check("drafts can be edited in place; whole-number lines push", async () => {
  const p = await fresh(); await demo(p); await openKez(p); await setLine(p, "30"); await review(p); await btn(p, "Save draft").click(); await setLine(p, "31"); await review(p); await btn(p, "Update draft").click();
  await tab(p, "Challenges"); await p.locator(".slip").first().waitFor(); assert.equal(await p.locator(".slip").count(), 1); await p.locator(".slip").click(); await btn(p, "Edit", true).click(); await setLine(p, "30"); await share(p); await btn(p, "Close").click(); await btn(p, "Demo friend accepts").click();
  await btn(p, "Enter final stats").click(); await p.getByLabel("Receiving yards").nth(0).fill("60"); await p.getByLabel("Receiving yards").nth(1).fill("90"); await p.getByText("That's a push").waitFor(); await p.getByLabel("Where the stats came from").fill("x"); await btn(p, "Check and settle").click(); await btn(p, "Yes, record it").click(); await p.locator(".ticket .status.push").waitFor();
});

await check("settings: decimal odds, margin display, scoring, backup, corrupt data", async () => {
  const p = await fresh(); await demo(p); await p.goto(`${URL_}#settings`); await btn(p, "Decimal").click();
  await p.getByLabel(/Illustrative margin/).fill("5"); await p.locator(".weights").getByLabel("Receptions").fill("0.123456"); await btn(p, "Save scoring").click(); await p.getByText("up to 4 decimals").waitFor(); await p.locator(".weights").getByLabel("Receptions").fill("0.75"); await btn(p, "Add a bonus").click(); await btn(p, "Save scoring").click(); await p.getByText("Scoring saved").waitFor();
  await btn(p, "Export a backup").click(); const b = await p.getByRole("textbox", { name: "Backup" }).inputValue(); await btn(p, "Close").click();
  await p.goto(`${URL_}#matchups`); await priced(p); await openKez(p); assert.deepEqual(await odds(p), ["2.00", "2.00"]); assert.equal(await p.getByText("with 5% margin").count(), 2);
  await p.goto(`${URL_}#settings`); await btn(p, "Delete everything").click(); await btn(p, "Delete everything").last().click();
  await writeFile(path.join(tmp, "b.json"), b); await p.getByLabel("Restore a backup").setInputFiles(path.join(tmp, "b.json")); await btn(p, "Restore backup").click(); await p.goto(`${URL_}#matchups`); await priced(p);
  await p.waitForTimeout(400); await p.goto("about:blank"); await p.goto(`${URL_}manifest.webmanifest`); await p.evaluate(() => localStorage.setItem("buddy-bets.state", '{"version":2,"broken')); await p.goto(URL_);
  await p.getByText(/couldn't be read/).waitFor(); await p.goto(`${URL_}#settings`); assert.equal(await p.getByLabel("Data set aside after a read error").inputValue(), '{"version":2,"broken');
});

await check("works with storage blocked", async () => {
  const c = await browser.newContext(); await c.addInitScript(() => { Object.defineProperty(window, "localStorage", { get() { throw new Error("blocked"); } }); });
  const p = await c.newPage(); p.on("pageerror", (e) => problems.push(e.message)); await p.goto(URL_); await p.getByText("isn't letting Buddy Bets save").waitFor(); await demo(p);
});

await check("installed copy opens offline", async () => {
  const p = await fresh(); await demo(p); await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForFunction(() => !!navigator.serviceWorker.controller); await p.waitForTimeout(400);
  await p.context().setOffline(true); await p.reload(); await priced(p); await p.context().setOffline(false);
  const cached = await p.evaluate(async () => (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => r.url)))).flat()); assert.ok(cached.length > 5 && cached.every((u) => !u.includes("/ocr/")));
});

for (const [w, h, label] of [[390, 844, "phone"], [320, 640, "small"], [768, 1024, "tablet"], [820, 1180, "tablet820"], [1024, 768, "laptop"], [1440, 900, "desktop"], [844, 390, "landscape"], [720, 450, "zoom200"]]) await check(`${label} ${w}x${h}: every screen fits, is labeled, readable and tappable`, async () => {
  const p = await fresh({ viewport: { width: w, height: h } }); const bad = [];
  const look = async (n) => { bad.push(...(await p.evaluate(audit)).map((x) => `${n}: ${x}`)); };
  await look("welcome"); if (label === "phone") await snap(p, "phone-welcome.png"); await demo(p); await look("matchups"); if (label !== "phone") await snap(p, `${label}-matchups.png`); if (w <= 800) { await openRow(p); await look("line"); await snap(p, `${label}-line.png`); await p.goBack(); };
  await openKez(p); await setLine(p, "34.5"); for (const d of await p.locator(".more-info summary").all()) await d.click(); await look("builder"); if (label !== "phone") await snap(p, `${label}-builder.png`, true);
  await p.locator(".sidebox.a").getByRole("button", { name: "Add another" }).click(); await look("picker"); await p.keyboard.press("Escape"); await btn(p, /Kez Arrowood, edit projection/).click(); await look("projections"); if (label === "phone") await snap(p, "phone-projections.png"); await btn(p, "Cancel").click();
  await review(p); await look("review"); await snap(p, `${label}-review.png`); await btn(p, "Create and share").click(); await look("share"); await btn(p, "Close").click(); await p.getByText("Rules and history").click(); await look("challenge"); await btn(p, "Demo friend accepts").click(); await btn(p, "Enter final stats").click(); await look("settle"); await btn(p, "Cancel").click();
  await p.goto(`${URL_}#rosters`); await look("rosters"); await btn(p, "Edit Red Zone").click(); await look("roster"); await btn(p, /All rosters/).click(); await btn(p, "Add your roster").first().click(); await p.waitForTimeout(200); await look("import"); for (const m of ["Paste", "CSV", "Type"]) { await btn(p, m, true).click(); await look(m); } await btn(p, "Start a blank roster").click(); await look("review");
  await p.goto(`${URL_}#calculator`); await look("calculator"); await p.goto(`${URL_}#buddies`); await look("buddies"); if (label === "phone") { await tab(p, "More"); await look("more"); } await p.goto(`${URL_}#challenges`); await look("challenges"); await p.goto(`${URL_}#results`); await btn(p, "Demo", true).click(); await look("results"); await snap(p, `${label}-results.png`); await p.goto(`${URL_}#settings`); await btn(p, "Add a bonus").click(); await look("settings");
  assert.deepEqual([...new Set(bad)], []);
});

await check("keyboard only: skip link, open a card, change the line, focus returns", async () => {
  const p = await fresh(); await demo(p); await p.reload(); await priced(p); await p.keyboard.press("Tab"); assert.equal(await p.evaluate(() => document.activeElement.textContent), "Skip to content"); await p.keyboard.press("Enter"); assert.equal(await p.evaluate(() => document.activeElement.id), "main");
  const b = btn(p, /Change the line: Kez Arrowood against Nico Farraday, Receiving/); await b.focus(); assert.notEqual(await b.evaluate((e) => getComputedStyle(e).outlineStyle), "none"); await p.keyboard.press("Enter"); await p.waitForFunction(() => document.activeElement.textContent.includes("All matchups")); await p.locator("#line").focus(); await p.keyboard.type("12.5"); await p.keyboard.press("Enter"); assert.equal(await p.inputValue("#line"), "+12.5");
  await btn(p, "Change players in the builder").focus(); await p.keyboard.press("Enter");
  const add = p.locator(".sidebox.a").getByRole("button", { name: "Add another" }); await add.focus(); await p.keyboard.press("Enter"); assert.ok(await p.evaluate(() => !!document.activeElement.closest("dialog"))); await p.keyboard.press("Escape"); assert.ok(await add.evaluate((e) => e === document.activeElement));
});

await roadmap({ assert, browser, root, nfl, URL_, fresh, check, btn, tab, quiet, snap, priced, review, setLine, wake, join, inviteUrl, linked, N, audit, pushed, problems });

await check("no console errors or warnings anywhere above", async () => { assert.deepEqual([...new Set(problems)], []); });
await browser.close();
server.kill();
pushBox.close();
const failed = results.filter(([ok]) => !ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
