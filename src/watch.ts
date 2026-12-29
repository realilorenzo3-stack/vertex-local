// Cosa cambia nel progetto mentre gira un comando: serve ad annullare, mostrare e verificare anche le modifiche fatte da uno script.
import fs from "node:fs";
import path from "node:path";
import { projectFiles } from "./search.ts";

const MAX_FILES = 6000, MAX_ONE = 2e6, MAX_ALL = 60e6;
export interface Change { rel: string; before: Buffer | null; after: string }
interface Held { m: number; s: number; b?: Buffer }
/** Tiene in memoria i file del progetto, rileggendo solo quelli cambiati dall'ultima volta. Oltre i limiti non segue nulla: meglio non rallentare. */
export class Watch {
  private held = new Map<string, Held>(); private root: string; private on = false;
  constructor(root: string) { this.root = fs.realpathSync(root); }
  private stats(): Map<string, { m: number; s: number }> | undefined {
    const l = projectFiles(this.root); if (l.length > MAX_FILES) return undefined;
    const out = new Map<string, { m: number; s: number }>(); for (const f of l) try { const s = fs.statSync(path.join(this.root, f)); if (s.isFile()) out.set(f, { m: s.mtimeMs, s: s.size }); } catch {} return out;
  }
  before(): void {
    const now = this.stats(); this.on = !!now; if (!now) { this.held.clear(); return; } let all = 0; const next = new Map<string, Held>();
    for (const [f, x] of now) { const h = this.held.get(f); let b = h && h.m === x.m && h.s === x.s ? h.b : undefined; if (!b && x.s <= MAX_ONE && all + x.s <= MAX_ALL) try { b = fs.readFileSync(path.join(this.root, f)); } catch {} if (b) all += b.length; next.set(f, { ...x, b }); }
    this.held = next;
  }
  after(): Change[] {
    if (!this.on) return []; const now = this.stats(); if (!now) return []; const out: Change[] = [], text = (f: string) => { try { return fs.readFileSync(path.join(this.root, f)); } catch { return undefined; } };
    for (const [f, x] of now) { const h = this.held.get(f); if (h && h.m === x.m && h.s === x.s) continue; if (x.s > MAX_ONE || (h && !h.b)) continue; const b = text(f); if (!b || h?.b?.equals(b)) continue; out.push({ rel: f, before: h ? h.b! : null, after: b.toString("utf8") }); }
    for (const [f, h] of this.held) if (!now.has(f) && h.b && !fs.existsSync(path.join(this.root, f))) out.push({ rel: f, before: h.b, after: "" });
    return out.slice(0, 400);
  }
}
