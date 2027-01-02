# Motore per Mac

**Obiettivo:** far girare modelli a esperti più grandi della memoria su qualsiasi Mac con processore Apple, da 8 GB in su, con la qualità intatta. I due modelli di riferimento sono Qwen4 35B A3B e Inkling 2 Mini. Le scelte che cambiano le risposte si propongono all'utente, spente, con la perdita misurata.

**Dall'1/1/2027 il programma vuole il motore `vertex-7`** (vedi "Motore `vertex-7`"). Su un Mac che ne ha uno più vecchio va compilato (`motore/macos/compila.sh`), altrimenti si usa quello ufficiale. Il 6 e il 7 sono stati fatti e provati su un Mac mini M4 da 16 GB, dove Qwen4 scrive a 59 token/s (vedi "Motore `vertex-6`"). **Sul MacBook M2 non è ancora stato provato.**

**Stato (`vertex-5`, cioè il motore 4 con i nomi nuovi), su un MacBook Air M2 da 8 GB:** Qwen4 scrive a **15 token/s** (9,4 con il motore ufficiale), legge fino a 200 token/s e ha una finestra da 32.768 token. Le risposte sono le stesse del motore ufficiale. Inkling scrive a **7,5 token/s** (2,4 con il motore ufficiale) e legge a 60-80, con una finestra da 16.384. Qualità pari all'ufficiale. Serve anche ogni altro modello a esperti che llama.cpp conosce, con un piano calcolato sul momento (vedi "Qualsiasi modello, qualsiasi Mac"). Il motore compilato funziona su tutti i Mac da M1 in su, ma **è stato provato solo su questo**.

| Cosa | Comando |
|---|---|
| Compilare e installare il motore (2 minuti, il triplo con `PIANO=1`, che scalda meno) | `motore/macos/compila.sh` |
| Creare l'app da distribuire (30 secondi) | `motore/macos/app/crea.sh` |
| Fare motore e app sui computer di GitHub, senza un Mac proprio (mai eseguito finora) | `.github/workflows/app-mac.yml`, si avvia a mano |
| Vedere computer e modelli, e misurare la velocità | `node bin/vertex.js controlla --prova`, oppure Impostazioni, "Questo computer" |

## Cosa cambia rispetto a Windows
Il Mac ha una memoria sola per processore e scheda. Lo scambio tra VRAM e RAM, che è il cuore del motore per Windows, qui non serve: i livelli sono due, memoria e disco. Conta quindi quanti esperti restano in memoria e quanto costa leggere gli altri.

| Idea del motore Windows | Sul Mac |
|---|---|
| Copia unica VRAM/RAM | Non serve |
| Terzo livello su disco | Diventa la parte principale |
| Profilo d'uso, esperti giusti già in memoria all'avvio | Utile. Nella modifica attuale parte solo con `VERTEX_STORE`: va separato |
| VRAM bilanciata fra i gruppi di strati | Utile |
| Messaggi brevi a gruppi di 8 | Utile con Inkling, quando la cache non contiene uno strato intero |
| Attenzione raggruppata di Inkling | Riscritta per Metal: toglie 1,2 GB di memoria di lavoro |
| Scelta veloce della parola | Funziona già, senza istruzioni speciali per ARM |

## Cosa si sa già
**Quanto si leggerebbe dal disco.** Simulazione con le tracce vere dei due modelli (Qwen4 2.396 token, Inkling 797) e la regola di uscita di llama.cpp, dopo il primo quarto:

| Modello | Esperti in memoria | Trovati | Da leggere per token | Tetto col disco a 1,5 GB/s | a 3 GB/s |
|---|---|---|---|---|---|
| Qwen4, 8.880 MB di esperti | 2.000 MB | 86,2% | 38 MB | 39 token/s | 79 |
| | 2.500 MB | 89,6% | 29 MB | 52 | 104 |
| | 3.000 MB | 92,1% | 22 MB | 68 | 137 |
| Inkling, 7.523 MB | 2.000 MB | 82,5% | 158 MB | 9 | 19 |
| | 2.500 MB | 86,9% | 117 MB | 13 | 26 |
| | 3.000 MB | 90,1% | 87 MB | 17 | 34 |

Il tetto conta solo il disco: va aggiunto il calcolo. Stima complessiva: Qwen4 10-20 token/s (misurati poi: 15), Inkling 5-10, da verificare.

**Quanta memoria serve oltre agli esperti.** Qwen4: circa 2.000 MB di altri pesi, più contesto (16.384 token: circa 350 MB) e memoria di lavoro. Inkling: circa 1.200 MB di altri pesi. Metal concede di serie due terzi della memoria, cioè 5.461 MB su 8 GB. La tabella n-gram di Qwen4 (11 GB) resta su disco (`--lazy-mode on`).

**llama.cpp b13718 su Metal, letto nel codice e non provato.** La cache degli esperti (`--moe-cache-mib` con `-cmoe`) accetta la scheda Apple, ma le operazioni che cercano e copiano gli esperti dentro il grafo esistono solo per altre schede: a ogni strato si passa dal processore. Con `LLAMA_MOE_CACHE_DIRECT_IO=1` gli esperti si leggono saltando la cache di macOS (`F_NOCACHE`).

**Un riferimento esterno.** PolyStrata (MIT) dichiara 13-14 token/s con Qwen4 a 3 bit su un M4 da 16 GB, sotto i 16 GB dice che il modello non ci sta. Dichiara anche che tenere le tre matrici di ogni esperto una accanto all'altra in un secondo file rende circa il 17% in scrittura.

**Il disco del MacBook, misurato il 27/12/2026** con il file vero di Qwen4 (11,9 GB). Media di tre misure, tranne `mmap` (una sola).

| Lettura | 1 alla volta | 4 insieme | 8 insieme |
|---|---|---|---|
| Diretta e allineata, più una copia in memoria, 300 KB | 1,2 GB/s | 2,9 | 3,3 |
| Diretta e allineata, più una copia in memoria, 600 KB | 1,6 GB/s | 3,4 | 3,5 |
| Diretta e non allineata, 300 KB | 1,0 GB/s | 2,6 | 3,1 |
| Diretta e non allineata, 600 KB | 1,3 GB/s | 3,2 | 3,2 |
| Tramite `mmap`, 300 KB | 0,2 GB/s | 0,5 | 0,9 |

Quindi: la lettura diretta è obbligatoria e bastano 4-8 letture insieme. Conviene allinearle a 16 KB anche se costa una copia in memoria: senza, si perde dal 5 al 15% circa.

## Risultati con Qwen4
MacBook Air M2 da 8 GB, 27/12/2026, con VS Code e altre app aperte, temperatura 0.

