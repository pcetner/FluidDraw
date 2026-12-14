// Writes menus.md from menus.js. Run: node docs/ui/write-menus.mjs
import { writeFileSync } from "node:fs";
import "./menus.js";

const out = [
  "# FluidDraw menus and panels",
  "",
  "This list is a proposal. Peter has not accepted it yet. `write-menus.mjs` writes this file from `menus.js`, so change `menus.js` and not this file.",
  "",
  "Open `docs/ui/index.html` in a browser to see each menu in place.",
];
for (const { group, items } of globalThis.MENUS) {
  out.push("", `## ${group}`, "", "| Menu | What it is for | Where it sits | How it appears | How it disappears | What it looks like | Build step |", "|---|---|---|---|---|---|---|");
  for (const m of items) out.push(`| **${m.name}** | ${m.what} | ${m.where} | ${m.opens} | ${m.closes} | ${m.look} | ${m.step} |`);
}
writeFileSync(new URL("./menus.md", import.meta.url), out.join("\n") + "\n");
