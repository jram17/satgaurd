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
import { GUARD_ABI } from "./abis.js";

export interface TxResult {
  status: "allowed" | "rejected";
  txHash: string | null;
  event: "AllowedExecution" | "PolicyViolation";
  reason?: string;
  selector?: string;
  gasUsed?: string;
}

const GUARD_IFACE = new ethers.Interface(GUARD_ABI);

export function buildChainClient() {
  const rpc = process.env.RPC_URL!;
  const privKey = Buffer.from(process.env.PRIVATE_KEY!, "hex");
  const pubKeyHex = Buffer.from(schnorr.getPublicKey(privKey)).toString("hex");
  const client = new TachiClient({ baseUrl: rpc });
  const signer = (sigHash: Uint8Array) => schnorr.sign(sigHash, privKey);

  async function execute(
    target: string,
    functionSignature: string,
    args: string[]
  ): Promise<TxResult> {
    // ABI-encode calldata
    const iface = new ethers.Interface([`function ${functionSignature}`]);
    const fnName = functionSignature.split("(")[0];
    const innerCalldata = iface.encodeFunctionData(fnName, args);
    const calldata = GUARD_IFACE.encodeFunctionData("execute", [target, innerCalldata]);

    // pick VTXOs
    const { vtxos } = await client.getAddressVtxos(pubKeyHex);
    const available = vtxos.filter((v: any) => !v.spent);
    if (available.length === 0) throw new Error("No VTXOs available");

    const GAS_LIMIT = 900_000n;
    const feeSats = maxGasFeeSats({ gasLimit: GAS_LIMIT, gasPrice: 1n });
    let inputSats = 0n;
    const inputs: string[] = [];
    for (const v of available) {
      if (inputSats >= feeSats) break;
      inputs.push(v.id);
      inputSats += BigInt(v.amount);
    }
    const change = inputSats - feeSats;

    const nonce = await client.getEvmNonce(pubKeyHex);
    const tx = buildCallTx({
      inputs,
      outputs: change > 0n ? [{ owner: pubKeyHex, amount: change }] : [],
      pubKey: pubKeyHex,
      nonce,
      gasLimit: GAS_LIMIT,
      gasPrice: 1n,
      to: toBytes(process.env.GUARD_ADDR!),
      data: toBytes(calldata),
    });

    const signed = await signEVMTx(tx, signer);
    const txHash = await evmTxHash(signed);
    await client.sendEvmTx(signed);

    // wait for receipt
    let receipt: any = null;
    for (let i = 0; i < 30; i++) {
      await new Promise(r => setTimeout(r, 2000));
      try {
        receipt = await client.getEvmReceipt(txHash);
        break;
      } catch (e: any) {
        if (e.message?.includes("no evm receipt")) continue;
        throw e;
      }
    }
    if (!receipt) throw new Error(`Timeout waiting for receipt: ${txHash}`);

    return parseReceipt(txHash, receipt);
  }

  return { execute };
}

function parseReceipt(txHash: string, receipt: any): TxResult {
  const logs = receipt.logs ?? [];

  for (const log of logs) {
    try {
      const parsed = GUARD_IFACE.parseLog({
        topics: log.topics ?? [],
        data: log.data ?? "0x",
      });
      if (!parsed) continue;

      if (parsed.name === "AllowedExecution") {
        return {
          status: "allowed",
          txHash,
          event: "AllowedExecution",
          selector: parsed.args.selector,
          gasUsed: parsed.args.gasUsed?.toString(),
        };
      }
      if (parsed.name === "PolicyViolation") {
        return {
          status: "rejected",
          txHash,
          event: "PolicyViolation",
          reason: parsed.args.reason,
          selector: parsed.args.selector,
        };
      }
    } catch { /* not our event */ }
  }

  // fallback: no recognised event
  return {
    status: receipt.status === 1 ? "allowed" : "rejected",
    txHash,
    event: receipt.status === 1 ? "AllowedExecution" : "PolicyViolation",
    reason: "no event decoded",
  };
}
