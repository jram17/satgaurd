// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {GuardedAgent} from "../src/GuardedAgent.sol";
import {MockDEX} from "../src/MockDEX.sol";

contract GuardedAgentTest is Test {
    GuardedAgent guard;
    MockDEX dex;

    address alice = address(0xA11CE);
    address T0 = address(0x1);
    address T1 = address(0x2);

    bytes4 constant SWAP_SEL    = bytes4(keccak256("swap(address,address,uint256)"));
    bytes4 constant QUOTE_SEL   = bytes4(keccak256("quote(address,address,uint256)"));
    bytes4 constant BLOCKED_SEL = bytes4(keccak256("transfer(address,uint256)"));

    uint256 constant BIG_BUDGET = 10_000_000;

    function setUp() public {
        guard = new GuardedAgent(BIG_BUDGET);
        dex   = new MockDEX();
        guard.addAllowedTarget(address(dex), SWAP_SEL);
        guard.addAllowedTarget(address(dex), QUOTE_SEL);
    }

    function _swapCall(uint256 amount) internal view returns (bytes memory) {
        return abi.encodeWithSelector(SWAP_SEL, T0, T1, amount);
    }

    // ── 1. allowed swap succeeds, emits AllowedExecution, returns ok=true ───

    function test_AllowedSwap_ReturnsTrue_EmitsAllowedExecution() public {
        vm.expectEmit(true, true, false, false);
        emit GuardedAgent.AllowedExecution(address(dex), SWAP_SEL, 0);

        (bool ok,) = guard.execute(address(dex), _swapCall(100));
        assertTrue(ok);
        assertEq(dex.totalSwaps(), 1);
    }

    // ── 2. not-allowed target+selector emits PolicyViolation, returns ok=false

    function test_NotAllowed_ReturnsFalse_EmitsPolicyViolation() public {
        address rando = address(0xDEAD);
        bytes memory data = abi.encodeWithSelector(SWAP_SEL, T0, T1, 100);

        vm.expectEmit(true, true, false, false);
        emit GuardedAgent.PolicyViolation(rando, SWAP_SEL, "target+selector not on allowlist");

        (bool ok,) = guard.execute(rando, data);
        assertFalse(ok);
    }

    // ── 3. globally blocked selector wins even if target+selector is allowed ─

    function test_BlockedSelector_ReturnsFalse_EmitsPolicyViolation() public {
        guard.addAllowedTarget(address(dex), BLOCKED_SEL);
        guard.addBlockedSelector(BLOCKED_SEL);

        vm.expectEmit(true, true, false, false);
        emit GuardedAgent.PolicyViolation(address(dex), BLOCKED_SEL, "selector globally blocked");

        (bool ok,) = guard.execute(address(dex), abi.encodeWithSelector(BLOCKED_SEL, alice, 100));
        assertFalse(ok);
    }

    // ── 4. THE THESIS TEST: downstream revert emits PolicyViolation ─────────
    // MockDEX.swap reverts on amount=0. Guard catches it, emits, returns false.
    // Transaction does NOT revert — event IS in the receipt.

    function test_DownstreamRevert_ReturnsFalse_EmitsPolicyViolation() public {
        vm.expectEmit(true, true, false, false);
        emit GuardedAgent.PolicyViolation(address(dex), SWAP_SEL, "target execution reverted");

        (bool ok,) = guard.execute(address(dex), _swapCall(0)); // amount=0 triggers MockDEX require
        assertFalse(ok);
        // tx did NOT revert — event is in the receipt
        assertEq(dex.totalSwaps(), 0); // no swap happened
    }

    // ── 5. calldata too short returns false ──────────────────────────────────

    function test_CalldataTooShort_ReturnsFalse() public {
        (bool ok,) = guard.execute(address(dex), hex"aabbcc");
        assertFalse(ok);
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

    // ── 7. budget exceeded returns false, emits PolicyViolation ─────────────

    function test_BudgetExceeded_ReturnsFalse_EmitsPolicyViolation() public {
        guard.setSessionBudget(1);

        vm.expectEmit(true, true, false, false);
        emit GuardedAgent.PolicyViolation(address(dex), SWAP_SEL, "session budget exceeded");

        (bool ok,) = guard.execute(address(dex), _swapCall(100));
        assertFalse(ok);
    }

    // ── 8. resetSession clears spent and bumps id ────────────────────────────

    function test_SessionReset_ClearsSpent_BumpsId() public {
        guard.execute(address(dex), _swapCall(1));
        assertTrue(guard.sessionSpent() > 0);

        vm.expectEmit(true, false, false, false);
        emit GuardedAgent.SessionReset(1, BIG_BUDGET);

        guard.resetSession(BIG_BUDGET);
        assertEq(guard.sessionSpent(), 0);
        assertEq(guard.sessionId(), 1);
    }
}
