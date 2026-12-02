import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ethers } from "ethers";
import { AnimatePresence, motion } from "motion/react";
import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpRight,
  Bell,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Menu,
  Moon,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Wallet,
  XCircle,
} from "lucide-react";

import AgentSpyLogo from "@/components/AgentSpyLogo";
import FluidOrb from "@/components/ui/fluid-orb";
import AnimatedCounter from "@/components/ui/animated-counter";
import NotificationBell from "@/components/ui/notification-bell";
import AiStatus from "@/components/ui/ai-status";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AGENT_PURSE_ABI,
  ERC20_ABI,
  HSK_MAINNET,
  LOCAL_HARDHAT,
  createInitialSandboxSnapshot,
  fetchOnChainSnapshot,
  shortAddress,
  switchOrAddHskMainnet,
  type PurseRequest,
  type PurseSnapshot,
} from "@/lib/purse";

type AppMode = "sandbox" | "live";
type ActionTab = "owner" | "guard";
type QueueFilter = "pending" | "all";
type ThemeMode = "light" | "dark";

interface ToastItem {
  id: number;
  tone: "success" | "warning" | "error";
  title: string;
  detail?: string;
}

const GUARD_STATES = {
  healthy: { label: "Guard Active", active: true },
  review: { label: "Approval Needed", active: true },
  capped: { label: "Daily Cap Reached", active: false },
  syncing: { label: "Confirming On-Chain", active: true },
  error: { label: "Action Failed", active: false },
};