| | Ufficiale b13718 | Motore 1 | Motore 2 |
|---|---|---|---|
| Scrittura | 9,4 token/s | 11,3-11,8 | **15,0-15,7** |
| Lettura di 2.608 token | non misurata | 140-154 token/s | **201-209** |
| Messaggio breve (47 token) | non misurato | 1,9 s | **1,3-1,5 s** |

| Esperti in memoria | Scrittura | Note |
|---|---|---|
| 1.400 MB | 15,0-15,7 token/s | |
| 1.000 MB | 14,2-14,7 | |
| 900 MB | 10,7-10,9 | ma a computer caldo e con 15.000-30.000 token in memoria |
| 700 MB | 13,5-14,5 | i messaggi di 9-31 token richiedono 4 secondi, vedi "Posti minimi" |

**Finestra piena.** Quattro fatti nascosti nel codice e nei documenti del progetto, ritrovati 4 su 4 in tutte le prove.

| Finestra | Token letti | Lettura | Scrittura dopo | Swap scritto |
|---|---|---|---|---|
| 16.384, 1.400 MB di esperti | 15.580 | 128/s | 11,9 token/s | 726 MB |
| 16.384, 900 MB | 15.580 | 134/s | 10,9 | 86 MB |
| **32.768, 900 MB** (scelta) | 30.241 | 113/s | 10,7 | 1.610 MB |

Lo swap sono le altre app che macOS sposta sul disco: varia molto da una prova all'altra e non rallenta il modello.

**Calore.** L'Air non ha ventole. Leggendo senza sosta la scheda resta al massimo per circa 45 secondi, poi arriva a 100 gradi e rallenta: da 165 a circa 100 token/s, stabili. Un Mac con le ventole non dovrebbe avere questo calo (non provato).

**Uso prolungato.** Due chat alternate attraverso Vertex, con documenti e domande brevi e lunghe, VS Code aperto, 12 minuti per modello:

| | Messaggi | Errori | Scrittura (mediana) | Contesto massimo | Temperatura | Swap scritto |
|---|---|---|---|---|---|---|
| Qwen4 | 19 | 0 | 10,9-15,5 token/s (12,6) | 14.184 token | 70-88 gradi | 3,2 GB |
| Inkling | 10 | 0 | 6,3-7,6 (7,1) | 5.321 | 76-82 | 1,2 GB |

Qwen4 parte a 15 e si assesta a 11-13, per il calore e il contesto che cresce. In una prova precedente è arrivato a 97 gradi ed è sceso a 8 per circa un minuto. Con Qwen4 lo swap varia fra 2,5 e 3,2 GB da una prova all'altra, e alleggerire i punti di ritorno non l'ha ridotto; con Inkling è passato da 2,8 a 1,2 GB, una prova per versione.

**Immagini.** Con 8 GB e altre app aperte: finestra da 16.384 e 560 MB di esperti. Una figura con una scritta, letta e descritta bene in 11 secondi, 13-14 token/s.

**Qualità.** `llama-perplexity --kl-divergence` contro il motore ufficiale, 512 posizioni di codice e italiano:

| Confronto | Divergenza media | Massima | Stessa parola più probabile |
|---|---|---|---|
| A blocchi di 512 | 0,000000 | 0,00005 | 100% |
| Una parola alla volta | 0,000000 | 0,00005 | 100% |

## Risultati con Inkling
Stesso Mac, temperatura 0, blocchi da 512, lettura diretta dal disco. Inkling è più pesante di Qwen4 su un Mac piccolo: 12 dei suoi 24 strati si percorrono tre volte, e ogni esperto pesa 2,4 MB invece di 0,9.

| Esperti in memoria | Scrittura | Messaggio di 43 token | Lettura di 1.649 token |
|---|---|---|---|
| Ufficiale b13718, 1.000 MB | 2,3-2,5 token/s | 23 s | interrotta: 2,5 GB scritti nello swap |
| Motore 2, 1.000 MB | 4,7-5,0 | circa 21 s | non misurata |
| 1.100-1.300 MB | 6,0-7,0 | 5,7 s | 64/s |
| **1.700 MB** (scelta con 8 GB) | 7,4-7,8 | 4,4 s | circa 65/s |
| 2.350 MB | 7,3-7,9 | 3,4 s | 82/s |

**Finestra piena**: 32.768 token con 1.200 MB di esperti, 32.030 letti a 57/s, 5,5 token/s dopo, 4 fatti ritrovati su 4. La scelta automatica con 8 GB resta 16.384: la finestra doppia toglie memoria agli esperti e costa il 17% in scrittura.

**Immagini**: funzionano. Una figura con una scritta è stata descritta bene in 65 secondi, compreso il caricamento, a 4,3 token/s.

**Qualità.** L'attenzione è calcolata in un altro modo e cambia gli arrotondamenti, come su Windows. Divergenza dalle probabilità del motore ufficiale:

| Confronto | Media | Stessa parola più probabile |
|---|---|---|
| Inkling, nostro contro ufficiale (4.080 posizioni) | 0,0041 | 97,1% |
| Inkling, nostro senza la nuova attenzione (765 posizioni) | 0,000000 | 100% |
| Per confronto, Qwen4 ufficiale contro sé stesso, con e senza attenzione rapida di Metal | 0,0063 | 95,1% |

È arrotondamento e non perdita: la probabilità data alla parola giusta cambia in media di −0,013% ± 0,023%, e il calcolo isolato differisce dal riferimento del processore di 4 miliardesimi, come quelli ufficiali. `-fa off` torna alla strada originale, con 1,2 GB in più di memoria di lavoro.

## La modifica
`vertex.patch`, per llama.cpp b13718, con il motore 7 circa 5.950 righe aggiunte in 54 file, prove comprese.

