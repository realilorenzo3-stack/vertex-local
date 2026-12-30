// Le due lingue di Vertex, italiano e inglese, per il browser, il terminale e il motore.
// I testi restano in italiano dove si usano: tr("Nuova chat"), oppure tr`Carico ${nome}` con dei valori dentro. In inglese si cercano nei dizionari di ui/inglese,
// dove la seconda frase ha la chiave "Carico {0}". Se manca una voce si vede l'italiano: mai un errore, mai un vuoto. test/lingua.test.ts controlla che non ne manchino.
import comune from "./inglese/comune.js";
import browser from "./inglese/browser.js";
import terminale from "./inglese/terminale.js";
import servizi from "./inglese/servizi.js";
import lavoro from "./inglese/lavoro.js";

export const LINGUE = { it: "Italiano", en: "English" };
export const INGLESE = { ...comune, ...browser, ...terminale, ...servizi, ...lavoro };
// Nel browser la lingua è già scritta nella pagina quando arriva. "prova" mette ogni testo fra ⟦⟧: ciò che resta senza non è passato da qui.
let ora = globalThis.document?.documentElement.lang || "it";
export const lingua = () => ora === "en" ? "en" : "it";
export const impostaLingua = l => { ora = l; };
/** Il codice della lingua per numeri e date. L'inglese è quello britannico: giorno prima del mese e ore fino a 24. */
export const locale = () => ora === "en" ? "en-GB" : "it-IT";

/** Mette i valori al loro posto. {0} è il primo; {0:file|files} sceglie la parola secondo il numero: la prima solo per 1. */
export const riempi = (s, v) => s.replace(/\{(\d+)(?::([^|{}]*)\|([^{}]*))?\}/g, (_, i, uno, molti) => uno === undefined ? String(v[i] ?? "") : String(v[i]).trim() === "1" ? uno : molti);
/** Due testi uguali in italiano ma diversi in inglese si distinguono con una nota dopo ##, che non si vede mai: tr("Apri##aggettivo"). */
export const senzaNota = s => s.replace(/##.*$/s, "");
export const chiaveDi = x => typeof x === "string" ? x : x.reduce((a, s, i) => a + `{${i - 1}}` + s);
/** Il testo nella lingua scelta. */
export function tr(x, ...v) {
  const chiave = chiaveDi(x), t = ora !== "it" && Object.hasOwn(INGLESE, chiave) ? INGLESE[chiave] : senzaNota(chiave), r = typeof x === "string" && !v.length ? t : riempi(t, v); return ora === "prova" && r ? `⟦${r}⟧` : r;
}
/** Segna un testo che si tradurrà più tardi, quando si mostra: serve nelle tabelle, che si scrivono prima di sapere la lingua. Restituisce il testo com'è. */
export const dopo = x => x;
/** Un numero con al massimo c decimali, scritto come si usa nella lingua: 1.234,5 oppure 1,234.5. */
export const dec = (n, c = 1) => n.toLocaleString(locale(), { maximumFractionDigits: c, useGrouping: "always" });
/** Lo stesso, con i decimali sempre presenti: 3,0. */
export const decFisso = (n, c = 1) => n.toLocaleString(locale(), { minimumFractionDigits: c, maximumFractionDigits: c, useGrouping: "always" });
