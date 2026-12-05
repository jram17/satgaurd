/**
 * Deploy script: deploys MockDEX and GuardedAgent to Tachi signet.
 * Uses pre-compiled Foundry artifacts from out/ directory.
 * Writes addresses to deployments.json.
 */
import { readFileSync, writeFileSync } from "fs";
import { join } from "path";
import {
  TachiClient,
  buildDeployTx,
  buildCallTx,
  signEVMTx,
  evmTxHash,
  evmAddressFromPubKey,
  contractAddress,
  maxGasFeeSats,
  keccak256,
  toBytes,
} from "@tachibtc/tachi-sdk-ts";
import { schnorr, secp256k1 } from "@noble/curves/secp256k1.js";

const PRIV_HEX = "898ab704174bd61d2dcb5346447e4fcfdc06e479c8d25095f83c0c6c9602912d";
const TACHI_RPC = "https://rpc-signet.tachibtc.com";

const privKey = Buffer.from(PRIV_HEX, "hex");
const pubKeyHex = Buffer.from(schnorr.getPublicKey(privKey)).toString("hex");
const me = evmAddressFromPubKey(pubKeyHex);  // use x-only key to match Tachi's msg.sender derivation

console.log("pubKey:", pubKeyHex);
console.log("EVM address (msg.sender):", me);

const client = new TachiClient({ baseUrl: TACHI_RPC });
const signer = (sigHash: Uint8Array) => schnorr.sign(sigHash, privKey);

// --- LOAD BYTECODES FROM FOUNDRY ARTIFACTS ---
const projectRoot = "/Users/i740424/Documents/Hackathons/agentic-markets/satguard";
const dexArtifact = JSON.parse(readFileSync(join(projectRoot, "out/MockDEX.sol/MockDEX.json"), "utf8"));
const guardArtifact = JSON.parse(readFileSync(join(projectRoot, "out/GuardedAgent.sol/GuardedAgent.json"), "utf8"));

// Strip 0x prefix → hex bytes
const dexBytecode = dexArtifact.bytecode.object as string;
const guardBytecode = guardArtifact.bytecode.object as string;

// GuardedAgent constructor takes uint256 sessionBudget
// ABI-encode: 5_000_000 as uint256 (32 bytes, big-endian)
const { ethers } = await import("ethers");
const guardInitCode = guardBytecode + ethers.AbiCoder.defaultAbiCoder()
  .encode(["uint256"], [5_000_000]).slice(2);  // slice(2) removes 0x

console.log("\n--- Checking VTXOs ---");
const { vtxos } = await client.getAddressVtxos(pubKeyHex);
if (vtxos.length === 0) throw new Error("No VTXOs! Run the deposit script first.");
const unspent = vtxos.filter(v => !v.spent);
console.log("Unspent VTXOs:", unspent.length, "total sats:", unspent.reduce((s, v) => s + v.amount, 0));

// --- HELPER: deploy a contract ---
async function deployContract(initCode: string, label: string): Promise<{ contractAddr: string; txHash: string }> {
  console.log(`\n--- Deploying ${label} ---`);

  // Refresh VTXOs/nonce
  const { vtxos: freshVtxos } = await client.getAddressVtxos(pubKeyHex);
  const available = freshVtxos.filter(v => !v.spent);
  if (available.length === 0) throw new Error(`No VTXOs left for ${label}`);

  // Simulate to estimate gas
  const initCodeBytes = toBytes(initCode);
  const sim = await client.evmCall({ from: me, data: "0x" + Buffer.from(initCodeBytes).toString("hex") });
  const gasLimit = BigInt(Math.min(Math.ceil(Number(sim.gas_used) * 1.3) + 10000, 1_000_000));
  console.log(`  gas_used (sim): ${sim.gas_used}, gasLimit: ${gasLimit}`);

  const nonce = await client.getEvmNonce(pubKeyHex);
  console.log("  EVM nonce:", nonce);

  // Pick enough VTXOs to cover gas
  const gasFeeSats = maxGasFeeSats({ gasLimit, gasPrice: 1n });
  console.log(`  Max gas fee: ${gasFeeSats} sats`);

  let inputSats = 0n;
  const inputs: string[] = [];
  for (const v of available) {
    if (inputSats >= gasFeeSats) break;
    inputs.push(v.id);
    inputSats += BigInt(v.amount);
  }
  const change = inputSats - gasFeeSats;
  console.log(`  Using ${inputs.length} VTXO(s), input: ${inputSats}, change: ${change}`);
  if (change < 0n) throw new Error("Insufficient VTXOs for gas");

  const deployTx = buildDeployTx({
    inputs,
    outputs: change > 0n ? [{ owner: pubKeyHex, amount: change }] : [],
    pubKey: pubKeyHex,
    nonce,
    gasLimit,
    gasPrice: 1n,
    initCode: initCodeBytes,
  });

  const signed = await signEVMTx(deployTx, signer);
  const txHash = await evmTxHash(signed);
  const computedAddr = contractAddress(me, nonce);
  console.log(`  Expected contract address: ${computedAddr}`);
  console.log(`  TX hash: ${txHash}`);

  await client.sendEvmTx(signed);
  console.log("  Broadcast OK, waiting for receipt...");

  // Wait for receipt
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 2000));
    try {
      const receipt = await client.getEvmReceipt(txHash);
      console.log(`  Receipt status: ${receipt.status}, contract: ${receipt.contract_address}`);
      if (receipt.status !== 1) throw new Error(`Deploy failed: ${receipt.error}`);
      return { contractAddr: receipt.contract_address!, txHash };
    } catch (e: any) {
      if (e.message?.includes("no evm receipt") || e.message?.includes("404")) continue;
      throw e;
    }
  }
  throw new Error(`${label} deploy timed out`);
}