| Parte | Cosa fa | Effetto |
|---|---|---|
| Lettura diretta nella memoria della scheda | L'originale legge ogni esperto in un appoggio e lo copia altre due volte. La memoria è la stessa: qui si legge al suo posto | Niente swap, lettura più veloce |
| Scheda tenuta sveglia | Mentre si aspetta il disco la scheda resta ferma, macOS le abbassa la frequenza e i calcoli dopo durano il doppio (misurato: 1.398 MHz fissi con questo lavoro). Un lavoro minuscolo da 4 ms, ripetuto, lo evita. Si ferma 30 ms dopo l'ultimo strato | Da 10,1 a 15 token/s |
| Numeri scambiati senza comandi | Gli esperti scelti si leggono e i posti si scrivono direttamente, senza chiedere una copia alla scheda | +1 token/s |
| **Lettura in anticipo** | Prima di calcolare uno strato si stima quali esperti userà il successivo, con il suo stesso selettore, e si leggono mentre la scheda lavora. La stima serve solo a leggere prima: se sbaglia si legge quello giusto. Ne indovina il 71-77% | +2-3 token/s |
| Blocchi grandi dalla cache | Anche leggendo un testo lungo si usa la memoria degli esperti, invece di una seconda copia | +30-45% in lettura, meno memoria |
| Moltiplicazione per matrici strette | `kernel_mul_mv_q4_K_f32_rg4`: Qwen4 ha una matrice da 256 colonne per strato che l'originale calcola tre volte più lentamente del necessario | −3 ms a token, bit identici |
| Gruppi da non più di 1.024 posti | Metal distingue al massimo 1.024 esperti per volta. Con molta memoria la cache si divide per strati | Serve ai Mac da 16 GB in su |
| Posti minimi | Con poca memoria ogni gruppo tiene comunque i posti di uno strato intero. Altrimenti i messaggi di 9-31 token finivano calcolati dal processore | Da 4,3 a 1,5 s con 1.000 MB |
| Messaggi corti a pezzi | Se nemmeno così uno strato ci sta (Inkling sotto i 2.350 MB), i blocchi sotto le 32 parole si dividono in pezzi che nella cache ci stanno | Inkling, 31 parole: da 8,7 a 2,6 s |
| Lettura in anticipo per Inkling | Come sopra, ma tiene conto degli strati percorsi tre volte e del selettore di Inkling. Fra un giro e l'altro non prevede nulla | +17-24% in scrittura, testo identico |
| Attenzione con posizioni relative | Metal non sapeva farla in un colpo solo, e llama.cpp costruiva matrici enormi | Memoria di lavoro da 1.409 a 214 MB |
| Meno punti di ritorno | Questi modelli non sanno tornare indietro di qualche parola: il motore tiene copie intere del loro stato, 164 MB l'una con Inkling, 63 con Qwen4. Erano 4, spesso a poche parole di distanza. Sotto i 24 GB sono 2, l'inizio e la fine dell'ultima domanda, e mai a meno di 32 parole l'uno dall'altro | Con Inkling 300 MB liberi in più |
| Copie delle chat più piccole | Su disco vanno solo gli ultimi due punti, e il file non passa dalla cache dei file di macOS | Inkling, 5.400 token: da 988 a 663 MB, da 1,0 a 0,5 s. Qwen4, 4.300: da 423 a 297 MB |
| Prodotto esterno | `OUT_PROD` mancava su Metal: a ogni strato si passava dal processore | Lettura da 75 a 82 token/s |

| Variabile | Effetto |
|---|---|
| `LLAMA_MOE_CACHE_DIRECT_IO=1` | Attiva la lettura diretta, quindi quasi tutto il resto. Vertex la imposta da solo |
| `VERTEX_ANTICIPO=N` | Esperti da leggere in anticipo per ogni token (10). `0` la toglie |
| `VERTEX_GRANDI=0` | I blocchi grandi tornano alla seconda copia |
| `VERTEX_DIRECT=0` | Torna al modo di copiare originale |
| `VERTEX_SVEGLIA=0` | Lascia addormentare la scheda |
| `VERTEX_SPEZZA=N` | Fino a quante parole un messaggio corto si divide (31). `0` lo toglie |
| `VERTEX_COPIE_CACHE=1` | Le copie delle chat tornano a passare dalla cache dei file di macOS |
| `VERTEX_RITMO=FILE` | File con il ritmo di scrittura, da 20 a 100. Vedi "Ritmo e calore" |
| `VERTEX_GRUPPO=N` | Posti massimi per gruppo, per provare la divisione anche su un Mac piccolo |

**Prove** (`compila.sh` le fa da solo): `test-llama-archs` con deepseek2, inkling2_loop e qwen4exp confronta il motore con il processore, con cache piccole e grandi. Per i modelli a esperti serve `VERTEX_TEST_CACHE` (moltiplica la cache del test) e si può cambiare il blocco con `VERTEX_TEST_UB`. Una alla volta: usano lo stesso file temporaneo. `test-backend-ops` confronta con il processore i calcoli nuovi. Il motore ufficiale non sa salvare un Inkling di prova, quindi lì la lettura in anticipo si verifica solo con il modello vero: stesso testo con `VERTEX_ANTICIPO=0` e senza.

**Un errore da ricordare.** La prima versione della lettura in anticipo superava tutte le prove e dava testi identici, ma aveva un errore silenzioso: con una cache piccola e un blocco di 32 token esatti la scheda poteva usare un esperto letto a metà. L'ha trovato una revisione del codice, non una misura. Ora è corretto e verificato. Chi tocca `busy`, `reserve` e `early_*` in `llama-moe-cache.cpp` lo tenga presente.

### Dove va il tempo
Scrittura, circa 65 ms a token: 53 di calcolo della scheda, il resto attesa del disco per gli esperti non previsti.

| Calcolo | ms a token |
|---|---|
| Esperti | 14 |
| Attenzione lineare (`qkvz` e uscita) | 9,4 |
| Uscita sul vocabolario | 4,8 |
| Collegamenti fra strati (`q8_0` 8192x260) | 4,8 |
| `hc_gate` | 2, erano 6,6 |
| Selettori degli esperti | 2,4, metà per la previsione |
| Circa 1.000 calcoli piccoli | 4,8 |

Con Inkling, a 2.350 MB: circa 52 ms di disco e 89 di scheda per token. Quasi metà della scheda va negli esperti.

**Un secondo errore da ricordare.** Negli strati percorsi più volte solo quello "fisico" ha l'elenco degli esperti. La prima versione usava quello "virtuale": prenotava i posti e li dichiarava pronti senza leggere nulla, e il testo cambiava a ogni prova. Un testo che cambia fra due prove uguali a temperatura 0 è sempre un errore.

### Provato e scartato
- **Domande dell'attenzione in precisione piena** (Inkling): la divergenza non cambia, 0,0030 contro 0,0029.
- **Riscrivere il calcolo degli esperti di Inkling**: il formato `iq2` è già compatto, il guadagno possibile è del 2-3%.
- **Blocchi da 1.024 con Inkling** su 8 GB: +9% in lettura per 290 MB in più.
- **Dividere le letture dal disco** in pezzi più piccoli: nessun guadagno.
- **Altre regole per scegliere chi esce dalla memoria**: 57,6 esperti mancanti per token con quella attuale, da 58 a 101 con le altre. Il minimo teorico, conoscendo il futuro, è 29.
- **Calcolo degli esperti riscritto**: al massimo 1-2 ms a token. Il limite è leggere le tabelle.
- **Pesi copiati in memoria normale** invece che dal file: stessa velocità.
- **Previsione che si corregge da sola**: nella simulazione copre il 76% invece del 70%, cioè 1-2% di velocità. Tenuta come idea.
- **Leggere in anticipo di due strati**: ne indovina il 66%, contro il 77% di uno.
- **Più fili del processore**: nessuna differenza.
- **Blocchi da 2.048** su 8 GB: +7% in lettura per 300 MB in più. Usati solo dove la memoria abbonda.

