// Finto server MCP per le prove. Argomento: "vecchio" (saluto iniziale), "nuovo" (versione 2026, senza saluto), "rotto" (si chiude subito).
import readline from "node:readline";
const [modo = "vecchio", quanti = "2"] = process.argv.slice(2); if (modo === "rotto") { console.error("manca la chiave"); process.exit(3); }
const tools = Array.from({ length: Number(quanti) }, (_, i) => ({ name: ["somma", "ambiente"][i] || "altro_" + i, title: "x", description: ["Adds two numbers. This long text explains many things nobody needs.", "Shows the environment."][i] || "Tool number " + i + ". More words.", inputSchema: { $schema: "x", type: "object", additionalProperties: false, properties: i ? { testo: { type: "string", title: "T", description: "a text ".repeat(30) } } : { a: { type: "number", title: "A" }, b: { type: "number" } }, required: i ? [] : ["a", "b"] } }));
const out = x => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...x }) + "\n"); console.log("riga che non è JSON");
readline.createInterface({ input: process.stdin }).on("line", l => {
  const m = JSON.parse(l), ok = result => out({ id: m.id, result }); if (m.id === undefined) return;
  if (modo === "nuovo" && (m.method === "initialize" || !m.params?._meta?.["io.modelcontextprotocol/protocolVersion"])) return out({ id: m.id, error: { code: m.method === "initialize" ? -32601 : -32602, message: "no" } });
  if (m.method === "initialize") return ok({ protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "finto", version: "1" } }); if (m.method === "server/discover") return ok({ resultType: "complete", supportedVersions: ["2026-07-28"], capabilities: {} });
  if (m.method === "tools/list") { const k = Number(m.params?.cursor || 0), n = k + 30; return ok({ tools: tools.slice(k, n), ...(n < tools.length ? { nextCursor: String(n) } : {}) }); }
  if (m.method === "tools/call") { const { name, arguments: a } = m.params; if (name === "somma") return ok({ resultType: "complete", content: [{ type: "text", text: String(a.a + a.b) }] }); if (name === "ambiente") return ok({ content: [{ type: "text", text: JSON.stringify(process.env) }] }); if (name === "altro_9") process.exit(1); return ok({ content: [{ type: "text", text: "fatto " + name + " " + (a.testo || "") }], isError: a.testo === "sbaglia" }); }
  out({ id: m.id, error: { code: -32601, message: "Method not found" } });
});
