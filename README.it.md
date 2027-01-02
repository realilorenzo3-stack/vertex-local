# Vertex

Agente e chat per modelli locali. Ha il suo motore, scarica i suoi modelli e non richiede altri programmi. È costruito attorno a un'idea: su un computer normale la finestra di contesto è la risorsa più scarsa, quindi va usata solo per ciò che serve.

Vertex è la vetta di una montagna: si può sempre salire più in alto. Fino alla versione 0.6.0 si chiamava Nocciolo. Chi ha già modelli e chat non deve fare nulla: al primo avvio passano da soli nella cartella con il nome nuovo, in un attimo.

## Che cosa serve
| | Windows | Mac |
|---|---|---|
| Computer | Scheda NVIDIA GTX 16 o RTX con almeno 6 GB, driver 580 o successivo | Processore Apple, da M1 in poi. macOS 14.5 o successivo |
| Memoria | 16 GB di RAM | 8 GB, meglio di più |
| Spazio | 3 GB per il motore, più 7-24 GB per un modello | 7-24 GB per un modello |

La pagina **Modelli** riconosce il computer e dice, prima di scaricare, quali modelli ci girano e quanto veloci. AMD e Intel non sono ancora supportate. Se hai già un modello in formato GGUF, nella stessa pagina premi **Aggiungi un modello dal PC** e scegli il file: Vertex lo usa da dove si trova, senza copiarlo. Se il modello è diviso in più parti, tienile nella stessa cartella e scegline una qualsiasi, o tutte. Se il browser ha cambiato il nome di una parte (per esempio aggiungendo "(1)"), Vertex propone di rimetterlo a posto. Se il modello legge le immagini, tieni accanto anche il suo file `mmproj`. Provato a fondo solo su una RTX 5060 da 8 GB; su Mac, con Qwen4 su un MacBook Air M2 da 8 GB (15 token/s).

Due modi per averlo:
- **il programma pronto**: su Windows `Vertex-…-windows-setup.exe`, che lo installa e mette l'icona sul desktop; su Mac `Vertex-…-mac.dmg`. Non serve altro. Per chi non vuole installare c'è anche `Vertex-…-windows.zip`, da estrarre e aprire;
- **il codice sorgente**, per chi vuole modificarlo: serve Node 24 o successivo. Su Windows va anche compilato il motore (`motore/windows/compila.cmd`), altrimenti si usa solo quello ufficiale, molto più lento.

## Avvio
Ci sono più modi di aprirlo, con le stesse chat e lo stesso modello in memoria:

- **nella sua finestra**: l'icona di Vertex, se è installato. Chiudendola si chiude tutto
- **nel browser**: doppio clic su `vertex.cmd` (Windows) o `vertex.command` (Mac)
- **nel terminale**: doppio clic su `terminale.cmd` o `terminale.command`. Trascinandoci sopra una cartella, ci si lavora dentro. Nessun server di rete: la porta si apre solo se si chiede il browser.

Dal terminale, nella cartella del progetto (su Mac `node bin/vertex.js` al posto di `.\vertex`):

| Comando | Cosa fa |
|---|---|
| `.\vertex` | apre l'interfaccia nel browser, su http://127.0.0.1:47800 |
| `.\vertex chat [cartella]` | interfaccia nel terminale. `--continua` riprende l'ultima chat |
| `.\vertex -p "domanda"` | una risposta sola, per gli script. Legge anche ciò che arriva da un altro comando: `git diff \| .\vertex -p "scrivi il messaggio di commit"` |
| `.\vertex modelli` | elenca i modelli trovati |
| `.\vertex modelli aggiungi FILE` | usa un modello GGUF che hai già, senza copiarlo |
| `.\vertex modelli scarica qwen4` | scarica un modello consigliato (senza nome: elenco) |
| `.\vertex motore installa` | scarica il motore, ne verifica l'impronta e lo prepara |
| `.\vertex controlla` | dice se il computer è adatto e scrive un resoconto da mandare se qualcosa non va, senza chat né dati personali |
| `.\vertex controlla --prova` | lo stesso, e in più misura quanto va veloce davvero (un minuto o due) |
| `.\vertex --help` | tutte le opzioni |