## Qualsiasi modello, qualsiasi Mac
Fino al motore 3 le impostazioni erano scritte a mano per due modelli. Dal 4 Vertex le ricava per ogni modello a esperti, in `src/backends/piano.ts`:

1. **Quanta memoria c'è**: `memoriaMac` in `src/sistema/macos.ts`.
2. **Quanta ne serve davvero**: si chiede al motore. `llama-fit-params` prepara il modello senza caricarne i pesi, in 0,3 secondi, e dice quanto occupano pesi, contesto e lavoro. Le risposte restano in `stime.json`.
3. **La scelta**: se il modello sta tutto in memoria con almeno 32.768 token di finestra, si fa così, con la finestra più ampia che ci sta. Altrimenti si prende la finestra più ampia che lascia in memoria abbastanza esperti (metà oltre i 32.768 token, un quinto a 32.768, un decimo a 16.384).
4. **Per i due file misurati a lungo** (Qwen4 `IQ2_XXS` e Inkling `Q2_K_XL`) restano le regole di `src/backends/unica.ts`. Le loro versioni più grandi seguono il piano generale.

Un modello che non ci sta viene rifiutato prima di caricarlo, con la memoria che manca. Uno denso molto più grande della memoria pure: non sarebbe lento, bloccherebbe il Mac.

**Quanto è giusta la stima.** Qwen4: 294 MB di memoria di lavoro stimati, 260 veri. Inkling: da 233 a 370 più 123, contro 400 misurati. Prima della correzione nel motore Qwen4 dava 1.039, perché prenotava un'uscita per ogni token.

**Un modello mai misurato prima: Granite 4 H Tiny** (`Q4_K_M`, ibrido, 4 GB), temperatura 0:

| | Finestra | Esperti in memoria | Scrittura | Lettura |
|---|---|---|---|---|
| Ufficiale b13718, tutto sulla scheda | 8.192 | tutti | 37,5 token/s | 464/s |
| Nostro, tutto in memoria (5.461 MB) | 98.304 | tutti | 37,3 | 509/s |
| Nostro, con 3.000 MB | 32.768 | 51% | 20,7 | 402/s |

Testi identici nei tre casi.

**Il secondo: Gemma 4 26B A4B** (`UD-IQ2_M`, 10 GB), 4.096 MB liberi, temperatura 0. Qui il motore ufficiale mostra perché serve il nostro:

| | Esperti in memoria | Scrittura | Lettura | Swap in uso |
|---|---|---|---|---|
| Ufficiale, scelta automatica | sul processore | 1,6 token/s | 26/s | **7,2 GB** |
| Ufficiale, con le opzioni del nostro piano | 1.554 MB (20%) | 6,3 | non misurata | 3,1 GB, quello di prima |
| **Nostro** | 1.554 MB (20%) | **10,8-10,9** | **145/s** | 3,1 GB, quello di prima |

Con le stesse opzioni i testi sono identici, anche ripetendo la prova. Con la scelta automatica l'ufficiale calcola gli esperti sul processore, che arrotonda in modo diverso: il testo si separa dopo 111 caratteri. Da allora, su Mac, anche il motore di riserva riceve le opzioni del piano quando il modello non ci sta. Con le immagini servono 4,2 GB liberi: su 8 GB di solito non bastano, e Vertex lo dice.

**Il piano per ogni Mac.** Finestra ed esperti in memoria, con gli altri programmi che tengono circa 5,5 GB. **È calcolato, non provato**, tranne la colonna da 8 GB per Qwen4 `IQ2_XXS`, Inkling `Q2_K_XL` e Gemma. Granite è stato provato con altre quantità di memoria.

| Modello | 8 GB | 16 GB | 24 GB | 32 GB | 48 GB | 64 GB | 128 GB |
|---|---|---|---|---|---|---|---|
| Qwen4 35B `IQ2_XXS`, 23 GB su disco | 32k, 11% | **32k, tutto** (misurato, vedi sotto) | 128k, tutto | tutto | tutto | tutto | tutto |
| Qwen4 35B `Q4_K_XL` | no | 32k, 32% | 128k, 50% | 128k, 76% | tutto | tutto | tutto |
| Inkling 2 Mini `Q2_K_XL` | 16k, 23% | 64k, tutto | tutto | tutto | tutto | tutto | tutto |
| Inkling 2 Mini `Q4_K_XL` | 8k, 10% | 32k, 48% | 64k, 69% | tutto | tutto | tutto | tutto |
| Granite 4 H Tiny `Q4_K_M` | 128k, 64% | tutto | tutto | tutto | tutto | tutto | tutto |
| Gemma 4 26B A4B `IQ2_M` | 16k, 20% | 128k, 78% | 128k, tutto | tutto | tutto | tutto | tutto |
| gpt-oss 20B `Q4_K_M` | 16k, 23% | 128k, 71% | tutto | tutto | tutto | tutto | tutto |
| LFM2.5 24B `Q4_K_XL` | 16k, 20% | 128k, 50% | 96k, tutto | tutto | tutto | tutto | tutto |
| Qwen3.6 35B `Q4_K_XL` | 8k, 7% | 32k, 39% | 96k, 61% | 128k, 86% | tutto | tutto | tutto |
| Qwen3 Coder Next 80B `IQ3_XXS` | 8k, 7% | 32k, 30% | 32k, 52% | 128k, 64% | tutto | tutto | tutto |
| Nemotron 3.5 Bolt 74B, 22 GB | no | 32k, 32% | 128k, 57% | 96k, tutto | tutto | tutto | tutto |
| NemoChonk Nano 95B `IQ2_XXS` | no | 32k, 29% | 64k, 51% | 128k, 69% | tutto | tutto | tutto |
| Ornith 1.5 122B `IQ2_XXS` | no | 16k, 17% | 32k, 31% | 32k, 46% | 128k, 81% | tutto | tutto |
| Qwen3.8 Flash-Next 177B `IQ2_XS` | no | 16k, 12% | 32k, 25% | 32k, 39% | 128k, 71% | 64k, tutto | tutto |
| Qwen3.8 Flash-Next 177B `Q4_K_XL` | no | no | 16k, 14% | 16k, 22% | 32k, 41% | 128k, 55% | tutto |

I modelli sono di `unsloth` su Hugging Face, tranne Granite e Nemotron. "No": non ci sta. Sotto il 15-20% di esperti ci si aspetta una scrittura lenta. Qwen4 è l'eccezione misurata: usa spesso gli stessi esperti, e all'11% scrive ancora a 15 token/s. La velocità di calcolo dipende dal processore: M1 dovrebbe stare un po' sotto questo M2, i modelli Pro e Max molto sopra.

