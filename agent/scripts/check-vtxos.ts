import { TachiClient, evmAddressFromPubKey } from "@tachibtc/tachi-sdk-ts";
import { schnorr } from "@noble/curves/secp256k1.js";

const PRIV_HEX = process.env.PRIVATE_KEY!;
const privKey = Buffer.from(PRIV_HEX, "hex");
const pubKey = Buffer.from(schnorr.getPublicKey(privKey)).toString("hex");

console.log("pubKey:", pubKey);
console.log("evmAddress:", evmAddressFromPubKey(pubKey));

const client = new TachiClient({ baseUrl: "https://rpc-signet.tachibtc.com" });

const health = await client.getHealth();
console.log("health:", health);

const { vtxos } = await client.getAddressVtxos(pubKey);
console.log("VTXOs count:", vtxos.length);
console.log("VTXOs:", JSON.stringify(vtxos, null, 2));

const balance = await client.getBalance(pubKey);
console.log("balance:", balance);
