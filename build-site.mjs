import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import "./build.mjs";
import "./build-quest.mjs";

function writePages(directory) {
  const target = new URL(directory, import.meta.url);
  mkdirSync(new URL("quest/", target), { recursive: true });
  copyFileSync(new URL("Drift.html", import.meta.url), new URL("index.html", target));
  copyFileSync(new URL("quest/index.html", import.meta.url), new URL("quest/index.html", target));
}

writePages("dist/");

if (process.argv.includes("--pages")) {
  const player = new URL("docs/play/", import.meta.url);
  mkdirSync(player, { recursive: true });
  copyFileSync(new URL("dist/index.html", import.meta.url), new URL("index.html", player));
}

if (process.argv.includes("--vercel")) {
  writePages(".vercel/output/static/");
  const config = {
    version: 3,
    routes: [
      { src: "^/$", dest: "/index.html" },
      { src: "^/quest/?$", dest: "/quest/index.html" },
      { handle: "filesystem" },
    ],
  };
  writeFileSync(new URL(".vercel/output/config.json", import.meta.url), JSON.stringify(config, null, 2) + "\n");
}
