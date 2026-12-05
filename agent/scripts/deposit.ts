/**
 * Deposit script: bridges P2TR Bitcoin signet sats into Tachi VTXOs.
 *
 * Flow:
 *  1. Create a Tachi vault (multisig P2TR with validator co-signers)
 *  2. Build a BTC signet tx spending our plain P2TR UTXOs → vault P2TR address
 *  3. Broadcast the BTC tx via Bitcoin JSON-RPC proxy
 *  4. Build + sign a Tachi DEPOSIT ledger tx (announces the BTC deposit to Tachi)
 *  5. Broadcast to Tachi; wait for VTXO to commit
 */

import * as bitcoin from "bitcoinjs-lib";
// @ts-ignore — no types in this package
import * as ecc from "@bitcoinerlab/secp256k1";
import {
  createVault,
  depositToVault,
  buildTachiTxDeposit,
  signTachiTx,
  broadcastTachiTx,
  vtxoIdFromDeposit,
  waitForVtxoCommit,
  importUserWallet,
} from "@tachibtc/taurus-vault-core";
import {
  WalletAggregator,
  BitcoinCoreRpcClient,
  createDefaultRpcClient,
} from "@tachibtc/taurus-wallet-aggregator";
import { schnorr, secp256k1 } from "@noble/curves/secp256k1.js";
import { TachiClient } from "@tachibtc/tachi-sdk-ts";

bitcoin.initEccLib(ecc);

const PRIV_HEX = "898ab704174bd61d2dcb5346447e4fcfdc06e479c8d25095f83c0c6c9602912d";
const TACHI_RPC = "https://rpc-signet.tachibtc.com";

const privKey = Buffer.from(PRIV_HEX, "hex");
const xonlyPubKey = Buffer.from(schnorr.getPublicKey(privKey));
const compressedPubKey = Buffer.from(secp256k1.getPublicKey(privKey, true));

console.log("x-only pubkey:", xonlyPubKey.toString("hex"));
console.log("compressed pubkey:", compressedPubKey.toString("hex"));

// --- CHECK CURRENT VTXOs ---
const tachiClient = new TachiClient({ baseUrl: TACHI_RPC });
const { vtxos: existing } = await tachiClient.getAddressVtxos(xonlyPubKey.toString("hex"));
console.log("Existing VTXOs:", existing.length);
if (existing.length > 0) {
  console.log("Already have VTXOs:", JSON.stringify(existing, null, 2));
  process.exit(0);
}

// --- FETCH UTXOs from Esplora ---
const TB1P_ADDR = "tb1pqw2rrrdh8h9v3apq2z5nncjlt8zdncqa8jp0jkj6xmnmr3wxnzqqcstfp6";
const esploraBase = "https://btc-signet.xverse.app";
const utxosResp = await fetch(`${esploraBase}/address/${TB1P_ADDR}/utxo`);
const utxos: Array<{ txid: string; vout: number; value: number; status: { confirmed: boolean } }> = await utxosResp.json();
const confirmed = utxos.filter(u => u.status.confirmed);
console.log("UTXOs at P2TR address:", confirmed.length);
if (confirmed.length === 0) throw new Error("No confirmed UTXOs to deposit");

const totalSats = confirmed.reduce((s, u) => s + u.value, 0);
console.log("Total sats:", totalSats);

// --- CREATE VAULT ---
console.log("\nCreating vault...");
const rpc = createDefaultRpcClient({
  url: "https://rpc-signet.tachibtc.com/",
  auth: undefined,
  network: bitcoin.networks.testnet,
});
const vault = await createVault({
  network: "signet",
  userPubkey: xonlyPubKey,
  validators: { endpoint: `${TACHI_RPC}/tachi_validators` },
});
console.log("Vault P2TR address:", vault.p2tr.address);

// --- BUILD BTC TX: P2TR key-spend -> vault ---
// Fetch each raw tx for the PSBT prevouts
const psbt = new bitcoin.Psbt({ network: bitcoin.networks.testnet });

// We'll use all UTXOs
let inputSats = BigInt(0);
for (const u of confirmed) {
  const rawTxResp = await fetch(`${esploraBase}/tx/${u.txid}/hex`);
  const rawTx = await rawTxResp.text();
  psbt.addInput({
    hash: u.txid,
    index: u.vout,
    witnessUtxo: {
      value: BigInt(u.value),
      script: bitcoin.address.toOutputScript(TB1P_ADDR, bitcoin.networks.testnet),
    },
    tapInternalKey: xonlyPubKey,
  });
  inputSats += BigInt(u.value);
}

