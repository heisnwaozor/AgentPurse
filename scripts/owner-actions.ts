import "dotenv/config";
import { ethers } from "ethers";

export const HSK_RPC = process.env.HSK_RPC || "https://mainnet.hsk.xyz";
export const CHAIN_ID = Number(process.env.CHAIN_ID || 177);

export const USDC_E = "0x054ed45810DbBAb8B27668922D110669c9D88D0a";
export const USDT = "0xf1b50ed67a9e2cc94ad3c477779e2d4cbfff9029";

export const PURSE_ABI = [
  "function fund(uint256 amount)",
  "function setLimits(uint256 perTxLimit, uint256 dailyLimit)",
  "function approveRequest(uint256 id)",
  "function rejectRequest(uint256 id)",
  "function withdraw(uint256 amount)",
  "function perTxLimit() view returns (uint256)",
  "function dailyLimit() view returns (uint256)",
  "function spentToday() view returns (uint256)",
  "function effectiveSpentToday() view returns (uint256)",
  "function nextRequestId() view returns (uint256)",
  "function requests(uint256) view returns (address merchant, uint256 amount, bytes32 ref, bool executed, bool rejected, uint256 createdAt)",
];

export const ERC20_ABI = [
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
];

export interface OwnerClients {
  purseAddress: string;
  tokenAddress: string;
  provider: ethers.JsonRpcProvider;
  ownerWallet: ethers.Wallet;
  purse: ethers.Contract;
  token: ethers.Contract;
}

/**
 * Builds owner wallet and contract instances from environment variables.
 */
export function getOwnerClients(): OwnerClients {
  const purseAddress = process.env.AGENT_PURSE_ADDRESS;
  const ownerPrivateKey = process.env.OWNER_PRIVATE_KEY;
  const tokenAddress = process.env.TOKEN_ADDRESS || USDC_E;

  if (!purseAddress) {
    throw new Error("Missing AGENT_PURSE_ADDRESS in environment");
  }
  if (!ownerPrivateKey) {
    throw new Error("Missing OWNER_PRIVATE_KEY in environment");
  }

  const provider = new ethers.JsonRpcProvider(HSK_RPC, CHAIN_ID);
  const ownerWallet = new ethers.Wallet(ownerPrivateKey, provider);
  const purse = new ethers.Contract(purseAddress, PURSE_ABI, ownerWallet);
  const token = new ethers.Contract(tokenAddress, ERC20_ABI, ownerWallet);

  return { purseAddress, tokenAddress, provider, ownerWallet, purse, token };
}

export function toRaw(amount: string | number): bigint {
  return ethers.parseUnits(amount.toString(), 6);
}

export async function fundPurse(
  amountHuman: string | number,
  clientsOverride?: Pick<OwnerClients, "purseAddress" | "purse" | "token">
) {
  const { purseAddress, purse, token } = clientsOverride ?? getOwnerClients();
  const amount = toRaw(amountHuman);

  console.log(`Approving ${amountHuman} tokens...`);
  const approveTx = await token.approve(purseAddress, amount);
  await approveTx.wait();
  console.log("Approved.");

  console.log(`Funding purse with ${amountHuman}...`);
  const fundTx = await purse.fund(amount);
  await fundTx.wait();
  console.log("✅ Funded. Tx:", fundTx.hash);
}

export async function updateLimits(
  perTx: string | number,
  daily: string | number,
  clientsOverride?: Pick<OwnerClients, "purse">
) {
  const { purse } = clientsOverride ?? getOwnerClients();
  const tx = await purse.setLimits(toRaw(perTx), toRaw(daily));
  await tx.wait();
  console.log(`✅ Limits updated -> perTx: ${perTx}, daily: ${daily}`);
}

export interface PurseRequestSummary {
  id: number;
  merchant: string;
  amountRaw: bigint;
  amount: string;
  ref: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  createdAt: Date;
}

export async function approveRequest(
  requestId: number,
  clientsOverride?: Pick<OwnerClients, "purse">
) {
  const { purse } = clientsOverride ?? getOwnerClients();
  console.log(`Approving request #${requestId}...`);
  const tx = await purse.approveRequest(requestId);
  await tx.wait();
  console.log("✅ Request approved. Tx:", tx.hash);
}

export async function rejectRequest(
  requestId: number,
  clientsOverride?: Pick<OwnerClients, "purse">
) {
  const { purse } = clientsOverride ?? getOwnerClients();
  const tx = await purse.rejectRequest(requestId);
  await tx.wait();
  console.log(`Request #${requestId} rejected.`);
}

