/**
 * Test script: validates GuardedAgent policy enforcement on the real Tachi chain.
 * Tests:
 *  1. ALLOWED: execute MockDEX.swap -> expect AllowedExecution event, status 1
 *  2. BLOCKED TARGET: execute to random address -> expect PolicyViolation event, status 0
 *  3. BLOCKED SELECTOR: execute transfer(0xa9059cbb) -> expect PolicyViolation event, status 0
 */
import {
  TachiClient,
  buildCallTx,
  signEVMTx,
  evmTxHash,
  evmAddressFromPubKey,
  maxGasFeeSats,
  toBytes,
} from "@tachibtc/tachi-sdk-ts";
import { schnorr } from "@noble/curves/secp256k1.js";
import { ethers } from "ethers";

const PRIV_HEX = "898ab704174bd61d2dcb5346447e4fcfdc06e479c8d25095f83c0c6c9602912d";
const TACHI_RPC = "https://rpc-signet.tachibtc.com";
const GUARD_ADDR = "0xf832471264d85fbc22c7ab83e0288834124010d7";
const DEX_ADDR = "0x0e18e189ae4ef9bd2f39838049b2b9f92889cf16";
const RANDOM_ADDR = "0x1111111111111111111111111111111111111111";
const TOKEN_A = "0x0000000000000000000000000000000000000001";
const TOKEN_B = "0x0000000000000000000000000000000000000002";

const privKey = Buffer.from(PRIV_HEX, "hex");
const pubKeyHex = Buffer.from(schnorr.getPublicKey(privKey)).toString("hex");
const me = evmAddressFromPubKey(pubKeyHex);

console.log("EVM address:", me);

const client = new TachiClient({ baseUrl: TACHI_RPC });
const schnorrSigner = (sigHash: Uint8Array) => schnorr.sign(sigHash, privKey);

const guardIface = new ethers.Interface([
  "function execute(address target, bytes calldata data) external returns (bytes memory)",
]);
const dexIface = new ethers.Interface([
  "function swap(address tokenIn, address tokenOut, uint256 amount) external returns (uint256 swapId)",
]);

interface TestResult {
  name: string;
  passed: boolean;
  txHash: string | null;
  error?: string;
  eventName?: string;
  status?: number;
  receipt?: any;
}

async function sendAndWait(calldata: string, label: string): Promise<{ txHash: string; receipt: any }> {
  const { vtxos } = await client.getAddressVtxos(pubKeyHex);
  const available = vtxos.filter(v => !v.spent);
  if (available.length === 0) throw new Error("No VTXOs!");

  const GAS_LIMIT = 900_000n;
  const gasFeeSats = maxGasFeeSats({ gasLimit: GAS_LIMIT, gasPrice: 1n });

  let inputSats = 0n;
  const inputs: string[] = [];
  for (const v of available) {
    if (inputSats >= gasFeeSats) break;
    inputs.push(v.id);
    inputSats += BigInt(v.amount);
  }
  const change = inputSats - gasFeeSats;

  const nonce = await client.getEvmNonce(pubKeyHex);
  const callTx = buildCallTx({
    inputs,
    outputs: change > 0n ? [{ owner: pubKeyHex, amount: change }] : [],
    pubKey: pubKeyHex,
    nonce,
    gasLimit: GAS_LIMIT,
    gasPrice: 1n,
    to: toBytes(GUARD_ADDR),
    data: toBytes(calldata),
  });

  const signed = await signEVMTx(callTx, schnorrSigner);
  const txHash = await evmTxHash(signed);
  console.log(`  [${label}] TX hash: ${txHash}`);

  await client.sendEvmTx(signed);

  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 2000));
    try {
      const receipt = await client.getEvmReceipt(txHash);
      return { txHash, receipt };
    } catch (e: any) {
      if (e.message?.includes("no evm receipt")) continue;
      throw e;
    }
  }
  throw new Error(`Timeout waiting for receipt: ${txHash}`);
}

function parseEvents(receipt: any, iface: ethers.Interface): Array<{ name: string; args: any }> {
  const events: Array<{ name: string; args: any }> = [];
  for (const log of (receipt.logs ?? [])) {
    try {
      const parsed = iface.parseLog({
        topics: log.topics ?? [],
        data: log.data ?? "0x",
      });
      if (parsed) events.push({ name: parsed.name, args: parsed.args });
    } catch { /* not our event */ }
  }
  return events;
}

const guardEventIface = new ethers.Interface([
  "event PolicyViolation(address indexed target, bytes4 indexed selector, string reason)",
  "event AllowedExecution(address indexed target, bytes4 indexed selector, uint256 gasUsed)",
]);

const results: TestResult[] = [];

