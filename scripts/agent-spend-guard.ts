import "dotenv/config";
import { ethers } from "ethers";
import { parseAbi } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

export const HSK_RPC = process.env.HSK_RPC || "https://mainnet.hsk.xyz";
export const CHAIN_ID = Number(process.env.CHAIN_ID || 177);

export const PURSE_ABI = parseAbi([
  "function canSpend(address merchant, uint256 amount) view returns (bool ok, string reason)",
  "function spend(address merchant, uint256 amount, bytes32 ref)",
  "function drawForSettlement(uint256 amount, bytes32 ref)",
  "function requestSpend(address merchant, uint256 amount, bytes32 ref) returns (uint256 id)",
]);

export type SettlementMode = "hsp" | "direct";

export interface TxLike {
  hash: string;
  wait: () => Promise<{ hash?: string } | null>;
}

export interface PurseAgentContract {
  canSpend(merchant: string, amount: bigint): Promise<[boolean, string]>;
  spend(merchant: string, amount: bigint, ref: string): Promise<TxLike>;
  drawForSettlement(amount: bigint, ref: string): Promise<TxLike>;
  requestSpend(merchant: string, amount: bigint, ref: string): Promise<TxLike>;
}

/**
 * Builds the agent signer and AgentPurse contract client from environment variables.
 * Validates configuration lazily so importing this module does not throw when env vars are unset.
 */
export function getAgentPurse(): {
  account: PrivateKeyAccount;
  provider: ethers.JsonRpcProvider;
  wallet: ethers.Wallet;
  purse: ethers.Contract;
} {
  const purseAddress = process.env.AGENT_PURSE_ADDRESS;
  const agentPrivateKey = process.env.AGENT_PRIVATE_KEY as `0x${string}` | undefined;

  if (!purseAddress) {
    throw new Error("Missing AGENT_PURSE_ADDRESS in environment");
  }
  if (!agentPrivateKey) {
    throw new Error("Missing AGENT_PRIVATE_KEY in environment");
  }

  const normalizedKey = (
    agentPrivateKey.startsWith("0x") ? agentPrivateKey : `0x${agentPrivateKey}`
  ) as `0x${string}`;

  const account = privateKeyToAccount(normalizedKey);
  const provider = new ethers.JsonRpcProvider(HSK_RPC, CHAIN_ID);
  const wallet = new ethers.Wallet(normalizedKey, provider);
  const purse = new ethers.Contract(purseAddress, PURSE_ABI, wallet);

  return { account, provider, wallet, purse };
}

export async function checkCanSpend(
  merchant: string,
  amountRaw: bigint,
  purseOverride?: PurseAgentContract | ethers.Contract
): Promise<{ allowed: boolean; reason: string }> {
  try {
    const purse = purseOverride ?? getAgentPurse().purse;
    const [ok, reason] = await purse.canSpend(merchant, amountRaw);
    return { allowed: ok, reason: reason || "" };
  } catch (err: unknown) {
    const e = err as { shortMessage?: string; message?: string };
    return { allowed: false, reason: e?.shortMessage || e?.message || "canSpend failed" };
  }
}

/**
 * Checks on-chain limits and settles or draws funds before payment execution:
 * - mode = "hsp" (default): calls `drawForSettlement()` so the agent EOA receives the exact
 *   limit-checked amount just-in-time before signing HSP EIP-712 payment authorization.
 * - mode = "direct": calls `spend()` so AgentPurse transfers funds directly to `merchant`.
 * - When over limit or underfunded, logs an on-chain `requestSpend()` and throws.
 */
export async function guardAndPreparePayment(
  params: {
    merchant: string;
    amountRaw: bigint;
    ref: string;
    mode?: SettlementMode;
  },
  purseOverride?: PurseAgentContract | ethers.Contract
): Promise<{
  allowed: true;
  mode: SettlementMode;
  txHash: string;
  refHash: string;
}> {
  const { merchant, amountRaw, ref, mode = "hsp" } = params;
  const purse = purseOverride ?? getAgentPurse().purse;
  const refHash = ethers.keccak256(ethers.toUtf8Bytes(ref));

  console.log(`Checking spending limit for ${ethers.formatUnits(amountRaw, 6)} USDC...`);

  const { allowed, reason } = await checkCanSpend(merchant, amountRaw, purse);

  if (!allowed) {
    console.warn(`❌ Blocked by AgentPurse: ${reason}`);

    const tx = await purse.requestSpend(merchant, amountRaw, refHash);
    await tx.wait();
    console.log("Created owner request. Waiting for approval...");

    throw new Error(`Spend blocked by on-chain limit: ${reason}`);
  }

  if (mode === "direct") {
    console.log("✅ On-chain limit check passed. Settling directly via AgentPurse.spend()...");
    const tx = await purse.spend(merchant, amountRaw, refHash);
    const receipt = await tx.wait();
    return {
      allowed: true,
      mode,
      txHash: receipt?.hash ?? tx.hash,
      refHash,
    };
  }

  console.log(
    "✅ On-chain limit check passed. Drawing exact JIT funds via drawForSettlement() for HSP..."
  );
  const tx = await purse.drawForSettlement(amountRaw, refHash);
  const receipt = await tx.wait();

  // Continue with normal HSP flow using the JIT-funded agent wallet:
  // 1. create_order
  // 2. prepare_payment -> EIP-712 data
  // 3. sign with signHspPaymentAuthorization(typedData)
  // 4. finalize_payment + submit_payment

  return {
    allowed: true,
    mode,
    txHash: receipt?.hash ?? tx.hash,
    refHash,
  };
}

/**
 * Signs HSP EIP-712 payment authorization typed data using the agent's viem account.
 */
export async function signHspPaymentAuthorization(
  typedData: Parameters<PrivateKeyAccount["signTypedData"]>[0],
  accountOverride?: PrivateKeyAccount
): Promise<`0x${string}`> {
  const account = accountOverride ?? getAgentPurse().account;
  return account.signTypedData(typedData);
}
