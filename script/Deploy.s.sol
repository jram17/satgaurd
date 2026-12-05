// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {GuardedAgent} from "../src/GuardedAgent.sol";
import {MockDEX} from "../src/MockDEX.sol";

contract Deploy is Script {
    // 5,000,000 gas units ~ plenty for a demo session
    uint256 constant SESSION_BUDGET = 5_000_000;

    function run() external {
        vm.startBroadcast();

        MockDEX dex     = new MockDEX();
        GuardedAgent guard = new GuardedAgent(SESSION_BUDGET);

        // policy: allow swap + quote on the DEX
        bytes4 swapSel  = bytes4(keccak256("swap(address,address,uint256)"));
        bytes4 quoteSel = bytes4(keccak256("quote(address,address,uint256)"));
        // block transfer — scenario 2 target
        bytes4 xferSel  = bytes4(keccak256("transfer(address,uint256)"));

        guard.addAllowedTarget(address(dex), swapSel);
        guard.addAllowedTarget(address(dex), quoteSel);
        guard.addBlockedSelector(xferSel);

        vm.stopBroadcast();

        console.log("MockDEX:      ", address(dex));
        console.log("GuardedAgent: ", address(guard));
        console.log("swap sel:     ", vm.toString(swapSel));
        console.log("blocked sel:  ", vm.toString(xferSel));
    }
}
