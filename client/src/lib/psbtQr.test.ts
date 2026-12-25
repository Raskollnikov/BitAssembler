import { describe, expect, it } from "vitest";
import * as bitcoin from "bitcoinjs-lib";
import { PsbtUrCollector, frameCountFromUr, psbtToUrFrames } from "./psbtQr";
import { txFileToHex } from "./psbtQr";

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

describe("ur:bytes signed tx from Sparrow", () => {
  it("decodes the uppercase single-part frame to raw hex", () => {
    const res = new PsbtUrCollector().addFrame(
      "UR:BYTES/HDUEAOAEAEAEAEADADVWRHSKTYIEMNLFWYJKDMDPWKBDVOATJKBTTOHDDMSBEMDIVASKDRCNIHGAPYGOAYAEAEAEAEAEZCZMZMZMAOBEDIAEAEAEAEAEAECMAEBBNNWZAHTTOSPMLDEYCHFSWDSOFEZODKPFDTBTPEOSDICKAEAEAEAEAEAECMAEBBFTLRVDCWGHAOPRFRWEZMREQDYNWERTSOKSRFMHOXAOFLDYFYAOCXDPOTBDHLNTSKRFJNBKPSSAPEGTBTBYAMQDJYDIJYOYPREYUOSNZMEEYLWTPAWLMNAOCXKILDDWRSTSJYDLSRGYPRFWAXCPHFPTGWRPWKLPBYKTGLDLADMSURCPOEMOUOKOUYADCLAXFGVOVSOSAHVTOEDPTTVLNTMWOXTSSPTEGMCESKWDTESGEEFTVYWKDNGUCPSWMNMHAEAEAEAEZEMSSBTL",
    );
    expect(res.done).toBe(true);
    expect(res.rawHex?.startsWith("02000000000101e5b9c5d4")).toBe(true);
    expect(res.psbtBase64).toBeUndefined();
  });
});

describe("txFileToHex", () => {
  const hex =
    "02000000000101e5b9c5d4648e82ee732e2df40be207730dce582ecb3727e6c52a236549ab55080000000000fdffffff0210270000000000001600149ef205d1a7ad8932173deac945fb24b0290dafa7271e0000000000001600143a84e71b5402b23bedffb5b3f6edc0c978bc90a40247304402202da30b5d9dc5bc6d0aacc2af4d0d1106b3742774a1b232dccdff34f7f0b1e98e02207d892cbfd7742fc351b242032256a94fb6f48511774e2f0197df22a292dc76db01210346e2e8a705e0a22dd1e39d94a4d7c8d3521cc5ead3ca343ae1f42b5322c68e9000000000";
  const enc = new TextEncoder();

  it("reads hex text and raw bytes", () => {
    expect(txFileToHex(enc.encode(hex + "\n"))).toBe(hex);
    expect(txFileToHex(Buffer.from(hex, "hex"))).toBe(hex);
  });

  it("reads a finalized PSBT, binary or base64", () => {
    const tx = bitcoin.Transaction.fromHex(hex);
    const psbt = new bitcoin.Psbt();
    psbt.setVersion(2);
    psbt.addInput({
      hash: tx.ins[0].hash,
      index: tx.ins[0].index,
      sequence: tx.ins[0].sequence,
      witnessUtxo: { script: tx.outs[1].script, value: (typeof tx.outs[0].value === "bigint" ? 20281n : 20281) as never },
    });
    tx.outs.forEach((o) => psbt.addOutput({ script: o.script, value: o.value }));
    const w = tx.ins[0].witness;
    psbt.updateInput(0, {
      finalScriptWitness: Buffer.concat([
        Buffer.from([w.length]),
        ...w.flatMap((i) => [Buffer.from([i.length]), Buffer.from(i)]),
      ]),
    });
    for (const file of [psbt.toBuffer(), enc.encode(psbt.toBase64())]) {
      const out = txFileToHex(file);
      expect(out && bitcoin.Transaction.fromHex(out).getId()).toBe(tx.getId());
    }
  });
});