**Chi ha un altro Mac può misurarlo in due minuti**, e il testo che esce si può mandare: contiene il tipo di computer, i nomi dei modelli e i numeri, niente di personale.
- Dall'app: Impostazioni, "Questo computer", "Prova", poi "Copia"
- Dal terminale: `node bin/vertex.js controlla --prova`
- Per misure più fini: `node motore/misura.mjs motore qwen4`

**Prove sulle altre strutture.** Con modelli minuscoli a pesi casuali, il motore con gli esperti sul disco è stato confrontato con il processore su circa 30 strutture a esperti di llama.cpp: 28 passano tutto. `gpt-oss` e `qwen3next` superano la soglia solo nella riga "tutto sulla scheda", con gli stessi identici numeri del motore originale: è arrotondamento, non una nostra modifica. Il confronto non copre `granitehybrid` e `nemotron_h_moe` (il primo è stato provato con un modello vero, qui sopra). `compila.sh` ne ripete tre a ogni compilazione. Per tutte: `VERTEX_TEST_TUTTI=1`.

### Da 16 GB in su: tutto in memoria, o quasi (31/12/2026)
Un tester con un Mac mini M4 da 16 GB aveva 20 token/s con Qwen4. Riprodotto su un Mac mini uguale, preso in affitto: 21. La causa non era il disco né la finestra: **ogni strato con gli esperti sul disco ferma la scheda per circa 0,4 ms anche quando li trova già pronti**, e Qwen4 di strati ne ha 40. La correzione qui sotto è tutta in `src/`, con il motore `vertex-5`; il motore nuovo è nella sezione dopo.

1. **Il limite vero lo dice Metal** (`recommendedMaxWorkingSetSize`): 12.124 MB su questo Mac, non i due terzi della memoria (10.922) che usavamo. Con quello Qwen4 ci sta tutto: 11.296 MB con finestra da 32.768 e contesto a 8 bit.
2. **Quel limite è di tutti i programmi.** `ioreg -c IOAccelerator`, voce `In use system memory`, dice in 13 ms quanto è occupato. Il contatore si ferma a circa 12.108.
3. **La via di mezzo** (`misto` in `unica.ts`), quando tutto non ci sta: i primi strati leggono dal disco (`-ncmoe N`), gli altri restano fissi. Vale per Qwen4 se in memoria ce n'è almeno metà. Con Gemma 4 26B è peggio (18,5 invece di 23,3): lì non si usa.
4. **Se un altro programma prende la memoria grafica**, prima la scheda rallenta e poi il calcolo fallisce con "Compute error". Se una risposta è stata più lenta del solito Vertex guarda il contatore: se è al limite riapre il modello più piccolo, in 2-3 secondi, e la chat passa a quello nuovo senza rileggerla. Se il calcolo fallisce a metà risposta la risposta riparte da sola.
5. **macOS restituisce la memoria di un processo chiuso dopo 0,3 secondi.** Vertex la misurava subito, e il modello aperto dopo un altro partiva con metà memoria. Misurato qui, ma il codice è lo stesso per tutti i Mac: succedeva a ogni cambio di modello, prima foto o finestra allargata. Ora aspetta mezzo secondo.

| Qwen4 `IQ2_XXS`, M4 da 16 GB | Codice | Italiano | Lettura |
|---|---|---|---|
| 1.0.1, automatico (finestra 131.072, 5.354 MB di esperti) | 21,0 | 21,7 | 285/s |
| **Tutto in memoria, finestra 32.768** | **33,1** | **33,1** | 301/s |
| Tutto in memoria, 65.536 (senza margine per altri programmi) | 32,6 | 32,8 | 284/s |

| Esperti in memoria | Tutti gli strati dal disco | Via di mezzo |
|---|---|---|
| 7.950 MB | 17,7 e 18,4 | 29,5 e 29,8 (8 strati dal disco) |
| 7.000 MB | | 28,7 e 28,8 (13) |
| 6.000 MB | | 26,7 e 26,9 (20) |
| 5.350 MB | 21,6 e 22,0 | 23,3 e 23,7 (26) |
| 4.000 MB | 21,1 e 21,5 | 21,9 e 22,4 (34) |

| Memoria grafica presa da un altro programma, con Qwen4 tutto in memoria | In uso | Scrittura |
|---|---|---|
| 0 | 11.626 MB | 33,1 |
| 300 MB | 11.970 | 33,2 |
| 600 MB | 12.108 | 23,1 |
| 900 MB | 12.112 | 18,6 |
| 1.200 MB | | errore |

- I testi sono identici in tutte le prove, swap a zero. Gli altri modelli su questo Mac: Inkling 2 Mini 21 token/s (tutto in memoria, finestra 65.536), Gemma 4 26B 21-22 (59% degli esperti, finestra 32.768; con 131.072 erano 19,5-20,4).
- **La finestra automatica parte da 32.768** e cresce quando serve: tutto in memoria vale più di una finestra enorme. Con un documento da 80.000 token passa a 98.304 e scrive a 26.
- **Le bozze** (`--spec-type draft-mtp`), che qui sembravano non starci, ci stanno dal motore 6: vedi sotto.
- **Sugli 8 GB non cambia niente**, a parte il punto 5: le regole nuove partono da 12 GB di memoria.

### Motore `vertex-6`: da 33 a 60 token/s (31/12/2026)
L'obiettivo dell'utente era 50 token/s con Qwen4 35B sul Mac mini M4 da 16 GB. **Media di sei domande: 59 token/s**, con le stesse parole di prima, lettera per lettera, a temperatura zero. Attraverso l'app, con le impostazioni di tutti i giorni (temperatura 0,7): 59,5 su 8.090 token, da 44 di una mail breve a 69 di una pagina HTML.

| Qwen4 `IQ2_XXS`, M4 da 16 GB, finestra 16.384 | Media | Codice | Italiano | Consigli | Inglese | Ragionamento | Python |
|---|---|---|---|---|---|---|---|
| Motore 5, tutto in memoria | 33 | 33,1 | 33,1 | | | | |
| Motore 6, senza bozze | 38,1 | 37,9 | 38,1 | 38,0 | 37,9 | 37,8 | 38,0 |
| Motore 6, con le bozze | 56,8 | 59,7 | 45,7 | 51,6 | 55,6 | 67,3 | 65,3 |
| **Motore 6, con le bozze e il vaglio** | **59,1** | **62,1** | **48,6** | **53,8** | **57,9** | **69,0** | **67,0** |

Altre lingue: russo 50, cinese 51, arabo 52, giapponese 54, tedesco 46, spagnolo 47. **La prosa in italiano da sola resta poco sotto i 50**: le bozze indovinano meno parole che nel codice (79 su 138 invece di 117 su 145).

