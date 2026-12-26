import * as bitcoin from "bitcoinjs-lib";
import { psbtToRawHex } from "./psbtQr";

export type Signed = { rawHex: string; psbtBase64: string };

export function parseSigned(input: Uint8Array | string): Signed {
  let bytes = Buffer.from(input);
  const text = bytes.toString("utf8").trim();
  if (text.startsWith("cHNidP")) {
    bytes = Buffer.from(text.replace(/\s+/g, ""), "base64");
  } else if (/^(0x)?[0-9a-fA-F\s]+$/.test(text)) {
    const hex = text.replace(/^0x/, "").replace(/\s+/g, "");
    if (hex.length % 2) throw new Error("Odd-length hex");
    bytes = Buffer.from(hex, "hex");
  }

  if (bytes.subarray(0, 5).toString("hex") === "70736274ff") {
    const psbtBase64 = bytes.toString("base64");
    const rawHex = psbtToRawHex(psbtBase64);
    if (!rawHex) throw new Error("PSBT is not fully signed");
    return { rawHex, psbtBase64 };
  }

  let tx: bitcoin.Transaction;
  try {
    tx = bitcoin.Transaction.fromBuffer(bytes);
  } catch {
    throw new Error("Not a PSBT or a transaction");
  }
  if (tx.ins.some((i) => !i.script.length && !i.witness.length)) {
    throw new Error("Transaction is not signed");
  }
  return { rawHex: tx.toHex(), psbtBase64: "" };
}
