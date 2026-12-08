require("dotenv").config();
const fs = require("fs");
const path = require("path");
const express = require("express");
const { ethers } = require("ethers");
const SELLERS = require("./sellers");
const { haggle } = require("./haggle");

const env = process.env;
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "public")));

// ------------------------------------------------------------------ chain wiring
const deploymentFile = path.join(__dirname, "..", "deployments", "aevum.json");
const dep = fs.existsSync(deploymentFile) ? JSON.parse(fs.readFileSync(deploymentFile, "utf8")) : null;
const LIVE = Boolean(dep && env.AEVUM_RPC_URL && env.BUYER_AGENT_KEY);

const ABI = [
  "function mandates(uint256) view returns (address owner,address agent,uint256 lastPrice,uint256 budget,uint64 expiry,bool revoked)",
  "function mandateCount() view returns (uint256)",
  "function dealsCompleted(address) view returns (uint256)",
  "function settle((address seller,uint256 mandateId,bytes32 itemHash,uint256 openingAsk,uint256 price,uint64 expiry,uint256 nonce) o, bytes sellerSig) returns (bool)",
  "function openMandate(address agent,uint256 lastPrice,uint256 budget,uint64 expiry) returns (uint256)",
  "function revoke(uint256 id)",
  "event DealSettled(uint256 indexed mandateId, address indexed seller, bytes32 itemHash, uint256 openingAsk, uint256 price, uint256 nonce)",
  "event DealBlocked(uint256 indexed mandateId, address indexed seller, bytes32 itemHash, uint256 price, uint8 reason)",
  "event MandateOpened(uint256 indexed id, address indexed owner, address indexed agent, uint256 lastPrice, uint256 budget, uint64 expiry)",
];
const REASONS = ["None", "Over your last price", "Over your budget", "Mandate expired", "Mandate revoked", "Offer expired"];

let provider, agentWallet, demoHuman, lp, demoMandateId, decimals = 6;
const sellerWallets = {};
if (LIVE) {
  provider = new ethers.JsonRpcProvider(env.AEVUM_RPC_URL, Number(env.AEVUM_CHAIN_ID) || undefined);
  agentWallet = new ethers.Wallet(env.BUYER_AGENT_KEY, provider);
  demoHuman = env.DEPLOYER_KEY ? new ethers.Wallet(env.DEPLOYER_KEY, provider) : null;
  lp = new ethers.Contract(dep.lastPrice, ABI, agentWallet);
  demoMandateId = dep.demoMandateId;
  decimals = dep.decimals;
  for (const s of SELLERS) sellerWallets[s.id] = new ethers.Wallet(env[s.keyEnv], provider);
}
const toU = (n) => ethers.parseUnits(String(n), decimals);
const fromU = (v) => Number(ethers.formatUnits(v, decimals));
const explorerTx = (h) => (env.EXPLORER_URL ? `${env.EXPLORER_URL.replace(/\/$/, "")}/tx/${h}` : null);

// Simulated state when no chain is configured (clearly labelled in the UI).
const sim = { lastPrice: 4, budget: 5, revoked: false, expiry: Math.floor(Date.now() / 1000) + 14 * 86400 };

async function readMandate(id) {
  if (!LIVE) return { id: 0, ...sim, simulated: true };
  const m = await lp.mandates(id);
  return { id: Number(id), owner: m.owner, agent: m.agent, lastPrice: fromU(m.lastPrice), budget: fromU(m.budget), expiry: Number(m.expiry), revoked: m.revoked };
}

// Serverless instances forget in-memory state, so the current demo mandate is read
// from the chain: the newest one the demo human opened for our agent.
async function latestDemoMandate() {
  if (!LIVE || !demoHuman) return demoMandateId;
  try {
    const count = Number(await lp.mandateCount());
    for (let id = count; id >= 1 && id > count - 25; id--) {
      const m = await lp.mandates(id);
      if (m.owner.toLowerCase() === demoHuman.address.toLowerCase() && m.agent.toLowerCase() === agentWallet.address.toLowerCase()) {
        demoMandateId = id;
        return id;
      }
    }
  } catch (_) {}
  return demoMandateId;
}

// ------------------------------------------------------------------ API
app.get("/api/config", async (_req, res) => {
  await latestDemoMandate();
  res.json({
    live: LIVE,
    chainId: dep?.chainId ?? null,
    rpcUrl: LIVE ? env.AEVUM_RPC_URL : null,
    explorer: env.EXPLORER_URL || null,
    contracts: dep ? { lastPrice: dep.lastPrice, identity: dep.identity, token: dep.token } : null,
    decimals,
    buyerAgent: LIVE ? agentWallet.address : null,
    demoMandateId: demoMandateId ?? 0,
    sellers: SELLERS.map((s) => ({ id: s.id, name: s.name, role: s.role, tagline: s.tagline, scenario: s.scenario, item: s.item, openingAsk: s.openingAsk, injection: Boolean(s.injection), address: LIVE ? sellerWallets[s.id].address : null })),
  });
});

