import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { privateKeyToAccount } from "viem/accounts";
import {
  checkCanSpend,
  guardAndPreparePayment,
  signHspPaymentAuthorization,
} from "../scripts/agent-spend-guard";
import {
  createLocalHspSimulator,
  executeAgentPayment,
} from "../scripts/hsp-payment-flow";
import {
  fundPurse,
  updateLimits,
  approveRequest,
  rejectRequest,
  withdrawFunds,
  listRequests,
  status,
  toRaw,
} from "../scripts/owner-actions";

describe("TypeScript Scripts Integration", function () {
  async function deployFixture() {
    const [owner, agent, merchant] = await ethers.getSigners();

    const MockERC20 = await ethers.getContractFactory("MockERC20");
    const token = await MockERC20.deploy("USD Coin (Bridged)", "USDC.e", 6);

    const AgentPurse = await ethers.getContractFactory("AgentPurse");
    const purse = await AgentPurse.deploy(
      await token.getAddress(),
      agent.address,
      toRaw(10),
      toRaw(50)
    );

    await token.mint(owner.address, toRaw(1000));

    const purseAddress = await purse.getAddress();
    const ownerClients = {
      purseAddress,
      purse: purse.connect(owner) as unknown as import("ethers").Contract,
      token: token.connect(owner) as unknown as import("ethers").Contract,
    };
    const agentPurse = purse.connect(
      agent
    ) as unknown as import("../scripts/agent-spend-guard").PurseAgentContract;

    return { token, purse, owner, agent, merchant, ownerClients, agentPurse };
  }

  it("owner-actions: fundPurse, updateLimits, withdrawFunds, listRequests, and status work end-to-end", async function () {
    const { token, purse, owner, merchant, ownerClients, agentPurse } =
      await loadFixture(deployFixture);

    expect(await listRequests({}, ownerClients)).to.deep.equal([]);

    await fundPurse(100, ownerClients);
    expect(await token.balanceOf(await purse.getAddress())).to.equal(toRaw(100));

    await updateLimits(20, 80, ownerClients);
    expect(await purse.perTxLimit()).to.equal(toRaw(20));
    expect(await purse.dailyLimit()).to.equal(toRaw(80));

    const st = await status(ownerClients);
    expect(st.balance).to.equal(toRaw(100));
    expect(st.remainingDaily).to.equal(toRaw(80));

    // Withdraw 25 back to owner
    const ownerBefore = await token.balanceOf(owner.address);
    await withdrawFunds(25, ownerClients);
    expect(await token.balanceOf(owner.address)).to.equal(ownerBefore + toRaw(25));
    expect(await token.balanceOf(await purse.getAddress())).to.equal(toRaw(75));

    // Create 3 over-limit requests: approve #0, reject #1, leave #2 pending
    for (const ref of ["req-0", "req-1", "req-2"]) {
      try {
        await guardAndPreparePayment(
          { merchant: merchant.address, amountRaw: toRaw(25), ref },
          agentPurse
        );
      } catch {
        // expected throw when blocked
      }
    }

    await approveRequest(0, ownerClients);
    await rejectRequest(1, ownerClients);

    const allReqs = await listRequests({}, ownerClients);
    expect(allReqs.map((r) => [r.id, r.status, r.amount])).to.deep.equal([
      [0, "APPROVED", "25.0"],
      [1, "REJECTED", "25.0"],
      [2, "PENDING", "25.0"],
    ]);

    const pendingOnly = await listRequests({ pendingOnly: true }, ownerClients);
    expect(pendingOnly.map((r) => r.id)).to.deep.equal([2]);
  });

  it("agent-spend-guard (hsp mode): draws exact JIT funds, updates spentToday, and blocks over-limit", async function () {
    const { token, purse, agent, merchant, ownerClients, agentPurse } =
      await loadFixture(deployFixture);

    await fundPurse(200, ownerClients);

    // 1. Within limits in HSP mode -> draws exact amount JIT to agent EOA and records spentToday
    const allowedCheck = await checkCanSpend(merchant.address, toRaw(5), agentPurse);
    expect(allowedCheck).to.deep.equal({ allowed: true, reason: "" });

    const guardRes = await guardAndPreparePayment(
      { merchant: merchant.address, amountRaw: toRaw(5), ref: "order-hsp-1", mode: "hsp" },
      agentPurse
    );
    expect(guardRes.allowed).to.equal(true);
    expect(guardRes.mode).to.equal("hsp");
    expect(guardRes.txHash).to.be.a("string").and.to.have.lengthOf(66);
    expect(await token.balanceOf(agent.address)).to.equal(toRaw(5));
    expect(await purse.effectiveSpentToday()).to.equal(toRaw(5));
    expect(await purse.nextRequestId()).to.equal(0);

    // 2. Over per-tx limit -> blocked, creates on-chain request #0, throws
    let caughtError: Error | undefined;
    try {
      await guardAndPreparePayment(
        { merchant: merchant.address, amountRaw: toRaw(25), ref: "order-big" },
        agentPurse
      );
    } catch (err) {
      caughtError = err as Error;
    }

    expect(caughtError).to.be.an("error");
    expect(caughtError!.message).to.equal("Spend blocked by on-chain limit: over per-tx limit");
    expect(await purse.nextRequestId()).to.equal(1);

    const req = await purse.requests(0);
    expect(req.merchant).to.equal(merchant.address);
    expect(req.amount).to.equal(toRaw(25));
    expect(req.ref).to.equal(ethers.keccak256(ethers.toUtf8Bytes("order-big")));

    // 3. Owner approves request #0 via owner-actions
    await approveRequest(0, ownerClients);
    expect(await token.balanceOf(merchant.address)).to.equal(toRaw(25));

    // 4. Another blocked request -> owner rejects request #1
    try {
      await guardAndPreparePayment(
        { merchant: merchant.address, amountRaw: toRaw(30), ref: "order-reject" },
        agentPurse
      );
    } catch {
      // expected throw
    }
    await rejectRequest(1, ownerClients);
    const req1 = await purse.requests(1);
    expect(req1.rejected).to.equal(true);
    expect(await token.balanceOf(merchant.address)).to.equal(toRaw(25));
  });

  it("agent-spend-guard (direct mode): settles straight to merchant with zero agent custody", async function () {
    const { token, purse, agent, merchant, ownerClients, agentPurse } =
      await loadFixture(deployFixture);

    await fundPurse(200, ownerClients);

    const res = await guardAndPreparePayment(
      { merchant: merchant.address, amountRaw: toRaw(8), ref: "order-direct-1", mode: "direct" },
      agentPurse
    );

    expect(res.allowed).to.equal(true);
    expect(res.mode).to.equal("direct");
    expect(await token.balanceOf(merchant.address)).to.equal(toRaw(8));
    expect(await token.balanceOf(agent.address)).to.equal(0);
    expect(await purse.effectiveSpentToday()).to.equal(toRaw(8));
  });

  it("signHspPaymentAuthorization produces a valid EIP-712 signature", async function () {
    const testKey = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
    const account = privateKeyToAccount(testKey);

    const signature = await signHspPaymentAuthorization(
      {
        domain: { name: "HSP", version: "1", chainId: 177 },
        types: {
          Payment: [
            { name: "merchant", type: "address" },
            { name: "amount", type: "uint256" },
          ],
        },
        primaryType: "Payment",
        message: {
          merchant: "0x000000000000000000000000000000000000dEaD",
          amount: toRaw(5),
        },
      },
      account
    );

    expect(signature).to.match(/^0x[0-9a-fA-F]{130}$/);
  });

  it("hsp-payment-flow: executes full HSP, direct, and blocked approval paths", async function () {
    const { token, purse, agent, merchant, ownerClients, agentPurse } =
      await loadFixture(deployFixture);

    await fundPurse(200, ownerClients);

    const agentAccount = privateKeyToAccount(
      "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"
    );
    const tokenAddress = await token.getAddress();
    const hspClient = createLocalHspSimulator({
      token: token.connect(agent) as unknown as import("ethers").Contract,
      tokenAddress,
      agentSignerAddress: agentAccount.address,
    });

    // 1. Full HSP flow: drawForSettlement -> createOrder -> preparePayment -> sign -> submitPayment
    const hspRes = await executeAgentPayment({
      merchant: merchant.address,
      amountRaw: toRaw(6),
      ref: "order-hsp-flow",
      mode: "hsp",
      hspClient,
      purseOverride: agentPurse,
      accountOverride: agentAccount,
    });
    expect(hspRes.status).to.equal("SETTLED_HSP");
    if (hspRes.status === "SETTLED_HSP") {
      expect(hspRes.orderId).to.contain("order-hsp-flow");
      expect(hspRes.settlementTxHash).to.match(/^0x[0-9a-fA-F]{64}$/);
    }
    expect(await token.balanceOf(merchant.address)).to.equal(toRaw(6));
    expect(await token.balanceOf(agent.address)).to.equal(0);
    expect(await purse.effectiveSpentToday()).to.equal(toRaw(6));

    // 2. Direct mode flow
    const directRes = await executeAgentPayment({
      merchant: merchant.address,
      amountRaw: toRaw(4),
      ref: "order-direct-flow",
      mode: "direct",
      purseOverride: agentPurse,
    });
    expect(directRes.status).to.equal("SETTLED_DIRECT");
    expect(await token.balanceOf(merchant.address)).to.equal(toRaw(10));
    expect(await purse.effectiveSpentToday()).to.equal(toRaw(10));

    // 3. Over-limit flow returns PENDING_APPROVAL and creates request #0
    const blockedRes = await executeAgentPayment({
      merchant: merchant.address,
      amountRaw: toRaw(30),
      ref: "order-over-limit",
      mode: "hsp",
      hspClient,
      purseOverride: agentPurse,
      accountOverride: agentAccount,
    });
    expect(blockedRes.status).to.equal("PENDING_APPROVAL");
    expect(await purse.nextRequestId()).to.equal(1);
  });
});
