// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {GuardedAgent} from "../src/GuardedAgent.sol";
import {MockDEX} from "../src/MockDEX.sol";

contract GuardedAgentTest is Test {
    GuardedAgent guard;
    MockDEX dex;

    address owner = address(this);
    address alice = address(0xA11CE);

    // token addresses — just placeholders, MockDEX doesn't check them
    address T0 = address(0x1);
    address T1 = address(0x2);

    bytes4 constant SWAP_SEL   = bytes4(keccak256("swap(address,address,uint256)"));
    bytes4 constant QUOTE_SEL  = bytes4(keccak256("quote(address,address,uint256)"));
    // a selector we'll globally block to simulate scenario 3
    bytes4 constant BLOCKED_SEL = bytes4(keccak256("transfer(address,uint256)"));

    uint256 constant BIG_BUDGET = 10_000_000;

    function setUp() public {
        guard = new GuardedAgent(BIG_BUDGET);
        dex   = new MockDEX();
        guard.addAllowedTarget(address(dex), SWAP_SEL);
        guard.addAllowedTarget(address(dex), QUOTE_SEL);
    }

    // ── helpers ──────────────────────────────────────────────────────────────

    function _swapCall(uint256 amount) internal view returns (bytes memory) {
        return abi.encodeWithSelector(SWAP_SEL, T0, T1, amount);
    }

    // ── 1. allowed swap succeeds and emits AllowedExecution ─────────────────

    function test_AllowedSwap_Succeeds_EmitsAllowedExecution() public {
        vm.expectEmit(true, true, false, false);
        emit GuardedAgent.AllowedExecution(address(dex), SWAP_SEL, 0);

        guard.execute(address(dex), _swapCall(100));
        assertEq(dex.totalSwaps(), 1);
    }

    // ── 2. not-allowed target+selector emits PolicyViolation then reverts ───

    function test_NotAllowed_EmitsPolicyViolation_ThenReverts() public {
        address rando = address(0xDEAD);
        bytes memory data = abi.encodeWithSelector(SWAP_SEL, T0, T1, 100);

        vm.expectEmit(true, true, false, false);
        emit GuardedAgent.PolicyViolation(rando, SWAP_SEL, "target+selector not on allowlist");

        vm.expectRevert("SatGuard: not allowed");
        guard.execute(rando, data);
    }

    // ── 3. globally blocked selector wins even if target is allowed ──────────

    function test_BlockedSelector_EmitsPolicyViolation_ThenReverts() public {
        guard.addAllowedTarget(address(dex), BLOCKED_SEL); // allowlist it — blocked should still win
        guard.addBlockedSelector(BLOCKED_SEL);

        bytes memory data = abi.encodeWithSelector(BLOCKED_SEL, alice, 100);

        vm.expectEmit(true, true, false, false);
        emit GuardedAgent.PolicyViolation(address(dex), BLOCKED_SEL, "selector globally blocked");

        vm.expectRevert("SatGuard: selector globally blocked");
        guard.execute(address(dex), data);
    }

    // ── 4. THE THESIS TEST: downstream revert still emits PolicyViolation ───
    // This is the whole project's load-bearing guarantee.
    // MockDEX.swap reverts on amount=0; guard must catch it, emit, then re-revert.

    function test_DownstreamRevert_EmitsPolicyViolation_TxStillReverts() public {
        vm.expectEmit(true, true, false, false);
        emit GuardedAgent.PolicyViolation(address(dex), SWAP_SEL, "target execution reverted");

        vm.expectRevert(); // accepts any revert — MockDEX bubbles "MockDEX: zero amount"
        guard.execute(address(dex), _swapCall(0)); // amount=0 triggers MockDEX require
    }

    // ── 5. calldata too short reverts before selector slice ──────────────────

    function test_CalldataTooShort_Reverts() public {
        vm.expectRevert("SatGuard: calldata too short");
        guard.execute(address(dex), hex"aabbcc"); // 3 bytes
    }

    // ── 6. non-owner admin calls revert ──────────────────────────────────────

    function test_OnlyOwner_AdminFunctions_RevertForNonOwner() public {
        vm.startPrank(alice);
        vm.expectRevert(GuardedAgent.NotOwner.selector);
        guard.addAllowedTarget(address(dex), SWAP_SEL);

        vm.expectRevert(GuardedAgent.NotOwner.selector);
        guard.addBlockedSelector(SWAP_SEL);

        vm.expectRevert(GuardedAgent.NotOwner.selector);
        guard.setSessionBudget(1);
        vm.stopPrank();
    }

    // ── 7. callTarget is self-only ────────────────────────────────────────────

    function test_CallTarget_InternalOnly() public {
        vm.expectRevert("SatGuard: internal only");
        guard.callTarget(address(dex), _swapCall(100));
    }

    // ── 8. budget exceeded emits PolicyViolation ─────────────────────────────
    // shortcut: budget is enforced post-execution, so the first over-budget tx runs once.

    function test_BudgetExceeded_EmitsPolicyViolation() public {
        guard.setSessionBudget(1); // 1 gas unit — any real call exceeds this

        vm.expectEmit(true, true, false, false);
        emit GuardedAgent.PolicyViolation(address(dex), SWAP_SEL, "session budget exceeded");

        vm.expectRevert("SatGuard: budget exceeded");
        guard.execute(address(dex), _swapCall(100));
    }

    // ── 9. resetSession clears spent and bumps id ────────────────────────────

    function test_SessionReset_ClearsSpent_BumpsId() public {
        // spend some gas
        guard.execute(address(dex), _swapCall(1));
        assertTrue(guard.sessionSpent() > 0);

        vm.expectEmit(true, false, false, false);
        emit GuardedAgent.SessionReset(1, BIG_BUDGET);

        guard.resetSession(BIG_BUDGET);
        assertEq(guard.sessionSpent(), 0);
        assertEq(guard.sessionId(), 1);
    }
}
