// Un comando dell'utente o del modello: parte, si raccoglie ciò che scrive, e finisce sempre.
import { spawn } from "node:child_process";
import { ambiente, sistema } from "./sistema/index.ts";

export interface Finito { codice: number; testo: string; /** Perché è stato fermato, se è successo. */ fermato: "" | "tempo" | "utente"; /** Il comando è finito ma ha lasciato un programma acceso, che scrive ancora. */ acceso: boolean }
/**
 * Un comando può lasciare acceso un altro programma, per esempio un server di prova: quello tiene aperta l'uscita anche dopo che il comando è finito.
 * Aspettarne la chiusura fermerebbe tutto Vertex, quindi conta la fine del comando.
 */
export const avvia = (comando: [string, string[]], cwd: string, ms: number, signal?: AbortSignal, max = 4e5): Promise<Finito> => new Promise((ok, no) => {
  const p = spawn(...comando, { cwd, env: ambiente(), windowsHide: true, detached: sistema.gruppo, stdio: ["ignore", "pipe", "pipe"] });
  let testo = "", codice = 1, finito = false, fermato: Finito["fermato"] = "", fermi = 0, giri = 0, ronda: NodeJS.Timeout | undefined;
  const pezzi = [p.stdout, p.stderr].map(s => { const d = new TextDecoder("utf-8"), f = (b: Buffer) => { fermi = 0; testo += d.decode(b, { stream: true }); if (testo.length > max) testo = testo.slice(0, max / 8) + testo.slice(-max / 2); }; s.on("data", f); return { s, f }; });
  const basta = () => { finito = true; clearTimeout(limite); clearInterval(ronda); signal?.removeEventListener("abort", ferma); };
  const chiudi = (uscitaChiusa: boolean) => {
    if (finito) return; basta();
    // Ciò che resta acceso continua a scrivere: si legge e si butta, altrimenti si bloccherebbe. unref: non deve tenere aperto Vertex.
    if (!uscitaChiusa) for (const { s, f } of pezzi) { s.off("data", f); s.on("error", () => {}); s.resume(); (s as any).unref?.(); }
    ok({ codice, testo: testo.trim(), fermato, acceso: !uscitaChiusa && !fermato });
  };
  // Dopo la fine del comando: mezzo secondo di silenzio, o tre secondi in tutto. Si contano i giri e non l'orologio, così un attimo di blocco del programma non inganna.
  const aspetta = () => { ronda ??= setInterval(() => { if (++fermi >= 5 || ++giri >= 30) chiudi(false); }, 100); };
  const stop = (perche: "tempo" | "utente") => { if (finito || fermato) return; fermato = perche; if (p.pid) sistema.chiudi(p.pid); aspetta(); }, ferma = () => stop("utente"), limite = setTimeout(() => stop("tempo"), ms);
  p.on("error", e => { if (!finito) { basta(); no(e); } }); p.on("exit", c => { codice = c ?? 1; aspetta(); }); p.on("close", c => { codice = c ?? codice; chiudi(true); });
  if (signal?.aborted) ferma(); else signal?.addEventListener("abort", ferma, { once: true });
});