**Italiano o inglese**: Vertex parla la lingua del computer. Si cambia in **Impostazioni**, o con `/lingua` nel terminale. I comandi hanno anche il nome inglese (`.\vertex models`, `.\vertex check`). Una chat tiene la lingua con cui è nata.

Le finestre aperte insieme condividono il modello: lo tiene la prima. Se la chiudi, la successiva lo ricarica.

## Quale modello su quale Mac
La pagina **Modelli** li ordina secondo la memoria del Mac e dice, per ognuno che hai, se ci sta tutto o se una parte viene letta dal disco.

| Memoria | Modello consigliato | Cosa aspettarsi |
|---|---|---|
| 8 GB | Qwen4 35B, versione a 2 bit | **Provato** su un MacBook Air M2: 15 token/s a Mac fresco e 11-13 nelle risposte lunghe, finestra da 32.768. Con poco disco Gemma 4 26B (10 GB invece di 24): 10,9. Inkling 2 Mini: 7,5 |
| 16 GB | Lo stesso, oppure Inkling 2 Mini, o "Gemma 4 26B A4B leggero" (11,7 GB) | **Provato** su un Mac mini M4. Qwen4: **59 token/s di media** (62-69 con codice e ragionamento, 44-49 con prosa e mail in italiano), 54 con un browser aperto su sette schede, da 16 a 42 se un altro programma occupa la memoria grafica. Serve un chip M3 o successivo: su M1 e M2 non è provato, e sarà più lento. Gemma 4 26B leggero: **48 di media** (41-55). Inkling 2 Mini: **43** (34-53). Gemma 4 12B: **35** (22-53). Bonsai 27B: 17-19. La versione normale di Gemma 4 26B (15 GB) non ci sta tutta: 23. Con una chat da 30.000 token restano tra il 65 e il 90% della velocità. La finestra si allarga da sola quando serve |
| 24 GB | Lo stesso | Calcolato: tutto in memoria |
| 32 GB | Lo stesso, oppure Inkling 2 Mini meno compresso | Calcolato: tutto in memoria |
| 48 GB | Qwen4 35B meno compresso (4 bit) | Calcolato: tutto in memoria |
| 64 GB o più | Qwen3.8 Flash-Next (`flash`), 177 miliardi di parametri | Calcolato: tutto in memoria |

"Calcolato" vuol dire che il motore ha stimato la memoria, ma nessuno l'ha ancora provato. Se hai uno di questi Mac, `controlla --prova` dura due minuti ed è la misura che manca.

Sul Mac mini, a parità di file e di domande, con Qwen4 Vertex scrive a **61 token/s**, PolyStrata a 39, llama.cpp con le impostazioni migliori a 37, Strata a 22, LM Studio a 21. Nel leggere un testo lungo PolyStrata è più veloce: 402 token/s contro 273.

Su un portatile senza ventola una risposta lunga scalda: in **Impostazioni**, **Ritmo** la rallenta e tiene il Mac più fresco (a 70%: 73 gradi invece di 85, 11 token/s invece di 15,5).

## I motori interni
Vertex ha un motore suo, costruito su llama.cpp. Rispetto a llama.cpp con le stesse impostazioni, sul PC con scheda NVIDIA scrive circa 1,3 volte più veloce con Qwen4 35B, due volte con Inkling 2 Mini, da due a quattro con Gemma 4 26B; su un Mac da 8 GB da una volta e mezza a oltre sei. La qualità è la stessa. Su Mac, con i modelli a esperti, tiene in memoria quelli che ci stanno e legge gli altri dal disco.

**Ogni modello gira con il motore di Vertex**, anche uno uscito ieri. Quelli che abbiamo provato hanno impostazioni misurate. Per gli altri, la prima volta, Vertex chiede al motore quanta memoria serve e calcola le impostazioni da sé: può volerci qualche secondo in più, e la velocità può essere un po' sotto quella che avrebbero con misure apposta. Un'architettura del tutto nuova ha bisogno prima di un aggiornamento del motore, come con ogni programma basato su llama.cpp.

