import { readFileSync, writeFileSync } from "node:fs";

const read = name => readFileSync(new URL(name, import.meta.url), "utf8");
const modules = ["drift-core", "drift-audio", "drift-player"].map(name =>
  // These modules use a single line for each import and export.
  read(`src/${name}.mjs`).replace(/^(import |export \{).+;\n/gm, "")
);
const page = read("src/drift.html")
  .replace("/* DRIFT_STYLES */", () => read("src/drift.css"))
  .replace("/* DRIFT_SCRIPTS */", () => "\n" + modules.join("\n"));
writeFileSync(new URL("Drift.html", import.meta.url), page);
