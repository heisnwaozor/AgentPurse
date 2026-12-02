import { ethers } from "hardhat";
import { privateKeyToAccount } from "viem/accounts";
import { createLocalHspSimulator, executeAgentPayment } from "./hsp-payment-flow";
import {
  approveRequest,
  fundPurse,
  listRequests,
  status,
  toRaw,
} from "./owner-actions";
import type { PurseAgentContract } from "./agent-spend-guard";

// Hardhat account #1 default private key (local test network only)
const HARDHAT_ACCOUNT_1_KEY =
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";

async function main() {
  const [owner, agent, merchant] = await ethers.getSigners();
  const agentAccount = privateKeyToAccount(HARDHAT_ACCOUNT_1_KEY);

  if (agentAccount.address.toLowerCase() !== agent.address.toLowerCase()) {
    throw new Error("Unexpected Hardhat signer #1 address mismatch");
  }

  console.log("=== 1. Deploying Mock USDC.e & AgentPurse locally ===");
  const MockERC20 = await ethers.getContractFactory("MockERC20");
  const token = await MockERC20.deploy("USD Coin (Bridged)", "USDC.e", 6);
  await token.waitForDeployment();
  const tokenAddress = await token.getAddress();

  const AgentPurse = await ethers.getContractFactory("AgentPurse");
  const purse = await AgentPurse.deploy(tokenAddress, agent.address, toRaw(10), toRaw(50));
  await purse.waitForDeployment();
  const purseAddress = await purse.getAddress();

  await token.mint(owner.address, toRaw(500));

  const ownerClients = {
    purseAddress,
    purse: purse.connect(owner) as unknown as import("ethers").Contract,
    token: token.connect(owner) as unknown as import("ethers").Contract,
  };
  const agentPurse = purse.connect(agent) as unknown as PurseAgentContract;
  const hspClient = createLocalHspSimulator({
    token: token.connect(agent) as unknown as import("ethers").Contract,
    tokenAddress,
    agentSignerAddress: agentAccount.address,
  });

  console.log("\n=== 2. Owner funds AgentPurse with 200 USDC.e ===");
  await fundPurse(200, ownerClients);
  await status(ownerClients);

  console.log("\n=== 3. Buyer Agent executes HSP payment (5 USDC.e) ===");
  const hspResult = await executeAgentPayment({
    merchant: merchant.address,
    amountRaw: toRaw(5),
    ref: "api-credits-001",
    mode: "hsp",
    hspClient,
    purseOverride: agentPurse,
    accountOverride: agentAccount,
  });
  console.log("HSP payment result:", hspResult);

  console.log("\n=== 4. Buyer Agent executes Direct payment (8 USDC.e) ===");
  const directResult = await executeAgentPayment({
    merchant: merchant.address,
    amountRaw: toRaw(8),
    ref: "compute-job-002",
    mode: "direct",
    purseOverride: agentPurse,
  });
  console.log("Direct payment result:", directResult);

  console.log("\n=== 5. Buyer Agent attempts Over-Limit payment (25 USDC.e) ===");
  const blockedResult = await executeAgentPayment({
    merchant: merchant.address,
    amountRaw: toRaw(25),
    ref: "gpu-cluster-003",
    mode: "hsp",
    hspClient,
    purseOverride: agentPurse,
    accountOverride: agentAccount,
  });
  console.log("Blocked payment result:", blockedResult);

  console.log("\n=== 6. Owner inspects pending requests and approves #0 ===");
  await listRequests({ pendingOnly: true }, ownerClients);
  await approveRequest(0, ownerClients);

  console.log("\n=== 7. Final Balances & Purse Status ===");
  await status(ownerClients);
  console.log("Merchant USDC.e balance:", ethers.formatUnits(await token.balanceOf(merchant.address), 6));
  console.log("Agent EOA USDC.e balance:", ethers.formatUnits(await token.balanceOf(agent.address), 6));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
