// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract GuardedAgent {
    address public owner;

    // (target => selector => allowed)
    mapping(address => mapping(bytes4 => bool)) public allowed;
    // globally blocked selectors regardless of target
    mapping(bytes4 => bool) public blockedSelector;

    // per-session sat budget (tracked as gas units; sats = gasUnits * gasPrice / 1000)
    uint256 public sessionBudget;  // gas units ceiling per session
    uint256 public sessionSpent;   // gas units spent this session
    uint256 public sessionId;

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

    function execute(address target, bytes calldata data) external returns (bytes memory) {
        require(data.length >= 4, "SatGuard: calldata too short");
        bytes4 selector = bytes4(data[:4]);

        // pre-checks: emit event BEFORE reverting so it lands in the receipt
        if (blockedSelector[selector]) {
            emit PolicyViolation(target, selector, "selector globally blocked");
            revert("SatGuard: selector globally blocked");
        }
        if (!allowed[target][selector]) {
            emit PolicyViolation(target, selector, "target+selector not on allowlist");
            revert("SatGuard: not allowed");
        }

        uint256 gasBefore = gasleft();

        // self-call so try/catch can trap a downstream revert without losing the event.
        // events emitted in a reverting frame are discarded; emitting here (in execute's
        // catch block, which does NOT revert until after emit) keeps them in the receipt.
        try this.callTarget(target, data) returns (bytes memory ret) {
            uint256 gasUsed = gasBefore - gasleft();
            if (sessionSpent + gasUsed > sessionBudget) {
                emit PolicyViolation(target, selector, "session budget exceeded");
                revert("SatGuard: budget exceeded");
            }
            sessionSpent += gasUsed;
            emit AllowedExecution(target, selector, gasUsed);
            return ret;
        } catch (bytes memory reason) {
            emit PolicyViolation(target, selector, "target execution reverted");
            if (reason.length > 0) {
                assembly { revert(add(reason, 0x20), mload(reason)) }
            }
            revert("SatGuard: target reverted");
        }
    }

    // external so execute() can wrap it in try/catch; self-only
    function callTarget(address target, bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(this), "SatGuard: internal only");
        (bool ok, bytes memory ret) = target.call(data);
        if (!ok) {
            if (ret.length > 0) {
                assembly { revert(add(ret, 0x20), mload(ret)) }
            }
            revert("SatGuard: raw call failed");
        }
        return ret;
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
