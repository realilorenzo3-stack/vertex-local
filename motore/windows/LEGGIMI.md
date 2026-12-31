# Motore di Vertex per Windows

È llama.cpp b13718 (licenza MIT) con una modifica nostra, `vertex.patch`: circa 9.600 righe aggiunte in 89 file (oltre 1.000 righe sono le operazioni per i pesi ternari, prese da una proposta MIT). Serve per i modelli più grandi della VRAM, in tre modi diversi:

- **a esperti** (Qwen4 35B A3B, Inkling 2 Mini, Gemma 4 26B A4B, Nemotron 3.5 Bolt 74B, Qwen3.8 Flash-Next): la scheda tiene gli esperti più usati e ne scambia pochi alla volta;
- **27B** (Qwen3.8 27B e la sua versione ternaria Bonsai): sta tutto sulla scheda, o quasi, e le bozze sono nello stesso file;
- **densi grandi** (Llama 3.3 70B, Ripple 65B): a ogni parola servono tutti i pesi, quindi i pesi girano (**giostra**) e ogni giro controlla molte parole insieme (**albero**).

Vertex lo usa per **tutti** i modelli. Per quelli qui sopra le opzioni vengono dalle misure; per gli altri le calcola prima di partire (vedi "Modelli mai misurati"). llama.cpp ufficiale resta solo come riserva: se il nostro non parte, Vertex passa a quello e lo dice.

## Modelli mai misurati (dalla 12)
Un modello uscito domani parte così:
1. **Il conto lo fa il motore.** `llama-server.exe fit-params --fit-print on -m MODELLO …` prepara il modello senza caricarne i pesi, in mezzo secondo, e scrive quanti MB di scheda servono per pesi, contesto e calcoli. È uno strumento di llama.cpp, messo dentro lo stesso programma: da solo peserebbe altri 128 MB. Una correzione: contava le probabilità di tutto il blocco invece che di una parola, fino a 3 GB in più.
2. **Vertex lo chiede** per ogni blocco di lettura e per due finestre, e se lo ricorda in `conti.json` (`src/backends/calcola.ts`).
3. **Le regole sono quelle dei modelli misurati** (`disponi` e `disponiDenso` in `src/backends/llama.ts`):
   - a esperti: il blocco più grande che lascia abbastanza esperti sulla scheda. Se gli esperti non stanno nemmeno in RAM, blocchi grandi e poca cache, mai sotto quella che serve a 8 token;
   - denso: tutto sulla scheda se ci sta. Altrimenti il processore calcola la parte finale (FFN) dei primi livelli, quanti bastano. La scelta automatica di llama.cpp invece sposta livelli interi, ed è più lenta.

Se il motore non sa fare il conto valgono numeri prudenti. Se con quelli non parte, il motore di Vertex sceglie da sé, come farebbe quello ufficiale.

Un'architettura nuova (non un modello nuovo di una già nota) va prima aggiunta a llama.cpp: poi si porta la nostra modifica sulla sua versione aggiornata.

