// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

/**
 * @title AgentPurse
 * @notice Simple non-bypassable spending allowance for AI agents on HSK Chain.
 *         Owner funds the purse and sets hard per-tx + daily limits.
 *         Agent can only spend inside those limits. Anything higher becomes a request.
 */
contract AgentPurse {
    IERC20 public immutable token;          // USDC.e or USDT (6 decimals)
    address public owner;
    address public agent;

    uint256 public perTxLimit;
    uint256 public dailyLimit;

    uint256 public spentToday;
    uint256 public lastDay;                 // day number (timestamp / 1 days)

    struct Request {
        address merchant;
        uint256 amount;
        bytes32 ref;
        bool executed;
        bool rejected;
        uint256 createdAt;
    }

    mapping(uint256 => Request) public requests;
    uint256 public nextRequestId;

    event Funded(address indexed from, uint256 amount);
    event LimitsUpdated(uint256 perTxLimit, uint256 dailyLimit);
    event Spent(address indexed merchant, uint256 amount, bytes32 ref);
    event SettlementDrawn(address indexed agent, uint256 amount, bytes32 ref);
    event RequestCreated(uint256 indexed id, address merchant, uint256 amount, bytes32 ref);
    event RequestApproved(uint256 indexed id);
    event RequestRejected(uint256 indexed id);

    modifier onlyOwner() {
        require(msg.sender == owner, "not owner");
        _;
    }

    modifier onlyAgent() {
        require(msg.sender == agent, "not agent");
        _;
    }

    constructor(address _token, address _agent, uint256 _perTxLimit, uint256 _dailyLimit) {
        require(_token != address(0) && _agent != address(0), "zero address");
        token = IERC20(_token);
        owner = msg.sender;
        agent = _agent;
        perTxLimit = _perTxLimit;
        dailyLimit = _dailyLimit;
        lastDay = block.timestamp / 1 days;
    }

    // ---------- Owner functions ----------

    function fund(uint256 amount) external onlyOwner {
        require(token.transferFrom(msg.sender, address(this), amount), "transfer failed");
        emit Funded(msg.sender, amount);
    }

    function setLimits(uint256 _perTxLimit, uint256 _dailyLimit) external onlyOwner {
        perTxLimit = _perTxLimit;
        dailyLimit = _dailyLimit;
        emit LimitsUpdated(_perTxLimit, _dailyLimit);
    }

    function approveRequest(uint256 id) external onlyOwner {
        Request storage r = requests[id];
        require(!r.executed && !r.rejected, "already handled");
        require(token.balanceOf(address(this)) >= r.amount, "insufficient balance");

        r.executed = true;
        require(token.transfer(r.merchant, r.amount), "transfer failed");
        emit RequestApproved(id);
        emit Spent(r.merchant, r.amount, r.ref);
    }

    function rejectRequest(uint256 id) external onlyOwner {
        Request storage r = requests[id];
        require(!r.executed && !r.rejected, "already handled");
        r.rejected = true;
        emit RequestRejected(id);
    }

    function withdraw(uint256 amount) external onlyOwner {
        require(token.transfer(owner, amount), "transfer failed");
    }

    // ---------- Agent functions ----------

    function effectiveSpentToday() public view returns (uint256) {
        uint256 today = block.timestamp / 1 days;
        return (today == lastDay) ? spentToday : 0;
    }

    function canSpend(address /*merchant*/, uint256 amount) external view returns (bool ok, string memory reason) {
        return _canSpend(amount);
    }

    function spend(address merchant, uint256 amount, bytes32 ref) external onlyAgent {
        require(merchant != address(0), "zero merchant");
        _executeLimitedTransfer(merchant, amount);
        emit Spent(merchant, amount, ref);
    }

    /**
     * @notice Releases an exact limit-checked amount to the agent EOA for just-in-time
     *         HSP EIP-712 settlement, enforcing the same per-tx and daily caps on-chain.
     */
    function drawForSettlement(uint256 amount, bytes32 ref) external onlyAgent {
        _executeLimitedTransfer(agent, amount);
        emit SettlementDrawn(agent, amount, ref);
    }

    function requestSpend(address merchant, uint256 amount, bytes32 ref) external onlyAgent returns (uint256 id) {
        require(merchant != address(0), "zero merchant");
        id = nextRequestId++;
        requests[id] = Request({
            merchant: merchant,
            amount: amount,
            ref: ref,
            executed: false,
            rejected: false,
            createdAt: block.timestamp
        });
        emit RequestCreated(id, merchant, amount, ref);
    }

    // ---------- Internal ----------

    function _canSpend(uint256 amount) internal view returns (bool ok, string memory reason) {
        if (amount > perTxLimit) return (false, "over per-tx limit");
        if (effectiveSpentToday() + amount > dailyLimit) return (false, "over daily limit");
        if (token.balanceOf(address(this)) < amount) return (false, "insufficient balance");
        return (true, "");
    }

    function _executeLimitedTransfer(address recipient, uint256 amount) internal {
        (bool ok, string memory reason) = _canSpend(amount);
        require(ok, reason);

        _updateDaily(amount);
        require(token.transfer(recipient, amount), "transfer failed");
    }

    function _updateDaily(uint256 amount) internal {
        uint256 today = block.timestamp / 1 days;
        if (today > lastDay) {
            lastDay = today;
            spentToday = amount;
        } else {
            spentToday += amount;
        }
    }
}
