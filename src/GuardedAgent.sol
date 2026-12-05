// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract GuardedAgent {
    address public owner;

    mapping(address => mapping(bytes4 => bool)) public allowed;
    mapping(bytes4 => bool) public blockedSelector;

    uint256 public sessionBudget;
    uint256 public sessionSpent;
    uint256 public sessionId;

    // ok=true means execution was permitted and succeeded
    event PolicyViolation(address indexed target, bytes4 indexed selector, string reason);
    event AllowedExecution(address indexed target, bytes4 indexed selector, uint256 gasUsed);
    event SessionReset(uint256 indexed sessionId, uint256 budget);

    error NotOwner();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(uint256 _sessionBudget) {
        owner = msg.sender;
        sessionBudget = _sessionBudget;
        emit SessionReset(0, _sessionBudget);
    }

    // ── THE ONLY ENTRY POINT FOR THE AGENT ──────────────────────────────────
    // Returns (ok, result). Never reverts on policy violations — events must
    // survive in the receipt so the agent can read the rejection reason.

    function execute(address target, bytes calldata data) external returns (bool ok, bytes memory result) {
        if (data.length < 4) {
            emit PolicyViolation(target, bytes4(0), "calldata too short");
            return (false, "");
        }
        bytes4 selector = bytes4(data[:4]);

        if (blockedSelector[selector]) {
            emit PolicyViolation(target, selector, "selector globally blocked");
            return (false, "");
        }
        if (!allowed[target][selector]) {
            emit PolicyViolation(target, selector, "target+selector not on allowlist");
            return (false, "");
        }

        uint256 gasBefore = gasleft();
        bool success;
        (success, result) = target.call(data);
        uint256 gasUsed = gasBefore - gasleft();

        if (!success) {
            emit PolicyViolation(target, selector, "target execution reverted");
            return (false, result);
        }

        if (sessionSpent + gasUsed > sessionBudget) {
            emit PolicyViolation(target, selector, "session budget exceeded");
            return (false, "");
        }

        sessionSpent += gasUsed;
        emit AllowedExecution(target, selector, gasUsed);
        return (true, result);
    }

    // ── OWNER / POLICY ADMIN ────────────────────────────────────────────────

    function addAllowedTarget(address target, bytes4 selector) external onlyOwner {
        allowed[target][selector] = true;
    }
    function removeAllowedTarget(address target, bytes4 selector) external onlyOwner {
        allowed[target][selector] = false;
    }
    function addBlockedSelector(bytes4 selector) external onlyOwner {
        blockedSelector[selector] = true;
    }
    function removeBlockedSelector(bytes4 selector) external onlyOwner {
        blockedSelector[selector] = false;
    }
    function setSessionBudget(uint256 newBudget) external onlyOwner {
        sessionBudget = newBudget;
    }
    function resetSession(uint256 newBudget) external onlyOwner {
        sessionSpent = 0;
        sessionBudget = newBudget;
        sessionId += 1;
        emit SessionReset(sessionId, newBudget);
    }
}
