VERTEX {{VERSIONE}}, early test version for Windows
(Le stesse istruzioni in italiano, piu' complete, sono in LEGGIMI.txt)

Vertex runs large AI models on your own PC. No account, no cost. What you write stays on the computer.
The interface is in English and Italian: it follows the language of Windows, and you can change it in Settings.
The models answer in the language you write in.

YOU NEED
- Windows 10 or 11, 64 bit
- An NVIDIA GTX 16 or RTX card with 6 GB or more, driver 580 or later
- 16 GB of RAM
- About 3 GB of disk for the engine, plus 7 to 24 GB for a model. An SSD is better

HOW TO START
1. Right click the zip, Extract all.
2. Open vertex.cmd. The browser opens. The programs are not signed yet, so Windows may warn you: More info, then Run anyway.
3. On the page "Models" check that this PC is marked "Suitable", then press "Download" next to the recommended model.
4. Press "New chat" and write. The first message waits 15 to 30 seconds while the model loads.
Keep the black window open: that is the program. For the terminal version open terminale.cmd.

GOOD TO KNOW
- Close games, heavy programs and unused browser tabs before loading a model. It wants about 5 GB of free RAM: with less it still works, but it can be up to eight times slower.
- The models are heavily compressed and make mistakes. Check what matters.
- If you give Vertex a folder it can change files and run commands with your permissions. It asks first: read what you approve.

IF SOMETHING GOES WRONG
Page "Models", button "Copy report", and paste it at
https://github.com/realilorenzo3-stack/vertex-local/issues
It holds the technical details of the PC, not your chats or your name.
If the page does not open: open a terminal in this folder and type   .\vertex check

TO REMOVE IT
Delete this folder and, for models and chats, the Vertex folder inside %LOCALAPPDATA%.
