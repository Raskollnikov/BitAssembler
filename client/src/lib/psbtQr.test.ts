import { describe, expect, it } from "vitest";
import * as bitcoin from "bitcoinjs-lib";
import { PsbtUrCollector, frameCountFromUr, psbtToUrFrames } from "./psbtQr";

const ADDR = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
const SPK = "0014751e76e8199196d454941c45d1b3a323f1433bd6";

function makePsbtBase64(): string {
  const psbt = new bitcoin.Psbt({ network: bitcoin.networks.bitcoin });
  psbt.addInput({
    hash: "aa".repeat(32),
    index: 0,
    witnessUtxo: { script: Buffer.from(SPK, "hex"), value: 100_000 },
  });
  psbt.addOutput({ address: ADDR, value: 50_000 });
  return psbt.toBase64();
}

describe("psbtToUrFrames / PsbtUrCollector", () => {
  it("round-trips a PSBT through BC-UR", () => {
    const base64 = makePsbtBase64();
    const { frames } = psbtToUrFrames(base64, 100);
    expect(frames.length).toBeGreaterThan(0);
    expect(frames[0].startsWith("ur:")).toBe(true);

    const collector = new PsbtUrCollector();
    let result;
    for (const f of frames) result = collector.addFrame(f);

    expect(result?.done).toBe(true);
    expect(result?.psbtBase64).toBeTruthy();

    const decoded = bitcoin.Psbt.fromBase64(result!.psbtBase64!);
    expect(decoded.txOutputs.length).toBe(1);
    expect(decoded.txOutputs[0].value).toBe(50_000);
  });

  it("rejects non-UR input", () => {
    const collector = new PsbtUrCollector();
    const res = collector.addFrame("not a ur frame");
    expect(res.done).toBe(false);
    expect(res.error).toMatch(/UR/i);
  });
});

describe("frameCountFromUr", () => {
  it("parses total frame count from the header", () => {
    expect(frameCountFromUr("ur:crypto-psbt/2-5/abc")).toBe(5);
    expect(frameCountFromUr("ur:crypto-psbt/1-1/xyz")).toBe(1);
    expect(frameCountFromUr("not a ur")).toBeNull();
  });
});
