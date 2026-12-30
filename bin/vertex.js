#!/usr/bin/env node
// Prima di partire controlla che ci sia tutto: dopo un aggiornamento può mancare una libreria.
// Qui la lingua scelta non si sa ancora: ogni messaggio è nelle due lingue.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const qui = fileURLToPath(new URL("..", import.meta.url));
if (+process.versions.node.split(".")[0] < 24) { console.error(`Serve Node.js 24 o successivo, qui c'è la versione ${process.versions.node}. Si scarica da https://nodejs.org\nNode.js 24 or later is required, this is version ${process.versions.node}. Get it from https://nodejs.org`); process.exit(1); }
if (Object.keys(JSON.parse(fs.readFileSync(path.join(qui, "package.json"), "utf8")).dependencies).some(d => !fs.existsSync(path.join(qui, "node_modules", d)))) {
  console.error("Installo le librerie che mancano. Serve la rete, una volta sola.\nInstalling the missing libraries. This needs the network, just once."); const r = spawnSync("npm install --no-audit --no-fund", { cwd: qui, shell: true, stdio: ["ignore", 2, 2] });
  if (r.status) { console.error("Non ci sono riuscito. Prova a mano: npm install\nThat did not work. Try it by hand: npm install"); process.exit(1); }
}
await import("../src/cli.ts");
