import { ethers } from "ethers";

export const HSK_MAINNET = {
  chainId: 177,
  chainIdHex: "0xb1",
  name: "HSK Mainnet",
  rpcUrl: "https://mainnet.hsk.xyz",
  explorerUrl: "https://hsk.blockscout.com",
  nativeCurrency: { name: "HSK", symbol: "HSK", decimals: 18 },
} as const;

export const LOCAL_HARDHAT = {
  chainId: 31337,
  chainIdHex: "0x7a69",
  name: "Hardhat Local",
  rpcUrl: "http://127.0.0.1:8545",
  explorerUrl: "",
  nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 },
} as const;

export const KNOWN_TOKENS: Record<string, { symbol: string; decimals: number }> = {
  "0x054ed45810dbbab8b27668922d110669c9d88d0a": { symbol: "USDC.e", decimals: 6 },
  "0xf1b50ed67a9e2cc94ad3c477779e2d4cbfff9029": { symbol: "USDT", decimals: 6 },
};

export const AGENT_PURSE_ABI = [
  "function token() view returns (address)",
  "function owner() view returns (address)",
  "function agent() view returns (address)",
  "function perTxLimit() view returns (uint256)",
  "function dailyLimit() view returns (uint256)",
  "function effectiveSpentToday() view returns (uint256)",
  "function nextRequestId() view returns (uint256)",
  "function requests(uint256) view returns (address merchant, uint256 amount, bytes32 ref, bool executed, bool rejected, uint256 createdAt)",
  "function canSpend(address merchant, uint256 amount) view returns (bool ok, string reason)",
  "function fund(uint256 amount)",
  "function setLimits(uint256 _perTxLimit, uint256 _dailyLimit)",
  "function approveRequest(uint256 id)",
  "function rejectRequest(uint256 id)",
  "function withdraw(uint256 amount)",
  "function spend(address merchant, uint256 amount, bytes32 ref)",
  "function drawForSettlement(uint256 amount, bytes32 ref)",
  "function requestSpend(address merchant, uint256 amount, bytes32 ref) returns (uint256 id)",
];

export const ERC20_ABI = [
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address account) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
];

export type RequestStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface PurseRequest {
  id: number;
  merchant: string;
  amount: number;
  amountRaw: bigint;
  ref: string;
  label?: string;
  status: RequestStatus;
  createdAt: number; // unix seconds
}

export interface PurseSnapshot {
  purseAddress: string;
  tokenAddress: string;
  tokenSymbol: string;
  tokenDecimals: number;
  ownerAddress: string;
  agentAddress: string;
  balance: number;
  perTxLimit: number;
  dailyLimit: number;
  spentToday: number;
  remainingDaily: number;
  requests: PurseRequest[];
}

export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  removeListener?(event: string, listener: (...args: unknown[]) => void): void;
}

declare global {
  interface Window {
    ethereum?: Eip1193Provider;
  }
}

export function shortAddress(addr: string): string {
  if (!addr || addr.length < 10) return addr;
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export function createInitialSandboxSnapshot(): PurseSnapshot {
  const now = Math.floor(Date.now() / 1000);
  return {
    purseAddress: "0xDemo...AgentPurse (Sandbox)",
    tokenAddress: "0x054ed45810DbBAb8B27668922D110669c9D88D0a",
    tokenSymbol: "USDC.e",
    tokenDecimals: 6,
    ownerAddress: "0x8bd3512894bdeefB6bC686ed809B45D299Ef99Eb",
    agentAddress: "0x528b08D39c40fB79CB8b3B4eCa497B31E2948205",
    balance: 187,
    perTxLimit: 10,
    dailyLimit: 50,
    spentToday: 13,
    remainingDaily: 37,
    requests: [
      {
        id: 0,
        merchant: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
        amount: 25,
        amountRaw: 25_000_000n,
        ref: ethers.keccak256(ethers.toUtf8Bytes("gpu-cluster-inference-003")),
        label: "gpu-cluster-inference-003",
        status: "PENDING",
        createdAt: now - 240,
      },
      {
        id: 1,
        merchant: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
        amount: 8,
        amountRaw: 8_000_000n,
        ref: ethers.keccak256(ethers.toUtf8Bytes("api-credits-batch-002")),
        label: "api-credits-batch-002",
        status: "APPROVED",
        createdAt: now - 3900,
      },
    ],
  };
}

export async function switchOrAddHskMainnet(ethereum: Eip1193Provider): Promise<void> {
  try {
    await ethereum.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: HSK_MAINNET.chainIdHex }],
    });
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code;
    if (code === 4902) {
      await ethereum.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: HSK_MAINNET.chainIdHex,
            chainName: HSK_MAINNET.name,
            rpcUrls: [HSK_MAINNET.rpcUrl],
            blockExplorerUrls: [HSK_MAINNET.explorerUrl],
            nativeCurrency: HSK_MAINNET.nativeCurrency,
          },
        ],
      });
    } else {
      throw err;
    }
  }
}

