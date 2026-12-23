import { describe, expect, it } from "vitest";
import { diffTxHex, inspectTx } from "./txInspect";

const HEX =
  "02000000" +
  "01" +
  "aa".repeat(32) +
  "00000000" +
  "00" +
  "fdffffff" +
  "01" +
  "b882010000000000" +
  "16" +
  "0014751e76e8199196d454941c45d1b3a323f1433bd6" +
  "00000000";

describe("inspectTx", () => {
  it("parses a hand-built legacy tx", () => {
    const tx = inspectTx(HEX);
    expect(tx.version).toBe(2);
    expect(tx.inputs.length).toBe(1);
    expect(tx.outputs.length).toBe(1);
    expect(tx.outputs[0].valueSats).toBe(99_000);
    expect(tx.hasWitness).toBe(false);
  });
});

describe("diffTxHex", () => {
  it("reports no changes for identical hex", () => {
    const diff = diffTxHex(HEX, HEX);
    expect(diff.hasChanges).toBe(false);
  });

  it("highlights one changed byte", () => {
    const modified = HEX.replace("b882010000000000", "b982010000000000");
    const diff = diffTxHex(HEX, modified);
    expect(diff.hasChanges).toBe(true);
    expect(diff.segments.some((s) => s.side === "unsigned")).toBe(true);
    expect(diff.segments.some((s) => s.side === "signed")).toBe(true);
  });
});