// --- TEST 1: ALLOWED execution (MockDEX.swap) ---
console.log("\n=== TEST 1: Allowed execution (MockDEX.swap) ===");
try {
  const swapCalldata = dexIface.encodeFunctionData("swap", [TOKEN_A, TOKEN_B, 1000]);
  const executeCalldata = guardIface.encodeFunctionData("execute", [DEX_ADDR, swapCalldata]);

  const { txHash, receipt } = await sendAndWait(executeCalldata, "swap");
  console.log("  Receipt status:", receipt.status);
  const events = parseEvents(receipt, guardEventIface);
  console.log("  Events:", events.map(e => e.name));

  const allowed = events.find(e => e.name === "AllowedExecution");
  const passed = receipt.status === 1 && !!allowed;
  results.push({
    name: "Allowed swap via MockDEX",
    passed,
    txHash,
    status: receipt.status,
    eventName: allowed ? "AllowedExecution" : "none",
    receipt,
  });
  console.log("  Result:", passed ? "PASS ✓" : "FAIL ✗");
} catch (e: any) {
  results.push({ name: "Allowed swap via MockDEX", passed: false, txHash: null, error: e.message });
  console.log("  FAIL ✗:", e.message);
}

// --- TEST 2: BLOCKED TARGET ---
console.log("\n=== TEST 2: Blocked target (random address) ===");
try {
  // Try calling a non-whitelisted address
  const randomCalldata = "0xdf791e50" + "0".repeat(192); // swap selector + dummy data
  const executeCalldata = guardIface.encodeFunctionData("execute", [RANDOM_ADDR, randomCalldata]);

  const { txHash, receipt } = await sendAndWait(executeCalldata, "blocked-target");
  console.log("  Receipt status:", receipt.status, "(expected 0 = revert)");
  const events = parseEvents(receipt, guardEventIface);
  console.log("  Events:", events.map(e => e.name));

  const violation = events.find(e => e.name === "PolicyViolation");
  // NOTE: PolicyViolation events are discarded on revert on standard EVMs.
  // Detect blocked targets by checking revert status + revert reason ("not allowed") in return_data.
  const revertData = receipt.return_data ?? "0x";
  // "SatGuard: not allowed" in return_data (error string is ABI-encoded)
  const hasRevertReason = revertData.toLowerCase().includes("53617447756172643a206e6f7420616c6c6f776564");
  const passed = receipt.status === 0 && (!!violation || hasRevertReason);
  results.push({
    name: "Blocked target (non-whitelisted address)",
    passed,
    txHash,
    status: receipt.status,
    eventName: violation ? "PolicyViolation" : "none",
  });
  console.log("  Result:", passed ? "PASS ✓" : "FAIL ✗");
  if (violation) console.log("  Violation reason:", violation.args.reason);
} catch (e: any) {
  results.push({ name: "Blocked target (non-whitelisted address)", passed: false, txHash: null, error: e.message });
  console.log("  FAIL ✗:", e.message);
}

// --- TEST 3: BLOCKED SELECTOR (transfer 0xa9059cbb) ---
console.log("\n=== TEST 3: Globally blocked selector (transfer) ===");
try {
  const transferCalldata = "0xa9059cbb" + "0".repeat(128); // transfer(to, amount) with dummy data
  const executeCalldata = guardIface.encodeFunctionData("execute", [DEX_ADDR, transferCalldata]);

  const { txHash, receipt } = await sendAndWait(executeCalldata, "blocked-selector");
  console.log("  Receipt status:", receipt.status, "(expected 0 = revert)");
  const events = parseEvents(receipt, guardEventIface);
  console.log("  Events:", events.map(e => e.name));

  const violation = events.find(e => e.name === "PolicyViolation");
  // NOTE: PolicyViolation events are discarded on revert on standard EVMs.
  // Detect blocked selector by revert status + "globally blocked" message in return_data.
  const revertData = receipt.return_data ?? "0x";
  // "SatGuard: selector globally blocked" in return_data (ABI-encoded error string)
  const hasRevertReason = revertData.toLowerCase().includes("53617447756172643a2073656c6563746f7220676c6f62616c6c7920626c6f636b6564".toLowerCase());
  const passed = receipt.status === 0 && (!!violation || hasRevertReason);
  results.push({
    name: "Globally blocked selector (transfer)",
    passed,
    txHash,
    status: receipt.status,
    eventName: violation ? "PolicyViolation" : "none",
  });
  console.log("  Result:", passed ? "PASS ✓" : "FAIL ✗");
  if (violation) console.log("  Violation reason:", violation.args.reason);
} catch (e: any) {
  results.push({ name: "Globally blocked selector (transfer)", passed: false, txHash: null, error: e.message });
  console.log("  FAIL ✗:", e.message);
}

// --- SUMMARY ---
console.log("\n=== SUMMARY ===");
let allPass = true;
for (const r of results) {
  const icon = r.passed ? "✓" : "✗";
  const statusStr = r.status !== undefined ? `status=${r.status}` : "";
  const eventStr = r.eventName ? `event=${r.eventName}` : "";
  const hashStr = r.txHash ? `txHash=${r.txHash}` : "";
  console.log(`[${icon}] ${r.name}`);
  if (statusStr || eventStr) console.log(`    ${statusStr} ${eventStr}`);
  if (hashStr) console.log(`    ${hashStr}`);
  if (!r.passed && r.error) console.log(`    error: ${r.error}`);
  if (!r.passed) allPass = false;
}
console.log("\n" + (allPass ? "ALL TESTS PASSED" : "SOME TESTS FAILED"));
