// Checks everything before deploying: chain ID, token, and balances of every key.
// Usage: npm run preflight
require("dotenv").config();
const { ethers } = require("ethers");
const e = process.env;

(async () => {
  const p = new ethers.JsonRpcProvider(e.AEVUM_RPC_URL);
  const chainId = Number((await p.getNetwork()).chainId);
  console.log(`chain ID ${chainId} ${chainId === Number(e.AEVUM_CHAIN_ID) ? "OK" : `EXPECTED ${e.AEVUM_CHAIN_ID}`}`);
  const t = new ethers.Contract(e.TUSD8_ADDRESS, ["function symbol() view returns (string)", "function decimals() view returns (uint8)", "function balanceOf(address) view returns (uint256)"], p);
  const [sym, dec] = await Promise.all([t.symbol(), t.decimals()]);
  console.log(`token ${sym}, ${dec} decimals`);
  let ok = true;
  for (const k of ["DEPLOYER_KEY", "BUYER_AGENT_KEY", "SELLER_BISI_KEY", "SELLER_TUNDE_KEY", "SELLER_EDDIE_KEY"]) {
    if (!e[k]) { console.log(`${k}: MISSING`); ok = false; continue; }
    const a = new ethers.Wallet(e[k]).address;
    const [gas, bal] = await Promise.all([p.getBalance(a), t.balanceOf(a)]);
    console.log(`${k.padEnd(18)} ${a}  ${ethers.formatEther(gas)} tQDAY  ${ethers.formatUnits(bal, dec)} ${sym}`);
    if (k === "DEPLOYER_KEY") {
      if (gas === 0n) { console.log("  -> deployer needs tQDAY gas (Discord /faucet)"); ok = false; }
      if (bal < ethers.parseUnits(e.DEMO_BUDGET || "100", dec)) { console.log(`  -> deployer needs at least ${e.DEMO_BUDGET || 100} ${sym}`); ok = false; }
    }
  }
  console.log(ok ? "\nReady: npm run deploy" : "\nFix the items above, then rerun.");
})().catch((err) => { console.error("Preflight failed:", err.shortMessage || err.message); process.exit(1); });
