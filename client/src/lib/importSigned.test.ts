import { describe, it, expect } from "vitest";
import * as bitcoin from "bitcoinjs-lib";
import { parseSigned } from "./parseSigned";
import { useApp } from "../store";

const hex =
  "02000000000101e5b9c5d4648e82ee732e2df40be207730dce582ecb3727e6c52a236549ab55080000000000fdffffff0210270000000000001600149ef205d1a7ad8932173deac945fb24b0290dafa7271e0000000000001600143a84e71b5402b23bedffb5b3f6edc0c978bc90a40247304402202da30b5d9dc5bc6d0aacc2af4d0d1106b3742774a1b232dccdff34f7f0b1e98e02207d892cbfd7742fc351b242032256a94fb6f48511774e2f0197df22a292dc76db01210346e2e8a705e0a22dd1e39d94a4d7c8d3521cc5ead3ca343ae1f42b5322c68e9000000000";
const enc = new TextEncoder();

describe("parseSigned", () => {
  it("reads a raw tx as hex text or bytes", () => {
    for (const x of [hex, enc.encode(hex + "\n"), Buffer.from(hex, "hex")]) {
      expect(parseSigned(x).rawHex).toBe(hex);
    }
  });

  it("rejects unsigned and unknown data", () => {
    const tx = bitcoin.Transaction.fromHex(hex);
    tx.ins[0].witness = [];
    expect(() => parseSigned(tx.toHex())).toThrow("not signed");
    expect(() => parseSigned("hello")).toThrow("Not a PSBT");
  });
});

describe("importSigned without a plan", () => {
  it("loads the tx as unverified", async () => {
    const res = await useApp.getState().importSigned(hex);
    expect(res).toEqual({ ok: true });
    expect(useApp.getState().draft?.rawHex).toBe(hex);
    expect(useApp.getState().draft?.selfCheck).toBeNull();
  });

  it("clears the previous draft when an import fails", async () => {
    const res = await useApp.getState().importSigned("garbage");
    expect(res.ok).toBe(false);
    expect(useApp.getState().draft).toBeNull();
  });
});
