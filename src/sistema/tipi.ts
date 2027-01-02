import type { Foglio, Richiesta } from "./ocr.ts";
/** La scheda video, per quanto se ne può sapere prima di avviare un motore. */
export interface Scheda {
  nome: string;
  totale: number; libera: number;                   // MB. Su Mac: la parte della memoria che la scheda può usare
  intera?: number;                                  // MB per un modello che ci sta tutto, se si possono sapere: di più, perché allora il disco non serve. Solo sui Mac da 16 GB in su
  bozze?: boolean;                                  // sa leggere i pesi una volta sola per più parole insieme: solo così le bozze convengono. Per ora i Mac da M3 in poi
  driver?: string;
  calcolo?: number;                                 // generazione delle schede NVIDIA: 7.5 = GTX 16 e RTX 20, 12 = RTX 50
  env?: Record<string, string>;                     // con più schede: quale deve usare il motore
}
/** Tutto ciò che cambia da un sistema operativo all'altro. Il resto di Vertex non deve sapere su quale computer gira. */
export interface Sistema {
  nome: string;                                     // come lo si presenta al modello
  shell: string;                                    // la shell dei comandi, nella descrizione dello strumento
  dati: string;                                     // cartella dei dati: modelli, chat, motori
  server: string;                                   // nome del programma del motore
  versione: string;                                 // versione del sistema, per il resoconto
  lingua(): string;                                 // la lingua del sistema, come "it-IT"
  motore: { files: [string, string][]; byte: number }; // llama.cpp ufficiale: file e impronte
  librerie: string[];                               // file che il motore di Vertex prende da quello ufficiale, invece di averne una copia
  pezzi: string[];                                  // senza uno di questi file il motore ufficiale non parte, o non usa la scheda
  lms: string;                                      // comando di LM Studio
  python: string;                                   // comando di Python, per il controllo di sintassi
  gruppo: boolean;                                  // i processi si avviano in un gruppo proprio, per poterli chiudere tutti insieme
  motoreDa: number;                                 // il primo motore nostro per cui valgono le misure. I numeri dei due sistemi sono indipendenti
  unificata: boolean;                               // scheda video e processore usano la stessa memoria
  finestraMax: number;                              // tetto alla finestra automatica con il motore ufficiale, se la memoria è poca
  comando(c: string): [string, string[]];           // comando scritto dal modello
  verifica(c: string): [string, string[]];          // comando dell'utente: il codice di uscita deve essere quello vero
  programma(exe: string, args: string[]): [string, string[], boolean]; // un programma con i suoi argomenti, anche se è uno script come npx. true: gli argomenti sono già fra virgolette
  chiudi(pid: number): void;                        // ferma un processo e i suoi figli
  attivo(pid: number, exe: string): boolean;        // quel processo è ancora quel programma?
  cartella(segno?: AbortSignal): Promise<string>;   // finestra di scelta di una cartella, "" se si annulla. Il segno la chiude
  modello(segno?: AbortSignal): Promise<string[]>;  // lo stesso per i file di un modello: se è diviso in parti se ne possono scegliere più di uno
  pagine(r: Richiesta): Promise<Foglio[]>;          // le pagine di un PDF scansionato: ne riconosce il testo, oppure le disegna
  preparaScansioni(nota: string): Promise<void>;    // dove il riconoscimento del testo va preparato una volta sola, lo fa in anticipo. nota: il file in cui ricordarsi di averlo fatto
  attesaScansione(): string;                        // che cosa dire a chi aspetta, se la prima pagina tarda. "" dove non c'è niente da preparare
  appunti(testo: string): Promise<void>;            // copia negli appunti
  apri(url: string): void;                          // apre il browser
  estrai(file: string, dove: string): boolean;
  scheda(nostri?: number): Promise<Scheda | undefined>; // la scheda da usare, undefined se non ce n'è una adatta al motore. nostri: MB del modello aperto, da contare come liberi (solo dove la memoria è unica)
  graficaPiena(margine?: number): Promise<boolean>; // dove la memoria è unica: quella grafica è al limite, o a meno di tanti MB? Oltre, la scheda rallenta e poi i calcoli falliscono
  ostacoli(s?: Scheda): string[];                   // perché qui il motore di Vertex, o i modelli, non possono girare
  scambio(): Promise<number>;                       // MB scritti nella memoria di scambio da quando è acceso, 0 se non si sa
  rientri(): Promise<number>;                       // MB ripresi da lì: se sono tanti e di continuo, i programmi aperti non ci stanno più
  sveglio(): () => void;                            // il computer non va in stop finché non si chiama la funzione restituita
  capienza: number | undefined;                     // MB che di solito restano al motore dove la memoria è unica: serve a dire in anticipo che cosa ci sta
  bozze: boolean;                                   // la scheda ha i calcoli che rendono convenienti le bozze dei modelli a esperti: vale la pena di scaricare anche il modello piccolo che le propone. Lo stesso di scheda.bozze, senza chiedere la scheda
  calore(): Promise<number>;                        // quanto il sistema sta frenando per il caldo: 0 niente, 1 poco, 2 molto, 3 o più al limite
}