const FEE_SATS = 500n;
const depositAmountSats = inputSats - FEE_SATS;
console.log(`Depositing ${depositAmountSats} sats (${inputSats} - ${FEE_SATS} fee)`);

psbt.addOutput({
  address: vault.p2tr.address,
  value: depositAmountSats,
});

import { createHash } from "crypto";

// Sign all P2TR key-spend inputs
// For P2TR key-spend with no script tree, tweak = taggedHash("TapTweak", xonly_pubkey)
function tapTaggedHash(tag: string, data: Uint8Array): Uint8Array {
  const tagHash = createHash("sha256").update(tag).digest();
  const preimage = Buffer.concat([tagHash, tagHash, Buffer.from(data)]);
  return createHash("sha256").update(preimage).digest();
}
const tapTweak = tapTaggedHash("TapTweak", xonlyPubKey);
// secp256k1 group order
const SECP256K1_N = BigInt("0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141");
const privScalar = BigInt("0x" + PRIV_HEX);
const tweakScalar = BigInt("0x" + Buffer.from(tapTweak).toString("hex"));
const tweakedScalar = (privScalar + tweakScalar) % SECP256K1_N;
const tweakedPriv = Buffer.from(tweakedScalar.toString(16).padStart(64, "0"), "hex");

// Try signing with original private key (address may have been generated without BIP86 tweak)
// schnorr.sign handles internal negate-if-odd automatically
const signer = {
  publicKey: compressedPubKey,
  sign: (hash: Buffer) => Buffer.from(ecc.sign(hash, privKey)),
  // For P2TR key-spend, bitcoinjs-lib passes the SIGHASH directly to signSchnorr
  // Try with original key first; if address has no tweak, signing must use the original key
  signSchnorr: (hash: Buffer) => Buffer.from(schnorr.sign(hash, privKey)),
};

for (let i = 0; i < confirmed.length; i++) {
  psbt.signTaprootInput(i, signer);
}
psbt.finalizeAllInputs();
const btcTxHex = psbt.extractTransaction().toHex();
console.log("BTC tx hex length:", btcTxHex.length);

// Broadcast via Bitcoin JSON-RPC proxy
const broadcastResp = await fetch(`${TACHI_RPC}/`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ jsonrpc: "1.0", id: "deposit", method: "sendrawtransaction", params: [btcTxHex] }),
});
const broadcastResult: any = await broadcastResp.json();
if (broadcastResult.error) {
  throw new Error(`BTC broadcast failed: ${JSON.stringify(broadcastResult.error)}`);
}
const btcTxid = broadcastResult.result;
console.log("BTC deposit txid:", btcTxid);

// --- REGISTER DEPOSIT ON TACHI ---
console.log("\nRegistering deposit on Tachi ledger...");
const nonce = await tachiClient.getNonce(compressedPubKey.toString("hex"));
console.log("Tachi nonce:", nonce);

const depositTx = buildTachiTxDeposit({
  userXOnly: xonlyPubKey,
  amountSats: depositAmountSats,
  nonce: BigInt((nonce as any).nonce ?? 0),
  feeSats: 0n,
});

const userTaprootSigner = {
  publicKey: compressedPubKey,
  sign: (hash: Buffer) => Buffer.from(ecc.sign(hash, privKey)),
  signSchnorr: (hash: Buffer) => Buffer.from(schnorr.sign(hash, privKey)),
};

const signedDepositTx = await signTachiTx(depositTx, userTaprootSigner, "tachi-signet-1");
const depositResult = await broadcastTachiTx(signedDepositTx, {
  url: `${TACHI_RPC}/tachi_txBroadcastSync`,
});
console.log("Tachi deposit broadcast result:", JSON.stringify(depositResult));

// Get VTXO ID
const vtxoId = vtxoIdFromDeposit(signedDepositTx, 0);
console.log("VTXO ID:", vtxoId.toString("hex"));

// Wait for confirmation
console.log("Waiting for VTXO to commit...");
await waitForVtxoCommit(vtxoId, {
  baseUrl: TACHI_RPC,
  overallTimeoutMs: 120_000,
  pollIntervalMs: 2_000,
});
console.log("VTXO committed!");

// Verify
const { vtxos: newVtxos } = await tachiClient.getAddressVtxos(xonlyPubKey.toString("hex"));
console.log("New VTXOs:", JSON.stringify(newVtxos, null, 2));
