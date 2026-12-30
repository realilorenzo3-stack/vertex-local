// Avvio e chiusura dei motori che Vertex gestisce come processi propri.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { DIRS } from "../config.ts";
import { tr } from "../lingua.ts";
import { sistema } from "../sistema/index.ts";

const PIDFILE = path.join(DIRS.data, "engine.pid");
export const freePort = () => new Promise<number>((ok, no) => { const s = net.createServer(); s.on("error", no); s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => ok(p)); }); });

/** Se Vertex è stato chiuso di colpo, il motore può essere rimasto acceso con la VRAM occupata. */
export function reapOrphan() {
  try {
    const { pid, exe } = JSON.parse(fs.readFileSync(PIDFILE, "utf8"));
    if (sistema.attivo(pid, exe)) sistema.chiudi(pid);
  } catch {}
  try { fs.unlinkSync(PIDFILE); } catch {}
}

/** Un programma che Windows non riesce ad avviare si chiude senza scrivere nulla: il motivo sta solo nel codice di uscita. */
export const perche = (codice: unknown): string => { const n = Number(codice) >>> 0; return n === 0xC000001D ? tr("il processore non ha le istruzioni AVX2") : n === 0xC0000135 ? tr("manca una sua libreria, forse tolta dall'antivirus") : !codice ? "" : tr`si chiude con errore ${n > 255 ? "0x" + n.toString(16) : codice}`; };
export interface Proc { alive(): boolean; finito(ms: number): Promise<boolean>; stop(): Promise<void>; kill(): void }
export async function launch(o: { exe: string; args: string[]; cwd?: string; env: NodeJS.ProcessEnv; url: string; onExit: (esito?: number | string | null) => void; signal?: AbortSignal; ready?: (j: any) => boolean }): Promise<Proc> {
  let log = "", failed = "";
  const p: ChildProcess = spawn(o.exe, o.args, { cwd: o.cwd, env: o.env, windowsHide: true, detached: sistema.gruppo, stdio: ["ignore", "pipe", "pipe"] });
  p.on("error", e => { failed = e.message; });
  if (p.pid) fs.writeFileSync(PIDFILE, JSON.stringify({ pid: p.pid, exe: o.exe }));
  const file = fs.createWriteStream(path.join(DIRS.logs, "motore.log")), sink = (d: Buffer) => { file.write(d); log = (log + d).slice(-8000); };
  p.stdout!.on("data", sink); p.stderr!.on("data", sink);
  let up = false; p.on("exit", (codice, segnale) => { if (up) o.onExit(segnale || codice); });
  // Le ultime righe, quelle che spiegano una chiusura improvvisa, arrivano anche dopo l'uscita: il registro si mette da parte quando è completo.
  p.on("close", () => file.end(() => { if (up) try { fs.copyFileSync(path.join(DIRS.logs, "motore.log"), path.join(DIRS.logs, "motore-caduta.log")); } catch {} }));
  const alive = () => p.exitCode === null && p.signalCode === null && !failed;
  const kill = () => { up = false; if (p.pid && alive()) sistema.chiudi(p.pid); try { fs.unlinkSync(PIDFILE); } catch {} };
  const stop = async () => { const gone = new Promise<void>(r => { if (!alive()) r(); else { p.once("exit", () => r()); setTimeout(r, 8000).unref(); } }); kill(); await gone; };
  // Quando cade, la connessione si interrompe subito, ma per liberare 5 GB di memoria il sistema può metterci anche un secondo: solo dopo arriva "exit".
  const finito = (ms: number) => alive() ? new Promise<boolean>(r => { const t = setTimeout(() => r(false), ms); p.once("exit", () => { clearTimeout(t); r(true); }); }) : Promise.resolve(true);
  const why = () => log.split("\n").filter(l => /error|fail|unable|memory|errore/i.test(l)).slice(-3).join(" ").slice(0, 500) || log.slice(-300);
  const limit = Date.now() + 6 * 60000;
  try {
    for (;;) {
      o.signal?.throwIfAborted();
      if (!alive()) throw new Error(tr`Il motore non è partito. ${failed || why().trim() || perche(p.exitCode)}`);
      if (Date.now() > limit) throw new Error(tr("Il modello non si è caricato entro 6 minuti."));
      try { const r = await fetch(o.url + "/health"); if (r.ok && (o.ready?.(await r.json()) ?? true)) break; } catch {}
      await new Promise(r => setTimeout(r, 200));
    }
  } catch (e) { await stop(); throw e; }
  up = true; return { alive, finito, stop, kill };
}
