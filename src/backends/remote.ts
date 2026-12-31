// Server già pronti: LM Studio (con la sua API) e qualunque server compatibile con OpenAI
// (Ollama, vLLM, SGLang, KoboldCpp, TabbyAPI, Colibrì, un altro llama-server…).
import { execFile } from "node:child_process";
import fs from "node:fs";
import { loadSettings, type Server } from "../config.ts";
import { tr } from "../lingua.ts";
import { sistema } from "../sistema/index.ts";
import type { Model } from "../models.ts";
import { client, type Backend, type Open } from "./types.ts";

const LMS = sistema.lms;
export const lmsInstalled = () => fs.existsSync(LMS);
export const lmsUrl = () => loadSettings().lmstudio.url.replace(/\/+$/, "");
const lms = () => client(lmsUrl(), loadSettings().lmstudio.key);
export const startLms = () => new Promise<void>((ok, no) => execFile(LMS, ["server", "start"], { windowsHide: true, timeout: 60000 }, (e, _o, err) => e ? no(new Error(tr`LM Studio non ha avviato il server: ${(err || e.message).slice(0, 200)}`)) : ok()));

export async function lmsModels(): Promise<Model[]> {
  const j = await lms().json("/api/v1/models", undefined, AbortSignal.timeout(1500));
  return (j.models || []).filter((m: any) => m.type === "llm").map((m: any) => ({
    id: "lmstudio:" + m.key, name: m.display_name || m.key, engine: "lmstudio", path: m.key, sizeGB: +((m.size_bytes || 0) / 1e9).toFixed(1), arch: m.architecture,
    ctxTrain: m.max_context_length || undefined, vision: !!m.capabilities?.vision, tools: m.capabilities?.trained_for_tool_use, levels: m.capabilities?.reasoning?.allowed_options }));
}
export async function openLms(o: Open): Promise<Backend> {
  const h = lms(), list = async () => (await h.json("/api/v1/models")).models as any[]; let all: any[];
  try { all = await list(); } catch { if (!lmsInstalled()) throw new Error(tr("Il server di LM Studio non risponde.")); await startLms(); all = await list(); }
  const m = all.find(x => x.key === o.model.path); if (!m) throw new Error(tr`LM Studio non trova più ${o.model.name}`);
  // Se è già caricato con spazio sufficiente si usa così com'è, e alla fine non lo si scarica: non è nostro.
  let inst = (m.loaded_instances || []).find((i: any) => (i.config?.context_length || 0) >= o.ctx), ours = false, ctx = inst?.config?.context_length;
  if (!inst) { const r = await h.json("/api/v1/models/load", { model: m.key, context_length: o.ctx, echo_load_config: true }, o.signal); inst = { id: r.instance_id }; ctx = r.load_config?.context_length || o.ctx; ours = true; }
  let open = true; const levels: string[] = m.capabilities?.reasoning?.allowed_options || [];
  return {
    label: "LM Studio", ctx, separate: true, modelName: inst.id, alive: () => open, caps: { slots: false, tokenize: false, grammar: true, levels: levels.map(x => x === "off" ? "none" : x), effort: levels.length > 0, resize: true },
    chat: (b, s) => h.raw("/v1/chat/completions", b, s), stop: async () => { open = false; if (ours) await h.json("/api/v1/models/unload", { instance_id: inst.id }).catch(() => {}); }, kill: () => { open = false; },
  };
}

/** Finestra di contesto dichiarata dal server: ogni programma la chiama in modo diverso. */
export const ctxOf = (m: any): number | undefined => [m?.meta?.n_ctx, m?.max_model_len, m?.loaded_context_length, m?.context_length, m?.context_window, m?.max_context_length].find(x => Number.isFinite(x) && x > 0);
const names = (s: Server) => client(s.url.replace(/\/+$/, "").replace(/\/v1$/, ""), s.key);
export async function serverModels(s: Server): Promise<Model[]> {
  const j = await names(s).json("/v1/models", undefined, AbortSignal.timeout(1500));
  return (j.data || []).map((m: any) => ({ id: `server:${s.name}:${m.id}`, name: /[\\/].*\.gguf$/i.test(m.id) ? m.id.split(/[\\/]/).pop().replace(/(-00001-of-\d+)?\.gguf$/i, "") : m.id, engine: "server", server: s.name, path: m.id, sizeGB: 0, ctxTrain: s.ctx || ctxOf(m), vision: !!s.vision }));
}
export async function openServer(o: Open): Promise<Backend> {
  const s = loadSettings().servers.find(x => x.name === o.model.server); if (!s) throw new Error(tr`Server non più configurato: ${o.model.server}`);
  const h = names(s), j = await h.json("/v1/models", undefined, AbortSignal.timeout(5000)).catch(e => { throw new Error(tr`${s.name} non risponde: ${e.message}`); });
  // llama-server si riconosce da /props: in quel caso il conteggio dei token è esatto.
  const props = await h.json("/props", undefined, AbortSignal.timeout(1500)).catch(() => null), native = !!props?.default_generation_settings; let open = true;
  return {
    label: s.name, ctx: s.ctx || props?.default_generation_settings?.n_ctx || ctxOf((j.data || []).find((m: any) => m.id === o.model.path)) || 8192, separate: true, modelName: o.model.path, alive: () => open,
    caps: { slots: false, tokenize: native, grammar: false, levels: props?.chat_template_caps?.reasoning_effort_levels || [], effort: native, resize: true },
    chat: (b, sig) => h.raw("/v1/chat/completions", b, sig), ...(native ? { count: async (t: string) => (await h.json("/tokenize", { content: t })).tokens.length } : {}), stop: async () => { open = false; }, kill: () => { open = false; },
  };
}
