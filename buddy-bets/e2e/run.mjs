// Drives the built app in Chrome: every main flow, three screen sizes, accessibility basics, offline.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(import.meta.dirname, "..");
const shots = path.join(root, "docs/screenshots");
const tmp = await mkdtemp(path.join(os.tmpdir(), "buddy-bets-"));
await mkdir(shots, { recursive: true });
const PORT = 5287;
const URL_ = `http://127.0.0.1:${PORT}/`;
const server = spawn(process.execPath, [path.join(root, "scripts/serve.mjs"), "--port", String(PORT)], { cwd: root, env: { ...process.env, BUDDY_DATA_DIR: path.join(root, "tests/fixtures/nfl") } });
await new Promise((ok) => server.stdout.once("data", ok));
const browser = await chromium.launch();
const problems = [];
const results = [];
const only = process.argv[2];

async function fresh(o = {}) {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce", ...o });
  await c.grantPermissions(["clipboard-read", "clipboard-write"], { origin: URL_ }).catch(() => {});
  const p = await c.newPage();
  p.on("console", (m) => { if ((m.type() === "error" || m.type() === "warning") && !m.location().url.includes("/api/")) problems.push(m.text()); });
  p.on("pageerror", (e) => problems.push(e.message));
  p.setDefaultTimeout(8000);
  await p.goto(URL_);
  return p;
}
async function check(name, f) {
  if (only && !name.includes(only)) return;
  try { await f(); results.push([true, name]); console.log(`pass  ${name}`); } catch (e) { results.push([false, name]); console.log(`FAIL  ${name}\n      ${String(e.message).split("\n").slice(0, 6).join("\n      ")}`); }
}
const btn = (p, name, exact = false) => p.getByRole("button", { name, exact });
const tab = (p, name) => p.getByRole("navigation").getByRole("link", { name }).click();
const quiet = (p) => p.waitForFunction(() => !document.querySelector(".toast span"));
const snap = async (p, name, full = false) => { await quiet(p); await p.evaluate(() => { if (!document.querySelector("dialog[open]")) document.activeElement?.blur(); }); await p.screenshot({ path: path.join(shots, name), fullPage: full }); };
const priced = (p) => p.waitForFunction(() => document.querySelector(".board .card") && !document.querySelector(".board").innerText.includes("pricing"));
const demo = async (p) => { await btn(p, /Try the demo/).click(); await priced(p); };
const odds = async (p) => (await p.locator(".odds").allInnerTexts()).map((x) => x.trim());
const setLine = async (p, v) => { await p.fill("#line", v); };
const openKez = async (p) => { await btn(p, /Change the line: Kez Arrowood against Nico Farraday, Receiving yards/).click(); await p.locator(".odds").first().waitFor(); };

await check("paste two rosters, add projections, price a matchup from nothing", async () => {
  const p = await fresh();
  await btn(p, "Add your roster").click();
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
  assert.equal(await p.locator(".px").count(), 0);
  await tab(p, "Builder");
  await p.locator(".sidebox.a").getByRole("button", { name: "Add a player" }).click();
  await btn(p, /Handsy Catcher/).click(); await btn(p, "Done").click();
  await p.locator(".sidebox.b").getByRole("button", { name: "Add a player" }).click();
  await btn(p, /Other Receiver/).click(); await btn(p, "Done").click();
  assert.equal(await p.locator(".odds").count(), 0);
  for (const [mean, sd] of [["70", "30"], ["55", ""]]) {
    await btn(p, "Add projections").click();
    await p.getByLabel("Receiving yards projection").fill(mean);
    if (sd) await p.getByLabel("Receiving yards spread").fill(sd); else await btn(p, /Fill missing spreads/).click();
    await btn(p, "Save", true).click();
  }
  assert.equal((await odds(p)).length, 2);
  await p.getByText("Projection only").first().waitFor();
});

