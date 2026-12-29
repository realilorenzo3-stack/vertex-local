// Archivio delle chat (SQLite integrato in Node).
import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DIRS, type Effort } from "./config.ts";

export interface Chat { id: string; title: string; created: number; updated: number; model: string; effort: Effort; system: string; workspace: string; web: number; auto: number; summary: string; keepFrom: number; verify: string; allow: string; agent: string; mcp: string; team: number }
export interface Row { id: number; chat: string; role: "user" | "assistant" | "tool"; content: string; sent: string; reasoning: string; calls: string; callId: string; name: string; meta: string; side: string }
export interface Doc { id: string; chat: string; name: string; kind: string; text: string; path: string; tokens: number; pages: number }

const db = new DatabaseSync(path.join(DIRS.data, "vertex.db"));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;
CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY,title TEXT,created INT,updated INT,model TEXT,effort TEXT,system TEXT,workspace TEXT DEFAULT '',web INT DEFAULT 0,auto INT DEFAULT 0,summary TEXT DEFAULT '',keepFrom INT DEFAULT 0);
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY AUTOINCREMENT,chat TEXT REFERENCES chats(id) ON DELETE CASCADE,role TEXT,content TEXT,sent TEXT,reasoning TEXT DEFAULT '',calls TEXT DEFAULT '',callId TEXT DEFAULT '',name TEXT DEFAULT '',meta TEXT DEFAULT '{}');
CREATE INDEX IF NOT EXISTS m_chat ON messages(chat,id);
CREATE TABLE IF NOT EXISTS docs(id TEXT PRIMARY KEY,chat TEXT REFERENCES chats(id) ON DELETE CASCADE,name TEXT,kind TEXT,text TEXT,path TEXT DEFAULT '',tokens INT DEFAULT 0,pages INT DEFAULT 0);
CREATE TABLE IF NOT EXISTS snaps(id INTEGER PRIMARY KEY AUTOINCREMENT,chat TEXT REFERENCES chats(id) ON DELETE CASCADE,turn INT,root TEXT,path TEXT,before BLOB,after TEXT);
CREATE TABLE IF NOT EXISTS notes(key TEXT PRIMARY KEY,text TEXT,created INT);`);
// Colonne aggiunte dopo la 0.1: gli archivi esistenti si aggiornano da soli.
for (const [t, c, d] of [["chats", "verify", "TEXT DEFAULT ''"], ["chats", "allow", "TEXT DEFAULT '[]'"], ["messages", "side", "TEXT DEFAULT ''"], ["chats", "agent", "TEXT DEFAULT ''"], ["chats", "mcp", "TEXT DEFAULT '[]'"], ["chats", "team", "INT DEFAULT 0"]]) if (!db.prepare(`PRAGMA table_info(${t})`).all().some((x: any) => x.name === c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${d}`);

export interface Snap { id: number; chat: string; turn: number; root: string; path: string; before: Uint8Array | null; after: string }