export async function fetchOnChainSnapshot(
  purseAddress: string,
  rpcUrl: string
): Promise<PurseSnapshot> {
  if (!ethers.isAddress(purseAddress)) {
    throw new Error("Enter a valid AgentPurse contract address (0x...)");
  }

  const provider = new ethers.JsonRpcProvider(rpcUrl);
  const purse = new ethers.Contract(purseAddress, AGENT_PURSE_ABI, provider);

  const [tokenAddress, ownerAddress, agentAddress, perTxRaw, dailyRaw, spentRaw, nextIdRaw] =
    await Promise.all([
      purse.token() as Promise<string>,
      purse.owner() as Promise<string>,
      purse.agent() as Promise<string>,
      purse.perTxLimit() as Promise<bigint>,
      purse.dailyLimit() as Promise<bigint>,
      purse.effectiveSpentToday() as Promise<bigint>,
      purse.nextRequestId() as Promise<bigint>,
    ]);

  const token = new ethers.Contract(tokenAddress, ERC20_ABI, provider);
  const known = KNOWN_TOKENS[tokenAddress.toLowerCase()];

  const [balanceRaw, tokenSymbol, tokenDecimalsRaw] = await Promise.all([
    token.balanceOf(purseAddress) as Promise<bigint>,
    known ? Promise.resolve(known.symbol) : (token.symbol() as Promise<string>).catch(() => "TOKEN"),
    known ? Promise.resolve(known.decimals) : (token.decimals() as Promise<number>).catch(() => 6),
  ]);

  const decimals = Number(tokenDecimalsRaw);
  const totalRequests = Number(nextIdRaw);
  const rawReqs = await Promise.all(
    Array.from({ length: totalRequests }, (_, id) => purse.requests(id))
  );

  const requests: PurseRequest[] = rawReqs
    .map((r, id) => {
      const status: RequestStatus = r.executed
        ? "APPROVED"
        : r.rejected
          ? "REJECTED"
          : "PENDING";
      return {
        id,
        merchant: r.merchant as string,
        amountRaw: r.amount as bigint,
        amount: Number(ethers.formatUnits(r.amount as bigint, decimals)),
        ref: r.ref as string,
        status,
        createdAt: Number(r.createdAt),
      };
    })
    .reverse();

  const perTxLimit = Number(ethers.formatUnits(perTxRaw, decimals));
  const dailyLimit = Number(ethers.formatUnits(dailyRaw, decimals));
  const spentToday = Number(ethers.formatUnits(spentRaw, decimals));
  const balance = Number(ethers.formatUnits(balanceRaw, decimals));

  return {
    purseAddress,
    tokenAddress,
    tokenSymbol,
    tokenDecimals: decimals,
    ownerAddress,
    agentAddress,
    balance,
    perTxLimit,
    dailyLimit,
    spentToday,
    remainingDaily: Math.max(0, dailyLimit - spentToday),
    requests,
  };
}
