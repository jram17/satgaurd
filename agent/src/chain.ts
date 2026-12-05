import { ethers } from "ethers";
import { GUARD_ABI } from "./abis.js";

export interface TxResult {
  status: "allowed" | "rejected";
  txHash: string | null;
  event: "AllowedExecution" | "PolicyViolation";
  reason?: string;      // set on rejection
  selector?: string;
  gasUsed?: string;     // set on success
}

const GUARD_IFACE = new ethers.Interface(GUARD_ABI);

export function buildChainClient() {
  const provider = new ethers.JsonRpcProvider(process.env.RPC_URL);
  const wallet = new ethers.Wallet(process.env.PRIVATE_KEY!, provider);
  const guard = new ethers.Contract(process.env.GUARD_ADDR!, GUARD_ABI, wallet);

  async function execute(
    target: string,
    functionSignature: string,
    args: string[]
  ): Promise<TxResult> {
    // ABI-encode calldata from signature + args
    const iface = new ethers.Interface([`function ${functionSignature}`]);
    const fnName = functionSignature.split("(")[0];
    const calldata = iface.encodeFunctionData(fnName, args);

    const feeData = await provider.getFeeData();
    // millisats/gas on Tachi — floor at 1
    const gasPrice = feeData.gasPrice && feeData.gasPrice > 1n ? feeData.gasPrice : 1n;

    try {
      const tx = await guard.execute(target, calldata, {
        gasLimit: 900_000n,
        gasPrice,
      });
      const receipt = await tx.wait();
      const ev = parseLogs(receipt!.logs, "AllowedExecution");
      return {
        status: "allowed",
        txHash: tx.hash,
        event: "AllowedExecution",
        selector: ev?.selector ?? null,
        gasUsed: ev?.gasUsed?.toString() ?? null,
      };
    } catch (err: any) {
      // tx reverted — ethers throws before giving logs, so re-fetch receipt by hash
      const txHash: string | null =
        err?.receipt?.hash ?? err?.transactionHash ?? null;

      let ev = null;
      if (txHash) {
        const receipt = await provider.getTransactionReceipt(txHash);
        ev = receipt ? parseLogs(receipt.logs, "PolicyViolation") : null;
      }

      return {
        status: "rejected",
        txHash,
        event: "PolicyViolation",
        reason: ev?.reason ?? decodeRevertReason(err),
        selector: ev?.selector ?? null,
      };
    }
  }

  return { execute, wallet };
}

function parseLogs(logs: readonly ethers.Log[], eventName: string) {
  for (const log of logs) {
    try {
      const parsed = GUARD_IFACE.parseLog(log);
      if (parsed?.name === eventName) return parsed.args;
    } catch { /* not our event */ }
  }
  return null;
}

function decodeRevertReason(err: any): string {
  try {
    const data: string = err?.data ?? err?.error?.data ?? "";
    if (data && data.length > 10) {
      return ethers.AbiCoder.defaultAbiCoder().decode(
        ["string"],
        "0x" + data.slice(10)
      )[0];
    }
  } catch { /* ignore */ }
  return err?.message ?? "unknown revert";
}