await check("CSV import, bad CSV and roster file round trip", async () => {
  const p = await fresh();
  await btn(p, "Add your roster").click();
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
  if (document.documentElement.scrollWidth > innerWidth) out.push(`page is ${document.documentElement.scrollWidth}px wide in ${innerWidth}: ${[...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.chips')).slice(0, 3).map((e) => e.outerHTML.slice(0, 90)).join(' | ')}`);
  for (const e of scope.querySelectorAll("button, a[href], input, select, textarea, summary")) {
    const r = e.getBoundingClientRect(); if (!r.width || e.closest(".skip")) continue;
    const name = e.getAttribute("aria-label") || e.labels?.[0]?.textContent || e.textContent; if (!name?.trim()) out.push(`no name: ${e.outerHTML.slice(0, 80)}`);
    const box = e.type === "checkbox" ? e.closest("label").getBoundingClientRect() : r; if (box.height < 40) out.push(`small target ${Math.round(box.width)}x${Math.round(box.height)}: ${name?.trim().slice(0, 40)}`);
  }
  for (const e of scope.querySelectorAll("main *, nav *, dialog *, aside *")) {
    if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || !e.getClientRects().length || e.closest(".sr, svg, option, :disabled")) continue;
    let bg = null; for (let n = e; n; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.length === 3 || c[3] > 0) { bg = c; break; } }
    const a = lum(rgb(getComputedStyle(e).color)); const b = lum(bg ?? [12, 20, 34]); const k = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); if (k < 4.5) out.push(`contrast ${k.toFixed(2)}: ${e.textContent.trim().slice(0, 30)}`);
    if (parseFloat(getComputedStyle(e).fontSize) < 12) out.push(`tiny text: ${e.textContent.trim().slice(0, 30)}`);
  }
  return [...new Set(out)];
};
const shot = (n) => path.join(root, "tests/fixtures/shots", n);
await check("one matchup screenshot fills both real rosters and suggests bets", async () => {
  const p = await fresh();
  const asked = []; p.on("request", (r) => asked.push(r.url()));
  await btn(p, "Add your roster").click();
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
  assert.ok((await p.locator(".card").count()) >= 8); assert.ok(await p.getByText(/Last \d games?: /).count());
  await snap(p, "phone-real-matchups.png");
  await btn(p, "Change the line", false).first().click(); await p.locator(".odds").first().waitFor(); assert.equal((await odds(p)).length, 2); await p.getByText("How this was priced").click(); await p.getByText("last 10 games this season").waitFor();
  assert.ok(asked.every((u) => u.startsWith(URL_) || u.startsWith("blob:") || u.startsWith("data:")), "stayed on this site");
  assert.ok(!(await p.evaluate(() => JSON.stringify(localStorage))).includes("data:image"));
});

await check("single-roster screenshots in two styles, with bench", async () => {
  for (const n of ["dark-list.png", "light-short.png"]) {
    const p = await fresh(); await btn(p, "Add your roster").click(); await p.getByLabel("Choose screenshots").setInputFiles(shot(n)); await p.getByText("Found 10 players").waitFor({ timeout: 60000 }); await btn(p, "Save roster").click(); await p.getByText("8 active, 2 bench").waitFor(); await p.getByText("10 of 10 for week 17").waitFor();
  }
});

await check("several screenshots at once, one more later, and a bad file in the mix", async () => {
  const p = await fresh(); await btn(p, "Add your roster").click();
  await p.getByLabel("Choose screenshots").setInputFiles([shot("scroll-top.png"), path.join(tmp, "fake.png"), shot("scroll-bottom.png")]);
  await p.getByText("Found 10 players").waitFor({ timeout: 60000 }); await p.getByText("fake.png: Use a PNG").waitFor(); assert.equal(await p.locator(".shots img").count(), 2); assert.equal(await p.locator(".edit-rows li").count(), 10);
  await p.locator(".edit-rows li").nth(0).getByLabel("Player 1 slot").selectOption("SF");
  await p.getByLabel("Add more screenshots").setInputFiles(shot("two-teams.png")); await p.getByText("Found two teams, with 8 more players").waitFor({ timeout: 60000 });
  assert.equal(await p.locator(".edit-rows li").count(), 10); assert.equal(await p.getByLabel("Player 1 slot").inputValue(), "SF"); assert.deepEqual(await p.evaluate(audit), []); await snap(p, "phone-many-screenshots.png");
  await btn(p, "Save and check the other team").click(); await p.getByText("other team from your screenshots").waitFor(); assert.equal(await p.locator(".shots img").count(), 3); assert.equal(await p.locator(".edit-rows li").count(), 8); assert.ok(await p.locator(".shots img").first().evaluate((i) => i.naturalWidth > 0));
});