// --- HELPER: call a contract ---
async function callContract(
  to: string,
  data: string,
  label: string,
): Promise<string> {
  console.log(`\n--- Calling ${label} ---`);

  const { vtxos: freshVtxos } = await client.getAddressVtxos(pubKeyHex);
  const available = freshVtxos.filter(v => !v.spent);
  if (available.length === 0) throw new Error(`No VTXOs left for ${label}`);

  const sim = await client.evmCall({ from: me, to, data });
  const gasLimit = BigInt(Math.min(Math.ceil(Number(sim.gas_used) * 2) + 50000, 1_000_000));
  console.log(`  gas_used (sim): ${sim.gas_used}, gasLimit: ${gasLimit}`);

  const nonce = await client.getEvmNonce(pubKeyHex);

  const gasFeeSats = maxGasFeeSats({ gasLimit, gasPrice: 1n });
  let inputSats = 0n;
  const inputs: string[] = [];
  for (const v of available) {
    if (inputSats >= gasFeeSats) break;
    inputs.push(v.id);
    inputSats += BigInt(v.amount);
  }
  const change = inputSats - gasFeeSats;
  console.log(`  Max gas fee: ${gasFeeSats} sats, change: ${change}`);

  const callTx = buildCallTx({
    inputs,
    outputs: change > 0n ? [{ owner: pubKeyHex, amount: change }] : [],
    pubKey: pubKeyHex,
    nonce,
    gasLimit,
    gasPrice: 1n,
    to: toBytes(to),
    data: toBytes(data),
  });

  const signed = await signEVMTx(callTx, signer);
  const txHash = await evmTxHash(signed);
  console.log(`  TX hash: ${txHash}`);

  await client.sendEvmTx(signed);
  console.log("  Broadcast OK, waiting for receipt...");

  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 2000));
    try {
      const receipt = await client.getEvmReceipt(txHash);
      console.log(`  Receipt status: ${receipt.status}`);
      if (receipt.status !== 1) throw new Error(`Call failed: ${receipt.error}`);
      return txHash;
    } catch (e: any) {
      if (e.message?.includes("no evm receipt") || e.message?.includes("404")) continue;
      throw e;
    }
  }
  throw new Error(`${label} call timed out`);
}

// --- DEPLOY MockDEX ---
// MockDEX was already deployed at nonce 0 in a prior run
// txHash: c5deaa81a519676def2d95ed1b0e931276a4b42e1049e144357cb41c9c6fa374
const dexAddr = "0x0e18e189ae4ef9bd2f39838049b2b9f92889cf16";
const dexTxHash = "c5deaa81a519676def2d95ed1b0e931276a4b42e1049e144357cb41c9c6fa374";
console.log(`\nMockDEX already deployed at: ${dexAddr} (skipping re-deploy)`);

// --- DEPLOY GuardedAgent ---
// GuardedAgent was deployed at nonce 2 (nonce 1 used for a failed out-of-gas attempt)
// txHash: fcc976e98e6fda749c47fd143be1edaadb839b5ba19559278afb29663a68fdf3
const guardAddr = "0xf832471264d85fbc22c7ab83e0288834124010d7";
const guardTxHash = "fcc976e98e6fda749c47fd143be1edaadb839b5ba19559278afb29663a68fdf3";
console.log(`\nGuardedAgent already deployed at: ${guardAddr} (skipping re-deploy)`);

// --- CONFIGURE GuardedAgent ---
const guardIface = new ethers.Interface([
  "function addAllowedTarget(address target, bytes4 selector) external",
  "function addBlockedSelector(bytes4 selector) external",
]);

// swap selector: keccak256("swap(address,address,uint256)") first 4 bytes
const swapSel = "0xdf791e50";
// quote selector
const quoteSel = "0xb6466384";
// transfer selector (globally blocked)
const transferSel = "0xa9059cbb";

await callContract(
  guardAddr,
  guardIface.encodeFunctionData("addAllowedTarget", [dexAddr, swapSel]),
  "addAllowedTarget(dex, swap)"
);
await callContract(
  guardAddr,
  guardIface.encodeFunctionData("addAllowedTarget", [dexAddr, quoteSel]),
  "addAllowedTarget(dex, quote)"
);
await callContract(
  guardAddr,
  guardIface.encodeFunctionData("addBlockedSelector", [transferSel]),
  "addBlockedSelector(transfer)"
);

// --- WRITE deployments.json ---
const deployments = {
  network: "tachi-signet",
  MockDEX: { address: dexAddr, txHash: dexTxHash },
  GuardedAgent: { address: guardAddr, txHash: guardTxHash },
  swapSelector: swapSel,
  quoteSelector: quoteSel,
  blockedSelector: transferSel,
};
writeFileSync(
  "/Users/i740424/Documents/Hackathons/agentic-markets/satguard/agent/deployments.json",
  JSON.stringify(deployments, null, 2)
);
console.log("\n=== DEPLOYMENT COMPLETE ===");
console.log("MockDEX:     ", dexAddr);
console.log("GuardedAgent:", guardAddr);
console.log("Written to agent/deployments.json");
