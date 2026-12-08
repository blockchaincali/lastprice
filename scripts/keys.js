// Prints five fresh testnet-only private keys in .env format.
// Usage: npm run keys   (then paste into .env; never reuse these for real funds)
const { Wallet } = require("ethers");
for (const name of ["DEPLOYER_KEY", "BUYER_AGENT_KEY", "SELLER_BISI_KEY", "SELLER_TUNDE_KEY", "SELLER_EDDIE_KEY"]) {
  const w = Wallet.createRandom();
  console.log(`${name}=${w.privateKey}   # ${w.address}`);
}
console.log("\nFund only the DEPLOYER address: tQDAY gas from Discord /faucet, plus at least 100 tUSD8.");