Come ci si è arrivati, dal guadagno più grande:
1. **Le bozze.** L'ultimo strato di Qwen4 sa proporre le parole dopo. Il modello intero ne verifica fino a tre in un passaggio solo, e tiene quelle che avrebbe scritto lui. Conviene solo se leggere i pesi per quattro parole costa poco più che per una: per questo i nuclei nuovi (`kernel_mul_mv_colonne`) leggono ogni riga una volta e la moltiplicano per 1-4 colonne. Serve la scheda di M3 o successiva; su M1 e M2 le bozze restano spente.
2. **La memoria per farcele stare.** Metal divideva il file in due viste sovrapposte e contava 333 MB due volte: ora si taglia fra un tensore e l'altro. Lo strato delle bozze, se non avanza posto, si porta a 2 bit mentre si carica: 180 MB in meno, il modello si apre in 4 secondi invece di uno e mezzo. Su 16 GB succede quasi sempre: al limite bastavano 300 MB presi da un altro programma per scendere da 48 a 38. Quello strato propone soltanto: non decide le parole.
3. **Il vaglio** (`VERTEX_VAGLIO=1`, 122 MB). La matrice che dà un punteggio alle 248.320 parole pesa a ogni passaggio. Una sua copia a 2 bit fa una stima, e il valore esatto si calcola solo per le 4.096 parole migliori: 1,5 ms invece di 3,4. Su 1.417 posizioni vere in sei lingue, delle prime 20 parole non se n'è persa nessuna già ricalcolandone 2.048. Vale quando si sceglie fra le prime 64 parole al massimo, come fa Vertex; negli altri casi si fa il conto intero.
4. **La convoluzione di Qwen4 in un'operazione sola** invece di sei (`vertex_conv`): 5%.
5. **La lettura delle parole verificate insieme alla bozza dopo** (`rimanda`): da 1 a 3%.
6. **Le righe della tabella su disco chieste in anticipo** (`llama_prevedi_token`): 1%, di più quando sono fredde.
7. **La scelta fra le prime parole senza ordinarle tutte**: mezzo punto.

- **Che cosa costa**: la finestra comincia da 16.384 invece di 32.768. Quando la chat la riempie Vertex riapre il modello in quella da 32.768, con il contesto a 8 bit e sempre con le bozze: qualche secondo, senza rileggere la chat. Solo se nemmeno lì ci stanno si continua senza, a 34-38 token/s, e in una chat corta si torna indietro dopo un minuto.
- **Con altri programmi aperti** (`interaMac`, dai 12 GB in su): la loro memoria conta per il 40%, perché macOS la comprime circa due volte e mezzo. Qwen4, finestra 16.384, temperatura zero:

| Aperti insieme a Vertex | Prima | Ora | Spostati su disco all'apertura | Gli altri programmi |
|---|---|---|---|---|
| Safari, sette schede e un video (3,8 GB) | 22,8 di media | **54,5** di media | 0,1 GB | fluidi |
| Safari fermo e 2.500 MB, un quarto in uso | | 43-45 nella prosa | 0,1-0,4 GB | fluidi |
| Safari fermo e 5.500 MB, un quarto in uso | | 42-44 nella prosa | 1,6-1,8 GB | da 0,2 a 0,3 secondi a giro |
| Safari fermo e 2.300 MB che non si comprimono, tutti in uso | | 41, poi 26 | 1,5 GB, poi niente | in affanno per due risposte, poi fluidi |

  Nell'ultimo caso la velocità del modello non cala, a bloccarsi sono gli altri: lo si vede solo dai dati che macOS riprende dal disco (`rientri`), 164 MB al secondo contro i 10 di quando va tutto bene. Oltre gli 80 per due risposte di fila il modello lascia 2 GB.
- **I macOS più vecchi**: i calcoli per la scheda li traduce il sistema al primo avvio, e una funzione troppo nuova fermerebbe ogni modello. `lingua.m` lo controlla senza avere un Mac vecchio; lo fa anche il flusso "motore per Mac" su GitHub.
- **Le chat lunghe**: con 22.000 token di contesto si scrive a **48 token/s** invece di 34, con lo stesso testo che si avrebbe senza bozze.
- **La memoria di una chat passa da un formato all'altro.** Dal motore 6 quella salvata a 16 bit si riprende a 8, e il contrario: 5.500 token in un terzo di secondo invece di 25. A 8 bit chiavi e valori sono anche ruotati (Walsh-Hadamard), tranne quelli dell'indice di Qwen4: dimenticarlo dava risposte sensate ma con una divergenza venti volte più alta. Per ricontrollare: le probabilità delle prime parole dopo una ripresa devono distare da quelle lette da zero quanto 8 bit dista da 16, circa 0,005.
- **Con e senza bozze** la memoria ha la stessa forma solo se c'è `VERTEX_RIPRENDI=3` in tutti e due i motori.
- **Le bozze sono al massimo tre.** Con quattro i calcoli prendono un'altra strada e qualche parola cambia.
- **Quanto resta da guadagnare**: poco. I calcoli principali leggono i pesi a 77-95 GB/s, e la memoria di questo Mac ne dà circa 100. Da qui in poi servono pesi più piccoli o più bozze indovinate, non codice più veloce.
- **Spegnere un pezzo per volta**, per capire un difetto: `VERTEX_CONV=0`, `VERTEX_RIMANDA=0`, `VERTEX_PREVEDI=0`, `VERTEX_SCELTA=0`. Il vaglio è spento se non lo si chiede con `VERTEX_VAGLIO=1`.
- **Provato e scartato**, perché non dava niente: i pesi delle porte degli esperti in BF16, un'attesa attiva al posto dell'evento fra processore e scheda, tenere i pesi "residenti".
- **Non provato**: M3 e M5, e i Mac con più memoria. Su M1 e M2 le bozze e il vaglio non si accendono: il motore 6 lì dà solo i 333 MB in meno e la convoluzione unita.

### Motore `vertex-7`: veloci anche gli altri modelli, e le chat lunghe (1/1/2027)
L'utente voleva due cose: la velocità di Qwen4 anche con gli altri modelli, e niente crollo quando la chat cresce. Tutto misurato sul Mac mini M4 da 16 GB, temperatura zero, finestra 32.768, con 200 token di codice e 200 di prosa per volta.

| Token/s, codice e prosa | llama.cpp ufficiale, regolato | Motore 6, chat corta | Motore 7, chat corta | 8.000 token nella chat | 30.000 token |
|---|---|---|---|---|---|
| Qwen4 35B `IQ2_XXS` | 44 e 32 | 62 e 49 | **63 e 47** | **58 e 46** | **52 e 43** |
| Gemma 4 26B `Q2_K_XL` | 39 e 33 | 36 e 35 | **52 e 42** | **49 e 37** | **37 e 34** (erano 28 e 27) |
| Inkling 2 Mini `Q2_K_XL` | 20 e 20 | 29 e 29 | **42 e 36** | **35 e 32** | **33 e 30** |
| Gemma 4 12B QAT `Q4_0` | 40 e 25 | 14 e 14 | **36 e 25** | **35 e 23** | **21 e 21** (erano 17 e 17) |

