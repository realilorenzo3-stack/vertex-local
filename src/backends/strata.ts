// Strata, se è installato: Vertex avvia il suo server con la configurazione già presente.
import crypto from "node:crypto";
import path from "node:path";
import { DIRS } from "../config.ts";
import { tr } from "../lingua.ts";
import { strataControl } from "../models.ts";
import { client, type Backend, type Open } from "./types.ts";
import { freePort, launch } from "./process.ts";

export async function openStrata(o: Open): Promise<Backend> {
  const c = strataControl(); if (!c) throw new Error(tr("Strata non è installato"));
  const port = await freePort(), key = crypto.randomBytes(24).toString("hex"), url = "http://127.0.0.1:" + port, http = client(url, key);
  const proc = await launch({ exe: path.join(c, "python", "python.exe"), cwd: c, url, onExit: o.onExit, signal: o.signal, env: { ...process.env, STRATA_API_KEY: key }, ready: j => j.loaded !== false,
    args: [path.join(c, "serve", "server.py"), "--engine", "strata", "--config", o.model.path, "--host", "127.0.0.1", "--port", String(port), "--slot-save-path", DIRS.kv] });
  const props = await http.json("/props").catch(() => ({}));
  return {
    label: "Strata " + path.basename(c), ctx: props.default_generation_settings?.n_ctx || o.ctx, ...proc,
    caps: { slots: true, tokenize: true, grammar: false, levels: ["none", "low", "medium", "high"], effort: true, resize: true },
    chat: (b, s) => http.raw("/v1/chat/completions", b, s),
    count: async t => (await http.json("/v1/tokenize", { content: t })).count,
    save: async f => { await http.json("/slots/0?action=save", { filename: f }, AbortSignal.timeout(60000)); },
    restore: async f => (await http.json("/slots/0?action=restore", { filename: f }, AbortSignal.timeout(60000)))?.n_restored || 0,
  };
}
