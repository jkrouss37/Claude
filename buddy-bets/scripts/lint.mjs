// Project rules that the compiler doesn't cover. Not a replacement for ESLint.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
const RULES = [
  [/dangerouslySetInnerHTML|\.innerHTML\s*=|document\.write/, "Render text through React, never as markup"],
  [/\beval\(|new Function\(/, "No dynamic code"], [/console\.(log|debug)|\bdebugger\b/, "Remove debugging output"],
  [/:\s*any\b|as any\b|<any>/, "No any"], [/@ts-(ignore|nocheck)/, "Fix the type instead"],
  [/https?:\/\/(?!openfontlicense|github\.com\/nflverse)/, "No remote addresses in app code"], [/(api[_-]?key|secret|password)\s*[:=]\s*["'][^"']+/i, "No credentials"],
  [/\b(alert|confirm|prompt)\(/, "Use in-app dialogs"], [/[ \t]+$/, "Trailing space"],
];
let bad = 0;
let files = 0;
for (const f of await readdir("src", { recursive: true })) {
  if (!/\.tsx?$/.test(f)) continue;
  files++;
  const text = await readFile(path.join("src", f), "utf8");
  text.split("\n").forEach((l, i) => { for (const [re, why] of RULES) if (re.test(l)) { bad++; console.error(`src/${f}:${i + 1} ${why}`); } });
  if (/^(domain|engine)\//.test(f) && /from "(react|.*\/(ui|state)\/)/.test(text)) { bad++; console.error(`src/${f} Domain and engine code can't import UI or state`); }
}
console.log(`${files} files checked, ${bad} problem${bad === 1 ? "" : "s"}`);
process.exit(bad ? 1 : 0);