La colonna di llama.cpp viene dal confronto del 2/1/2027, con le impostazioni più veloci trovate e le stesse bozze. Senza bozze fa 25 con Qwen4, 23 con Gemma 26B, 14 con Gemma 12B. Con Inkling, di serie, finisce la memoria e scende a 7: servono blocchi da 128.

Che cosa è cambiato, dal guadagno più grande:
1. **Un modello piccolo che propone le parole anche agli altri.** Inkling e Gemma non hanno, come Qwen4, uno strato fatto apposta: lo tengono in un file accanto, da 0,25 a 0,54 GB, che Vertex scarica insieme al modello (`A_PARTE` in `src/backends/piano.ts`). Il modello intero decide sempre. **Le parole però non sono sempre le stesse**: verificarne più di una per volta cambia l'ultima cifra dei conti, e dove due parole erano quasi pari può vincere l'altra. Succede anche al motore ufficiale se si cambia il blocco di lettura. Con Qwen4 invece restano identiche.
2. **L'attenzione delle chat lunghe** (`kernel_vertex_attn_*` in `fa_vec_f16.metal`). Più teste e più parole in verifica guardano la stessa memoria della chat: prima ognuna la rileggeva, ora si legge una volta per tutte. Con 30.000 token uno strato globale di Gemma 26B passa da 6,3 a 2,1 millisecondi per cinque parole. Vale con il contesto a 16 e a 8 bit: a 8 bit, che serve per le finestre oltre 32.768, il guadagno è anche più grande (da 8,2 a 2,2 millisecondi), perché prima ogni testa riconvertiva gli stessi numeri. I pezzi di chat che nessuna parola può guardare si saltano. Si spegne con `VERTEX_DENSA=0`, oppure con `VERTEX_FA_SERIE=1` che torna ai calcoli di serie.
3. **Lo stesso per l'attenzione sparsa di Qwen4**, che ora fa leggere a otto teste le stesse righe una volta sola.
4. **La lettura**: il blocco dopo si prepara mentre la scheda calcola quello prima (Qwen4 da 250 a 312 token/s), e oltre 3.000 token nella chat anche leggendo le teste condividono la memoria (Gemma 26B da 215 a 240, Gemma 12B da 98 a 105). Il 2/1/2027 altri due ritocchi, a risposte identiche (divergenza 0,000000 con Qwen4, Gemma 26B e Inkling):
   - **Gli esperti senza matrici vuote** (`sg_meta` in `mul_mm.metal`). In un blocco da 512 a ogni esperto toccano in media 16 o 32 token, e l'ultima matrice 8x8 era spesso vuota ma si calcolava lo stesso. Il calcolo degli esperti scende dell'11% con 256 esperti e del 6% con 128.
   - **Lo strato delle bozze legge solo gli ultimi 512 token** di un testo lungo (`accoda` in `speculative.cpp`): il resto l'ha già letto il modello, e le righe che gli passa lo riassumono. Le bozze indovinate restano le stesse, circa 2,64 parole a giro sul codice e 1,56 nella prosa, sia leggendone 256, sia 1.024, sia tutto. `VERTEX_CODA=0` torna a leggere tutto.
   - In tutto Qwen4 a 16.000 token legge a **318 token/s** invece di circa 300. Con gli altri l'effetto è minimo: Inkling da 195 a 198, Gemma 26B uguale (345 e 340). Lì le bozze in lettura non costavano nulla.

5. **I pesi a tre valori di Bonsai 27B**, che su Metal non si calcolavano (`kernel_mul_mv_ptq1_0_*`, `kernel_mul_mm_ptq1_0_*`). Ricavati dal codice di PrismML (licenza MIT) e riscritti per leggere i pesi una volta sola anche per due, tre o quattro parole. Bonsai scrive a 14,7 token/s da solo e a **17,7 sul codice e 16,8 nella prosa** con una bozza per volta; con due scende a 16,2 e 15,7. Legge a 54 token/s. Qui il limite è il calcolo e non la memoria: il Mac resta tra quattro e sei volte più lento di una RTX 5060, e nel catalogo Bonsai sta fra i modelli lenti. 94 prove su 94 uguali al processore. Le regolazioni `VERTEX_TERNARI_R` e `VERTEX_TERNARI_G` servono solo a misurare.

- **Oltre 30.000 token**, finestra da 65.536 e contesto a 8 bit: Gemma 4 26B con 46.500 token nella chat scrive a 34 e 31 (prima circa 20), Inkling con 45.000 a 31 e 31.
- **La finestra si allarga senza perdere le bozze**: con Qwen4 e Inkling fino a 98.304 token. Gli esperti dei primi strati si leggono dal disco. Qwen4 con 65.000 token nella chat scrive a 45 sul codice e 37 sulla prosa; prima, senza bozze, a 26.
- **La qualità**, confronto con i calcoli di serie su sei pezzi di testo: Inkling e Gemma 26B con blocchi da 512, divergenza 0,000000. Dove le cifre si muovono (verifica di poche parole, finestre oltre 3.000 token) si muovono quanto quelle di serie quando si cambia il blocco: Inkling 0,0020 contro 0,0019, Gemma 26B 0,143 contro 0,143 e, con 8.192 token, 0,042 contro 0,085. Qwen4 0,0012, perplessità 5,688 contro 5,692.
- **Perché Inkling guadagna meno**: il 62% di ogni passaggio è lettura dei pesi degli esperti, già al limite della memoria di questo Mac. Il resto è la matrice del vocabolario. Estendere il vaglio anche a lui darebbe circa il 4%: non fatto.
- **Provato e scartato in lettura** (2/1/2027). Sotto i 4.500 token il calcolo normale dell'attenzione di Qwen4 è più veloce di quello a righe scelte (8,0 contro 15,4 millisecondi a 2.300 token), ma è meno preciso: divergenza 0,0015 e stessa parola più probabile nel 98,6% dei casi, contro 0,000000. Per un 3% non vale. Far leggere insieme quattro token vicini: scelgono righe troppo diverse (l'unione è 1,5 volte più grande), il guadagno previsto è del 3%. Dividere le matrici con il processore: troppo complicato per quello che darebbe. Le matrici grandi vanno già a 1,6 migliaia di miliardi di prodotti al secondo, vicino al massimo di questa scheda.
- **Provato e scartato**: scrivere in memoria i punteggi dell'attenzione e sommarli in un secondo giro (più lento), un nucleo unico per tutti gli esperti (c57), blocchi di lettura da 1.024 e 2.048, Gemma 26B QAT con le bozze leggendo dal disco (le bozze non ripagano la lettura), quattro colonne di pesi ternari in un giro solo con meno registri (più veloce con quattro, più lento con una e due, che sono quelle che servono).
- **Dove si può ancora guadagnare in lettura** (misure del 2/1/2027, non fatto). Un blocco da 512 con Qwen4 costa circa 3,2 ms per token: 37% matrici normali (già vicine al massimo della scheda), 37% esperti, 9% attenzione, 6% strati ricorrenti (`GATED_DELTA_NET`). PolyStrata legge a circa 2 ms per token oltre i 10.000. Due le differenze, viste nei suoi sorgenti (licenza MIT):
  - *Blocchi più grandi.* A ogni esperto toccano più parole per volta e la scheda rende di più. Da noi con blocchi da 2.048 la lettura passa da 327 a 351 token/s, ma servono circa 300 MB, e con tutto il modello in memoria non ci sono. Si potrebbe fare solo per i testi lunghi, lasciando sul disco gli esperti di qualche strato mentre si legge.
  - *Strati ricorrenti a blocchi di 64 parole* (`gdn_wy_m3.metal`): moltiplicazioni fra matrici invece di una parola per volta. Da 3,2 a circa 0,5 ms per strato e blocco, stimato: un altro 5%.
