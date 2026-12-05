export const GUARD_ABI = [
  "function execute(address target, bytes calldata data) external returns (bool ok, bytes memory result)",
  "event PolicyViolation(address indexed target, bytes4 indexed selector, string reason)",
  "event AllowedExecution(address indexed target, bytes4 indexed selector, uint256 gasUsed)",
] as const;

export const DEX_ABI = [
  "function swap(address tokenIn, address tokenOut, uint256 amount) external returns (uint256 swapId)",
  "function quote(address tokenIn, address tokenOut, uint256 amount) external pure returns (uint256)",
  "event Swapped(address indexed tokenIn, address indexed tokenOut, uint256 amount, uint256 swapId)",
] as const;

// token placeholders — MockDEX doesn't validate them
export const TOKEN_A = "0x0000000000000000000000000000000000000001";
export const TOKEN_B = "0x0000000000000000000000000000000000000002";