const wake = (p) => p.evaluate(() => window.dispatchEvent(new Event("focus")));
await check("two phones: usernames, invite link, a live challenge, and one shared score", async () => {
  const a = await fresh(); const b = await fresh();
  await a.goto(`${URL_}#buddies`); await a.getByLabel("Username").fill("a!"); await btn(a, "Claim username").click(); await a.getByText("Use 3 to 20 letters").waitFor(); await a.getByLabel("Username").fill("Jordan"); await btn(a, "Claim username").click();
  const code = await a.locator(".recovery").innerText(); assert.ok(await btn(a, "Done").isDisabled()); await a.getByLabel("I saved it").check(); assert.deepEqual(await a.evaluate(audit), []); await btn(a, "Done").click();
  await a.waitForFunction(() => document.querySelector("input[readonly]")?.value.includes("#join-")); const link = await a.getByLabel("Your invite link").inputValue(); await snap(a, "phone-invite.png");
  await b.goto(link); await b.getByText("Jordan wants to compete with you").waitFor(); await snap(b, "phone-invited.png"); await b.getByLabel("Username").fill("Sam"); await btn(b, "Join Jordan").click(); await b.getByLabel("I saved it").check(); await btn(b, "Done").click(); await b.getByText("You're 0 and 0 against Jordan").waitFor();
  await tab(a, "Rosters"); await btn(a, "Add your roster").click(); await btn(a, "Paste").click(); await a.getByLabel("Roster text").fill("WR Ja'Marr Chase CIN\nWR Justin Jefferson MIN"); await btn(a, "Check players").click(); await btn(a, "Save roster").click(); await a.getByText("2 of 2").waitFor();
  await a.locator(".mini", { hasText: "Week" }).locator("select").selectOption("16"); await tab(a, "Builder");
  for (const [k, n] of [["a", /Ja'Marr Chase/], ["b", /Justin Jefferson/]]) { await a.locator(`.sidebox.${k}`).getByRole("button", { name: "Add a player" }).click(); await btn(a, n).last().click(); await btn(a, "Done").click(); }
  await setLine(a, "20.5"); await btn(a, "Create and share").click(); await snap(a, "phone-send.png"); await btn(a, "Send to Sam").click(); await a.getByText("Waiting for Sam to answer").waitFor();
  await wake(b); await b.waitForTimeout(300); await b.waitForTimeout(5200); await wake(b); await tab(b, "Challenges"); await b.getByText("Your move").first().click(); await b.getByText("Jordan sent you this. You have Justin Jefferson").waitFor(); await snap(b, "phone-incoming.png"); assert.deepEqual(await b.evaluate(audit), []);
  await btn(b, "Accept", true).click(); await b.getByText("Accepted", { exact: true }).waitFor(); assert.equal(await btn(b, "Delete").count(), 0);
  await a.waitForTimeout(5200); await wake(a); await a.getByText("Accepted", { exact: true }).waitFor(); await btn(a, "Enter final stats").click(); await btn(a, "Fill from NFL stats").click(); await a.getByText("Filled in from NFL stats").waitFor(); await btn(a, "Check stats").click(); await btn(a, "Yes, send to Sam").click(); await a.getByText("It counts once Sam confirms").waitFor();
  await b.waitForTimeout(5200); await wake(b); await b.getByText("Jordan says:").waitFor(); await btn(b, "Confirm result").click(); await b.getByText("Sam wins", { exact: true }).or(b.getByText("Jordan wins", { exact: true })).waitFor();
  await a.waitForTimeout(5200); await wake(a); await a.locator(".ticket .status.settled").waitFor(); const said = async (p) => (await p.locator(".bigside.won").innerText()).split("\n")[0]; assert.equal(await said(a), await said(b));
  await a.goto(`${URL_}#buddies`); await b.goto(`${URL_}#buddies`); const sa = await a.locator(".card .odds").allInnerTexts(); const sb = await b.locator(".card .odds").allInnerTexts(); assert.deepEqual(sa, [...sb].reverse()); assert.deepEqual([...sa].sort(), ["0", "10"]); await snap(a, "phone-buddies.png"); assert.deepEqual(await a.evaluate(audit), []);
  const c = await fresh(); await c.goto(`${URL_}#buddies`); await btn(c, "I already have one").click(); await c.getByLabel("Username").fill("jordan"); await c.getByLabel("Recovery code").fill("nope"); await btn(c, "Get back in").click(); await c.getByText("don't match").waitFor(); await c.getByLabel("Recovery code").fill(code); await btn(c, "Get back in").click(); await c.getByText(/against Sam/).waitFor(); await tab(c, "Challenges"); await c.locator(".slip").first().waitFor(); assert.equal(await c.locator(".slip").count(), 1);
  await c.goto(`${URL_}#buddies`); await c.getByText("Your username", { exact: true }).click(); await btn(c, "Sign out").click(); await btn(c, "Sign out").last().click(); await btn(c, "Claim username").waitFor(); await tab(c, "Challenges"); assert.equal(await c.locator(".slip").count(), 0);
  await b.getByPlaceholder("Or type a username").fill("nobody_here"); await btn(b, "Send request").click(); await b.getByText("Nobody has that username").waitFor();
});

await check("typed names are corrected, typed numbers are kept, missing players explained", async () => {
  const p = await fresh(); await btn(p, "Add your roster").click(); await btn(p, "Paste").click(); await p.waitForTimeout(1200);
  await p.getByLabel("Roster text").fill("WR Justin Jeferson MIN\nQB Testy McPass BUF"); await btn(p, "Check players").click();
  assert.equal(await p.getByLabel("Player 1 name").inputValue(), "Justin Jefferson"); await p.getByText("Read as “Justin Jeferson”").waitFor(); await p.getByText("Not found among 2026 players").waitFor();
  await btn(p, "Save roster").click(); await p.getByText("1 of 2 for week 17").waitFor(); await btn(p, "Edit My team").click(); await p.getByText("from season stats").waitFor();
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
  const p = await fresh(); await btn(p, "Add your roster").click(); await btn(p, "Paste").click(); await p.getByLabel("Roster text").fill("WR Ja'Marr Chase CIN\nWR Justin Jefferson MIN"); await btn(p, "Check players").click(); await btn(p, "Save roster").click(); await p.getByText("2 of 2").waitFor();
  await p.locator(".mini", { hasText: "Week" }).locator("select").selectOption("16"); await tab(p, "Builder");
  for (const [k, n] of [["a", /Ja'Marr Chase/], ["b", /Justin Jefferson/]]) { await p.locator(`.sidebox.${k}`).getByRole("button", { name: "Add a player" }).click(); await btn(p, n).last().click(); await btn(p, "Done").click(); }
  await p.locator(".odds").first().waitFor(); await btn(p, "Create and share").click(); await btn(p, "Close").click(); await btn(p, /accepts/).click(); await btn(p, "Enter final stats").click(); await btn(p, "Fill from NFL stats").click(); await p.getByText("Filled in from NFL stats").waitFor();
  assert.equal(await p.getByLabel("Receiving yards").nth(0).inputValue(), "30"); assert.equal(await p.getByLabel("Receiving yards").nth(1).inputValue(), "59"); await btn(p, "Check and settle").click(); await btn(p, "Yes, record it").click(); await p.locator(".ticket .status.settled").waitFor();
});

await check("without a text reader, the screenshot falls back to typing and says so", async () => {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p = await c.newPage();
  p.on("pageerror", (e) => problems.push(e.message));
  await p.goto(pathToFileURL(path.join(root, "dist/buddy-bets.html")).href);
  await btn(p, "Add your roster").click();
  await p.getByText("can't read pictures by itself").waitFor();
  await p.getByLabel("Choose screenshots").setInputFiles(path.join(root, "public/icon-192.png"));
  await p.getByText("nothing was filled in").waitFor();
  assert.deepEqual(await p.locator(".edit-rows li > input:first-child").evaluateAll((x) => x.map((i) => i.value)), ["", "", ""]);
});

await check("board shows 1v1 and 2v1, filters, bench and search", async () => {
  const p = await fresh(); await demo(p);
  await snap(p, "phone-matchups.png");
  const who = await p.locator(".side .who b").allInnerTexts();
  assert.ok(who.some((x) => x.includes(" + ")) && who.some((x) => !x.includes(" + ")));
  await p.getByText("Market-anchored, demo").first().waitFor(); await p.getByText("Projection only, demo").first().waitFor();
  assert.ok(!who.join().includes("Quarrant"));
  await btn(p, "Rushing", true).click(); await priced(p);
  assert.ok((await p.locator(".card h2").allInnerTexts()).every((x) => /rush|carr/i.test(x)));
  for (const c of ["Player vs Player", "Group vs Group", "Fantasy Points", "Yardage", "Touchdowns", "Receptions", "Passing", "Other"]) { await btn(p, c, true).click(); await priced(p); }
  await btn(p, "Suggested", true).click();
  await p.getByText("Search and filter").click();
  await p.getByLabel("Include bench").check(); await p.getByLabel("Search players").fill("quarrant"); await priced(p);
  assert.ok((await p.locator(".card").allInnerTexts()).every((x) => x.includes("Quarrant")));
  await p.getByLabel("Search players").fill("zzz"); await p.getByText("No matchups fit").waitFor();
});

await check("the line accepts any number and reprices, with no bogus odds on bad input", async () => {
  const p = await fresh(); await demo(p); await openKez(p);
  assert.deepEqual(await odds(p), ["+100", "+100"]);
  const chance = async () => parseFloat((await p.locator(".price.a span").first().innerText()).replace(/[<>]/, ""));
  const seen = {};
  for (const v of ["29.5", "34.5", "34.125", "0", "-7.75"]) { await setLine(p, v); seen[v] = await chance(); }
  assert.ok(seen["34.5"] > seen["29.5"] && seen["34.125"] <= seen["34.5"] && seen["34.125"] > seen["0"] && seen["0"] > seen["-7.75"], JSON.stringify(seen));
  await setLine(p, "34.125"); assert.equal(await p.inputValue("#line"), "+34.125");
  for (const v of ["", "abc", "NaN", "Infinity", "-", "1.2.3"]) { await setLine(p, v); assert.equal(await p.locator(".odds").count(), 0, v); assert.equal(await p.locator("#line-help.err").count(), 1, v); }
  await setLine(p, "999999999999"); assert.deepEqual(await odds(p), ["Near lock", "Long shot"]); await p.getByText(">99.9% to win").waitFor(); await p.getByText("off this chart").waitFor();
  await setLine(p, "-1e30"); assert.deepEqual(await odds(p), ["Long shot", "Near lock"]);
  await setLine(p, "30"); await p.getByText(/chance of a push/).waitFor();
  await setLine(p, "34.5"); const before = await odds(p);
  await btn(p, "Swap sides").click(); assert.equal(await p.inputValue("#line"), "-34.5"); assert.deepEqual(await odds(p), before.reverse());
  await btn(p, "Reset to quoted line").click(); assert.equal(await p.inputValue("#line"), "-29.5");
  await btn(p, /Raise the line/).click(); assert.equal(await p.inputValue("#line"), "-24.5");
  await p.getByLabel("Slide the line").focus(); await p.keyboard.press("ArrowRight"); assert.notEqual(await p.inputValue("#line"), "-24.5");
  const box = await p.locator(".fieldchart svg").boundingBox(); await p.locator(".fieldchart svg").click({ position: { x: box.width * 0.8, y: 60 } }); assert.ok(Math.abs(Number(await p.inputValue("#line")) % 1) === 0.5);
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
  await p.locator("summary", { hasText: "Market quote" }).click();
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
  await btn(p, "Create and share").click();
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
  await btn(p, "New revision").click(); await setLine(p, "35"); await btn(p, "Create and share").click(); await btn(p, "Close").click(); await btn(p, "Void", true).click(); await btn(p, "Void challenge").click(); await p.getByText("Give a reason for voiding").waitFor(); await p.getByLabel("Reason").fill("Postponed"); await btn(p, "Void challenge").click(); await p.getByText("Voided: Postponed").waitFor();
  await p.goto(`${URL_}#results`); await btn(p, "Demo", true).click();
  const row = (await p.locator("tbody tr", { hasText: "Demo friend" }).innerText()).split(/\s+/).slice(-6); assert.deepEqual(row, ["10", "1", "0", "0", "1", "0"]);
  await btn(p, "Your challenges").click(); await p.getByText("No results yet").waitFor();
  await p.reload(); await tab(p, "Challenges"); await p.locator(".slip").first().waitFor(); assert.equal(await p.locator(".slip").count(), 2);
  const q = await fresh(); await tab(q, "Challenges"); await btn(q, "Import a challenge").click(); await q.getByLabel("Challenge code").fill("{oops"); await btn(q, "Import", true).click(); await q.getByText("isn't valid JSON").waitFor();
  await q.getByLabel("Challenge code").fill(code); await btn(q, "Import", true).click(); await q.locator(".slip").first().waitFor(); assert.equal(await q.locator(".slip").count(), 1);
});

await check("drafts can be edited in place; whole-number lines push", async () => {
  const p = await fresh(); await demo(p); await openKez(p); await setLine(p, "30"); await btn(p, "Save draft").click(); await setLine(p, "31"); await btn(p, "Update draft").click();
  await tab(p, "Challenges"); assert.equal(await p.locator(".slip").count(), 1); await p.locator(".slip").click(); await btn(p, "Edit", true).click(); await setLine(p, "30"); await btn(p, "Create and share").click(); await btn(p, "Close").click(); await btn(p, "Demo friend accepts").click();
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

for (const [w, h, label] of [[390, 844, "phone"], [768, 1024, "tablet"], [1440, 900, "desktop"]]) await check(`${label} ${w}x${h}: every screen fits, is labeled, readable and tappable`, async () => {
  const p = await fresh({ viewport: { width: w, height: h } }); const bad = [];
  const look = async (n) => { bad.push(...(await p.evaluate(audit)).map((x) => `${n}: ${x}`)); };
  await look("welcome"); if (label === "phone") await snap(p, "phone-welcome.png"); await demo(p); await btn(p, "Save draft").first().click(); await look("matchups"); if (label !== "phone") await snap(p, `${label}-matchups.png`);
  await openKez(p); await setLine(p, "34.5"); for (const d of await p.locator("details.why summary").all()) await d.click(); await look("builder"); if (label !== "phone") await snap(p, `${label}-builder.png`, true);
  await p.locator(".sidebox.a").getByRole("button", { name: "Add another" }).click(); await look("picker"); await p.keyboard.press("Escape"); await btn(p, /Kez Arrowood, edit projection/).click(); await look("projections"); if (label === "phone") await snap(p, "phone-projections.png"); await btn(p, "Cancel").click();
  await btn(p, "Create and share").click(); await look("share"); await btn(p, "Close").click(); await p.getByText("Rules and history").click(); await look("challenge"); await btn(p, "Demo friend accepts").click(); await btn(p, "Enter final stats").click(); await look("settle"); await btn(p, "Cancel").click();
  await p.goto(`${URL_}#rosters`); await look("rosters"); await btn(p, "Edit Red Zone").click(); await look("roster"); await btn(p, "All rosters").click(); await btn(p, "Add your roster").click(); await p.waitForTimeout(200); await look("import"); for (const m of ["Paste", "CSV", "Type"]) { await btn(p, m, true).click(); await look(m); } await btn(p, "Start a blank roster").click(); await look("review");
  await p.goto(`${URL_}#calculator`); await look("calculator"); await p.goto(`${URL_}#buddies`); await look("buddies"); if (label === "phone") { await tab(p, "More"); await look("more"); } await p.goto(`${URL_}#challenges`); await look("challenges"); await p.goto(`${URL_}#results`); await btn(p, "Demo", true).click(); await look("results"); await snap(p, `${label}-results.png`); await p.goto(`${URL_}#settings`); await btn(p, "Add a bonus").click(); await look("settings");
  assert.deepEqual([...new Set(bad)], []);
});

await check("keyboard only: skip link, open a card, change the line, focus returns", async () => {
  const p = await fresh(); await demo(p); await p.reload(); await priced(p); await p.keyboard.press("Tab"); assert.equal(await p.evaluate(() => document.activeElement.textContent), "Skip to content"); await p.keyboard.press("Enter"); assert.equal(await p.evaluate(() => document.activeElement.id), "main");
  const b = btn(p, /Change the line: Kez Arrowood against Nico/); await b.focus(); assert.notEqual(await b.evaluate((e) => getComputedStyle(e).outlineStyle), "none"); await p.keyboard.press("Enter"); await p.locator("#line").focus(); await p.keyboard.type("12.5"); assert.equal(await p.inputValue("#line"), "+12.5");
  const add = p.locator(".sidebox.a").getByRole("button", { name: "Add another" }); await add.focus(); await p.keyboard.press("Enter"); assert.ok(await p.evaluate(() => !!document.activeElement.closest("dialog"))); await p.keyboard.press("Escape"); assert.ok(await add.evaluate((e) => e === document.activeElement));
});

await check("no console errors or warnings anywhere above", async () => { assert.deepEqual([...new Set(problems)], []); });
await browser.close();
server.kill();
const failed = results.filter(([ok]) => !ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
