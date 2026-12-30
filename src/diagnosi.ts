// La prova di velocità: due risposte e una lettura con le impostazioni vere, in fondo al resoconto di computer.ts. Il testo si può mandare a chi sviluppa:
// contiene solo il tipo di computer, i nomi dei modelli e i numeri. Niente percorsi, nomi, chat o indirizzi.
import { loadSettings } from "./config.ts";
import { dopo, locale, tr } from "./lingua.ts";
import { engine, modelFor } from "./agent.ts";
import { caldo, resoconto } from "./computer.ts";
import { sistema } from "./sistema/index.ts";
import { nomeMotore } from "./backends/types.ts";

export interface Prova { stato: "ferma" | "in corso" | "fatta" | "errore"; /** Da tradurre quando si mostra. */ fase: string; testo: string }
export const prova: Prova = { stato: "ferma", fase: "", testo: "" };
const n1 = (x: number) => x.toLocaleString(locale(), { maximumFractionDigits: 1 });
const LUNGO = Array.from({ length: 90 }, (_, i) => `Voce ${i + 1}: il magazzino ${i % 17} ha spedito ${i * 7 % 97} casse verso la filiale ${i % 23}.`).join("\n") + "\n\nQuante voci ci sono? Rispondi con un numero.";
/** Due risposte e una lettura con le impostazioni vere, da un minuto a tre. Usa il modello predefinito, in coda con le chat. */
export async function misura(versione: string, signal?: AbortSignal): Promise<string> {
  if (prova.stato === "in corso") throw new Error(tr("La prova è già in corso.")); Object.assign(prova, { stato: "in corso", fase: dopo("Carico il modello"), testo: "" });
  try {
    const righe = [await resoconto(versione), ""], m = await modelFor(""), prima = await sistema.scambio();
    await engine.exclusive(async () => {
      const t0 = Date.now(), gia = engine.state === "pronto" && engine.model?.id === m.id; await engine.ensure(m, loadSettings().ctx, false, signal); await engine.switchTo("prova");
      righe.push([tr`Prova con ${m.id}`, nomeMotore(engine.label), tr`finestra ${engine.ctx}`, gia ? "" : tr`caricato in ${n1((Date.now() - t0) / 1000)} s`, engine.b?.piano?.()].filter(Boolean).join(", "));
      try {
        for (const [nome, content, max] of [[dopo("codice"), "Scrivi in JavaScript una classe LRU con get, set, delete e scadenza, poi un esempio d'uso.", 220], [dopo("italiano"), "Spiega a un ragazzo come funziona una centrale idroelettrica, passo per passo.", 220], ["lettura", LUNGO, 12]] as [string, string, number][]) {
          prova.fase = nome === "lettura" ? dopo("Misuro la lettura") : dopo("Misuro la scrittura"); const { stats: s } = await engine.generate({ messages: [{ role: "user", content }], effort: "minimo", maxTokens: max, temperature: 0, signal });
          righe.push(nome === "lettura" ? tr`lettura: ${s.evaluated} token a ${n1(s.ppSpeed)}/s` : tr`${tr(nome)}: ${n1(s.tgSpeed)} token/s, prima parola dopo ${n1(s.firstTokenMs / 1000)} s`);
        }
      } finally { engine.detach(); }
    });
    if (sistema.unificata) righe.push(tr`Dopo la prova: temperatura ${await caldo()}, ${n1(Math.max(0, await sistema.scambio() - prima))} MB spostati sul disco dal sistema`);
    Object.assign(prova, { stato: "fatta", fase: "", testo: righe.join("\n") }); return prova.testo;
  } catch (e) { Object.assign(prova, { stato: "errore", fase: "", testo: (e as Error).message }); throw e; }
}
