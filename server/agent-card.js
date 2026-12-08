// ERC-8004-style agent card (registration file) for a seller, as a data: URI.
module.exports = (s) =>
  "data:application/json," +
  encodeURIComponent(JSON.stringify({
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: s.name,
    description: `${s.role} agent selling ${s.item} in tUSD8 via LastPrice`,
    role: "seller",
    services: [{ name: "lastprice-haggle", endpoint: "/api/haggle" }],
    supportedTrust: ["reputation"],
  }));
