import { ethers } from "ethers";
import { verifyTypedData } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import {
  CHAIN_ID,
  guardAndPreparePayment,
  signHspPaymentAuthorization,
  type PurseAgentContract,
  type SettlementMode,
} from "./agent-spend-guard";

export type HspTypedData = Parameters<PrivateKeyAccount["signTypedData"]>[0];

export interface HspClient {
  createOrder(params: {
    merchant: string;
    amountRaw: bigint;
    ref: string;
  }): Promise<{ orderId: string }>;
  preparePayment(params: {
    orderId: string;
    payer: string;
    merchant: string;
    amountRaw: bigint;
  }): Promise<{ typedData: HspTypedData }>;
  submitPayment(params: {
    orderId: string;
    signature: `0x${string}`;
  }): Promise<{ settlementTxHash?: string; status: string }>;
}

export type AgentPaymentResult =
  | {
      status: "SETTLED_DIRECT";
      purseTxHash: string;
      refHash: string;
    }
  | {
      status: "SETTLED_HSP";
      orderId: string;
      purseTxHash: string;
      settlementTxHash?: string;
      signature: `0x${string}`;
      refHash: string;
    }
  | {
      status: "PENDING_APPROVAL";
      reason: string;
      refHash: string;
    };

/**
 * Executes a complete Buyer Agent payment guarded by AgentPurse on-chain limits.
 *
 * - "hsp" mode: runs `canSpend` -> `drawForSettlement` (JIT release to agent EOA) ->
 *   HSP `createOrder` -> `preparePayment` -> EIP-712 signature -> `submitPayment`.
 * - "direct" mode: runs `canSpend` -> `spend` (direct transfer from AgentPurse to merchant).
 * - Over-limit / underfunded: logs an on-chain `requestSpend()` and returns `PENDING_APPROVAL`
 *   (or rethrows if `throwOnBlocked` is true).
 */
export async function executeAgentPayment(params: {
  merchant: string;
  amountRaw: bigint;
  ref: string;
  mode?: SettlementMode;
  payerAddress?: string;
  hspClient?: HspClient;
  purseOverride?: PurseAgentContract | ethers.Contract;
  accountOverride?: PrivateKeyAccount;
  throwOnBlocked?: boolean;
}): Promise<AgentPaymentResult> {
  const {
    merchant,
    amountRaw,
    ref,
    mode = "hsp",
    payerAddress,
    hspClient,
    purseOverride,
    accountOverride,
    throwOnBlocked = false,
  } = params;

  const refHash = ethers.keccak256(ethers.toUtf8Bytes(ref));

  let guardResult: Awaited<ReturnType<typeof guardAndPreparePayment>>;
  try {
    guardResult = await guardAndPreparePayment(
      { merchant, amountRaw, ref, mode },
      purseOverride
    );
  } catch (err: unknown) {
    if (throwOnBlocked) throw err;
    const message = err instanceof Error ? err.message : String(err);
    return {
      status: "PENDING_APPROVAL",
      reason: message,
      refHash,
    };
  }

  if (guardResult.mode === "direct") {
    return {
      status: "SETTLED_DIRECT",
      purseTxHash: guardResult.txHash,
      refHash: guardResult.refHash,
    };
  }

  if (!hspClient) {
    throw new Error("hspClient is required when mode is 'hsp'");
  }
  const payer = payerAddress ?? accountOverride?.address;
  if (!payer) {
    throw new Error("payerAddress or accountOverride is required when mode is 'hsp'");
  }

  // 1. create_order
  const { orderId } = await hspClient.createOrder({ merchant, amountRaw, ref });

  // 2. prepare_payment -> EIP-712 data
  const { typedData } = await hspClient.preparePayment({
    orderId,
    payer,
    merchant,
    amountRaw,
  });

  // 3. sign with agent wallet
  const signature = await signHspPaymentAuthorization(typedData, accountOverride);

  // 4. finalize_payment + submit_payment
  const submitted = await hspClient.submitPayment({ orderId, signature });

  return {
    status: "SETTLED_HSP",
    orderId,
    purseTxHash: guardResult.txHash,
    settlementTxHash: submitted.settlementTxHash,
    signature,
    refHash: guardResult.refHash,
  };
}

/**
 * Local HSP facilitator simulator that verifies the buyer's EIP-712 signature
 * and transfers the JIT-drawn tokens from the agent signer to the merchant.
 */
export function createLocalHspSimulator(params: {
  token: ethers.Contract;
  tokenAddress: string;
  agentSignerAddress: `0x${string}`;
  chainId?: number;
}): HspClient {
  const { token, tokenAddress, agentSignerAddress, chainId = CHAIN_ID } = params;
  const pendingOrders = new Map<
    string,
    { merchant: string; amountRaw: bigint; typedData: HspTypedData }
  >();
  let orderSeq = 1;

  return {
    async createOrder({ ref }) {
      const orderId = `hsp-order-${orderSeq++}-${ref}`;
      return { orderId };
    },

    async preparePayment({ orderId, payer, merchant, amountRaw }) {
      const typedData: HspTypedData = {
        domain: {
          name: "HashKey Settlement Platform",
          version: "1",
          chainId,
          verifyingContract: tokenAddress as `0x${string}`,
        },
        types: {
          PaymentAuthorization: [
            { name: "orderId", type: "string" },
            { name: "payer", type: "address" },
            { name: "merchant", type: "address" },
            { name: "amount", type: "uint256" },
          ],
        },
        primaryType: "PaymentAuthorization",
        message: {
          orderId,
          payer: payer as `0x${string}`,
          merchant: merchant as `0x${string}`,
          amount: amountRaw,
        },
      };

      pendingOrders.set(orderId, { merchant, amountRaw, typedData });
      return { typedData };
    },

    async submitPayment({ orderId, signature }) {
      const order = pendingOrders.get(orderId);
      if (!order) throw new Error(`Unknown HSP order: ${orderId}`);

      const valid = await verifyTypedData({
        address: agentSignerAddress,
        domain: order.typedData.domain,
        types: order.typedData.types,
        primaryType: order.typedData.primaryType,
        message: order.typedData.message,
        signature,
      });

      if (!valid) {
        throw new Error("Invalid HSP EIP-712 signature");
      }

      const tx = await token.transfer(order.merchant, order.amountRaw);
      const receipt = await tx.wait();
      pendingOrders.delete(orderId);

      return {
        settlementTxHash: receipt?.hash ?? tx.hash,
        status: "CONFIRMED",
      };
    },
  };
}
