// Deploys AgentIdentity (unless IDENTITY_ADDRESS is set), LastPrice, registers the three
// demo seller agents, opens a demo mandate for the "try it first" mode, and writes
// deployments/aevum.json for the server.
const { ethers, network } = require("hardhat");
const fs = require("fs");
const path = require("path");

const SELLERS = require("../server/sellers").map((s) => ({ key: s.keyEnv, uri: require("../server/agent-card")(s) }));

async function main() {
  const [deployer] = await ethers.getSigners();
  const env = process.env;
  if (!env.TUSD8_ADDRESS) throw new Error("Set TUSD8_ADDRESS");
  const token = await ethers.getContractAt("@openzeppelin/contracts/token/ERC20/IERC20.sol:IERC20", env.TUSD8_ADDRESS);
  const decimals = await (await ethers.getContractAt(["function decimals() view returns (uint8)"], env.TUSD8_ADDRESS)).decimals();
  console.log(`Network ${network.name}, deployer ${deployer.address}, tUSD8 decimals ${decimals}`);

  let identityAddr = env.IDENTITY_ADDRESS;
  if (!identityAddr) {
    const id = await (await ethers.getContractFactory("AgentIdentity")).deploy();
    await id.waitForDeployment();
    identityAddr = await id.getAddress();
    console.log("AgentIdentity", identityAddr);
  }

  const lp = await (await ethers.getContractFactory("LastPrice")).deploy(env.TUSD8_ADDRESS, identityAddr);
  await lp.waitForDeployment();
  const lpAddr = await lp.getAddress();
  console.log("LastPrice", lpAddr);

  // Register sellers (each needs a little native gas to self-register).
  const gasTopUp = ethers.parseEther(env.SELLER_GAS || "0.01");
  const identity = await ethers.getContractAt("AgentIdentity", identityAddr);
  const sellers = [];
  for (const s of SELLERS) {
    const w = new ethers.Wallet(env[s.key], ethers.provider);
    if ((await ethers.provider.getBalance(w.address)) < gasTopUp / 2n) {
      await (await deployer.sendTransaction({ to: w.address, value: gasTopUp })).wait();
    }
    if ((await identity.agentIdOf(w.address)) === 0n) await (await identity.connect(w).register(s.uri)).wait();
    sellers.push(w.address);
    console.log("seller registered", w.address);
  }

  // Demo mandate: deployer acts as the demo human, BUYER_AGENT_KEY is the scoped agent key.
  const agent = new ethers.Wallet(env.BUYER_AGENT_KEY, ethers.provider);
  if ((await ethers.provider.getBalance(agent.address)) < gasTopUp / 2n) {
    await (await deployer.sendTransaction({ to: agent.address, value: gasTopUp })).wait();
  }
  const U = (n) => ethers.parseUnits(String(n), decimals);
  const budget = U(env.DEMO_BUDGET || 100);
  await (await token.connect(deployer).approve(lpAddr, budget)).wait();
  const expiry = Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 14;
  const tx = await lp.connect(deployer).openMandate(agent.address, U(env.DEMO_LAST_PRICE || 40), budget, expiry);
  await tx.wait();
  const demoMandateId = await lp.mandateCount();
  console.log("demo mandate", demoMandateId.toString(), tx.hash);

  const out = { network: network.name, chainId: Number((await ethers.provider.getNetwork()).chainId), token: env.TUSD8_ADDRESS, decimals: Number(decimals), identity: identityAddr, lastPrice: lpAddr, sellers, buyerAgent: agent.address, demoHuman: deployer.address, demoMandateId: Number(demoMandateId) };
  fs.mkdirSync(path.join(__dirname, "..", "deployments"), { recursive: true });
  fs.writeFileSync(path.join(__dirname, "..", "deployments", `${network.name}.json`), JSON.stringify(out, null, 2));
  console.log(out);
}

main().catch((e) => { console.error(e); process.exit(1); });