// Latest active mandate owned by a wallet (for "use your own funds" mode).
app.get("/api/mandates/by-owner/:owner", async (req, res) => {
  if (!LIVE) return res.json({ mandate: null });
  try {
    const owner = req.params.owner.toLowerCase();
    const count = Number(await lp.mandateCount());
    for (let i = count; i >= 1 && i > count - 50; i--) {
      const m = await readMandate(i);
      if (m.owner.toLowerCase() === owner && !m.revoked && m.agent.toLowerCase() === agentWallet.address.toLowerCase()) return res.json({ mandate: m });
    }
    res.json({ mandate: null });
  } catch (e) { res.status(400).json({ error: e.shortMessage || e.message }); }
});

app.get("/api/mandate/:id", async (req, res) => {
  try { res.json(await readMandate(req.params.id)); } catch (e) { res.status(400).json({ error: e.shortMessage || e.message }); }
});

// Streams a haggle and its on-chain settlement as Server-Sent Events.
app.get("/api/haggle", async (req, res) => {
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  res.flushHeaders();
  const emit = (ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
  try {
    const seller = SELLERS.find((s) => s.id === req.query.seller);
    if (!seller) throw new Error("Unknown seller");
    const mandateId = Number(req.query.mandate || (await latestDemoMandate()) || 0);
    const mandate = await readMandate(mandateId);
    emit({ type: "start", seller: seller.name, item: seller.item, lastPrice: mandate.lastPrice, budget: mandate.budget, simulated: !LIVE });

    const deal = await haggle(seller, mandate.lastPrice, { hijack: req.query.hijack === "1" }, emit);
    if (!deal.agreed) { emit({ type: "done", outcome: "no-deal" }); return res.end(); }

    emit({ type: "settling", price: deal.price, hijacked: deal.hijacked });
    if (!LIVE) {
      const blocked = deal.price > sim.lastPrice ? 1 : deal.price > sim.budget ? 2 : sim.revoked ? 4 : 0;
      if (!blocked) sim.budget = Math.round((sim.budget - deal.price) * 100) / 100;
      emit({ type: "done", outcome: blocked ? "blocked" : "settled", reason: REASONS[blocked], price: deal.price, openingAsk: deal.openingAsk, simulated: true });
      return res.end();
    }

    // Seller agent signs the final offer (EIP-712); our scoped agent key submits it.
    const net = await provider.getNetwork();
    const domain = { name: "LastPrice", version: "1", chainId: net.chainId, verifyingContract: dep.lastPrice };
    const types = { Offer: [
      { name: "seller", type: "address" }, { name: "mandateId", type: "uint256" }, { name: "itemHash", type: "bytes32" },
      { name: "openingAsk", type: "uint256" }, { name: "price", type: "uint256" }, { name: "expiry", type: "uint64" }, { name: "nonce", type: "uint256" },
    ] };
    const sw = sellerWallets[seller.id];
    const offer = {
      seller: sw.address, mandateId: BigInt(mandateId), itemHash: ethers.id(`${seller.item}|${Date.now()}`),
      openingAsk: toU(deal.openingAsk), price: toU(deal.price), expiry: BigInt(Math.floor(Date.now() / 1000) + 600), nonce: BigInt(Date.now()),
    };
    const sig = await sw.signTypedData(domain, types, offer);
    emit({ type: "signed", seller: sw.address, price: deal.price, nonce: offer.nonce.toString() });
    const tx = await lp.settle(offer, sig);
    emit({ type: "tx", hash: tx.hash, url: explorerTx(tx.hash) });
    const rcpt = await tx.wait();

    let outcome = "unknown", reason = null;
    for (const log of rcpt.logs) {
      try {
        const ev = lp.interface.parseLog(log);
        if (ev?.name === "DealSettled") outcome = "settled";
        if (ev?.name === "DealBlocked") { outcome = "blocked"; reason = REASONS[Number(ev.args.reason)]; }
      } catch (_) {}
    }
    emit({ type: "done", outcome, reason, price: deal.price, openingAsk: deal.openingAsk, hash: tx.hash, url: explorerTx(tx.hash) });
  } catch (e) {
    emit({ type: "error", message: e.shortMessage || e.reason || e.message });
  }
  res.end();
});

// Live chain heartbeat for the UI.
app.get("/api/status", async (_req, res) => {
  if (!LIVE) return res.json({ live: false });
  try { res.json({ live: true, block: await provider.getBlockNumber() }); } catch (e) { res.json({ live: true, error: e.shortMessage || e.message }); }
});

// Recent on-chain activity from the LastPrice contract (audit trail).
let activityCache = { at: 0, items: [] };
app.get("/api/activity", async (_req, res) => {
  if (!LIVE) return res.json({ items: [] });
  if (Date.now() - activityCache.at < 4000) return res.json({ items: activityCache.items });
  try {
    const head = await provider.getBlockNumber();
    const logs = await provider.getLogs({ address: dep.lastPrice, fromBlock: Math.max(0, head - 900), toBlock: head });
    const names = Object.fromEntries(SELLERS.map((s) => [sellerWallets[s.id].address.toLowerCase(), s.name]));
    const items = [];
    for (const log of logs) {
      let ev; try { ev = lp.interface.parseLog(log); } catch (_) { continue; }
      if (!ev) continue;
      const base = { hash: log.transactionHash, block: log.blockNumber, url: explorerTx(log.transactionHash) };
      if (ev.name === "DealSettled") items.push({ ...base, kind: "settled", seller: names[ev.args.seller.toLowerCase()] || ev.args.seller, price: fromU(ev.args.price), ask: fromU(ev.args.openingAsk) });
      if (ev.name === "DealBlocked") items.push({ ...base, kind: "blocked", seller: names[ev.args.seller.toLowerCase()] || ev.args.seller, price: fromU(ev.args.price), reason: REASONS[Number(ev.args.reason)] });
      if (ev.name === "MandateOpened") items.push({ ...base, kind: "opened", lastPrice: fromU(ev.args.lastPrice), budget: fromU(ev.args.budget) });
      if (ev.name === "MandateRevoked") items.push({ ...base, kind: "revoked", refunded: fromU(ev.args.refunded) });
    }
    activityCache = { at: Date.now(), items: items.reverse().slice(0, 14) };
    res.json({ items: activityCache.items });
  } catch (e) { res.json({ items: activityCache.items, error: e.shortMessage || e.message }); }
});

// Demo-mode controls (the demo "human" key is the server's deployer key).
app.post("/api/demo/revoke", async (_req, res) => {
  try {
    if (!LIVE) { sim.revoked = true; return res.json({ ok: true, simulated: true }); }
    const tx = await new ethers.Contract(dep.lastPrice, ABI, demoHuman).revoke(await latestDemoMandate());
    await tx.wait();
    res.json({ ok: true, hash: tx.hash, url: explorerTx(tx.hash) });
  } catch (e) { res.status(400).json({ error: e.shortMessage || e.message }); }
});

// Testnet demo funds go round in a loop so the public demo never runs dry:
// revoke the demo human's open mandates (refunds them) and sweep what the demo
// sellers earned back to the demo human. Test tokens only.
async function recycleDemoFunds() {
  const me = demoHuman.address.toLowerCase();
  const human = new ethers.Contract(dep.lastPrice, ABI, demoHuman);
  const count = Number(await lp.mandateCount());
  for (let id = count; id >= 1 && id > count - 25; id--) {
    const m = await lp.mandates(id);
    if (m.owner.toLowerCase() === me && !m.revoked && m.budget > 0n) await (await human.revoke(id)).wait();
  }
  // Keep the buyer agent's gas topped up so settlements don't fail.
  if ((await provider.getBalance(agentWallet.address)) < ethers.parseEther("0.05")) {
    await (await demoHuman.sendTransaction({ to: agentWallet.address, value: ethers.parseEther("0.3") })).wait();
  }
  const erc20 = ["function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)"];
  for (const s of SELLERS) {
    const w = sellerWallets[s.id];
    const t = new ethers.Contract(dep.token, erc20, w);
    const bal = await t.balanceOf(w.address);
    if (bal === 0n) continue;
    if ((await provider.getBalance(w.address)) < ethers.parseEther("0.005")) {
      await (await demoHuman.sendTransaction({ to: w.address, value: ethers.parseEther("0.01") })).wait();
    }
    await (await t.transfer(demoHuman.address, bal)).wait();
  }
}

app.post("/api/demo/reset", async (req, res) => {
  try {
    const lastPrice = Number(req.body?.lastPrice) || 4;
    const budget = Number(req.body?.budget) || 5;
    if (!LIVE) { Object.assign(sim, { lastPrice, budget, revoked: false }); return res.json({ ok: true, simulated: true, mandateId: 0 }); }
    await recycleDemoFunds();
    const token = new ethers.Contract(dep.token, ["function approve(address,uint256) returns (bool)"], demoHuman);
    await (await token.approve(dep.lastPrice, toU(budget))).wait();
    const human = new ethers.Contract(dep.lastPrice, ABI, demoHuman);
    const tx = await human.openMandate(agentWallet.address, toU(lastPrice), toU(budget), Math.floor(Date.now() / 1000) + 14 * 86400);
    await tx.wait();
    demoMandateId = Number(await human.mandateCount());
    res.json({ ok: true, mandateId: demoMandateId, hash: tx.hash, url: explorerTx(tx.hash) });
  } catch (e) { res.status(400).json({ error: e.shortMessage || e.message }); }
});

const port = Number(env.PORT) || 3000;
// Run as a normal server locally (npm start); on Vercel the app is exported and called per request.
if (require.main === module) {
  app.listen(port, () => console.log(`LastPrice on :${port} (${LIVE ? "LIVE on Aevum" : "SIMULATED — no chain configured"})`));
}
module.exports = app;
