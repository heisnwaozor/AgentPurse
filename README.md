# AgentPurse

**On-Chain Spending Guard for AI Agents on HSK Chain**  
*HSK Chain Horizon Hackathon – Seoul Edition | Track 2: Agent Payments & A2A Settlement*

AgentPurse is a minimal, non-bypassable smart contract vault and TypeScript SDK that enforces hard **per-transaction** and **daily** ERC-20 (`USDC.e` / `USDT`) spending limits on-chain for AI agents.

Even if an agent prompt or hot key is compromised, the agent cannot override the owner's configured limits or drain the treasury. Over-limit attempts are blocked on-chain and optionally turned into owner-approval requests.

---

## Architecture

```text
Owner Wallet (separate key from Agent)
  │  fund() / setLimits() / approveRequest() / rejectRequest() / withdraw()
  ▼
AgentPurse.sol  (HSK Mainnet, Chain ID 177)
  │
  ├──► "direct" mode: spend(merchant, amount, ref)
  │       └─ transfers ERC-20 directly from AgentPurse → Merchant (0 agent EOA custody)
  │
  ├──► "hsp" mode: drawForSettlement(amount, ref)
  │       └─ releases exact limit-checked JIT funds → Buyer Agent EOA
  │          for HSP createOrder → preparePayment → EIP-712 sign → submitPayment
  │
  └──► over limit / low balance: requestSpend(merchant, amount, ref)
          └─ creates on-chain Request awaiting owner approveRequest() / rejectRequest()
```

### Why Separate Owner & Agent Keys Matter
`AgentPurse` assigns `owner = msg.sender` on deployment and restricts agent actions to `agent`. Always deploy with **two distinct addresses** (`PRIVATE_KEY` / `OWNER_PRIVATE_KEY` ≠ `AGENT_ADDRESS` / `AGENT_PRIVATE_KEY`); otherwise, the agent could call `setLimits()` or `withdraw()` itself.

---

## HSK Mainnet Configuration

- **Network:** HSK Mainnet (`hskMainnet`)
- **RPC:** `https://mainnet.hsk.xyz`
- **Chain ID:** `177`
- **Explorer:** `https://hsk.blockscout.com`
- **Native Gas Token:** `HSK`
- **Supported 6-Decimal Tokens:**
  - `USDC.e`: `0x054ed45810DbBAb8B27668922D110669c9D88D0a`
  - `USDT`: `0xf1b50ed67a9e2cc94ad3c477779e2d4cbfff9029`

---

## Project Structure

```text
contracts/
  AgentPurse.sol              # Core spending guard contract
  mocks/MockERC20.sol         # 6-decimal ERC-20 mock for local testing
scripts/
  deploy.ts                   # Hardhat deployment script for HSK Mainnet / local
  agent-spend-guard.ts        # Agent-side pre-payment guard & EIP-712 signer
  hsp-payment-flow.ts         # End-to-end Buyer Agent HSP/direct payment orchestrator
  owner-actions.ts            # Owner CLI & programmatic helpers
  demo-local.ts               # Runnable end-to-end local simulation
dashboard/                    # MotionSites-inspired React/Tailwind UI (Rare UI + ethers)
test/
  AgentPurse.test.ts          # Smart contract unit tests
  scripts.test.ts             # TypeScript scripts & HSP flow integration tests
hardhat.config.ts             # Solidity 0.8.20, hskMainnet & Blockscout verify config
.env.example                  # Environment variable template
```

---

## Quickstart (Local Verification & Demo)

1. **Install dependencies:**
   ```powershell
   npm install
   ```

2. **Compile, typecheck, and run all 24 tests:**
   ```powershell
   npm run compile
   npm run typecheck
   npm test
   ```

3. **Run the local end-to-end demo (no HSK gas required):**
   ```powershell
   npm run demo:local
   ```
   This deploys `MockERC20` + `AgentPurse` locally, funds the purse with `200 USDC.e`, executes an allowed `"hsp"` payment (`5 USDC.e`), an allowed `"direct"` payment (`8 USDC.e`), and an over-limit request (`25 USDC.e`), then lists pending requests and approves `#0` as the owner.

4. **Launch the web dashboard (works immediately in Sandbox Mode, or switch to Live Chain):**
   ```powershell
   npm --prefix dashboard install
   npm run dashboard:dev
   ```

---

## HSK Mainnet Deployment & Usage

1. **Configure `.env`:**
   ```powershell
   Copy-Item .env.example .env
   ```
   Fill in:
   - `PRIVATE_KEY` (deployer/owner key, funded with HSK for gas)
   - `AGENT_ADDRESS` (a **separate** wallet address for the AI agent)
   - `TOKEN_ADDRESS` (defaults to `USDC.e`: `0x054ed45810DbBAb8B27668922D110669c9D88D0a`)
   - `PER_TX_LIMIT` (default `10`) and `DAILY_LIMIT` (default `50`)

2. **Deploy & verify:**
   ```powershell
   npm run deploy:hsk
   ```
   Copy the printed contract address into `AGENT_PURSE_ADDRESS` in `.env`, set `OWNER_PRIVATE_KEY` and `AGENT_PRIVATE_KEY`, and verify on Blockscout using the `npx hardhat verify --network hskMainnet ...` command printed by `deploy.ts`.

3. **Owner CLI (`scripts/owner-actions.ts`):**
   ```powershell
   npm run owner -- status
   npm run owner -- fund 100
   npm run owner -- limits 10 50
   npm run owner -- requests --pending
   npm run owner -- approve 0
   npm run owner -- reject 1
   npm run owner -- withdraw 25
   ```

4. **Agent Integration (`scripts/agent-spend-guard.ts` / `scripts/hsp-payment-flow.ts`):**
   - Call `guardAndPreparePayment({ merchant, amountRaw, ref, mode })` or `executeAgentPayment(...)` before any HSP payment signing step.
   - Ensure the agent wallet (`AGENT_ADDRESS`) holds a small amount of `HSK` for gas when calling `drawForSettlement()`, `spend()`, or `requestSpend()`.
