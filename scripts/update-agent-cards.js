// Updates each seller's on-chain agent card (AgentIdentity.setURI) to the current names.
// Usage: npm run agent-cards
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");
const SELLERS = require("../server/sellers");
const card = require("../server/agent-card");

(async () => {
  const dep = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "deployments", "aevum.json"), "utf8"));
  const p = new ethers.JsonRpcProvider(process.env.AEVUM_RPC_URL);
  for (const s of SELLERS) {
    const w = new ethers.Wallet(process.env[s.keyEnv], p);
    const id = new ethers.Contract(dep.identity, ["function setURI(string)"], w);
    const tx = await id.setURI(card(s));
    await tx.wait();
    console.log(`${s.name.padEnd(15)} ${w.address}  ${process.env.EXPLORER_URL}/tx/${tx.hash}`);
  }
})().catch((e) => { console.error(e.shortMessage || e.message); process.exit(1); });
