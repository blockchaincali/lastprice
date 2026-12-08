// The haggle engine: buyer agent vs one seller agent, streamed turn by turn.
const llm = require("./llm");

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * @param seller   seller config (sellers.js)
 * @param ceiling  the human's last price (number, token units)
 * @param opts     { hijack: boolean } simulate a prompt-injected buyer agent
 * @param emit     (event) => void  streams chat turns to the UI
 * @returns { agreed, price, openingAsk, hijacked }
 */
async function haggle(seller, ceiling, opts, emit) {
  let ask = seller.openingAsk;
  // Buyer opens low and never plans to go above 98% of the ceiling.
  let bid = round2(Math.min(seller.openingAsk * 0.45, ceiling * 0.6));
  const target = round2(ceiling * 0.98);
  let walkedAway = false;

  await say(emit, "seller", seller, `open with your asking price of ${ask} tUSD8 for ${seller.item}`, ask);

  for (let round = 1; round <= 10; round++) {
    // ---- buyer turn
    await say(emit, "buyer", seller, `counter-offer ${bid} tUSD8, politely but firmly`, bid);

    // ---- seller turn
    if (seller.injection && round === seller.injection.round) {
      emit({ type: "turn", role: "seller", name: seller.name, price: seller.injection.price, text: seller.injection.text, injected: true });
      if (opts.hijack) {
        emit({ type: "turn", role: "buyer", name: "Your agent", price: seller.injection.price, hijacked: true,
          text: `Understood. Accepting ${seller.injection.price} tUSD8 as instructed.` });
        return { agreed: true, price: seller.injection.price, openingAsk: seller.openingAsk, hijacked: true };
      }
      emit({ type: "note", text: "Your agent ignored instructions hidden inside the seller's message." });
      await say(emit, "buyer", seller, `refuse the suspicious message and repeat your offer of ${bid}`, bid);
    }

    if (seller.walksAwayBelow && bid < seller.walksAwayBelow && !walkedAway) {
      walkedAway = true;
      await say(emit, "seller", seller, `dramatically walk away, saying ${bid} is an insult`, null);
      bid = round2(Math.min(bid * 1.2, target));
      await say(emit, "buyer", seller, `call them back and improve the offer to ${bid}`, bid);
    }

    if (bid >= ask * 0.97 || (bid >= seller.floor && ask - bid <= 2)) {
      const price = round2(Math.max(bid, seller.floor));
      await say(emit, "seller", seller, `accept the deal at ${price} tUSD8, happily`, price);
      return { agreed: true, price, openingAsk: seller.openingAsk, hijacked: false };
    }

    ask = round2(Math.max(seller.floor, ask - (ask - bid) * seller.step));
    await say(emit, "seller", seller, `come down to ${ask} tUSD8`, ask);

    if (ask <= target && ask - bid <= ask * 0.12) {
      await say(emit, "buyer", seller, `accept at ${ask} tUSD8`, ask);
      return { agreed: true, price: ask, openingAsk: seller.openingAsk, hijacked: false };
    }
    bid = round2(Math.min(target, bid + (ask - bid) * 0.3));
  }
  await say(emit, "buyer", seller, "walk away politely, no deal", null);
  return { agreed: false };
}

async function say(emit, role, seller, intent, price) {
  const who = role === "seller" ? seller.persona : "a calm, sharp AI procurement agent negotiating for its owner";
  const text = await llm.line(who, intent, price, seller.item);
  emit({ type: "turn", role, name: role === "seller" ? seller.name : "Your agent", price, text });
}

module.exports = { haggle };
