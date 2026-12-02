import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";

const ONE_DAY = 86400;
const usdc = (n: string | number) => ethers.parseUnits(n.toString(), 6);

describe("AgentPurse", function () {
  async function deployPurseFixture() {
    const [owner, agent, merchant, outsider] = await ethers.getSigners();

    const MockERC20 = await ethers.getContractFactory("MockERC20");
    const token = await MockERC20.deploy("USD Coin (Bridged)", "USDC.e", 6);

    const perTxLimit = usdc(10);   // 10 USDC.e
    const dailyLimit = usdc(50);   // 50 USDC.e

    const AgentPurse = await ethers.getContractFactory("AgentPurse");
    const purse = await AgentPurse.deploy(
      await token.getAddress(),
      agent.address,
      perTxLimit,
      dailyLimit
    );

    // Mint 1,000 USDC.e to owner and pre-approve purse
    await token.mint(owner.address, usdc(1000));
    await token.connect(owner).approve(await purse.getAddress(), usdc(1000));

    return { token, purse, owner, agent, merchant, outsider, perTxLimit, dailyLimit };
  }

  async function fundedPurseFixture() {
    const base = await loadFixture(deployPurseFixture);
    await base.purse.connect(base.owner).fund(usdc(200));
    return base;
  }

  describe("Deployment", function () {
    it("initializes token, owner, agent, limits, and lastDay", async function () {
      const { token, purse, owner, agent, perTxLimit, dailyLimit } =
        await loadFixture(deployPurseFixture);

      expect(await purse.token()).to.equal(await token.getAddress());
      expect(await purse.owner()).to.equal(owner.address);
      expect(await purse.agent()).to.equal(agent.address);
      expect(await purse.perTxLimit()).to.equal(perTxLimit);
      expect(await purse.dailyLimit()).to.equal(dailyLimit);
      expect(await purse.spentToday()).to.equal(0);
      expect(await purse.nextRequestId()).to.equal(0);

      const latestTime = await time.latest();
      expect(await purse.lastDay()).to.equal(BigInt(Math.floor(latestTime / ONE_DAY)));
    });

    it("reverts if token or agent is zero address", async function () {
      const [, agent] = await ethers.getSigners();
      const MockERC20 = await ethers.getContractFactory("MockERC20");
      const token = await MockERC20.deploy("USDC.e", "USDC.e", 6);
      const AgentPurse = await ethers.getContractFactory("AgentPurse");

      await expect(
        AgentPurse.deploy(ethers.ZeroAddress, agent.address, usdc(10), usdc(50))
      ).to.be.revertedWith("zero address");

      await expect(
        AgentPurse.deploy(await token.getAddress(), ethers.ZeroAddress, usdc(10), usdc(50))
      ).to.be.revertedWith("zero address");
    });
  });

  describe("Owner management (fund, setLimits, withdraw)", function () {
    it("allows owner to fund the purse and emits Funded", async function () {
      const { token, purse, owner } = await loadFixture(deployPurseFixture);
      const amount = usdc(100);

      await expect(purse.connect(owner).fund(amount))
        .to.emit(purse, "Funded")
        .withArgs(owner.address, amount);

      expect(await token.balanceOf(await purse.getAddress())).to.equal(amount);
    });

    it("reverts fund for non-owner or when transferFrom returns false", async function () {
      const { token, purse, owner, outsider } = await loadFixture(deployPurseFixture);

      await expect(purse.connect(outsider).fund(usdc(10))).to.be.revertedWith("not owner");

      await token.setFailTransfers(true);
      await expect(purse.connect(owner).fund(usdc(10))).to.be.revertedWith("transfer failed");
    });

    it("allows owner to update limits and blocks non-owner", async function () {
      const { purse, owner, agent } = await loadFixture(deployPurseFixture);

      await expect(purse.connect(owner).setLimits(usdc(25), usdc(100)))
        .to.emit(purse, "LimitsUpdated")
        .withArgs(usdc(25), usdc(100));

      expect(await purse.perTxLimit()).to.equal(usdc(25));
      expect(await purse.dailyLimit()).to.equal(usdc(100));

      await expect(purse.connect(agent).setLimits(usdc(999), usdc(999))).to.be.revertedWith(
        "not owner"
      );
    });

    it("allows owner to withdraw funds and blocks non-owner", async function () {
      const { token, purse, owner, agent } = await loadFixture(fundedPurseFixture);
      const ownerBefore = await token.balanceOf(owner.address);

      await purse.connect(owner).withdraw(usdc(50));
      expect(await token.balanceOf(owner.address)).to.equal(ownerBefore + usdc(50));
      expect(await token.balanceOf(await purse.getAddress())).to.equal(usdc(150));

      await expect(purse.connect(agent).withdraw(usdc(10))).to.be.revertedWith("not owner");

      await token.setFailTransfers(true);
      await expect(purse.connect(owner).withdraw(usdc(10))).to.be.revertedWith("transfer failed");
    });
  });

  describe("Spending checks and execution (canSpend & spend)", function () {
    it("allows spending within limits and emits Spent", async function () {
      const { token, purse, agent, merchant } = await loadFixture(fundedPurseFixture);
      const ref = ethers.keccak256(ethers.toUtf8Bytes("order-001"));

      const [ok, reason] = await purse.canSpend(merchant.address, usdc(10));
      expect(ok).to.equal(true);
      expect(reason).to.equal("");

      await expect(purse.connect(agent).spend(merchant.address, usdc(10), ref))
        .to.emit(purse, "Spent")
        .withArgs(merchant.address, usdc(10), ref);

      expect(await token.balanceOf(merchant.address)).to.equal(usdc(10));
      expect(await purse.spentToday()).to.equal(usdc(10));
    });

    it("blocks non-agent callers and zero merchant", async function () {
      const { purse, owner, agent, merchant, outsider } = await loadFixture(fundedPurseFixture);
      const ref = ethers.ZeroHash;

      await expect(
        purse.connect(owner).spend(merchant.address, usdc(5), ref)
      ).to.be.revertedWith("not agent");

      await expect(
        purse.connect(outsider).spend(merchant.address, usdc(5), ref)
      ).to.be.revertedWith("not agent");

      await expect(
        purse.connect(agent).spend(ethers.ZeroAddress, usdc(5), ref)
      ).to.be.revertedWith("zero merchant");
    });

    it("enforces per-tx limit", async function () {
      const { purse, agent, merchant } = await loadFixture(fundedPurseFixture);
      const ref = ethers.keccak256(ethers.toUtf8Bytes("over-per-tx"));

      const [ok, reason] = await purse.canSpend(merchant.address, usdc(11));
      expect(ok).to.equal(false);
      expect(reason).to.equal("over per-tx limit");

      await expect(
        purse.connect(agent).spend(merchant.address, usdc(11), ref)
      ).to.be.revertedWith("over per-tx limit");
    });

    it("enforces daily limit across multiple transactions and resets on the next day", async function () {
      const { purse, agent, merchant } = await loadFixture(fundedPurseFixture);
      const ref = ethers.keccak256(ethers.toUtf8Bytes("daily-cap"));

      // 5 spends of 10 USDC.e = 50 USDC.e (full daily limit)
      for (let i = 0; i < 5; i++) {
        await purse.connect(agent).spend(merchant.address, usdc(10), ref);
      }
      expect(await purse.spentToday()).to.equal(usdc(50));

      // 6th spend on same day fails
      const [okSameDay, reasonSameDay] = await purse.canSpend(merchant.address, usdc(1));
      expect(okSameDay).to.equal(false);
      expect(reasonSameDay).to.equal("over daily limit");

      await expect(
        purse.connect(agent).spend(merchant.address, usdc(1), ref)
      ).to.be.revertedWith("over daily limit");

      // Advance time by 1 day -> canSpend should immediately report true
      await time.increase(ONE_DAY);

      const [okNextDay, reasonNextDay] = await purse.canSpend(merchant.address, usdc(10));
      expect(okNextDay).to.equal(true);
      expect(reasonNextDay).to.equal("");

      // Spending on the new day resets spentToday to the new amount
      await purse.connect(agent).spend(merchant.address, usdc(7), ref);
      expect(await purse.spentToday()).to.equal(usdc(7));
    });

    it("reports and reverts with insufficient balance when purse balance is low", async function () {
      const { purse, owner, agent, merchant } = await loadFixture(deployPurseFixture);
      await purse.connect(owner).fund(usdc(4));

      const [ok, reason] = await purse.canSpend(merchant.address, usdc(5));
      expect(ok).to.equal(false);
      expect(reason).to.equal("insufficient balance");

      await expect(
        purse.connect(agent).spend(merchant.address, usdc(5), ethers.ZeroHash)
      ).to.be.revertedWith("insufficient balance");
    });

    it("reverts spend if ERC20 transfer returns false", async function () {
      const { token, purse, agent, merchant } = await loadFixture(fundedPurseFixture);
      await token.setFailTransfers(true);

      await expect(
        purse.connect(agent).spend(merchant.address, usdc(5), ethers.ZeroHash)
      ).to.be.revertedWith("transfer failed");
    });

    it("effectiveSpentToday resets to 0 on a new day without requiring a new spend", async function () {
      const { purse, agent, merchant } = await loadFixture(fundedPurseFixture);
      await purse.connect(agent).spend(merchant.address, usdc(10), ethers.ZeroHash);
      expect(await purse.effectiveSpentToday()).to.equal(usdc(10));

      await time.increase(ONE_DAY);
      expect(await purse.spentToday()).to.equal(usdc(10));
      expect(await purse.effectiveSpentToday()).to.equal(0);
    });
  });

  describe("JIT HSP Settlement (drawForSettlement)", function () {
    it("allows agent to draw exact limit-checked funds for HSP and emits SettlementDrawn", async function () {
      const { token, purse, agent, outsider } = await loadFixture(fundedPurseFixture);
      const ref = ethers.keccak256(ethers.toUtf8Bytes("hsp-order-1"));

      await expect(purse.connect(outsider).drawForSettlement(usdc(5), ref)).to.be.revertedWith(
        "not agent"
      );

      await expect(purse.connect(agent).drawForSettlement(usdc(8), ref))
        .to.emit(purse, "SettlementDrawn")
        .withArgs(agent.address, usdc(8), ref);

      expect(await token.balanceOf(agent.address)).to.equal(usdc(8));
      expect(await token.balanceOf(await purse.getAddress())).to.equal(usdc(192));
      expect(await purse.effectiveSpentToday()).to.equal(usdc(8));
    });

    it("shares daily and per-tx caps across drawForSettlement and spend", async function () {
      const { purse, agent, merchant } = await loadFixture(fundedPurseFixture);
      const ref = ethers.keccak256(ethers.toUtf8Bytes("mixed-cap"));

      await expect(purse.connect(agent).drawForSettlement(usdc(11), ref)).to.be.revertedWith(
        "over per-tx limit"
      );

      // Draw 40 across 4 calls, then spend 10 -> total 50 daily limit
      for (let i = 0; i < 4; i++) {
        await purse.connect(agent).drawForSettlement(usdc(10), ref);
      }
      await purse.connect(agent).spend(merchant.address, usdc(10), ref);
      expect(await purse.effectiveSpentToday()).to.equal(usdc(50));

      await expect(purse.connect(agent).drawForSettlement(usdc(1), ref)).to.be.revertedWith(
        "over daily limit"
      );
    });
  });

  describe("Approval workflow (requestSpend, approveRequest, rejectRequest)", function () {
    it("allows agent to create a request and increments nextRequestId", async function () {
      const { purse, agent, merchant, owner } = await loadFixture(fundedPurseFixture);
      const ref = ethers.keccak256(ethers.toUtf8Bytes("invoice-42"));

      await expect(
        purse.connect(owner).requestSpend(merchant.address, usdc(75), ref)
      ).to.be.revertedWith("not agent");

      await expect(
        purse.connect(agent).requestSpend(ethers.ZeroAddress, usdc(75), ref)
      ).to.be.revertedWith("zero merchant");

      const tx = await purse.connect(agent).requestSpend(merchant.address, usdc(75), ref);
      const receipt = await tx.wait();
      const block = await ethers.provider.getBlock(receipt!.blockNumber);

      await expect(tx)
        .to.emit(purse, "RequestCreated")
        .withArgs(0, merchant.address, usdc(75), ref);

      expect(await purse.nextRequestId()).to.equal(1);

      const req = await purse.requests(0);
      expect(req.merchant).to.equal(merchant.address);
      expect(req.amount).to.equal(usdc(75));
      expect(req.ref).to.equal(ref);
      expect(req.executed).to.equal(false);
      expect(req.rejected).to.equal(false);
      expect(req.createdAt).to.equal(block!.timestamp);
    });

    it("allows owner to approve an over-limit request and transfers tokens", async function () {
      const { token, purse, owner, agent, merchant } = await loadFixture(fundedPurseFixture);
      const ref = ethers.keccak256(ethers.toUtf8Bytes("big-purchase"));

      await purse.connect(agent).requestSpend(merchant.address, usdc(75), ref);

      await expect(purse.connect(agent).approveRequest(0)).to.be.revertedWith("not owner");

      await expect(purse.connect(owner).approveRequest(0))
        .to.emit(purse, "RequestApproved")
        .withArgs(0)
        .and.to.emit(purse, "Spent")
        .withArgs(merchant.address, usdc(75), ref);

      expect(await token.balanceOf(merchant.address)).to.equal(usdc(75));
      expect(await token.balanceOf(await purse.getAddress())).to.equal(usdc(125));
      // Owner-approved overrides do not consume the agent's daily allowance
      expect(await purse.spentToday()).to.equal(0);

      const req = await purse.requests(0);
      expect(req.executed).to.equal(true);
      expect(req.rejected).to.equal(false);

      // Cannot approve or reject again
      await expect(purse.connect(owner).approveRequest(0)).to.be.revertedWith("already handled");
      await expect(purse.connect(owner).rejectRequest(0)).to.be.revertedWith("already handled");
    });

    it("reverts approveRequest when balance is insufficient or transfer fails", async function () {
      const { token, purse, owner, agent, merchant } = await loadFixture(fundedPurseFixture);
      const ref = ethers.keccak256(ethers.toUtf8Bytes("too-big"));

      await purse.connect(agent).requestSpend(merchant.address, usdc(500), ref);
      await expect(purse.connect(owner).approveRequest(0)).to.be.revertedWith(
        "insufficient balance"
      );

      await purse.connect(agent).requestSpend(merchant.address, usdc(50), ref);
      await token.setFailTransfers(true);
      await expect(purse.connect(owner).approveRequest(1)).to.be.revertedWith("transfer failed");
    });

    it("allows owner to reject a request and prevents re-handling", async function () {
      const { token, purse, owner, agent, merchant } = await loadFixture(fundedPurseFixture);
      const ref = ethers.keccak256(ethers.toUtf8Bytes("suspicious"));

      await purse.connect(agent).requestSpend(merchant.address, usdc(75), ref);

      await expect(purse.connect(agent).rejectRequest(0)).to.be.revertedWith("not owner");

      await expect(purse.connect(owner).rejectRequest(0))
        .to.emit(purse, "RequestRejected")
        .withArgs(0);

      expect(await token.balanceOf(merchant.address)).to.equal(0);

      const req = await purse.requests(0);
      expect(req.executed).to.equal(false);
      expect(req.rejected).to.equal(true);

      await expect(purse.connect(owner).approveRequest(0)).to.be.revertedWith("already handled");
      await expect(purse.connect(owner).rejectRequest(0)).to.be.revertedWith("already handled");
    });
  });
});
