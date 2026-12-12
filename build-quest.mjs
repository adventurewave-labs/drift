import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const read = name => readFileSync(new URL(name, import.meta.url), "utf8");
const source = ["drift-core", "drift-audio", "quest-playback", "quest-space", "quest-scene", "quest-player"]
  .map(name => read(`src/${name}.mjs`).replace(/^(import |export \{).+;\n/gm, ""))
  .join("\n");
mkdirSync(new URL("quest/", import.meta.url), { recursive: true });
writeFileSync(new URL("quest/index.html", import.meta.url),
  read("src/quest.html").replace("/* QUEST_SOURCE */", () => "\n" + source));
