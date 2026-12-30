// Si carica prima di Vertex e gli fa credere di essere in un terminale vero: 100 colonne, 34 righe, tasti dall'ingresso.
for (const x of [process.stdin, process.stdout]) Object.defineProperty(x, "isTTY", { value: true });
process.stdin.setRawMode = () => process.stdin; Object.defineProperty(process.stdout, "columns", { value: 100 }); Object.defineProperty(process.stdout, "rows", { value: 34 });
