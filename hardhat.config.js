require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config();

const { AEVUM_RPC_URL, AEVUM_CHAIN_ID, DEPLOYER_KEY } = process.env;

module.exports = {
  solidity: { version: "0.8.24", settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "paris" } },
  networks: {
    aevum: {
      url: AEVUM_RPC_URL || "http://127.0.0.1:8545",
      chainId: AEVUM_CHAIN_ID ? Number(AEVUM_CHAIN_ID) : undefined,
      accounts: DEPLOYER_KEY ? [DEPLOYER_KEY] : [],
    },
  },
};

// Use the npm solc-js build (no network download of the native compiler).
const { subtask } = require("hardhat/config");
const { TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD } = require("hardhat/builtin-tasks/task-names");
subtask(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD, async (args, hre, runSuper) => {
  if (args.solcVersion === "0.8.24") {
    const compilerPath = require.resolve("solc/soljson.js");
    return { compilerPath, isSolcJs: true, version: args.solcVersion, longVersion: require("solc").version() };
  }
  return runSuper();
});
