// Quanta memoria della scheda serve a un modello che nessuno ha misurato (schede con memoria propria: per i Mac c'è piano.ts).
// Lo dice il motore stesso: "llama-server fit-params" prepara il modello senza caricarlo, in mezzo secondo, e scrive quanto occupano pesi, contesto e calcoli.
// Controllato con i cinque modelli a esperti misurati a mano: fra il conto e la misura ci sono sempre fra 50 e 330 MB, quelli che il driver tiene per sé.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DIRS } from "../config.ts";
import { type Model, type Weights } from "../models.ts";

/** MB sulla scheda con una finestra: pesi (senza gli esperti, se sono in RAM), contesto a 8 bit, calcoli. */
export type Punto = [ctx: number, pesi: number, kv: number, calcoli: number];
/** Un blocco di lettura, i livelli copiati in anticipo e il conto a due finestre: in mezzo cresce in linea retta. */
export interface Blocco { ub: number; ahead: number; punti: [Punto, Punto] }
type M = Pick<Model, "path" | "moe" | "engram" | "ctxTrain">;

const DRIVER = 330, DRIVER_DENSI = 130, OTTO = .53125; // MB fuori dal conto, i più alti fra quelli misurati; quota del contesto a 8 bit rispetto a 16
/** I blocchi da provare, dal più veloce al più piccolo. disco: gli esperti non stanno in RAM, e copiarli in anticipo non serve. Densi: 512, oppure 256 se così entrano anche le bozze. */
const BLOCCHI: [number, number][] = [[4096, 2], [4096, 1], [3072, 1], [2048, 1], [2048, 0], [1024, 0], [512, 0]];
const blocchi = (m: M, disco: boolean): [number, number][] => !m.moe ? [[512, 0], [256, 0]] : BLOCCHI.filter(([, a]) => !disco || !a);
/** MB che servono sulla scheda, esperti esclusi. */
export function serve(b: Blocco, ctx: number, otto: boolean, esperti = true): number {
  const [x, y] = b.punti, q = y[0] === x[0] ? 0 : (ctx - x[0]) / (y[0] - x[0]), a = (i: 1 | 2 | 3) => Math.max(0, x[i] + (y[i] - x[i]) * q); return a(1) + a(2) / (otto ? 1 : OTTO) + a(3) + (esperti ? DRIVER : DRIVER_DENSI);
}
/** Il conto senza chiedere al motore: per i modelli ancora da scaricare e per quelli che il motore non sa stimare. Prudente: per ogni blocco vale il modello misurato che ne vuole di più. */
export function stimato(m: M, w: Weights, disco: boolean): Blocco[] {
  const MB: Record<string, number> = { "4096/2": 1740, "4096/1": 1530, "3072/1": 1300, "2048/1": 1110, "2048/0": 1050, "1024/0": 880, "512/0": 720 };
  // Senza una tabella d'uscita propria il modello usa quella delle parole, che allora sta anche sulla scheda.
  const pesi = m.moe ? w.rest : w.rest - ((w.head || 0) > 1 ? w.emb || 0 : 0), kv = (c: number) => (w.kvPerToken * c / 2 ** 20 + w.kvFixed) * OTTO;
  return blocchi(m, disco).map(([ub, ahead]) => { const mb = m.moe ? MB[ub + "/" + ahead] - DRIVER : ub > 256 ? 400 : 300, p = (c: number): Punto => [c, pesi, kv(c), mb + Math.max(0, c / 65536 - 1) * 450]; return { ub, ahead, punti: [p(16384), p(65536)] }; });
}

const FILE = path.join(DIRS.data, "conti.json"), note = (): Record<string, Punto> => { try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return {}; } };
/** "CUDA0 pesi contesto calcoli", in MB. Con due schede vale la somma. La riga Host è la RAM. */
export function leggiConto(out: string, ctx: number, cache: number): Punto | undefined {
  const r = [...out.matchAll(/^(\S+) (\d+) (\d+) (\d+)\s*$/gm)], g = r.filter(x => x[1] !== "Host"); if (!g.length || g.length === r.length) return;
  const s = (i: number) => g.reduce((t, x) => t + Number(x[i]), 0); return [ctx, s(2), Math.max(0, s(3) - cache), s(4)];
}
/** Chiede il conto al motore per ogni blocco, a due finestre, e se lo ricorda: dipende solo dal file e dal motore. undefined se il motore non sa farlo. */
export async function chiedi(exe: string, m: M, disco: boolean, env: Record<string, string> = {}, segno?: AbortSignal): Promise<Blocco[] | undefined> {
  const st = fs.statSync(m.path), base = [path.basename(path.dirname(exe)), path.basename(m.path), st.size, Math.round(st.mtimeMs)].join("|"), alta = Math.min(65536, m.ctxTrain || 65536), bassa = Math.min(8192, alta), n = note(), cache = m.moe ? 1024 : 0; let nuovi = 0;
  const lista = blocchi(m, disco), lavori = lista.flatMap(([ub, a]) => [bassa, alta].map(ctx => ({ ub, a, ctx, k: [base, ub, a, ctx].join("|") }))).filter(x => !n[x.k]);
  const uno = async (x: typeof lavori[number]) => {
    const out = await new Promise<string>(ok => execFile(exe, ["fit-params", "--fit-print", "on", "--offline", "-np", "1", "-m", m.path, "-c", String(x.ctx), "-ngl", "99", "-ub", String(x.ub), "-b", String(x.ub), "-ctk", "q8_0", "-ctv", "q8_0",
      ...(m.engram ? ["--lazy-mode", "on", "-ot", "per_layer_token_embd=CPU"] : []), ...(m.moe ? ["-cmoe", "--moe-cache-mib", String(cache)] : [])], { timeout: 30000, windowsHide: true, signal: segno, env: { ...process.env, VERTEX_SOLO_TESTO: "1", ...(m.moe ? { VERTEX_STORE: "1", VERTEX_AHEAD: String(x.a), ...env } : {}) } }, (e, o) => ok(e ? "" : String(o))));
    const p = leggiConto(out, x.ctx, cache); if (p) { n[x.k] = p; nuovi++; } return !!p;
  };
  // Il primo da solo: se il motore non conosce il comando, o il modello, non si insiste. Gli altri a tre alla volta.
  if (lavori.length && !await uno(lavori.shift()!)) return; await Promise.all([0, 1, 2].map(async () => { for (let x; x = lavori.shift(); ) await uno(x); }));
  if (nuovi) { const k = Object.keys(n); for (const x of k.slice(0, -400)) delete n[x]; try { fs.writeFileSync(FILE, JSON.stringify(n)); } catch {} }
  const p = (ub: number, a: number, c: number) => n[[base, ub, a, c].join("|")], r = lista.flatMap(([ub, ahead]) => { const x = p(ub, ahead, bassa), y = p(ub, ahead, alta); return x && y ? [{ ub, ahead, punti: [x, y] as [Punto, Punto] }] : []; }); return r.length ? r : undefined;
}
/** MB per leggere le immagini sulla scheda: il file che le interpreta più la sua memoria di lavoro (misurata: da 130 a 355 MB). */
export const occhi = (m: Pick<Model, "mmproj">) => { try { return m.mmproj ? fs.statSync(m.mmproj).size / 2 ** 20 + 400 : 0; } catch { return 1500; } };
