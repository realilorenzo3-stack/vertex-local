// La lingua dei testi. Le parole per chi usa Vertex stanno in ui/lingua.js e ui/inglese, le stesse del browser; quelle per il modello in inglese.ts.
import { AsyncLocalStorage } from "node:async_hooks";
import { INGLESE_MODELLO } from "./inglese.ts";
// @ts-ignore: file condiviso con il browser
import * as L from "../ui/lingua.js";
export type Lingua = "it" | "en";
type Testo = (x: TemplateStringsArray | string, ...valori: unknown[]) => string;
/** Un testo per chi usa Vertex, nella lingua scelta. dopo() segna quelli delle tabelle, che si traducono quando si mostrano. */
export const tr = L.tr as Testo, dopo = L.dopo as <T extends string>(x: T) => T;
export const lingua = L.lingua as () => Lingua, locale = L.locale as () => string, impostaLingua = L.impostaLingua as (l: string) => void;
export const dec = L.dec as (n: number, decimali?: number) => string, decFisso = L.decFisso as (n: number, decimali?: number) => string;

const chat = new AsyncLocalStorage<Lingua>();
/** Esegue f con la lingua di una chat. Una chat tiene per sempre quella con cui è nata: cambiarla costringerebbe il modello a rileggere tutto dall'inizio. */
export const conLingua = <T>(l: string | undefined, f: () => T): T => chat.run(l === "en" || l === "it" ? l : linguaChat(), f);
/** Fuori da una chat vale quella dell'interfaccia: la prossima chat nascerà con quella. */
export const linguaChat = (): Lingua => chat.getStore() ?? lingua();
/** Un testo che legge il modello: istruzioni, esiti degli strumenti, richiami. In italiano è quello misurato, e non va ritoccato.
 *  In inglese serve perché con gli esiti in italiano i modelli più compressi rispondono in italiano anche a chi scrive in inglese. */
export const pm: Testo = (x, ...v) => { const k = L.chiaveDi(x) as string, t = linguaChat() === "en" && Object.hasOwn(INGLESE_MODELLO, k) ? INGLESE_MODELLO[k] : L.senzaNota(k); return typeof x === "string" && !v.length ? t : L.riempi(t, v); };