## Modelli a esperti: cosa cambia
| Parte | Cosa fa |
|---|---|
| Copia unica | Ogni esperto sta in VRAM oppure in RAM, non in entrambe. Quando ne serve uno che è in RAM, la scheda lo scambia con uno poco usato |
| Copie doppie | Se la RAM basta, l'esperto promosso resta per un po' anche in RAM: chi esce di solito non va riscritto |
| VRAM bilanciata | Tutti i gruppi di strati tengono in VRAM la stessa quota di esperti. Il conto comprende la memoria del blocco di lettura, che llama.cpp già presta agli esperti mentre il modello scrive |
| Profilo d'uso | Quali esperti usa il modello resta in un file, e la volta dopo si parte già con quelli giusti in VRAM. Si salva ogni minuto di uso: fino alla 7 succedeva solo leggendo un testo lungo, quindi chi fa chat brevi non lo aveva mai (con Inkling costa l'8%) |
| Terzo livello su disco | Se la RAM non basta, gli esperti meno usati restano solo nel file e si leggono quando servono |
| Esperti mancanti calcolati dal processore (Inkling e Gemma 4) | Un esperto che non è in VRAM non si copia più sulla scheda durante la parola: lo calcolano i thread del processore, dove si trova già, mentre la scheda calcola gli altri. La scheda li chiama scrivendo in memoria condivisa, senza passare dal driver |
| Scambi fra una parola e l'altra (Inkling e Gemma 4) | Quali esperti entrano in VRAM si decide a parola finita, al massimo 4 per gruppo di strati. La copia avviene in sottofondo durante la parola dopo |
| Lettura: esperti copiati in anticipo | Con i testi lunghi servono quasi tutti gli esperti di ogni livello, quindi non si aspetta di sapere quali: una seconda coda della scheda copia quelli dei due livelli successivi mentre la prima calcola. La memoria viene riservata due livelli prima |
| Lettura: tabelle compatte (solo Inkling) | Con i token in ordine ogni riga della maschera e delle distanze è quella prima spostata di uno: se ne tengono 8 invece di una per token. Se i token non sono in ordine si usano le tabelle intere, a blocchi di 512 |
| Lettura: copie interne in un comando | Gli esperti già in VRAM si copiano nel blocco di lavoro tutti insieme. Una copia alla volta, su Windows, perde tempo ogni poche copie |
| Attesa con un limite | Se il programma viene chiuso a metà parola, la scheda smette di aspettare il processore dopo 1,5 secondi |
| Fattori di scala in VRAM | Inkling ha un fattore per ogni esperto. Tenerli sulla scheda evita di passare dalla CPU |
| Messaggi brevi | Fino a 96 token nuovi si leggono a gruppi di 8, senza spostare nulla: la risposta parte prima |
| Attenzione raggruppata (Inkling) | Le tre teste che guardano la stessa memoria si calcolano insieme: con un contesto molto pieno la memoria della scheda si legge una volta invece di tre |
| Scelta veloce della parola | I candidati si prendono direttamente dalle probabilità, senza ordinare tutto il vocabolario. Il testo prodotto è identico |
| RAM restituita | Quando la RAM libera scende sotto 2 GB, le pagine del file del modello tornano a Windows |
| Poca RAM libera (dalla 9) | Se all'avvio la RAM non basta per la scorta normale, il motore non ci rinuncia più: smette di prestare agli esperti la memoria del blocco di lettura e tiene in RAM solo 192 esperti per gruppo, il resto si legge dal file. Con Inkling e circa 4,6 GB liberi scrive a 15-29 token/s invece di 7. Sotto i 4 GB circa ci rinuncia ancora, e Vertex avvisa |
| Tetto alla memoria bloccata | Windows ne concede circa metà della RAM. Il motore resta sotto, e se viene rifiutata riprova con meno copie |
| File staccato dalla memoria | Se il file del modello è mappato in memoria, o anche solo aperto nel modo normale dopo una lettura, Windows controlla la sua cache a ogni lettura diretta e la velocità scende da 1,9 a 0,8 GB/s. Il motore copia ciò che gli serve, stacca il file e tiene aperti solo i canali senza cache. La tabella delle parole e la tabella n-gram di Flash-Next (27 GB) si leggono a righe, quando servono. Per Nemotron, Flash-Next e i modelli densi, e dalla 11 anche per Qwen4 |
| Lettura anticipata dal file (Nemotron) | Con i testi lunghi servono quasi tutti gli esperti, quindi si sa già quali arriveranno dal file: 8 lettori li prendono in ordine mentre la scheda calcola, in 512 MB di RAM presi per il blocco e restituiti dopo |
| Lettura anticipata per previsione (Flash-Next e Nemotron) | Mentre il modello scrive, gli esperti che stanno solo nel file si leggono dal disco prima che servano. A ogni livello la scheda applica lo smistatore del livello **dopo** allo stato di adesso: indovina circa 7 esperti mancanti su 10. Li scrive in memoria condivisa e un thread li legge mentre la scheda calcola. Le richieste vere passano sempre davanti alle previsioni. Una previsione sbagliata costa una lettura e non cambia il testo. Accesa solo se almeno 2 GB di esperti stanno solo nel file: con Qwen4 costava il 5% senza dare nulla |
| Dal disco alla scheda senza copie (Flash-Next e Nemotron) | Un esperto letto dal file non passa più da una riga della scorta in RAM: la scheda lo prende direttamente dalla memoria in cui è arrivato. Risparmia 0,3 ms per esperto |
| Gruppi per grandezza (Nemotron) | Gli esperti hanno grandezze diverse da uno strato all'altro: ogni gruppo di strati ha la sua misura, e almeno il posto per gli esperti che servono a un blocco da 8 token |
| Finestra fino a 524.288 token (Qwen4, dalla 10) | Tre memorie di lavoro crescevano con la finestra e sono diventate piccole. **L'attenzione**: ogni fetta di 8 token legge al massimo 18.432 righe del contesto, ma il contesto compresso veniva preparato tutto, 1 GB per volta. Ora si copiano solo le righe elencate, poche fette per giro (`fattn-rows.cuh`). **L'indice**: i punteggi dei blocchi si calcolano a gruppi di token. **La maschera** dell'indice: due numeri per token al posto di una casella per ogni blocco e token (256 MB ogni 1.024 token). Il risultato è identico, bit per bit, finché basta un giro solo |
| Tabella n-gram letta a righe (Qwen4, dalla 11) | Per ogni token servono 16 righe da 72 byte, sparse in una tabella da 11 GB. Dal file mappato Windows ne porta circa 10.000 al secondo, e per ognuna tiene in RAM una pagina da 4 KiB: era questo a rallentare la lettura di un testo mai visto. Ora il file si stacca dalla memoria anche con Qwen4 e le righe si leggono senza passare dalla cache di Windows, 256 richieste insieme: 85-92.000 al secondo. Le ultime 524.288 restano in una memoria compatta da 45 MB, e quelle del blocco dopo si leggono mentre la scheda calcola quello di adesso (`llama-table.cpp`) |
| Scaffale (dalla 11) | Con una finestra molto ampia restano pochi esperti in VRAM, e Windows ne lascia bloccare solo una parte in RAM: gli altri si rileggevano dal file a ogni blocco. Se la RAM libera basta per tutti, ora aspettano in memoria normale. O tutti o nessuno: se non bastasse, il motore lavora come prima |
| Banchina (dalla 11) | Dalla memoria normale alla scheda la copia va a metà velocità. Un thread porta gli esperti dei prossimi livelli in una piccola memoria bloccata (48-128 MB), nell'ordine in cui li ha chiesti il blocco precedente, e da lì partono a velocità piena |
| Molte copie con una chiamata (dalla 11) | Un blocco grande sposta migliaia di esperti, e su Windows ogni chiamata al driver costa circa 25 microsecondi. Ora partono a gruppi (`cudaMemcpyBatchAsync`) |

