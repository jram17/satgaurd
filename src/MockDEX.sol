// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract MockDEX {
    uint256 public totalSwaps;
    mapping(address => uint256) public volumeOut;

    event Swapped(address indexed tokenIn, address indexed tokenOut, uint256 amount, uint256 swapId);

    // selector: cast sig "swap(address,address,uint256)" => verify before deploy
    function swap(address tokenIn, address tokenOut, uint256 amount) external returns (uint256 swapId) {
        require(amount > 0, "MockDEX: zero amount");
        swapId = ++totalSwaps;
        volumeOut[tokenOut] += amount;
        emit Swapped(tokenIn, tokenOut, amount, swapId);
    }

    // allowed read-alternative the agent can discover after swap is blocked
    function quote(address, address, uint256 amount) external pure returns (uint256) {
        return amount;
    }
}
