import { describe, expect, it } from "vitest";
import * as bitcoin from "bitcoinjs-lib";
import { inspectPsbt } from "./psbtInspect";

const ADDR = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
const SPK = "0014751e76e8199196d454941c45d1b3a323f1433bd6";

describe("inspectPsbt", () => {
  it("parses a PSBT and reports txid + fee", () => {
    const psbt = new bitcoin.Psbt({ network: bitcoin.networks.bitcoin });
    psbt.addInput({
      hash: "aa".repeat(32),
      index: 0,
      witnessUtxo: { script: Buffer.from(SPK, "hex"), value: 100_000 },
    });
    psbt.addOutput({ address: ADDR, value: 99_000 });

    const info = inspectPsbt(psbt.toBase64());
    expect(info.txid).toMatch(/^[0-9a-f]{64}$/);
    expect(info.inputCount).toBe(1);
    expect(info.outputCount).toBe(1);
    expect(info.feeSats).toBe(1_000);
    expect(info.globalEntries.some((e) => e.key === "unsigned_tx")).toBe(true);
    expect(info.inputEntries[0].some((e) => e.key === "witness_utxo")).toBe(true);
  });
});