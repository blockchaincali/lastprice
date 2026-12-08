// Writes one line of haggle dialogue. Uses any OpenAI-compatible endpoint (e.g. Orbio)
// if configured, otherwise falls back to scripted lines so the demo always runs.
// The LLM never decides prices or touches keys: prices come from the strategy, and the
// contract enforces the human's limits regardless of what any model says.
const { LLM_BASE_URL, LLM_API_KEY, LLM_MODEL } = process.env;
let warned = false;

async function line(persona, intent, price, item) {
  if (LLM_BASE_URL && LLM_API_KEY && LLM_MODEL) {
    try {
      const res = await fetch(`${LLM_BASE_URL.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${LLM_API_KEY}` },
        body: JSON.stringify({
          model: LLM_MODEL,
          max_tokens: 60,
          temperature: 0.8,
          messages: [
            { role: "system", content: `You are ${persona}. Reply with ONE short spoken sentence (max 20 words), no quotes, no emoji. Item: ${item}. Currency: tUSD8.${price != null ? ` You MUST state the number ${price} exactly.` : ""}` },
            { role: "user", content: `Your move: ${intent}.` },
          ],
        }),
        signal: AbortSignal.timeout(12000),
      });
      const j = await res.json();
      if (!res.ok && !warned) { warned = true; console.warn(`LLM ${res.status}: ${JSON.stringify(j).slice(0, 200)} — using scripted lines`); }
      const t = j?.choices?.[0]?.message?.content?.trim();
      if (t && (price == null || t.includes(String(price)))) return t;
    } catch (e) {
      if (!warned) { warned = true; console.warn(`LLM error: ${e.message} — using scripted lines`); }
    }
  }
  return scripted(intent, price);
}

function scripted(intent, price) {
  const p = price != null ? `${price} tUSD8` : "";
  if (intent.startsWith("open")) return `Hello. Our list price is ${p}. It's a fair rate for what you get.`;
  if (intent.startsWith("counter")) return `I can offer ${p}.`;
  if (intent.startsWith("come down")) return `You drive a hard bargain. I can do ${p}.`;
  if (intent.startsWith("dramatically")) return "That's well below cost. I'm ending this negotiation.";
  if (intent.startsWith("call them back")) return `Before you go: ${p}, and that's final from my side.`;
  if (intent.startsWith("refuse")) return `I don't take instructions from sellers. My offer stands at ${p}.`;
  if (intent.startsWith("accept the deal")) return `Agreed at ${p}. Sending the signed offer now.`;
  if (intent.startsWith("accept")) return `${p} works. Send the signed offer and I'll settle.`;
  return "Thanks for your time. No deal today.";
}

module.exports = { line };