export async function withdrawFunds(
  amountHuman: string | number,
  clientsOverride?: Pick<OwnerClients, "purse">
) {
  const { purse } = clientsOverride ?? getOwnerClients();
  const amount = toRaw(amountHuman);
  console.log(`Withdrawing ${amountHuman} tokens to owner...`);
  const tx = await purse.withdraw(amount);
  await tx.wait();
  console.log("✅ Withdrawn. Tx:", tx.hash);
}

export async function listRequests(
  options?: { pendingOnly?: boolean },
  clientsOverride?: Pick<OwnerClients, "purse">
): Promise<PurseRequestSummary[]> {
  const { purse } = clientsOverride ?? getOwnerClients();
  const total = Number(await purse.nextRequestId());

  if (total === 0) {
    console.log("No requests found.");
    return [];
  }

  const rawRequests = await Promise.all(
    Array.from({ length: total }, (_, id) => purse.requests(id))
  );

  const summaries: PurseRequestSummary[] = rawRequests.map((r, id) => {
    const statusLabel: PurseRequestSummary["status"] = r.executed
      ? "APPROVED"
      : r.rejected
        ? "REJECTED"
        : "PENDING";

    return {
      id,
      merchant: r.merchant,
      amountRaw: r.amount,
      amount: ethers.formatUnits(r.amount, 6),
      ref: r.ref,
      status: statusLabel,
      createdAt: new Date(Number(r.createdAt) * 1000),
    };
  });

  const filtered = options?.pendingOnly
    ? summaries.filter((req) => req.status === "PENDING")
    : summaries;

  if (filtered.length === 0) {
    console.log("No pending requests.");
    return [];
  }

  console.log("------ AgentPurse Requests ------");
  for (const req of filtered) {
    console.log(
      `#${req.id} [${req.status}] ${req.amount} -> ${req.merchant} | ref=${req.ref} | ${req.createdAt.toISOString()}`
    );
  }
  console.log("---------------------------------");

  return filtered;
}

export async function status(
  clientsOverride?: Pick<OwnerClients, "purseAddress" | "purse" | "token">
) {
  const { purseAddress, purse, token } = clientsOverride ?? getOwnerClients();
  const [perTx, daily, spent, nextId, balance] = await Promise.all([
    purse.perTxLimit(),
    purse.dailyLimit(),
    purse.effectiveSpentToday(),
    purse.nextRequestId(),
    token.balanceOf(purseAddress),
  ]);

  const remainingDaily = daily > spent ? daily - spent : 0n;

  console.log("------ AgentPurse Status ------");
  console.log("Balance:        ", ethers.formatUnits(balance, 6));
  console.log("Per-tx limit:   ", ethers.formatUnits(perTx, 6));
  console.log("Daily limit:    ", ethers.formatUnits(daily, 6));
  console.log("Spent today:    ", ethers.formatUnits(spent, 6));
  console.log("Remaining daily:", ethers.formatUnits(remainingDaily, 6));
  console.log("Next request id:", nextId.toString());
  console.log("-------------------------------");

  return { balance, perTx, daily, spent, remainingDaily, nextId };
}

function parseRequestId(raw: string | undefined, usage: string): number {
  if (raw === undefined || !/^\d+$/.test(raw)) {
    throw new Error(usage);
  }
  return Number(raw);
}

async function runCli() {
  const [command, arg1, arg2] = process.argv.slice(2);

  switch (command) {
    case "fund":
      if (!arg1) throw new Error("Usage: owner-actions.ts fund <amount>");
      await fundPurse(arg1);
      break;
    case "withdraw":
      if (!arg1) throw new Error("Usage: owner-actions.ts withdraw <amount>");
      await withdrawFunds(arg1);
      break;
    case "limits":
      if (!arg1 || !arg2) throw new Error("Usage: owner-actions.ts limits <perTx> <daily>");
      await updateLimits(arg1, arg2);
      break;
    case "requests":
      await listRequests({ pendingOnly: arg1 === "--pending" || arg1 === "pending" });
      break;
    case "approve":
      await approveRequest(parseRequestId(arg1, "Usage: owner-actions.ts approve <requestId>"));
      break;
    case "reject":
      await rejectRequest(parseRequestId(arg1, "Usage: owner-actions.ts reject <requestId>"));
      break;
    case "status":
      await status();
      break;
    default:
      console.log(
        "Usage: ts-node scripts/owner-actions.ts <status|fund|withdraw|limits|requests|approve|reject> [args...]"
      );
      process.exitCode = 1;
  }
}

if (require.main === module) {
  runCli().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