function formatTimeAgo(unixSec: number): string {
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - unixSec);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      return localStorage.getItem("agentpurse-theme") === "dark" ? "dark" : "light";
    } catch {
      return "light";
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      localStorage.setItem("agentpurse-theme", theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const [mode, setMode] = useState<AppMode>("sandbox");
  const [snapshot, setSnapshot] = useState<PurseSnapshot>(() =>
    createInitialSandboxSnapshot()
  );
  const [rpcUrl, setRpcUrl] = useState<string>(HSK_MAINNET.rpcUrl);
  const [purseInput, setPurseInput] = useState<string>("");
  const [walletAddress, setWalletAddress] = useState<string>("");
  const [chainId, setChainId] = useState<number | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [actionTab, setActionTab] = useState<ActionTab>("owner");
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("pending");
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Owner control inputs
  const [fundAmount, setFundAmount] = useState("100");
  const [withdrawAmount, setWithdrawAmount] = useState("25");
  const [perTxInput, setPerTxInput] = useState("10");
  const [dailyInput, setDailyInput] = useState("50");

  // Agent guard tester inputs
  const [simMerchant, setSimMerchant] = useState(
    "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"
  );
  const [simAmount, setSimAmount] = useState("6");
  const [simRef, setSimRef] = useState("api-inference-batch-004");
  const [simSettlement, setSimSettlement] = useState<"hsp" | "direct">("hsp");
  const [lastCheckResult, setLastCheckResult] = useState<{
    ok: boolean;
    reason: string;
  } | null>(null);

  const queueRef = useRef<HTMLDivElement>(null);

  const pushToast = useCallback(
    (tone: ToastItem["tone"], title: string, detail?: string) => {
      const id = Date.now() + Math.floor(Math.random() * 1000);
      setToasts((prev) => [{ id, tone, title, detail }, ...prev].slice(0, 4));
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  const pendingRequests = useMemo(
    () => snapshot.requests.filter((r) => r.status === "PENDING"),
    [snapshot.requests]
  );

  const visibleRequests = useMemo(
    () => (queueFilter === "pending" ? pendingRequests : snapshot.requests),
    [queueFilter, pendingRequests, snapshot.requests]
  );

  const dailyPct = useMemo(() => {
    if (snapshot.dailyLimit <= 0) return 0;
    return Math.min(100, (snapshot.spentToday / snapshot.dailyLimit) * 100);
  }, [snapshot.spentToday, snapshot.dailyLimit]);

  const sameOwnerAndAgent =
    snapshot.ownerAddress.toLowerCase() === snapshot.agentAddress.toLowerCase();

  const guardStatus = useMemo(() => {
    if (busyAction) {
      return {
        aiState: "syncing",
        orbColor: "#FB923C",
        detail: busyAction,
        badge: "Syncing",
        badgeClass:
          "border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-300",
      };
    }
    if (snapshot.remainingDaily <= 0 || snapshot.balance <= 0) {
      return {
        aiState: "capped",
        orbColor: "#DC2626",
        detail:
          snapshot.balance <= 0
            ? "Purse balance empty"
            : "0.00 daily allowance left",
        badge: "Blocked",
        badgeClass:
          "border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-500/15 dark:text-red-300",
      };
    }
    if (pendingRequests.length > 0) {
      return {
        aiState: "review",
        orbColor: "#EA580C",
        detail: `${pendingRequests.length} request${pendingRequests.length > 1 ? "s" : ""} awaiting owner`,
        badge: "Review",
        badgeClass:
          "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300",
      };
    }
    return {
      aiState: "healthy",
      orbColor: "#F75001",
      detail: `${snapshot.remainingDaily.toFixed(2)} ${snapshot.tokenSymbol} daily left`,
      badge: "Enforcing",
      badgeClass:
        "border-orange-200 bg-orange-50 text-orange-700 dark:border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-300",
    };
  }, [busyAction, snapshot, pendingRequests.length]);

  const syncInputsFromSnapshot = useCallback((next: PurseSnapshot) => {
    setPerTxInput(String(next.perTxLimit));
    setDailyInput(String(next.dailyLimit));
  }, []);

  const refreshOnChain = useCallback(
    async (addr = purseInput, rpc = rpcUrl) => {
      if (!addr) return;
      setBusyAction("Loading on-chain purse");
      try {
        const next = await fetchOnChainSnapshot(addr.trim(), rpc);
        setSnapshot(next);
        syncInputsFromSnapshot(next);
        pushToast("success", "Synced on-chain state", shortAddress(addr.trim()));
      } catch (err: unknown) {
        pushToast(
          "error",
          "Failed to load AgentPurse",
          err instanceof Error ? err.message : String(err)
        );
      } finally {
        setBusyAction(null);
      }
    },
    [purseInput, rpcUrl, pushToast, syncInputsFromSnapshot]
  );

  useEffect(() => {
    const eth = window.ethereum;
    if (!eth?.on) return;

    const handleAccounts = (accounts: unknown) => {
      const list = Array.isArray(accounts) ? (accounts as string[]) : [];
      setWalletAddress(list[0] ?? "");
    };
    const handleChain = (hex: unknown) => {
      if (typeof hex === "string") setChainId(parseInt(hex, 16));
    };

    eth.on("accountsChanged", handleAccounts);
    eth.on("chainChanged", handleChain);
    return () => {
      eth.removeListener?.("accountsChanged", handleAccounts);
      eth.removeListener?.("chainChanged", handleChain);
    };
  }, []);

  const connectWallet = async () => {
    if (!window.ethereum) {
      pushToast(
        "warning",
        "No browser wallet detected",
        "Install MetaMask or Rabby to sign live HSK Mainnet transactions."
      );
      return;
    }
    try {
      const accounts = (await window.ethereum.request({
        method: "eth_requestAccounts",
      })) as string[];
      const hexChain = (await window.ethereum.request({
        method: "eth_chainId",
      })) as string;
      const connected = accounts[0] ?? "";
      const parsedChain = parseInt(hexChain, 16);
      setWalletAddress(connected);
      setChainId(parsedChain);
      pushToast("success", "Wallet connected", shortAddress(connected));

      if (parsedChain !== HSK_MAINNET.chainId && rpcUrl === HSK_MAINNET.rpcUrl) {
        await switchOrAddHskMainnet(window.ethereum);
        setChainId(HSK_MAINNET.chainId);
      }
    } catch (err: unknown) {
      pushToast(
        "error",
        "Wallet connection rejected",
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const getWriteContracts = async () => {
    if (!window.ethereum) throw new Error("Connect a browser wallet first");
    if (!ethers.isAddress(snapshot.purseAddress)) {
      throw new Error("Load a deployed AgentPurse address first");
    }
    const provider = new ethers.BrowserProvider(window.ethereum);
    const signer = await provider.getSigner();
    const purse = new ethers.Contract(snapshot.purseAddress, AGENT_PURSE_ABI, signer);
    const token = new ethers.Contract(snapshot.tokenAddress, ERC20_ABI, signer);
    return { signer, purse, token };
  };

  const handleCopy = (key: string, value: string) => {
    navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1500);
  };

  const handleModeSwitch = (target: AppMode) => {
    setMode(target);
    setLastCheckResult(null);
    if (target === "sandbox") {
      const next = createInitialSandboxSnapshot();
      setSnapshot(next);
      syncInputsFromSnapshot(next);
      pushToast("success", "Switched to Sandbox Simulation", "Safe local preview");
    } else if (purseInput && ethers.isAddress(purseInput)) {
      void refreshOnChain(purseInput, rpcUrl);
    }
  };

  /* Owner Actions (Sandbox and Live) */

  const handleFund = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(fundAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      pushToast("warning", "Enter a positive fund amount");
      return;
    }

    if (mode === "sandbox") {
      setSnapshot((prev) => ({ ...prev, balance: prev.balance + amt }));
      pushToast("success", `Funded ${amt} ${snapshot.tokenSymbol}`, "Sandbox balance updated");
      return;
    }

    setBusyAction(`Funding ${amt} ${snapshot.tokenSymbol}`);
    try {
      const { signer, purse, token } = await getWriteContracts();
      const raw = ethers.parseUnits(fundAmount, snapshot.tokenDecimals);
      const signerAddr = await signer.getAddress();
      const allowance = (await token.allowance(signerAddr, snapshot.purseAddress)) as bigint;
      if (allowance < raw) {
        const approveTx = await token.approve(snapshot.purseAddress, raw);
        await approveTx.wait();
      }
      const fundTx = await purse.fund(raw);
      await fundTx.wait();
      await refreshOnChain(snapshot.purseAddress, rpcUrl);
      pushToast("success", `Funded ${amt} ${snapshot.tokenSymbol}`, fundTx.hash);
    } catch (err: unknown) {
      pushToast("error", "Fund failed", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateLimits = async (e: React.FormEvent) => {
    e.preventDefault();
    const perTx = Number(perTxInput);
    const daily = Number(dailyInput);
    if (!Number.isFinite(perTx) || !Number.isFinite(daily) || perTx < 0 || daily < 0) {
      pushToast("warning", "Enter valid non-negative limits");
      return;
    }

    if (mode === "sandbox") {
      setSnapshot((prev) => ({
        ...prev,
        perTxLimit: perTx,
        dailyLimit: daily,
        remainingDaily: Math.max(0, daily - prev.spentToday),
      }));
      pushToast(
        "success",
        "Spending limits updated",
        `Per-tx: ${perTx} | Daily: ${daily} ${snapshot.tokenSymbol}`
      );
      return;
    }

    setBusyAction("Updating on-chain limits");
    try {
      const { purse } = await getWriteContracts();
      const tx = await purse.setLimits(
        ethers.parseUnits(perTxInput, snapshot.tokenDecimals),
        ethers.parseUnits(dailyInput, snapshot.tokenDecimals)
      );
      await tx.wait();
      await refreshOnChain(snapshot.purseAddress, rpcUrl);
      pushToast("success", "Limits updated on-chain", tx.hash);
    } catch (err: unknown) {
      pushToast("error", "setLimits failed", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(withdrawAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      pushToast("warning", "Enter a positive withdraw amount");
      return;
    }

    if (mode === "sandbox") {
      if (amt > snapshot.balance) {
        pushToast("error", "Insufficient purse balance");
        return;
      }
      setSnapshot((prev) => ({ ...prev, balance: prev.balance - amt }));
      pushToast("success", `Withdrew ${amt} ${snapshot.tokenSymbol}`, "Returned to owner");
      return;
    }

    setBusyAction(`Withdrawing ${amt} ${snapshot.tokenSymbol}`);
    try {
      const { purse } = await getWriteContracts();
      const tx = await purse.withdraw(ethers.parseUnits(withdrawAmount, snapshot.tokenDecimals));
      await tx.wait();
      await refreshOnChain(snapshot.purseAddress, rpcUrl);
      pushToast("success", `Withdrew ${amt} ${snapshot.tokenSymbol}`, tx.hash);
    } catch (err: unknown) {
      pushToast("error", "Withdraw failed", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleApproveRequest = async (req: PurseRequest) => {
    if (mode === "sandbox") {
      if (req.amount > snapshot.balance) {
        pushToast("error", "Insufficient purse balance for approval");
        return;
      }
      setSnapshot((prev) => ({
        ...prev,
        balance: prev.balance - req.amount,
        requests: prev.requests.map((r) =>
          r.id === req.id ? { ...r, status: "APPROVED" } : r
        ),
      }));
      pushToast("success", `Request #${req.id} approved`, `${req.amount} ${snapshot.tokenSymbol} sent`);
      return;
    }

    setBusyAction(`Approving request #${req.id}`);
    try {
      const { purse } = await getWriteContracts();
      const tx = await purse.approveRequest(req.id);
      await tx.wait();
      await refreshOnChain(snapshot.purseAddress, rpcUrl);
      pushToast("success", `Approved request #${req.id}`, tx.hash);
    } catch (err: unknown) {
      pushToast("error", "Approval failed", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRejectRequest = async (req: PurseRequest) => {
    if (mode === "sandbox") {
      setSnapshot((prev) => ({
        ...prev,
        requests: prev.requests.map((r) =>
          r.id === req.id ? { ...r, status: "REJECTED" } : r
        ),
      }));
      pushToast("warning", `Request #${req.id} rejected`, "No tokens transferred");
      return;
    }

    setBusyAction(`Rejecting request #${req.id}`);
    try {
      const { purse } = await getWriteContracts();
      const tx = await purse.rejectRequest(req.id);
      await tx.wait();
      await refreshOnChain(snapshot.purseAddress, rpcUrl);
      pushToast("warning", `Rejected request #${req.id}`, tx.hash);
    } catch (err: unknown) {
      pushToast("error", "Rejection failed", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  /* Agent Guard Simulation / Live Check */

  const handleGuardTest = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(simAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      pushToast("warning", "Enter a positive payment amount");
      return;
    }
    if (!ethers.isAddress(simMerchant)) {
      pushToast("warning", "Enter a valid merchant address");
      return;
    }

    if (mode === "sandbox") {
      let reason = "";
      if (amt > snapshot.perTxLimit) reason = "over per-tx limit";
      else if (snapshot.spentToday + amt > snapshot.dailyLimit) reason = "over daily limit";
      else if (amt > snapshot.balance) reason = "insufficient balance";

      if (reason) {
        setLastCheckResult({ ok: false, reason });
        const nextId =
          snapshot.requests.length > 0
            ? Math.max(...snapshot.requests.map((r) => r.id)) + 1
            : 0;
        const newReq: PurseRequest = {
          id: nextId,
          merchant: simMerchant,
          amount: amt,
          amountRaw: ethers.parseUnits(simAmount, snapshot.tokenDecimals),
          ref: ethers.keccak256(ethers.toUtf8Bytes(simRef || `order-${nextId}`)),
          label: simRef || `order-${nextId}`,
          status: "PENDING",
          createdAt: Math.floor(Date.now() / 1000),
        };
        setSnapshot((prev) => ({
          ...prev,
          requests: [newReq, ...prev.requests],
        }));
        pushToast(
          "warning",
          `Blocked by AgentPurse (${reason})`,
          `Created owner request #${nextId}`
        );
        return;
      }

      setLastCheckResult({ ok: true, reason: "" });
      setSnapshot((prev) => {
        const nextSpent = prev.spentToday + amt;
        return {
          ...prev,
          balance: prev.balance - amt,
          spentToday: nextSpent,
          remainingDaily: Math.max(0, prev.dailyLimit - nextSpent),
        };
      });
      pushToast(
        "success",
        simSettlement === "hsp"
          ? `JIT drew ${amt} ${snapshot.tokenSymbol} for HSP`
          : `Settled ${amt} ${snapshot.tokenSymbol} directly`,
        `Remaining daily: ${Math.max(0, snapshot.remainingDaily - amt).toFixed(2)}`
      );
      return;
    }

    setBusyAction("Checking on-chain canSpend()");
    try {
      const provider = new ethers.JsonRpcProvider(rpcUrl);
      const purse = new ethers.Contract(snapshot.purseAddress, AGENT_PURSE_ABI, provider);
      const raw = ethers.parseUnits(simAmount, snapshot.tokenDecimals);
      const [ok, reason] = (await purse.canSpend(simMerchant, raw)) as [boolean, string];
      setLastCheckResult({ ok, reason });
      if (ok) {
        pushToast("success", "canSpend() returned TRUE", "Within on-chain limits");
      } else {
        pushToast("warning", `canSpend() blocked: ${reason}`);
      }
    } catch (err: unknown) {
      pushToast("error", "canSpend check failed", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden bg-[#fffdfb] text-zinc-900 transition-colors duration-200 dark:bg-[#09090b] dark:text-zinc-100">
      {/* Atmospheric radial backdrop and subtle grid */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_80%_45%_at_50%_-12%,rgba(249,115,22,0.14),transparent_65%),radial-gradient(ellipse_45%_35%_at_90%_12%,rgba(251,146,60,0.10),transparent_60%)] dark:bg-[radial-gradient(ellipse_80%_45%_at_50%_-12%,rgba(249,115,22,0.16),transparent_65%),radial-gradient(ellipse_45%_35%_at_90%_12%,rgba(234,88,12,0.10),transparent_60%)]"
      />
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 bg-[linear-gradient(to_right,rgba(249,115,22,0.045)_1px,transparent_1px),linear-gradient(to_bottom,rgba(249,115,22,0.045)_1px,transparent_1px)] bg-[size:48px_48px] dark:bg-[linear-gradient(to_right,rgba(249,115,22,0.05)_1px,transparent_1px),linear-gradient(to_bottom,rgba(249,115,22,0.05)_1px,transparent_1px)]"
      />

      {/* Floating Toasts */}
      <div className="pointer-events-none fixed inset-x-3 bottom-3 z-50 flex flex-col gap-2 sm:inset-x-auto sm:right-5 sm:bottom-5 sm:w-96">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.96 }}
              className="pointer-events-auto flex items-start gap-3 rounded-xl border border-orange-200/80 bg-white/95 p-3.5 shadow-xl shadow-orange-950/10 backdrop-blur-xl dark:border-orange-500/25 dark:bg-zinc-900/95 dark:shadow-black/50"
            >
              {t.tone === "success" && (
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-orange-500" />
              )}
              {t.tone === "warning" && (
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
              )}
              {t.tone === "error" && (
                <XCircle className="mt-0.5 size-4 shrink-0 text-red-500" />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {t.title}
                </p>
                {t.detail && (
                  <p className="mt-0.5 truncate font-mono text-xs text-zinc-500 dark:text-zinc-400">
                    {t.detail}
                  </p>
                )}
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {/* Main Responsive Container */}
      <div className="relative mx-auto w-full max-w-7xl 2xl:max-w-[1440px] px-3.5 py-4 sm:px-6 sm:py-6 lg:px-8 lg:py-8">
        {/* Top Bar */}
        <header className="flex items-start justify-between gap-3 border-b border-orange-100 pb-4 dark:border-white/10 sm:items-center sm:pb-5">
          <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
            <AgentSpyLogo className="size-10 shrink-0 rounded-xl shadow-md shadow-orange-500/25" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-zinc-950 dark:text-white sm:text-xl">
                  AgentPurse
                </h1>
                <span className="rounded-full border border-orange-200 bg-orange-50 px-2 py-0.5 font-mono text-[11px] font-medium text-orange-700 dark:border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-300">
                  HSK • 177
                </span>
              </div>
              <p className="mt-0.5 text-xs leading-snug text-zinc-600 dark:text-zinc-400">
                Non-bypassable on-chain spending guard for AI agents
              </p>
            </div>
          </div>

          {/* Mobile & Tablet Dropdown Menu (< 1024px) */}
          <div className="flex shrink-0 items-center lg:hidden">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="Open navigation menu"
                  className="relative inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-orange-200/80 bg-white px-3 py-2 text-xs font-semibold text-zinc-900 shadow-sm transition hover:border-orange-400 hover:bg-orange-50 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:border-orange-500/40 dark:hover:bg-zinc-800"
                >
                  <Menu className="size-4 text-orange-500" />
                  <span className="hidden min-[380px]:inline">Menu</span>
                  {pendingRequests.length > 0 && (
                    <span className="grid size-5 place-items-center rounded-full bg-orange-500 font-mono text-[10px] font-bold text-white">
                      {pendingRequests.length}
                    </span>
                  )}
                  <ChevronDown className="size-3.5 text-zinc-400" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" sideOffset={8} className="w-60">
                <DropdownMenuLabel className="px-3 py-1.5 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase dark:text-zinc-500">
                  Mode
                </DropdownMenuLabel>
                <DropdownMenuGroup>
                  <DropdownMenuItem onSelect={() => handleModeSwitch("sandbox")}>
                    <Sparkles className="size-4 text-orange-500" />
                    <span className="flex-1">Sandbox</span>
                    {mode === "sandbox" && <Check className="size-4 text-orange-500" />}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => handleModeSwitch("live")}>
                    <Activity className="size-4 text-orange-500" />
                    <span className="flex-1">Live Chain</span>
                    {mode === "live" && <Check className="size-4 text-orange-500" />}
                  </DropdownMenuItem>
                </DropdownMenuGroup>

                <DropdownMenuSeparator />

                <DropdownMenuGroup>
                  <DropdownMenuItem
                    onSelect={() =>
                      setTheme((prev) => (prev === "light" ? "dark" : "light"))
                    }
                  >
                    {theme === "dark" ? (
                      <Sun className="size-4 text-orange-400" />
                    ) : (
                      <Moon className="size-4 text-orange-500" />
                    )}
                    <span>
                      {theme === "dark" ? "Light Mode" : "Dark Mode"}
                    </span>
                  </DropdownMenuItem>

                  <DropdownMenuItem
                    onSelect={() => {
                      setQueueFilter("pending");
                      queueRef.current?.scrollIntoView({ behavior: "smooth" });
                    }}
                  >
                    <Bell className="size-4 text-orange-500" />
                    <span className="flex-1">Pending Requests</span>
                    <span className="rounded-full bg-orange-100 px-2 py-0.5 font-mono text-[10px] font-bold text-orange-700 dark:bg-orange-500/20 dark:text-orange-300">
                      {pendingRequests.length}
                    </span>
                  </DropdownMenuItem>
                </DropdownMenuGroup>

                <DropdownMenuSeparator />

                <DropdownMenuItem onSelect={() => void connectWallet()}>
                  <Wallet className="size-4 text-orange-500" />
                  <span className="truncate font-mono">
                    {walletAddress
                      ? `${shortAddress(walletAddress)}${chainId ? ` (${chainId})` : ""}`
                      : "Connect Wallet"}
                  </span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {/* Desktop Inline Controls (>= 1024px) */}
          <div className="hidden flex-wrap items-center justify-end gap-2.5 lg:flex">
            {/* Sandbox / Live Mode Switcher */}
            <div className="flex items-center rounded-xl border border-orange-200/80 bg-orange-50/60 p-1 dark:border-white/10 dark:bg-zinc-900">
              <button
                type="button"
                onClick={() => handleModeSwitch("sandbox")}
                className={`min-h-[34px] rounded-lg px-3 py-1 text-xs font-semibold transition ${
                  mode === "sandbox"
                    ? "bg-white text-orange-600 shadow-sm ring-1 ring-orange-200/70 dark:bg-zinc-800 dark:text-orange-400 dark:ring-orange-500/30"
                    : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                }`}
              >
                Sandbox
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch("live")}
                className={`min-h-[34px] rounded-lg px-3 py-1 text-xs font-semibold transition ${
                  mode === "live"
                    ? "bg-orange-500 text-white shadow-sm"
                    : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                }`}
              >
                Live Chain
              </button>
            </div>

            <div className="flex items-center gap-2">
              {/* Light / Dark Theme Toggle */}
              <button
                type="button"
                onClick={() => setTheme((prev) => (prev === "light" ? "dark" : "light"))}
                aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
                title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
                className="grid size-10 shrink-0 place-items-center rounded-full border border-orange-200/80 bg-white text-zinc-700 shadow-sm transition hover:border-orange-400 hover:bg-orange-50 hover:text-orange-600 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-orange-500/40 dark:hover:bg-zinc-800 dark:hover:text-orange-400"
              >
                {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
              </button>

              {/* Rare UI NotificationBell */}
              <NotificationBell
                count={pendingRequests.length}
                color="orange"
                size={40}
                className="border border-orange-200/80 bg-white text-zinc-600 shadow-sm hover:bg-orange-50 hover:text-orange-600 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                title="Jump to pending approval requests"
                onClick={() => {
                  setQueueFilter("pending");
                  queueRef.current?.scrollIntoView({ behavior: "smooth" });
                }}
              />

              <button
                type="button"
                onClick={connectWallet}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-orange-200 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-900 shadow-sm transition hover:border-orange-400 hover:bg-orange-50 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:border-orange-500/40 dark:hover:bg-zinc-800"
              >
                <Wallet className="size-3.5 shrink-0 text-orange-500" />
                {walletAddress ? (
                  <span className="font-mono">
                    {shortAddress(walletAddress)}
                    {chainId ? ` (${chainId})` : ""}
                  </span>
                ) : (
                  <span>Connect Wallet</span>
                )}
              </button>
            </div>
          </div>
        </header>

        {/* Mode Banner / Live Connection Strip */}
        <AnimatePresence mode="wait">
          {mode === "sandbox" ? (
            <motion.div
              key="sandbox-banner"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="mt-4 flex flex-col items-start justify-between gap-2.5 rounded-2xl border border-orange-200/80 bg-orange-50/70 px-4 py-3 text-xs text-orange-900 dark:border-orange-500/25 dark:bg-orange-500/10 dark:text-orange-200 sm:flex-row sm:items-center"
            >
              <div className="flex items-start gap-2 sm:items-center">
                <Sparkles className="mt-0.5 size-4 shrink-0 text-orange-500 sm:mt-0" />
                <span>
                  <strong>Interactive Sandbox Mode:</strong> mirrors{" "}
                  <code className="rounded bg-white/80 px-1 py-0.5 font-mono text-orange-700 ring-1 ring-orange-200/60 dark:bg-zinc-900 dark:text-orange-300 dark:ring-orange-500/30">
                    AgentPurse.sol
                  </code>{" "}
                  limits locally. Switch to <strong>Live Chain</strong> after deploying to
                  HSK Mainnet.
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  const next = createInitialSandboxSnapshot();
                  setSnapshot(next);
                  syncInputsFromSnapshot(next);
                  pushToast("success", "Sandbox reset");
                }}
                className="inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-lg border border-orange-300 bg-white px-3 py-1 text-[11px] font-semibold text-orange-700 shadow-xs transition hover:bg-orange-100/70 dark:border-orange-500/30 dark:bg-zinc-900 dark:text-orange-300 dark:hover:bg-orange-500/20"
              >
                <RefreshCw className="size-3" />
                Reset Demo
              </button>
            </motion.div>
          ) : (
            <motion.div
              key="live-bar"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="mt-4 grid grid-cols-1 gap-2.5 rounded-2xl border border-orange-200/80 bg-white p-3.5 shadow-sm dark:border-white/10 dark:bg-zinc-950 md:grid-cols-[1fr_220px_auto]"
            >
              <input
                type="text"
                value={purseInput}
                onChange={(e) => setPurseInput(e.target.value)}
                placeholder="Deployed AgentPurse Address (0x...)"
                className="min-w-0 w-full rounded-xl border border-zinc-200 bg-zinc-50/70 px-3 py-2.5 font-mono text-base text-zinc-900 placeholder:text-zinc-400 focus:border-orange-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:bg-zinc-900 sm:py-2 sm:text-xs"
              />
              <select
                value={rpcUrl}
                onChange={(e) => setRpcUrl(e.target.value)}
                className="min-w-0 w-full rounded-xl border border-zinc-200 bg-zinc-50/70 px-3 py-2.5 text-base text-zinc-800 focus:border-orange-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-200 dark:focus:bg-zinc-900 sm:py-2 sm:text-xs"
              >
                <option value={HSK_MAINNET.rpcUrl}>HSK Mainnet (Chain 177)</option>
                <option value={LOCAL_HARDHAT.rpcUrl}>Hardhat Local (31337)</option>
              </select>
              <button
                type="button"
                onClick={() => void refreshOnChain()}
                disabled={!purseInput || !!busyAction}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white shadow-sm shadow-orange-500/25 transition hover:bg-orange-600 disabled:opacity-40 sm:min-h-[38px]"
              >
                <RefreshCw className={`size-3.5 ${busyAction ? "animate-spin" : ""}`} />
                Load Purse
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Hero Telemetry Grid */}
        <section className="mt-5 grid grid-cols-1 gap-5 lg:mt-6 lg:grid-cols-[340px_1fr] xl:grid-cols-[380px_1fr] 2xl:grid-cols-[410px_1fr]">
          {/* Guard Core Card */}
          <div className="relative flex min-w-0 flex-col items-center justify-between overflow-hidden rounded-2xl border border-orange-200/70 bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04),0_16px_40px_-16px_rgba(249,115,22,0.18)] dark:border-white/10 dark:bg-zinc-950/85 dark:shadow-black/40 sm:p-6">
            <div className="flex w-full items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-semibold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                Guard Core
              </span>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${guardStatus.badgeClass}`}
              >
                {guardStatus.badge}
              </span>
            </div>

            <div className="relative my-5 flex items-center justify-center">
              <div
                aria-hidden
                className="absolute inset-0 rounded-full blur-2xl transition-colors duration-500"
                style={{ backgroundColor: `${guardStatus.orbColor}28` }}
              />
              <FluidOrb
                size={148}
                color={guardStatus.orbColor}
                className="shadow-xl shadow-orange-500/15 ring-1 ring-orange-200/70 dark:ring-white/15"
              />
            </div>

            <div className="w-full min-w-0 space-y-3">
              <div className="flex justify-center overflow-hidden">
                <AiStatus
                  state={guardStatus.aiState}
                  states={GUARD_STATES}
                  detail={guardStatus.detail}
                  timer={false}
                  className="text-zinc-900 dark:text-zinc-100"
                />
              </div>

              <div className="space-y-2 rounded-xl border border-orange-100 bg-orange-50/40 p-3 text-xs dark:border-white/[0.07] dark:bg-white/[0.03]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-zinc-500 dark:text-zinc-400">Owner</span>
                  <button
                    type="button"
                    onClick={() => handleCopy("owner", snapshot.ownerAddress)}
                    className="inline-flex min-w-0 items-center gap-1.5 font-mono font-medium text-zinc-800 hover:text-orange-600 dark:text-zinc-200 dark:hover:text-orange-400"
                  >
                    <span className="truncate">{shortAddress(snapshot.ownerAddress)}</span>
                    {copiedKey === "owner" ? (
                      <Check className="size-3 shrink-0 text-orange-500" />
                    ) : (
                      <Copy className="size-3 shrink-0 text-zinc-400" />
                    )}
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-zinc-500 dark:text-zinc-400">Agent EOA</span>
                  <button
                    type="button"
                    onClick={() => handleCopy("agent", snapshot.agentAddress)}
                    className="inline-flex min-w-0 items-center gap-1.5 font-mono font-medium text-zinc-800 hover:text-orange-600 dark:text-zinc-200 dark:hover:text-orange-400"
                  >
                    <span className="truncate">{shortAddress(snapshot.agentAddress)}</span>
                    {copiedKey === "agent" ? (
                      <Check className="size-3 shrink-0 text-orange-500" />
                    ) : (
                      <Copy className="size-3 shrink-0 text-zinc-400" />
                    )}
                  </button>
                </div>
              </div>

              {sameOwnerAndAgent && (
                <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
                  <AlertTriangle className="size-3.5 shrink-0 text-red-500" />
                  <span>Owner and Agent share one address. Limits can be overridden.</span>
                </div>
              )}
            </div>
          </div>

          {/* Metrics & Daily Allowance Progress */}
          <div className="flex min-w-0 flex-col justify-between gap-4 sm:gap-5">
            <div className="grid grid-cols-1 gap-3.5 min-[420px]:grid-cols-2 sm:gap-4">
              <div className="min-w-0 rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-zinc-950/85 sm:p-5">
                <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  Purse Vault Balance
                </span>
                <div className="mt-2 flex flex-wrap items-baseline gap-1.5 sm:gap-2">
                  <AnimatedCounter
                    value={snapshot.balance}
                    decimals={2}
                    className="font-mono text-2xl font-bold tracking-tight text-zinc-950 dark:text-white sm:text-3xl"
                  />
                  <span className="font-mono text-xs font-semibold text-orange-600 dark:text-orange-400">
                    {snapshot.tokenSymbol}
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] text-zinc-500 dark:text-zinc-500">
                  Non-custodial contract balance
                </p>
              </div>

              <div className="min-w-0 rounded-2xl border border-orange-200/80 bg-gradient-to-br from-white to-orange-50/50 p-4 shadow-xs dark:border-orange-500/25 dark:from-zinc-950 dark:to-orange-950/20 sm:p-5">
                <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  Remaining Daily Allowance
                </span>
                <div className="mt-2 flex flex-wrap items-baseline gap-1.5 sm:gap-2">
                  <AnimatedCounter
                    value={snapshot.remainingDaily}
                    decimals={2}
                    className="font-mono text-2xl font-bold tracking-tight text-orange-600 dark:text-orange-400 sm:text-3xl"
                  />
                  <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">
                    / {snapshot.dailyLimit.toFixed(2)} {snapshot.tokenSymbol}
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] text-zinc-500 dark:text-zinc-500">
                  Resets automatically at 00:00 UTC
                </p>
              </div>

              <div className="min-w-0 rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-zinc-950/85 sm:p-5">
                <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  Hard Per-Tx Limit
                </span>
                <div className="mt-2 flex flex-wrap items-baseline gap-1.5 sm:gap-2">
                  <AnimatedCounter
                    value={snapshot.perTxLimit}
                    decimals={2}
                    className="font-mono text-xl font-bold text-zinc-900 dark:text-zinc-100 sm:text-2xl"
                  />
                  <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">
                    {snapshot.tokenSymbol}
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] text-zinc-500 dark:text-zinc-500">
                  Max single spend or JIT HSP draw
                </p>
              </div>

              <div className="min-w-0 rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-zinc-950/85 sm:p-5">
                <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  Spent Today
                </span>
                <div className="mt-2 flex flex-wrap items-baseline gap-1.5 sm:gap-2">
                  <AnimatedCounter
                    value={snapshot.spentToday}
                    decimals={2}
                    className="font-mono text-xl font-bold text-zinc-900 dark:text-zinc-100 sm:text-2xl"
                  />
                  <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">
                    {snapshot.tokenSymbol}
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] text-zinc-500 dark:text-zinc-500">
                  Shared across direct &amp; HSP draws
                </p>
              </div>
            </div>

            {/* Daily Limit Utilization Bar */}
            <div className="min-w-0 rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-zinc-950/85 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-2 font-semibold text-zinc-800 dark:text-zinc-200">
                  <Activity className="size-3.5 text-orange-500" />
                  Daily Allowance Utilization
                </span>
                <span className="font-mono font-medium text-zinc-600 dark:text-zinc-400">
                  {dailyPct.toFixed(1)}% used
                </span>
              </div>
              <div className="mt-3 h-3 w-full overflow-hidden rounded-full bg-orange-100/80 ring-1 ring-orange-200/50 dark:bg-zinc-900 dark:ring-white/10">
                <motion.div
                  className={`h-full rounded-full ${
                    dailyPct >= 95
                      ? "bg-gradient-to-r from-orange-500 to-red-500"
                      : dailyPct >= 70
                        ? "bg-gradient-to-r from-orange-400 to-orange-600"
                        : "bg-gradient-to-r from-amber-400 to-orange-500"
                  }`}
                  initial={{ width: 0 }}
                  animate={{ width: `${dailyPct}%` }}
                  transition={{ type: "spring", stiffness: 120, damping: 20 }}
                />
              </div>
            </div>
          </div>
        </section>

        {/* Bottom Workspace */}
        <section className="mt-5 grid grid-cols-1 gap-5 lg:mt-6 lg:grid-cols-[1.2fr_0.8fr] xl:grid-cols-[1.35fr_0.85fr]">
          {/* Approval Queue */}
          <div
            ref={queueRef}
            className="flex min-w-0 flex-col rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-zinc-950/85 sm:p-6"
          >
            <div className="flex flex-col gap-3 border-b border-zinc-100 pb-4 dark:border-white/10 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-zinc-950 dark:text-white">
                  Owner Approval Queue
                </h2>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  Over-limit agent spend requests logged via{" "}
                  <code className="rounded bg-orange-50 px-1 py-0.5 font-mono text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
                    requestSpend()
                  </code>
                </p>
              </div>
              <div className="flex w-fit rounded-xl border border-orange-200/80 bg-orange-50/60 p-1 text-xs dark:border-white/10 dark:bg-zinc-900">
                <button
                  type="button"
                  onClick={() => setQueueFilter("pending")}
                  className={`min-h-[32px] rounded-lg px-3 py-1 font-semibold transition ${
                    queueFilter === "pending"
                      ? "bg-white text-orange-600 shadow-xs ring-1 ring-orange-200/70 dark:bg-zinc-800 dark:text-orange-400 dark:ring-orange-500/30"
                      : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                  }`}
                >
                  Pending ({pendingRequests.length})
                </button>
                <button
                  type="button"
                  onClick={() => setQueueFilter("all")}
                  className={`min-h-[32px] rounded-lg px-3 py-1 font-semibold transition ${
                    queueFilter === "all"
                      ? "bg-white text-orange-600 shadow-xs ring-1 ring-orange-200/70 dark:bg-zinc-800 dark:text-orange-400 dark:ring-orange-500/30"
                      : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                  }`}
                >
                  All ({snapshot.requests.length})
                </button>
              </div>
            </div>

            <div className="mt-4 flex flex-1 flex-col gap-3">
              {visibleRequests.length === 0 ? (
                <div className="grid flex-1 place-items-center rounded-xl border border-dashed border-orange-200 bg-orange-50/30 px-4 py-12 text-center dark:border-white/10 dark:bg-white/[0.02]">
                  <div>
                    <ShieldCheck className="mx-auto size-7 text-orange-500/80" />
                    <p className="mt-2 text-sm font-semibold text-zinc-800 dark:text-zinc-200">
                      {queueFilter === "pending"
                        ? "No pending requests"
                        : "No requests recorded yet"}
                    </p>
                    <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                      Try simulating an over-limit payment in the Guard Simulator.
                    </p>
                  </div>
                </div>
              ) : (
                <AnimatePresence initial={false}>
                  {visibleRequests.map((req) => (
                    <motion.div
                      key={req.id}
                      layout
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.98 }}
                      className="rounded-xl border border-zinc-200/80 bg-[#fffdfb] p-4 transition hover:border-orange-300/80 dark:border-white/10 dark:bg-white/[0.02] dark:hover:border-orange-500/40"
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-medium text-zinc-500 dark:text-zinc-400">
                              #{req.id}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide uppercase ${
                                req.status === "PENDING"
                                  ? "bg-orange-100 text-orange-700 ring-1 ring-orange-300 dark:bg-orange-500/15 dark:text-orange-300 dark:ring-orange-500/30"
                                  : req.status === "APPROVED"
                                    ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30"
                                    : "bg-zinc-100 text-zinc-600 ring-1 ring-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:ring-white/10"
                              }`}
                            >
                              {req.status}
                            </span>
                            <span className="text-[11px] text-zinc-500 dark:text-zinc-500">
                              {formatTimeAgo(req.createdAt)}
                            </span>
                          </div>
                          <div className="font-mono text-lg font-bold text-zinc-950 dark:text-white">
                            {req.amount.toFixed(2)}{" "}
                            <span className="text-xs font-semibold text-orange-600 dark:text-orange-400">
                              {snapshot.tokenSymbol}
                            </span>
                          </div>
                        </div>

                        {req.status === "PENDING" && (
                          <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
                            <button
                              type="button"
                              disabled={!!busyAction}
                              onClick={() => void handleRejectRequest(req)}
                              className="min-h-[40px] rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-700 transition hover:border-red-300 hover:bg-red-50 hover:text-red-700 disabled:opacity-40 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-red-500/40 dark:hover:bg-red-500/10 dark:hover:text-red-300 sm:min-h-[34px] sm:py-1.5"
                            >
                              Reject
                            </button>
                            <button
                              type="button"
                              disabled={!!busyAction}
                              onClick={() => void handleApproveRequest(req)}
                              className="min-h-[40px] rounded-xl bg-orange-500 px-3.5 py-2 text-xs font-semibold text-white shadow-sm shadow-orange-500/20 transition hover:bg-orange-600 disabled:opacity-40 sm:min-h-[34px] sm:py-1.5"
                            >
                              Approve
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="mt-3 flex flex-col gap-1 border-t border-zinc-100 pt-2.5 font-mono text-[11px] text-zinc-500 dark:border-white/[0.06] dark:text-zinc-400 sm:flex-row sm:items-center sm:justify-between">
                        <span className="truncate">
                          Merchant: {shortAddress(req.merchant)}
                        </span>
                        <span className="truncate">
                          Ref: {req.label ? req.label : shortAddress(req.ref)}
                        </span>
                      </div>
                    </motion.div>
                  ))}
                </AnimatePresence>
              )}
            </div>
          </div>

          {/* Right Console: Owner Controls & Guard Simulator */}
          <div className="min-w-0 rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-zinc-950/85 sm:p-6">
            <div className="grid grid-cols-2 rounded-xl border border-orange-200/80 bg-orange-50/60 p-1 dark:border-white/10 dark:bg-zinc-900">
              <button
                type="button"
                onClick={() => setActionTab("owner")}
                className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition ${
                  actionTab === "owner"
                    ? "bg-white text-orange-600 shadow-xs ring-1 ring-orange-200/70 dark:bg-zinc-800 dark:text-orange-400 dark:ring-orange-500/30"
                    : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                }`}
              >
                <SlidersHorizontal className="size-3.5 shrink-0" />
                <span>Owner Controls</span>
              </button>
              <button
                type="button"
                onClick={() => setActionTab("guard")}
                className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition ${
                  actionTab === "guard"
                    ? "bg-white text-orange-600 shadow-xs ring-1 ring-orange-200/70 dark:bg-zinc-800 dark:text-orange-400 dark:ring-orange-500/30"
                    : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                }`}
              >
                <Bot className="size-3.5 shrink-0" />
                <span>Guard Simulator</span>
              </button>
            </div>

            {actionTab === "owner" ? (
              <div className="mt-5 space-y-5">
                {/* Fund Purse */}
                <form onSubmit={handleFund} className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      Fund Purse ({snapshot.tokenSymbol})
                    </label>
                    <div className="flex gap-1.5">
                      {["25", "100"].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setFundAmount(preset)}
                          className="rounded-md border border-orange-200 bg-orange-50 px-2 py-0.5 font-mono text-[11px] font-medium text-orange-700 hover:bg-orange-100 dark:border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-300 dark:hover:bg-orange-500/25"
                        >
                          +{preset}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-col gap-2 min-[380px]:flex-row">
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={fundAmount}
                      onChange={(e) => setFundAmount(e.target.value)}
                      className="min-w-0 w-full rounded-xl border border-zinc-200 bg-zinc-50/70 px-3 py-2.5 font-mono text-base text-zinc-900 focus:border-orange-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:bg-zinc-900 sm:py-2 sm:text-xs"
                    />
                    <button
                      type="submit"
                      disabled={!!busyAction}
                      className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white shadow-sm shadow-orange-500/20 transition hover:bg-orange-600 disabled:opacity-40 sm:min-h-[38px]"
                    >
                      <ArrowDownToLine className="size-3.5" />
                      Fund
                    </button>
                  </div>
                </form>

                {/* Set Limits */}
                <form
                  onSubmit={handleUpdateLimits}
                  className="space-y-2.5 border-t border-zinc-100 pt-4 dark:border-white/10"
                >
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Spending Limits ({snapshot.tokenSymbol})
                  </label>
                  <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
                    <div>
                      <span className="mb-1 block text-[11px] text-zinc-500 dark:text-zinc-400">
                        Per-Tx Cap
                      </span>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={perTxInput}
                        onChange={(e) => setPerTxInput(e.target.value)}
                        className="min-w-0 w-full rounded-xl border border-zinc-200 bg-zinc-50/70 px-3 py-2.5 font-mono text-base text-zinc-900 focus:border-orange-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:bg-zinc-900 sm:py-2 sm:text-xs"
                      />
                    </div>
                    <div>
                      <span className="mb-1 block text-[11px] text-zinc-500 dark:text-zinc-400">
                        Daily Cap
                      </span>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={dailyInput}
                        onChange={(e) => setDailyInput(e.target.value)}
                        className="min-w-0 w-full rounded-xl border border-zinc-200 bg-zinc-50/70 px-3 py-2.5 font-mono text-base text-zinc-900 focus:border-orange-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:bg-zinc-900 sm:py-2 sm:text-xs"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={!!busyAction}
                    className="min-h-[42px] w-full rounded-xl border border-orange-200 bg-orange-50 py-2 text-xs font-semibold text-orange-700 transition hover:bg-orange-100 disabled:opacity-40 dark:border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-300 dark:hover:bg-orange-500/25 sm:min-h-[38px]"
                  >
                    Update On-Chain Limits
                  </button>
                </form>

                {/* Withdraw */}
                <form
                  onSubmit={handleWithdraw}
                  className="space-y-2.5 border-t border-zinc-100 pt-4 dark:border-white/10"
                >
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Withdraw to Owner ({snapshot.tokenSymbol})
                  </label>
                  <div className="flex flex-col gap-2 min-[380px]:flex-row">
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={withdrawAmount}
                      onChange={(e) => setWithdrawAmount(e.target.value)}
                      className="min-w-0 w-full rounded-xl border border-zinc-200 bg-zinc-50/70 px-3 py-2.5 font-mono text-base text-zinc-900 focus:border-orange-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:bg-zinc-900 sm:py-2 sm:text-xs"
                    />
                    <button
                      type="submit"
                      disabled={!!busyAction}
                      className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-4 py-2 text-xs font-semibold text-zinc-800 transition hover:border-orange-300 hover:bg-orange-50 disabled:opacity-40 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-orange-500/40 dark:hover:bg-zinc-800 sm:min-h-[38px]"
                    >
                      <ArrowUpRight className="size-3.5 text-orange-500" />
                      Withdraw
                    </button>
                  </div>
                </form>
              </div>
            ) : (
              <form onSubmit={handleGuardTest} className="mt-5 space-y-3.5">
                <div>
                  <span className="mb-1.5 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    Settlement Mode
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {(["hsp", "direct"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setSimSettlement(m)}
                        className={`rounded-xl border px-3 py-2.5 text-left text-xs transition ${
                          simSettlement === m
                            ? "border-orange-400 bg-orange-50 text-orange-900 ring-1 ring-orange-200 dark:border-orange-500/50 dark:bg-orange-500/15 dark:text-orange-200 dark:ring-orange-500/30"
                            : "border-zinc-200 bg-zinc-50/70 text-zinc-600 hover:bg-zinc-100/70 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
                        }`}
                      >
                        <div className="font-bold uppercase">{m}</div>
                        <div className="truncate font-mono text-[10px] opacity-80">
                          {m === "hsp" ? "drawForSettlement()" : "spend()"}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    Merchant Address
                  </label>
                  <input
                    type="text"
                    value={simMerchant}
                    onChange={(e) => setSimMerchant(e.target.value)}
                    className="min-w-0 w-full rounded-xl border border-zinc-200 bg-zinc-50/70 px-3 py-2.5 font-mono text-base text-zinc-900 focus:border-orange-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:bg-zinc-900 sm:py-2 sm:text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      Amount ({snapshot.tokenSymbol})
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={simAmount}
                      onChange={(e) => setSimAmount(e.target.value)}
                      className="min-w-0 w-full rounded-xl border border-zinc-200 bg-zinc-50/70 px-3 py-2.5 font-mono text-base text-zinc-900 focus:border-orange-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:bg-zinc-900 sm:py-2 sm:text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      Order Ref
                    </label>
                    <input
                      type="text"
                      value={simRef}
                      onChange={(e) => setSimRef(e.target.value)}
                      className="min-w-0 w-full rounded-xl border border-zinc-200 bg-zinc-50/70 px-3 py-2.5 font-mono text-base text-zinc-900 focus:border-orange-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:bg-zinc-900 sm:py-2 sm:text-xs"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={!!busyAction}
                  className="min-h-[42px] w-full rounded-xl bg-orange-500 py-2.5 text-xs font-semibold text-white shadow-sm shadow-orange-500/20 transition hover:bg-orange-600 disabled:opacity-40"
                >
                  {mode === "sandbox"
                    ? "Run Guard & Simulate Payment"
                    : "Query On-Chain canSpend()"}
                </button>

                {lastCheckResult && (
                  <div
                    className={`rounded-xl border p-3 text-xs ${
                      lastCheckResult.ok
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
                        : "border-orange-200 bg-orange-50 text-orange-900 dark:border-orange-500/30 dark:bg-orange-500/10 dark:text-orange-200"
                    }`}
                  >
                    {lastCheckResult.ok ? (
                      <span>
                        <strong>Allowed:</strong> within per-tx &amp; daily limits.
                      </span>
                    ) : (
                      <span>
                        <strong>Blocked:</strong> {lastCheckResult.reason}
                      </span>
                    )}
                  </div>
                )}
              </form>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