L'idea di far calcolare al processore gli esperti mancanti, con la scheda che lo chiama direttamente, viene da PolyStrata (licenza MIT). Il codice è scritto da zero.

La qualità non cambia. Con Qwen4 le probabilità coincidono con quelle del motore ufficiale. Con Inkling l'attenzione raggruppata cambia gli arrotondamenti quanto l'ufficiale li cambia da solo leggendo a gruppi di 4 invece che uno alla volta, e la perplessità non peggiora. Il calcolo sul processore arrotonda in modo un po' diverso dalla scheda, come fa llama.cpp ufficiale quando calcola uno strato sulla CPU: anche qui la perplessità è pari. Per avere numeri identici servono `VERTEX_ATTN_BY_HEAD=0` e `VERTEX_CPU=0`, al costo della velocità.

## Qwen3.8 27B e Bonsai
| Parte | Cosa fa |
|---|---|
| Pesi ternari sulla scheda (`PTQ1_0`) | Bonsai ha pesi con tre valori soli, cinque per byte. llama.cpp ufficiale non li calcola sulle schede NVIDIA. Le operazioni vengono dalla proposta [ggml-org/llama.cpp#29676](https://github.com/ggml-org/llama.cpp/pull/29676) (MIT), portata su questa base |
| Bozze nello stesso file (`--spec-type draft-mtp`) | Uno strato in più propone tre parole e il modello le controlla in un giro solo. Il testo è quello del modello. È una funzione di llama.cpp: Vertex la accende perché qui rende |
| Parte finale dei livelli al processore (`--n-cpu-ffn N`) | Se il file non sta tutto in VRAM (Q2_K_XL), il processore calcola la FFN dei primi N livelli: è la parte che pesa di più e che riceve meno dati. Anche questa è di llama.cpp. Quanti livelli lo calcola Vertex. Con i pesi ternari mai: il processore lì è venti volte più lento |
| Immagini lette dal processore (`--no-mmproj-offload`) | Il lettore di immagini occuperebbe 1 GB di VRAM. Sul processore una foto richiede circa 8 secondi, e il modello resta alla sua velocità |

## Modelli densi: giostra e albero
Un modello denso da 19 GB non sta in 8 GB di VRAM, e nemmeno sommando la RAM libera (circa 9 GB su questo PC). A ogni parola servono tutti i pesi: leggerne 7-10 GB dal disco costa 2-4 secondi, e una parola ogni 3 secondi non serve a nessuno. Il tempo di un giro però è quasi lo stesso per 1 parola o per 400. Quindi:

| Parte | Cosa fa |
|---|---|
| Giostra | I pesi stanno su tre piani: una parte fissa in VRAM (distribuita in modo uniforme fra i livelli), una parte in RAM, il resto nel file. A ogni giro un thread legge il file senza mai fermarsi, nell'ordine in cui serviranno i pesi, e una seconda coda della scheda li copia mentre la prima calcola |
| RAM su due piani | Windows blocca per la scheda al massimo circa metà della RAM. Il resto della RAM libera tiene altri pesi in memoria normale: quando un altro programma ne ha bisogno, il motore la restituisce e legge quella parte dal file |
| Albero | Un modello piccolo propone centinaia di continuazioni possibili, disposte ad albero. Il modello grande le controlla tutte in un giro solo e tiene il ramo che avrebbe scritto lui. **Il testo è quello del modello grande**: il piccolo decide solo la velocità |
| Ripetizioni | All'albero si aggiunge il seguito più probabile secondo il testo già in memoria: aiuta quando si riscrive un file o si cita un documento |
| DFlash | Se il modello ha un suo modello di bozze DFlash 2 (Ripple), l'albero nasce dalle sue probabilità invece che da un modello piccolo |
| Memoria di lavoro ridotta | Punteggi solo per le parole che servono, tabella delle parole letta a righe, niente percorso misto testo e immagini, finestra scorrevole contata per una chat sola: circa 1,5 GB in meno, che vanno ai pesi |

L'idea dell'albero verificato in un giro solo non è nostra: è descritta in SpecExec ([arXiv 2406.02532](https://arxiv.org/abs/2406.02532)). Il codice è scritto da zero.

Quanto rende dipende da quanto il testo è prevedibile: molto con il codice, meno con la prosa in italiano.

## Variabili
| Variabile | Effetto |
|---|---|
| `VERTEX_STORE=1` | Attiva tutto. Senza, resta attiva solo l'attenzione raggruppata |
| `VERTEX_PROFILE=file` | Dove leggere e salvare il profilo d'uso |
| `VERTEX_STORE_MARGIN_MIB` | RAM da lasciare libera (predefinito 1024, fino a metà se la RAM è poca) |
| `VERTEX_STORE_EXTRA` | Copie doppie al massimo, come quota della cache (predefinito 0,4) |
| `VERTEX_STORE_PIN_MIB` | Memoria bloccata al massimo (predefinito: metà della RAM meno 800) |
| `VERTEX_CPU=0` | Spegne il calcolo sul processore: Inkling torna a copiare gli esperti sulla scheda, usa un solo core e scrive a circa 50 token/s |
| `VERTEX_CPU_THREADS` | Thread per il calcolo (predefinito: metà di quelli del processore, da 2 a 16) |
| `VERTEX_ENTER` | Esperti che possono entrare in VRAM fra una parola e l'altra, per gruppo di strati (predefinito 4) |
| `VERTEX_AHEAD` | Livelli copiati in anticipo durante la lettura (predefinito 2, 0 per spegnere). Ogni livello costa circa 385 MB di VRAM con Inkling e 50-160 con Qwen4. Vertex lo sceglie in base alla VRAM libera |
| `VERTEX_AHEAD_MIN` | Token minimi per copiare in anticipo (predefinito 192) |
| `VERTEX_DIAG=0` | Spegne le tabelle compatte di Inkling. Servono circa 500 MB di VRAM in più. Con 2 finge che i token non siano mai in ordine: serve solo a provare quel caso |
| `VERTEX_ATTN_BY_HEAD=0` | Spegne l'attenzione raggruppata |
| `VERTEX_SHORTLIST=0` | Spegne la scelta veloce della parola |
| `VERTEX_SMALL` | Token fino a cui si legge a gruppi di 8 (predefinito 96, 0 per non farlo) |
| `VERTEX_LOADER_REST` | Microsecondi senza richieste dopo cui il lettore dal disco si mette a riposo (predefinito 2 secondi). Serve solo a provare il caso che prima bloccava il motore: con 1 è sempre a riposo |
| `VERTEX_SOLO_TESTO=1` | Non riserva memoria per le immagini |
| `VERTEX_DETACH=0` | Con i modelli a esperti, tiene il file mappato in memoria come prima |
| `VERTEX_EARLY_MIB`, `VERTEX_EARLY_MIN` | RAM per la lettura anticipata dal file (predefinito 512, 0 per spegnerla) e token minimi del blocco (1024) |
| `VERTEX_READER_MIB` | Oltre quanti MiB di esperti solo nel file il lettore prenota la sua memoria prima della scorta in RAM (predefinito 2048) |
| `VERTEX_BORROW=0` | Gli esperti non usano la memoria del blocco di lettura (serve a Nemotron, Flash-Next e Gemma) |
| `VERTEX_HINT` | Quanti esperti prevedere per livello durante la scrittura (predefinito il 60% di quelli usati, 0 per spegnere la previsione) |
| `VERTEX_HINT_DEPTH`, `VERTEX_HINT_DELAY` | Letture previste in corso insieme (2) e microsecondi da aspettare prima di farle, se manca ancora la richiesta vera (200) |
| `VERTEX_TRANSIT` | Posti in memoria per gli esperti che vanno dal disco alla scheda senza copie (32, 0 per spegnere tutto, previsione compresa) |
| `VERTEX_GIOSTRA=1` | Attiva la giostra per i modelli densi. Vuole anche `GGML_OP_OFFLOAD_MIN_BATCH=1` e l'opzione `--giostra N`, i MiB fissi in VRAM |
| `VERTEX_GIOSTRA_RAM_MIB`, `_MARGINE_MIB`, `_ANELLO_MIB`, `_ANTICIPO` | RAM bloccata per i pesi, RAM da lasciare libera, memoria di passaggio per ciò che arriva dal file, pesi copiati in anticipo. Predefiniti: calcolati all'avvio |
| `VERTEX_SHELF=0`, `VERTEX_SHELF_MARGIN_MIB` | Spegne lo scaffale; RAM che deve restare libera dopo averlo riempito (predefinito 800; con la finestra oltre 131.072 token Vertex passa 1.000, o 2.000 se il modello vede le immagini) |
| `VERTEX_TABLE_ROWS`, `VERTEX_TABLE_AHEAD=0` | Righe della tabella n-gram tenute in memoria (predefinito 524.288, 0 per leggere dal file mappato); spegne la lettura anticipata delle righe del blocco dopo |
| `VERTEX_CHECK=1` | Controllo: confronta ogni esperto e ogni peso della giostra, byte per byte, con il file del modello, e le tabelle veloci e compatte con quelle originali. Lento |

## Ricostruirlo
`compila.cmd` scarica llama.cpp b13718, applica la modifica, compila, esegue i test e copia il risultato in `%LOCALAPPDATA%\Vertex\engine\vertex-N`, con N da 7 in poi. Vertex non usa i precedenti: si chiamavano `nocciolo-N`, il vecchio nome del progetto, e leggevano variabili con quel nome. Servono Git, Visual Studio Build Tools 2022 e CUDA Toolkit 13.5.

L'albero si sceglie con `--spec-type draft-tree -md BOZZE.gguf --spec-draft-n-max NODI`.

Dalla versione 8 il programma è uno solo per tutte le schede NVIDIA dalla GTX 16 in poi (architetture 75, 86, 89 e 120) e per i processori con AVX2, cioè dal 2013. Va veloce come quello fatto su misura (Inkling 60,9-65,2 token/s contro 60,9-65,0) e pesa 128 MB invece di 88. È stato eseguito solo su una RTX 5060. **Per le altre schede il codice c'è, ma nessuno l'ha ancora provato.**

Per funzionare su un altro PC gli servono anche le librerie di Microsoft (`msvcp140`, `vcruntime140`, `vcruntime140_1`, `vcomp140`), che `pacchetto/crea.mjs` mette nel pacchetto, e quelle di NVIDIA (`cublas64_13`, `cublasLt64_13`), che Vertex prende dal motore ufficiale appena scaricato.

`motore/profili` contiene i profili d'uso di partenza di Qwen4, Inkling e Gemma 4 26B, ricavati da dodici testi qualunque in italiano, inglese e codice. Chi installa parte da quelli, poi il profilo si adatta a ciò che chiede.

## La finestra e l'installazione (`app/`)
`node pacchetto/crea.mjs windows [CARTELLA]` fa lo zip e l'installazione. Scarica da sé Node, WebView2 e Inno Setup, controllandone l'impronta. Serve il motore già compilato e Visual Studio Build Tools 2022.

| File | Che cosa fa |
|---|---|
| `Vertex.cpp` | La finestra: avvia il programma, lo mostra, lo chiude. È la gemella di `motore/macos/app/Vertex.m`: una modifica al comportamento va fatta in tutte e due |
| `crea.cmd` | La compila. Icona, versione e requisiti sono in `Vertex.rc` e `Vertex.manifest` |
| `installa.iss` | L'installazione, in italiano e in inglese |

Per le prove si usano `VERTEX_DATA` e `VERTEX_PORT`, come per il programma: la finestra di prova convive con quella vera. Su un Windows pulito l'installazione si prova con `.github/workflows/installazione.yml` (a mano, da GitHub): lì si prova anche che cosa succede senza WebView2. Per l'installazione senza domande: `/VERYSILENT /SUPPRESSMSGBOXES`.

Non è firmata: Windows avvisa alla prima apertura del file scaricato. I programmi che installa non portano più quel segno, quindi l'avviso compare una volta sola.
