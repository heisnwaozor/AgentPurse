import { ethers } from "hardhat";

const USDC_E = "0x054ed45810DbBAb8B27668922D110669c9D88D0a";
const USDT = "0xf1b50ed67a9e2cc94ad3c477779e2d4cbfff9029";

async function main() {
  const [deployer] = await ethers.getSigners();
  const network = await ethers.provider.getNetwork();

  const tokenAddress = process.env.TOKEN_ADDRESS || USDC_E;
  const agentAddress = process.env.AGENT_ADDRESS;

  if (!agentAddress) {
    throw new Error("Missing AGENT_ADDRESS in environment");
  }

  const perTxHuman = process.env.PER_TX_LIMIT || "10";
  const dailyHuman = process.env.DAILY_LIMIT || "50";

  const perTxLimit = ethers.parseUnits(perTxHuman, 6);
  const dailyLimit = ethers.parseUnits(dailyHuman, 6);

  console.log("Deploying AgentPurse...");
  console.log("  Network:     ", `${network.name} (chainId=${network.chainId})`);
  console.log("  Deployer:    ", deployer.address);
  console.log(
    "  Token:       ",
    tokenAddress === USDC_E
      ? `${tokenAddress} (USDC.e)`
      : tokenAddress === USDT
        ? `${tokenAddress} (USDT)`
        : tokenAddress
  );
  console.log("  Agent:       ", agentAddress);
  console.log("  Per-tx limit:", `${perTxHuman} (${perTxLimit.toString()} raw)`);
  console.log("  Daily limit: ", `${dailyHuman} (${dailyLimit.toString()} raw)`);

  const AgentPurse = await ethers.getContractFactory("AgentPurse");
  const purse = await AgentPurse.deploy(tokenAddress, agentAddress, perTxLimit, dailyLimit);
  await purse.waitForDeployment();

  const purseAddress = await purse.getAddress();
  console.log("✅ AgentPurse deployed at:", purseAddress);
  console.log("Set AGENT_PURSE_ADDRESS=" + purseAddress + " in your .env file.");
  console.log(
    `Verify on explorer: npx hardhat verify --network ${network.name} ${purseAddress} ${tokenAddress} ${agentAddress} ${perTxLimit.toString()} ${dailyLimit.toString()}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
