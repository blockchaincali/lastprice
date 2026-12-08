// Checks the LLM endpoint (Orbio or any OpenAI-compatible API):
// lists model IDs, then runs one haggle line with LLM_MODEL (or the first cheap-looking model).
// Usage: npm run llm:check
require("dotenv").config();
const { LLM_BASE_URL, LLM_API_KEY, LLM_MODEL } = process.env;

const CANDIDATE_BASES = [LLM_BASE_URL, "https://api.orbio.so/api/v1", "https://www.orbio.so/api/v1", "https://api.orbio.so/v1"]
  .filter(Boolean).map((u) => u.replace(/\/$/, ""));

async function tryJson(url, init) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20000) });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch (_) {}
  return { ok: r.ok, status: r.status, json, text: text.slice(0, 300) };
}

(async () => {
  if (!LLM_API_KEY) { console.log("Set LLM_API_KEY in .env first (https://api.orbio.so/dashboard/api-key)."); process.exit(1); }
  const headers = { Authorization: `Bearer ${LLM_API_KEY}`, "Content-Type": "application/json" };

  for (const base of [...new Set(CANDIDATE_BASES)]) {
    console.log(`\n== ${base}`);
    const models = await tryJson(`${base}/models`, { headers }).catch((e) => ({ ok: false, text: e.message }));
    let ids = [];
    if (models.ok && models.json) {
      const list = models.json.data || models.json.models || models.json;
      ids = (Array.isArray(list) ? list : []).map((m) => (typeof m === "string" ? m : m.id || m.slug || m.name)).filter(Boolean);
      console.log(`models (${ids.length}):`, ids.join("\n  "));
    } else console.log("models:", models.status || "", models.text);

    const model = LLM_MODEL || ids.find((i) => /flash|mini|haiku|small|lite/i.test(i)) || ids[0];
    if (!model) continue;
    const chat = await tryJson(`${base}/chat/completions`, {
      method: "POST", headers,
      body: JSON.stringify({ model, max_tokens: 60, messages: [
        { role: "system", content: "You are a warm Lagos market trader. One short sentence. You MUST state the number 60 exactly." },
        { role: "user", content: "Your move: open with your asking price of 60 tUSD8 for 500 GB cloud storage." },
      ] }),
    }).catch((e) => ({ ok: false, text: e.message }));
    const line = chat.json?.choices?.[0]?.message?.content;
    if (chat.ok && line) {
      console.log(`\nWORKS with model "${model}":\n  ${line.trim()}\n\nPut these in .env:\n  LLM_BASE_URL=${base}\n  LLM_MODEL=${model}`);
      return;
    }
    console.log(`chat with "${model}":`, chat.status || "", chat.text);
  }
  console.log("\nNo working combination found. Check the key, or set LLM_BASE_URL / LLM_MODEL from Orbio's API reference (https://api.orbio.so/developers/reference).");
})();
