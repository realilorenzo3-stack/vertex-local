# I motori di Vertex

| Cartella | Contenuto |
|---|---|
| [windows/](windows/LEGGIMI.md) | Il motore nostro per schede NVIDIA: la modifica a llama.cpp e lo script che lo compila. Finito e misurato |
| [macos/](macos/LEGGIMI.md) | Il motore per Mac con processore Apple: la modifica, lo script che la compila, l'app da distribuire, le misure e cosa resta da fare. Per ogni modello a esperti, con impostazioni calcolate sul Mac in uso; misurato a lungo con Qwen4 e Inkling |
| `misura.mjs` | Misure uguali sui due sistemi: disco, memoria e velocità del motore |

Dove il motore nostro non c'è, o non riesce ad aprire un modello, Vertex usa llama.cpp ufficiale, che si installa da solo.

Le due modifiche (`vertex.patch`) contengono parti di [llama.cpp](https://github.com/ggml-org/llama.cpp), con licenza MIT: la sua nota è in [LICENSE-llama.cpp.txt](LICENSE-llama.cpp.txt). Le operazioni per i pesi ternari vengono dalla proposta [#29676](https://github.com/ggml-org/llama.cpp/pull/29676) di bri-prism (PrismML) allo stesso progetto. Quelle per Mac derivano dal ramo pubblico di [PrismML](https://github.com/PrismML-Eng/llama.cpp), anche quello MIT.