- **Non provato**: M3 e M5. Su M5 la lettura a passate è spenta di proposito, perché lì c'è un'unità per le matrici. Su M1 e M2 tutto questo resta spento.

## Ritmo e calore
Un portatile senza ventola in una risposta lunga arriva a 85 gradi e poi rallenta da solo. In Impostazioni, "Ritmo" mette una piccola pausa dopo ogni passo di calcolo, in proporzione alla sua durata (2 secondi al massimo, quindi in lettura l'effetto è minore). Vale subito, anche a metà risposta, e non cambia il testo. Qwen4, un minuto di scrittura continua per ritmo, partendo da 50 gradi:

| Ritmo | Scrittura | Temperatura alla fine | Consumo |
|---|---|---|---|
| 100% (predefinito) | 15,5 token/s | 83-85 gradi | 14,7 W |
| 70% | 10,9 | 71-73 | 10,0 W |
| 50% | 7,6 | 63 | 6,5 W |

L'energia per token è quasi la stessa (0,95, 0,92 e 0,86 J): il ritmo serve a tenere il Mac fresco, non a risparmiare batteria. Il motore legge il valore dal file indicato in `VERTEX_RITMO`, una volta al secondo. Se macOS dichiara il Mac caldo, Vertex lo scrive accanto al nome del modello e sospende il lavoro nei tempi morti.

## L'app
`motore/macos/app/crea.sh` costruisce `Vertex.app` (circa 200 MB) e un'immagine disco da circa 70 MB. Dentro ci sono Node ufficiale, il motore compilato e l'interfaccia: chi la riceve la trascina in Applicazioni e non installa altro. Serve macOS 14.5 o successivo: i colori dell'interfaccia usano una funzione arrivata con quella versione. I modelli si scaricano dalla pagina Modelli.

- `Vertex.m` è solo la finestra: avvia lo stesso programma del terminale e lo chiude all'uscita. I dati sono gli stessi, in `~/Library/Application Support/Vertex`.
- **Firma.** Senza un account sviluppatore Apple (99 dollari l'anno) l'app funziona, ma scaricata da internet macOS la blocca al primo avvio: va autorizzata in Impostazioni di Sistema, Privacy e sicurezza, "Apri comunque". Nell'immagine disco c'è un foglietto che lo spiega (`Prima apertura.txt`). Con l'account, `FIRMA` e `NOTARIZZA` in `crea.sh` tolgono l'avviso. Quella parte non è stata provata, ma l'app con la stessa firma "indurita" (`INDURITA=1`) funziona: finestra, motore e lettura dei PDF.
- **Se Vertex era già aperto nel terminale** l'app usa quello. Se poi il terminale si chiude, l'app se ne accorge entro pochi secondi e riparte da sola.
- **Provato con i modelli dentro**: Qwen4 a 14 token/s e Inkling a 6-7, immagini, scelta dei file, uscita, aggancio a un Vertex già aperto dal terminale.

**Banco di prova con la 0.5.1** (28/12/2026): 4 lavori sui file riusciti su 4 con Qwen4, da 27 a 124 secondi. Quattro minuti e mezzo di fila, picco di 96 gradi: per i lavori lunghi su un portatile senza ventola conviene il ritmo al 70%.

## Come procedere
1. **Provare su altri Mac**: dopo l'M2 da 8 GB e l'M4 da 16 GB (31/12/2026) mancano quelli da 24 GB in su e i chip Pro e Max.
2. **Swap con 8 GB**: capire quali app lo provocano, e quanto cala chiudendole. Poi un uso più lungo di 12 minuti.
3. **Inkling più veloce**: il tempo è diviso fra disco (37%) e scheda (63%). Un Mac con 16 GB toglie il primo del tutto: su un M4 scrive a 21 token/s.
4. Un'idea non ancora provata: un secondo file con le tre matrici di ogni esperto vicine.

## Attenzioni
- **La modifica di Windows non basta**: la giostra dei modelli densi, il distacco del file, la lettura anticipata per previsione usano funzioni di Windows e di NVIDIA. Su Mac un modello denso deve stare tutto in memoria. I pesi ternari di Bonsai hanno calcoli scritti apposta per Metal dal motore 7 (`vertex-7` di Windows li aveva solo per NVIDIA). La previsione degli esperti (circa il 70% indovinato su Windows) è l'idea più interessante da portare qui.
- **Un canale normale aperto sul file del modello** su Windows dimezza le letture dirette. Su macOS no: 3,66-3,69 GB/s con il solo canale diretto, 3,67-3,68 con il file anche mappato e aperto (giri alternati, 28/12/2026).
- **Lo swap consuma il disco**: con 8 GB è il limite principale. In uso continuo, con VS Code aperto, si scrivono in media 100-350 MB al minuto, con picchi; a modello fermo zero. Succede anche con il solo motore, senza Vertex: al Mac restano circa 2,4 GB per tutto il resto. Quali app lo provochino non è stato misurato. Da provare: le stesse misure con le altre app chiuse, e con meno esperti in memoria (a 600 MB Qwen4 scrive a 12 token/s invece di 14).
- `sudo sysctl iogpu.wired_limit_mb=N` alza il limite di Metal fino al riavvio. Può bloccare il Mac se N è troppo alto: solo con il consenso dell'utente.
- Per misurare la frequenza e il consumo della scheda senza permessi di amministratore: `macmon` (`brew install macmon`).
