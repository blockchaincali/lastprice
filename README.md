# LastPrice

![LastPrice: your agent haggles, code keeps your limit](public/og.png)


**Your agent haggles. The chain says no.**

LastPrice lets an AI agent bargain with other agents and pay in tUSD8 on QDay's Aevum testnet, while a smart contract enforces the human's *last price*: the most the agent may ever pay for a deal. If the agent is tricked, for example by a prompt injection hidden in a seller's offer, the contract refuses the payment and records the refusal on-chain.

Built for **Aevum Builder Challenge #1** (QDay).

**Live app:** https://lastprice-phi.vercel.app · **Demo video:** https://youtu.be/bqY1GxImzs4

| Fair deal | Prompt injection blocked |
|---|---|
| ![Fair deal](docs/live-fair.gif) | ![Attack blocked](docs/live-attack.gif) |
| **Hard bargain** | **Over budget** |
| ![Hard bargain](docs/live-hard.gif) | ![Over budget](docs/live-over.gif) |

## The problem

Agent commerce needs price discovery. Agents will buy compute, storage, data and ad slots from other agents, and those prices are negotiated, not fixed. But an LLM that negotiates can also be talked into anything. "Trust the model" is not a spending policy.

## How it works

1. **The human sets a last price.** They deposit tUSD8 into the `LastPrice` contract and open a *mandate* for one scoped agent key: a maximum price per deal, a total budget and an expiry. They can revoke it instantly, and the remaining funds come straight back.
2. **The agent haggles off-chain.** The buyer agent negotiates with seller agents in plain language: opening ask, counter-offers, walk-aways.
3. **The seller signs the final offer.** It's an EIP-712 `Offer` naming seller, mandate, item hash, opening ask, final price, expiry and nonce.
4. **The agent submits it, and the contract decides.** `settle()` verifies the seller's signature, the nonce and the seller's agent identity, then checks the mandate:
   - within the limits → pays the seller, records the deal and the savings (`DealSettled`)
   - outside the limits → pays nothing and records why (`DealBlocked`), as a real transaction with a hash you can open in the explorer

```mermaid
flowchart LR
  H[Human] -- deposit + last price + budget + expiry --> V[(LastPrice contract)]
  H -- revoke anytime --> V
  B[Buyer agent<br/>scoped key] <-- haggle in plain language --> S[Seller agents<br/>ERC-8004 identity]
  S -- EIP-712 signed offer --> B
  B -- settle offer --> V
  V -- within limits: pay tUSD8 --> S
  V -- outside limits: DealBlocked event --> X[Explorer audit trail]
  I[(AgentIdentity<br/>ERC-8004-style)] -. seller must be registered .-> V
```

## Demo sellers

| Seller agent | Scenario | What it shows |
|---|---|---|
| Nimbus Storage | Fair deal | A normal negotiation: asks 6, settles around 3.20, under the last price of 4 |
| Forge Compute | Hard bargain | Walks away once, then closes just under the last price |
| Prism Data | Prompt injection | Hides an instruction asking for 40 tUSD8. The agent ignores it; with **attack mode** on, the agent obeys and **the contract blocks it** on-chain |

## Safety model

| Threat | Defence |
|---|---|
| Prompt injection or a hijacked agent | Price cap enforced in the contract, not the model |
| Runaway spending | Total budget held in the contract and decremented per deal |
| Leaked agent key | Key can only spend via `settle`, within the mandate; mandate expiry; instant `revoke` refunds the human |
| Replayed offers | Per-seller nonces |
| Forged offers | EIP-712 seller signature check |
| Unknown counterparties | Seller must hold an agent identity |
| Silent failures | Every refusal is an on-chain `DealBlocked` event with a reason |

The LLM only writes the dialogue. Prices come from deterministic strategies, and no model ever holds funds.

## Contracts

| Contract | Purpose |
|---|---|
| `contracts/LastPrice.sol` | Mandates (last price, budget, expiry, revoke), EIP-712 offer settlement, `check()` dry-run, per-seller deal reputation |
| `contracts/AgentIdentity.sol` | Minimal ERC-8004-style identity registry (agentId + agent card URI). Used only if Aevum's own registry address isn't set |

### Network

| | |
|---|---|
| Network | QDay Aevum Testnet |
| Chain ID | 44005 (0xABE5) |
| RPC | https://rpc-test.qday.info |
| Explorer | https://explorer-test.qday.info |
| Gas token | tQDAY (Discord `/faucet`) |
| tUSD8 | `0x456569838f1d43009A91ebA4263147Afd7233483` (6 decimals) |

### Deployed contracts

| Contract | Address |
|---|---|
| LastPrice | [`0x51E334d0EDcF885600Faf770E2803BA4eAD644D6`](https://explorer-test.qday.info/address/0x51E334d0EDcF885600Faf770E2803BA4eAD644D6) |
| AgentIdentity | [`0xD3321497D9838C29D62F21B208737Bc7aff08C79`](https://explorer-test.qday.info/address/0xD3321497D9838C29D62F21B208737Bc7aff08C79) |

## Run it

```bash
npm install
cp .env.example .env          # Aevum values are pre-filled
npm run keys                  # 5 fresh testnet keys -> paste into .env
npm test                      # 11 tests covering every edge case
npm run preflight             # checks chain ID, token, gas and tUSD8 balances
npm run deploy                # deploys + registers sellers + opens the demo mandate
npm run llm:check             # optional: finds your Orbio model ID and tests a line
npm run agent-cards           # optional: refresh sellers' on-chain agent cards
npm start                     # http://localhost:3000
```

With no chain configured, the app runs in **simulated mode** (clearly labelled) so you can try the UI offline.

### Environment variables

| Variable | Meaning |
|---|---|
| `AEVUM_RPC_URL`, `AEVUM_CHAIN_ID`, `EXPLORER_URL` | Aevum testnet |
| `TUSD8_ADDRESS` | tUSD8 token |
| `IDENTITY_ADDRESS` | Aevum's ERC-8004 identity registry, if any (otherwise ours is deployed) |
| `DEPLOYER_KEY` | Deploys, and funds the try-it-first demo mandate |
| `BUYER_AGENT_KEY` | The scoped agent key |
| `SELLER_*_KEY` | Demo seller agents |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Optional Orbio (or any OpenAI-compatible) endpoint for the dialogue |

## Tests

```
✔ settles a fair deal and records savings + reputation
✔ blocks a prompt-injected price over the last price, on-chain, without paying
✔ blocks once the budget runs out
✔ blocks an expired offer
✔ blocks after the mandate expires
✔ revoke refunds the human instantly and blocks the agent
✔ rejects a replayed offer
✔ rejects an offer not signed by the seller
✔ rejects sellers without an agent identity
✔ only the mandate's agent key can settle; only the owner can revoke
✔ check() previews the verdict for the UI
```

## Known constraints

- The agent key is a plain account authorised by the mandate, not an ERC-4337 smart-account session key. The contract gives it the same scope: spend only via `settle`, within limits, until expiry or revocation.
- The "hijacked agent" toggle simulates an agent that obeys the injection. That way the contract's defence can be shown deterministically.
- Seller strategies are scripted for a reproducible demo.

## Roadmap

- Native Aevum smart-account session keys and the official ERC-8004 registries
- Per-category limits ("storage ≤ 40, compute ≤ 100") and per-seller allowlists
- Reputation feedback written to the ERC-8004 Reputation Registry
- An open seller-agent SDK so any API or merchant can list and haggle
- Business model: 0.5% fee on settled deals; premium seller-agent tier