llama.cpp ufficiale resta solo di riserva: entra se il motore di Vertex non riesce ad aprire un modello, e Vertex lo scrive nella chat. Il nome del motore in uso compare nelle impostazioni.

Se il motore di Vertex si chiude da solo due volte di fila con un modello, per un giorno quel modello usa il motore ufficiale. La pagina **Modelli** lo dice, e c'è un pulsante per riprovare subito.

I motori di Vertex sono due: uno per tutte le schede NVIDIA dalla GTX 16 in poi, uno per tutti i Mac con processore Apple. Come ricostruirli: [motore/LEGGIMI.md](motore/LEGGIMI.md).

### Quale modello scegliere (Windows)
Velocità sul PC di riferimento (RTX 5060 da 8 GB, 16 GB di RAM). Per i Mac vale la tabella sopra.

| Modello | Nome per `modelli scarica` | Scrive | Legge | Finestra |
|---|---|---|---|---|
| Qwen4 35B A3B | `qwen4` | 47-78 token/s | 1.900 token/s | 131.072 |
| Inkling 2 Mini | `inkling` | 56-70 | 1.470 | 65.536 |
| Gemma 4 26B A4B | `gemma26` | 47-90 | 550 | 65.536 |
| Ternary Bonsai 2.5 27B | `bonsai` | 54-110 | 700 | 32.768 |
| Qwen3.8 27B, UD-Q2_K_XL (se ce l'hai già) | | 8-11 | 490 | 16.384 |

**Per i progetti grandi la finestra può essere più ampia**: fino a 524.288 token con Qwen4 e 262.144 con Inkling. Si sceglie in **Impostazioni**, **Finestra di contesto**, o con `/finestra 524288` nel terminale. Non è mai automatica, perché le prestazioni potrebbero scendere e si perde un po' di precisione: vedi [sotto](#finestra-per-i-progetti-grandi).

Bonsai è Qwen3.8 27B con i pesi compressi a tre valori: dieci volte più veloce del file Q2_K_XL, ma meno fedele, soprattutto in italiano. Per scrivere bene in italiano scegli Gemma 4 26B o Qwen4; per codice e calcoli Bonsai va bene. Tutti questi modelli leggono le immagini.

### Modelli più grandi della memoria (Windows)
Con il motore di Vertex per Windows girano anche modelli da 20 a 76 GB su 8 GB di VRAM e 16 di RAM. La parte che non ci sta viene letta dal disco mentre il modello scrive.

| Modello | Nome per `modelli scarica` | Velocità sul PC di riferimento | A cosa serve |
|---|---|---|---|
| Nemotron 3.5 Bolt 74B (a esperti) | `nemotron` | 12-16 token/s, legge a 370-470 | Il più utilizzabile di questi: domande, documenti e lavori sui file. Buon italiano |
| Qwen3.8 Flash-Next (a esperti, 76 GB) | `flash` | 4-7 token/s, legge a 120-140 | Domande difficili. Riesce anche con i file, ma con minuti di attesa. Licenza "Qwen Community": leggila prima di un uso commerciale |
| Llama 3.3 70B (denso) | `llama70` | 2-8 token/s | Singole domande. A 2 bit fa errori: ha sbagliato il lavoro di prova sui file, e a volte il nome di una funzione |
| Ripple 65B Preview (denso) | `ripple` | 2-8 token/s, meno di 2 in italiano | Inglese, codice, ragionamento. Sui file ci riesce, ma con minuti di attesa |

Prima di usarli chiudi i programmi pesanti: servono quasi tutta la RAM e la scheda. L'SSD lavora di continuo e si scalda; sono letture, che non lo consumano come le scritture. Ogni tanto l'SSD rallenta da solo per qualche decina di secondi, e il modello con lui. Per l'uso di tutti i giorni Qwen4 35B resta molto più veloce. Sui Mac, Nemotron viene proposto da 32 GB in su, dove dovrebbe stare tutto in memoria. I due densi per ora no.

## Come usarlo
- **Allega**: PDF, Word, Excel, PowerPoint, testo, codice, immagini. Anche trascinando o incollando.
  - **Scansioni**: un PDF fatto di immagini lo legge il riconoscimento del testo di Windows o di macOS, senza rete. Qualche lettera può essere sbagliata. Le pagine senza testo arrivano al modello come immagini.
  - **Già letti**: un documento allegato in una chat si ritrova nelle altre, dalla graffetta, con `@nome` o con `/allega` nel terminale. Se la domanda ne parla, Vertex propone di riaprirlo. Eliminando la chat sparisce anche il documento.
  - **Documenti lunghi**: con la finestra automatica Vertex la allarga finché il documento ci sta. Con una finestra scelta a mano, se non ci sta, dice quante parti ha letto. Se chiedi un riassunto lo legge comunque tutto, a tappe.
- **Cartella**: il modello può leggere, cercare, modificare ed eseguire comandi in quella cartella. Se contiene un file `AGENTS.md`, le sue istruzioni entrano nella chat.
- **Conferme**: per tutto, solo per i comandi, oppure mai. "Mai" significa che il modello esegue comandi sul computer senza chiedere: usalo solo in cartelle che puoi permetterti di perdere.
- **Verifica**: un comando, per esempio `npm test`, che parte dopo ogni modifica. Se fallisce, l'errore torna al modello.
- **Annulla le modifiche**: riporta i file a com'erano prima di quel messaggio, anche quelli cambiati da un comando. Se nel frattempo un file lo hai cambiato tu, lo lascia com'è e te lo dice. Non copre ciò che un comando fa fuori dalla cartella, i file che git ignora e le cartelle `dist` e `build` cambiati da un comando, i file oltre 10 MB (5 MB se li cambia un comando), né i progetti con più di 6.000 file.
- **Web**: ricerca e lettura di pagine. Le ricerche vanno a DuckDuckGo. Un testo malevolo può convincere il modello a mettere pezzi dei tuoi file dentro un indirizzo e ad aprirlo. Per questo, se nella chat ci sono file, documenti o connessioni, Vertex chiede conferma prima di aprire un indirizzo composto dal modello; quelli che scrivi tu, trovati da una ricerca o già letti si aprono senza chiedere. Con le conferme su "mai" non chiede nulla: con file riservati lascia il web spento, com'è di serie. I modelli "abliterated", senza filtri, obbediscono molto più facilmente anche agli ordini nascosti nei testi.
- **Colonna a destra**: quanto contesto è occupato e da cosa, a strati. Cliccala per il dettaglio e per i file cambiati, riga per riga. Nel terminale: `/contesto` e `/modifiche`.
- **Piano** (fra le conferme): il modello legge e propone, senza modificare nulla. Poi decidi tu se procedere. Nel terminale si cambia con Maiusc+Tab.
- **`@file`** nel messaggio allega un file della cartella. **`/`** apre i comandi. **Ctrl+K** (⌘K su Mac) cerca chat e azioni.
- **Mentre risponde** puoi già scrivere il messaggio dopo: parte alla fine. Puoi anche riscrivere un messaggio vecchio, o continuare da lì in una copia.

### Finestra per i progetti grandi
La finestra è quanto testo il modello tiene davanti in una volta: file, documenti, chat. Di serie la sceglie Vertex, e la allarga da sola se alleghi un documento che non ci sta. Per un progetto grande puoi portarla tu a 262.144 o 524.288 token.

Misure con Qwen4 35B sul PC di riferimento (scheda da 8 GB). La prima colonna è la finestra che sceglie Vertex.

| | 131.072 | 262.144 | 524.288 |
|---|---|---|---|
| Scrive, chat breve | 74 token/s | 68 | 59 |
| Scrive, con 37.000 token in memoria | 70 | 69 | 52 |
| Legge un testo nuovo | 2.190-2.270 token/s | 1.720-2.150 | 1.340-1.770 |
| Con la finestra piena | 106.000 token: scrive a 66 | 236.000 token: scrive a 59 | 491.000 token: scrive a 41 |

Riempirla tutta richiede circa 2 minuti con 262.144 token e 6 con 524.288, solo la prima volta. A 524.288, se la RAM libera è poca, la lettura scende a circa 730 token/s. Dopo, ogni domanda parte in meno di un secondo, e la chat si riprende dal disco in 20-30 secondi.

- Vale per tutte le chat. Il modello si ricarica al messaggio dopo.
- Se la memoria non basta, o il modello non ci arriva, Vertex usa la più ampia possibile e lo scrive nella chat. Con una scheda da 8 GB, 524.288 token vogliono la scheda quasi libera: chiudi giochi e programmi di grafica.
- Oltre 131.072 token il contesto è compresso a 4 bit invece di 8. La perdita misurata è piccola, ma c'è.
- Una chat lunga occupa spazio anche sul disco: 2,4 GB con 300.000 token.

## Agenti, comandi, connessioni
Tutto spento finché non lo accendi in una chat: una chat normale manda al modello gli stessi token di prima.

- **Agenti**: lavorano per conto loro, con il contesto vuoto, e nella chat torna solo il resoconto. Partono in due modi.
  - *Li avvia il modello*: accendi **Agenti** sotto la casella (nel terminale `/agenti acceso`). Quando un lavoro ha più parti il modello le affida ad agenti diversi, controlla i resoconti e risponde.
  - *Li avvii tu*: scrivi `@agente` e il compito. Una riga per ogni agente ne fa partire diversi. Intanto puoi continuare a parlare con il modello. Non serve accendere nulla.

  Di ognuno vedi che cosa sta facendo, puoi fermarlo e puoi annullare solo le sue modifiche. Di serie: Agente, Revisore, Collaudatore, Ricercatore, Redattore. Altri se ne creano dalla pagina **Agenti e comandi**, oppure come file di testo in `.vertex/agenti`. Valgono anche quelli scritti per Claude Code in `.claude/agents`.
- **Agenti insieme** (nelle impostazioni): di serie decide Vertex. Il modello è uno solo e la velocità si divide: con Qwen4 35B, su una scheda da 8 GB, lavorano fino a quattro insieme e in tutto si scrive fino a una volta e mezza più in fretta. Con Inkling e Gemma il totale non cresce, quindi lavorano uno alla volta. Puoi scegliere tu il numero, ma ognuno avrà meno finestra.
- **Comandi**: messaggi già scritti, che si richiamano con `/nome`. Di serie `/spiega`, `/revisiona`, `/commit`.
- **Connessioni**: strumenti di altri programmi con il protocollo MCP, aggiunti dalla pagina **Connessioni**. Se sono tanti, il modello riceve solo i nomi e chiede le istruzioni quando servono. Ogni uso chiede conferma, finché non scegli "Sempre".
- **Accesso per altri programmi** (nelle impostazioni, spento): editor e script di questo computer usano il modello come un server OpenAI, su `http://127.0.0.1:47800/v1`.

Una risposta continua anche se chiudi la pagina: riaprendo la chat riprendi a seguirla.

## Altri motori (facoltativi)
Dalla pagina **Modelli** puoi usare anche Strata, il server di LM Studio o qualunque server compatibile con OpenAI (Ollama, vLLM, un altro llama-server). Con questi alcune funzioni sono ridotte: il ritorno ai punti salvati richiede il motore interno o Strata.

[English version](README.md). Come funziona il motore: [motore/LEGGIMI.md](motore/LEGGIMI.md). Test: `npm test`. Banco di prova con modelli veri: `node bench/esegui.mjs vertex`.

## Licenza
[MIT](LICENSE), © 2026 Lorenzo Reali: chiunque può usare, copiare, modificare e distribuire Vertex, anche in un prodotto a pagamento, lasciando la nota con il nome dell'autore. È fornito senza garanzie.

Il motore è costruito su [llama.cpp](https://github.com/ggml-org/llama.cpp), anch'esso MIT (nota in [motore/LICENSE-llama.cpp.txt](motore/LICENSE-llama.cpp.txt)). Le altre librerie hanno licenze compatibili: i pacchetti le elencano tutte in `LICENZE.txt`. I modelli non fanno parte del progetto e ognuno ha la propria licenza.