const uid = () => crypto.randomBytes(8).toString("hex");
export const store = {
  close: () => db.close(),
  chats: () => db.prepare("SELECT id,title,updated,model,workspace FROM chats ORDER BY updated DESC LIMIT 500").all() as unknown as Chat[],
  chat: (id: string) => db.prepare("SELECT * FROM chats WHERE id=?").get(id) as unknown as Chat | undefined,
  createChat(c: Partial<Chat>): Chat {
    const id = uid(), t = Date.now();
    db.prepare("INSERT INTO chats(id,title,created,updated,model,effort,system,workspace,web,auto,verify,agent,mcp,team) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, c.title || "Nuova chat", t, t, c.model || "", c.effort || "minimo", c.system || "", c.workspace || "", c.web ? 1 : 0, c.auto || 0, c.verify || "", c.agent || "", c.mcp || "[]", c.team ? 1 : 0);
    return this.chat(id)!;
  },
  updateChat(id: string, p: Partial<Chat>) {
    const ok = ["title", "updated", "model", "effort", "system", "workspace", "web", "auto", "summary", "keepFrom", "verify", "allow", "agent", "mcp", "team"];
    const k = Object.keys(p).filter(x => ok.includes(x)); if (!k.length) return;
    db.prepare(`UPDATE chats SET ${k.map(x => x + "=?").join(",")} WHERE id=?`).run(...k.map(x => (p as any)[x]), id);
  },
  /** Copia la chat fino al messaggio indicato: si può provare un'altra strada senza perdere la prima. */
  fork(id: string, before: number): Chat {
    const c = this.chat(id)!, n = this.createChat({ ...c, title: c.title + " (copia)" }), docs = new Map<string, string>(); let primo = 0;
    db.prepare("UPDATE chats SET allow='[]' WHERE id=?").run(n.id);
    for (const d of this.docs(id)) { let p = d.path; if (d.kind === "img") try { p = uid() + uid().slice(0, 8) + path.extname(d.path); fs.copyFileSync(path.join(DIRS.files, d.path), path.join(DIRS.files, p)); docs.set(d.path, p); } catch { continue; } docs.set(d.id, this.addDoc({ ...d, path: p, chat: n.id }).id); }
    const righe = db.prepare("SELECT * FROM messages WHERE chat=? AND id<? ORDER BY id").all(id, before) as unknown as Row[];
    for (const r of righe) { let meta = r.meta; for (const [a, b] of docs) meta = meta.replaceAll(a, b); const k = this.add({ ...r, chat: n.id, meta }); if (r.sent.includes(`recall con id ${r.id}]`)) this.setSent(k, r.sent.replaceAll(`recall con id ${r.id}]`, `recall con id ${k}]`)); if (!primo && r.id >= c.keepFrom) primo = k; }
    // Il riassunto vale solo se la copia comprende tutto ciò che riassume.
    if (c.summary && before > c.keepFrom && primo) this.updateChat(n.id, { summary: c.summary, keepFrom: primo }); return this.chat(n.id)!;
  },
  deleteChat: (id: string) => { db.prepare("DELETE FROM chats WHERE id=?").run(id); },
  rows: (chat: string, from = 0) => db.prepare("SELECT * FROM messages WHERE chat=? AND id>=? AND side='' ORDER BY id").all(chat, from) as unknown as Row[],
  /** Passaggi di un'esplorazione: si possono rivedere e cercare, ma non fanno parte della conversazione. */
  side: (chat: string, call?: string) => (call ? db.prepare("SELECT * FROM messages WHERE chat=? AND side=? ORDER BY id").all(chat, call) : db.prepare("SELECT * FROM messages WHERE chat=? AND side<>'' ORDER BY id").all(chat)) as unknown as Row[],
  row: (chat: string, id: number) => db.prepare("SELECT * FROM messages WHERE chat=? AND id=?").get(chat, id) as unknown as Row | undefined,
  add(m: Partial<Row> & { chat: string; role: Row["role"] }): number {
    const r = db.prepare("INSERT INTO messages(chat,role,content,sent,reasoning,calls,callId,name,meta,side) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .run(m.chat, m.role, m.content || "", m.sent ?? m.content ?? "", m.reasoning || "", m.calls || "", m.callId || "", m.name || "", m.meta || "{}", m.side || "");
    db.prepare("UPDATE chats SET updated=? WHERE id=?").run(Date.now(), m.chat);
    return Number(r.lastInsertRowid);
  },
  setSent: (id: number, sent: string) => { db.prepare("UPDATE messages SET sent=? WHERE id=?").run(sent, id); },
  setMeta: (id: number, meta: object) => { db.prepare("UPDATE messages SET meta=? WHERE id=?").run(JSON.stringify(meta), id); },
  setSide: (id: number, side: string) => { db.prepare("UPDATE messages SET side=? WHERE id=?").run(side, id); },
  dropFrom: (chat: string, id: number) => { db.prepare("DELETE FROM messages WHERE chat=? AND id>=?").run(chat, id); },
  addDoc(d: Omit<Doc, "id">): Doc { const id = uid(); db.prepare("INSERT INTO docs(id,chat,name,kind,text,path,tokens,pages) VALUES(?,?,?,?,?,?,?,?)").run(id, d.chat, d.name, d.kind, d.text, d.path, d.tokens, d.pages); return { ...d, id }; },
  docs: (chat: string) => db.prepare("SELECT * FROM docs WHERE chat=?").all(chat) as unknown as Doc[],
  setDocTokens: (id: string, n: number) => { db.prepare("UPDATE docs SET tokens=? WHERE id=?").run(n, id); },
  // Copie dei file prima di ogni modifica, per annullare un turno.
  addSnap(s: Omit<Snap, "id">) { db.prepare("INSERT INTO snaps(chat,turn,root,path,before,after) VALUES(?,?,?,?,?,?)").run(s.chat, s.turn, s.root, s.path, s.before, s.after); },
  snaps: (chat: string, turn: number) => db.prepare("SELECT * FROM snaps WHERE chat=? AND turn>=? ORDER BY id").all(chat, turn) as unknown as Snap[],
  snapTurns: (chat: string) => db.prepare("SELECT turn, COUNT(DISTINCT path) n FROM snaps WHERE chat=? GROUP BY turn").all(chat) as unknown as { turn: number; n: number }[],
  dropSnaps: (chat: string, turn: number) => { db.prepare("DELETE FROM snaps WHERE chat=? AND turn>=?").run(chat, turn); },
  // Appunti della lettura completa: lo stesso testo non si rilegge due volte.
  note: (key: string) => (db.prepare("SELECT text FROM notes WHERE key=?").get(key) as any)?.text as string | undefined,
  setNote: (key: string, text: string) => { db.prepare("INSERT OR REPLACE INTO notes(key,text,created) VALUES(?,?,?)").run(key, text, Date.now()); },
  search: (q: string) => db.prepare("SELECT DISTINCT c.id,c.title,c.updated,c.model,c.workspace FROM chats c LEFT JOIN messages m ON m.chat=c.id WHERE c.title LIKE ? ESCAPE '\\' OR (m.role<>'tool' AND m.side='' AND m.content LIKE ? ESCAPE '\\') ORDER BY c.updated DESC LIMIT 100")
    .all(...Array(2).fill("%" + q.replace(/[\\%_]/g, "\\$&") + "%")) as unknown as Chat[],
};
