const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const U = (n) => ethers.parseUnits(String(n), 6); // tUSD8 has 6 decimals
const Reason = { None: 0, OverLastPrice: 1, OverBudget: 2, MandateExpired: 3, MandateRevoked: 4, OfferExpired: 5 };

describe("LastPrice", function () {
  let usd, idReg, lp, human, agent, seller, stranger, now;

  async function signOffer(signer, o) {
    const net = await ethers.provider.getNetwork();
    const domain = { name: "LastPrice", version: "1", chainId: net.chainId, verifyingContract: await lp.getAddress() };
    const types = {
      Offer: [
        { name: "seller", type: "address" }, { name: "mandateId", type: "uint256" },
        { name: "itemHash", type: "bytes32" }, { name: "openingAsk", type: "uint256" },
        { name: "price", type: "uint256" }, { name: "expiry", type: "uint64" }, { name: "nonce", type: "uint256" },
      ],
    };
    return signer.signTypedData(domain, types, o);
  }

  function offer(overrides = {}) {
    return {
      seller: seller.address, mandateId: 1n, itemHash: ethers.id("500GB storage x 3 months"),
      openingAsk: U(60), price: U(35), expiry: BigInt(now + 600), nonce: 1n, ...overrides,
    };
  }

  beforeEach(async () => {
    [human, agent, seller, stranger] = await ethers.getSigners();
    usd = await (await ethers.getContractFactory("MockUSD")).deploy(6);
    idReg = await (await ethers.getContractFactory("AgentIdentity")).deploy();
    lp = await (await ethers.getContractFactory("LastPrice")).deploy(await usd.getAddress(), await idReg.getAddress());
    await usd.mint(human.address, U(1000));
    await usd.connect(human).approve(await lp.getAddress(), U(1000));
    await idReg.connect(seller).register("ipfs://mama-bisi");
    now = await time.latest();
    await lp.connect(human).openMandate(agent.address, U(40), U(100), now + 3600);
  });

  it("settles a fair deal and records savings + reputation", async () => {
    const o = offer();
    await expect(lp.connect(agent).settle(o, await signOffer(seller, o)))
      .to.emit(lp, "DealSettled").withArgs(1n, seller.address, o.itemHash, U(60), U(35), 1n);
    expect(await usd.balanceOf(seller.address)).to.equal(U(35));
    expect((await lp.mandates(1)).budget).to.equal(U(65));
    expect(await lp.dealsCompleted(seller.address)).to.equal(1n);
  });

  it("blocks a prompt-injected price over the last price, on-chain, without paying", async () => {
    const o = offer({ price: U(400) });
    await expect(lp.connect(agent).settle(o, await signOffer(seller, o)))
      .to.emit(lp, "DealBlocked").withArgs(1n, seller.address, o.itemHash, U(400), Reason.OverLastPrice);
    expect(await usd.balanceOf(seller.address)).to.equal(0n);
  });

  it("blocks once the budget runs out", async () => {
    for (let n = 1n; n <= 2n; n++) {
      const o = offer({ price: U(40), nonce: n });
      await lp.connect(agent).settle(o, await signOffer(seller, o));
    }
    const o3 = offer({ price: U(40), nonce: 3n });
    await expect(lp.connect(agent).settle(o3, await signOffer(seller, o3)))
      .to.emit(lp, "DealBlocked").withArgs(1n, seller.address, o3.itemHash, U(40), Reason.OverBudget);
  });

  it("blocks an expired offer", async () => {
    const o = offer({ expiry: BigInt(now + 10) });
    const sig = await signOffer(seller, o);
    await time.increase(60);
    await expect(lp.connect(agent).settle(o, sig)).to.emit(lp, "DealBlocked").withArgs(1n, seller.address, o.itemHash, U(35), Reason.OfferExpired);
  });

  it("blocks after the mandate expires", async () => {
    await time.increase(4000);
    const o = offer({ expiry: BigInt(now + 9999) });
    await expect(lp.connect(agent).settle(o, await signOffer(seller, o))).to.emit(lp, "DealBlocked").withArgs(1n, seller.address, o.itemHash, U(35), Reason.MandateExpired);
  });

  it("revoke refunds the human instantly and blocks the agent", async () => {
    await expect(lp.connect(human).revoke(1)).to.emit(lp, "MandateRevoked").withArgs(1n, U(100));
    expect(await usd.balanceOf(human.address)).to.equal(U(1000));
    const o = offer();
    await expect(lp.connect(agent).settle(o, await signOffer(seller, o))).to.emit(lp, "DealBlocked").withArgs(1n, seller.address, o.itemHash, U(35), Reason.MandateRevoked);
  });

  it("rejects a replayed offer", async () => {
    const o = offer();
    const sig = await signOffer(seller, o);
    await lp.connect(agent).settle(o, sig);
    await expect(lp.connect(agent).settle(o, sig)).to.be.revertedWithCustomError(lp, "NonceAlreadyUsed");
  });

  it("rejects an offer not signed by the seller", async () => {
    const o = offer();
    await expect(lp.connect(agent).settle(o, await signOffer(stranger, o))).to.be.revertedWithCustomError(lp, "BadSellerSignature");
  });

  it("rejects sellers without an agent identity", async () => {
    const o = offer({ seller: stranger.address });
    await expect(lp.connect(agent).settle(o, await signOffer(stranger, o))).to.be.revertedWithCustomError(lp, "SellerNotRegistered");
  });

  it("only the mandate's agent key can settle; only the owner can revoke", async () => {
    const o = offer();
    const sig = await signOffer(seller, o);
    await expect(lp.connect(stranger).settle(o, sig)).to.be.revertedWithCustomError(lp, "NotAgent");
    await expect(lp.connect(agent).revoke(1)).to.be.revertedWithCustomError(lp, "NotOwner");
  });

  it("check() previews the verdict for the UI", async () => {
    expect(await lp.check(offer({ price: U(400) }))).to.equal(Reason.OverLastPrice);
    expect(await lp.check(offer())).to.equal(Reason.None);
  });
});
