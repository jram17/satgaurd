/**
 * Register the BTC deposit on Tachi ledger.
 * BTC tx already broadcast: a031f37e1c82ae334f2edf55d70bbb4f323aa5ab7d91549de74edeeeed61cfac
 */
import {
  createVault,
  buildTachiTxDeposit,
  signTachiTx,
  broadcastTachiTx,
  vtxoIdFromDeposit,
  waitForVtxoCommit,
} from "@tachibtc/taurus-vault-core";
import * as ecc from "@bitcoinerlab/secp256k1";
import { schnorr, secp256k1 } from "@noble/curves/secp256k1.js";
import { TachiClient } from "@tachibtc/tachi-sdk-ts";

// @ts-ignore
const eccLib: any = ecc;

const PRIV_HEX = "898ab704174bd61d2dcb5346447e4fcfdc06e479c8d25095f83c0c6c9602912d";
const TACHI_RPC = "https://rpc-signet.tachibtc.com";
const BTC_TXID = "a031f37e1c82ae334f2edf55d70bbb4f323aa5ab7d91549de74edeeeed61cfac";
const DEPOSIT_AMOUNT_SATS = 30500n;

const privKey = Buffer.from(PRIV_HEX, "hex");
const xonlyPubKey = Buffer.from(schnorr.getPublicKey(privKey));
const compressedPubKey = Buffer.from(secp256k1.getPublicKey(privKey, true));

console.log("x-only pubkey:", xonlyPubKey.toString("hex"));

const tachiClient = new TachiClient({ baseUrl: TACHI_RPC });

// Check if already has VTXOs
const { vtxos: existing } = await tachiClient.getAddressVtxos(xonlyPubKey.toString("hex"));
console.log("Existing VTXOs:", existing.length);
if (existing.length > 0) {
  console.log("Already have VTXOs:", JSON.stringify(existing, null, 2));
  process.exit(0);
}

// Get nonce
const nonceResp = await tachiClient.getNonce(xonlyPubKey.toString("hex"));
const nonce = BigInt((nonceResp as any).nonce ?? 0);
console.log("Nonce:", nonce);

// Build Tachi deposit tx
const depositTx = buildTachiTxDeposit({
  userXOnly: xonlyPubKey,
  amountSats: DEPOSIT_AMOUNT_SATS,
  nonce,
  feeSats: 1n,
});

// Sign with user's taproot key
const userSigner = {
  publicKey: compressedPubKey,
  sign: (hash: Buffer) => Buffer.from(eccLib.sign(hash, privKey)),
  signSchnorr: (hash: Buffer) => Buffer.from(schnorr.sign(hash, privKey)),
};

const signedTx = await signTachiTx(depositTx, userSigner);  // no chainId = plain sighash matching daemon
console.log("Signed Tachi deposit tx");

// Broadcast to Tachi
const result = await broadcastTachiTx(signedTx, {
  url: `${TACHI_RPC}/tachi_txBroadcastSync`,
});
console.log("Broadcast result:", JSON.stringify(result));

// Get VTXO ID
const vtxoId = vtxoIdFromDeposit(signedTx, 0);
console.log("VTXO ID:", vtxoId.toString("hex"));

// Wait for commit
console.log("Waiting for VTXO commit (up to 2 minutes)...");
await waitForVtxoCommit(vtxoId, {
  baseUrl: TACHI_RPC,
  overallTimeoutMs: 120_000,
  pollIntervalMs: 3_000,
});
console.log("VTXO committed!");

const { vtxos } = await tachiClient.getAddressVtxos(xonlyPubKey.toString("hex"));
console.log("VTXOs:", JSON.stringify(vtxos, null, 2));
