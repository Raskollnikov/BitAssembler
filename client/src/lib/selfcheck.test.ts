import { describe, expect, it } from "vitest";
import { parseTxHex, selfCheckTx } from "./selfcheck";
import type { Plan } from "./plan";
import type { Utxo } from "./types";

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

const ADDR = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
const SPK = "0014751e76e8199196d454941c45d1b3a323f1433bd6";

const utxo: Utxo = {
  txid: "aa".repeat(32),
  vout: 0,
  valueSats: 100_000,
  confirmations: 6,
  scriptPubKeyHex: SPK,
  address: ADDR,
  selected: true,
};

const plan: Plan = {
  inputSumSats: 100_000,
  recipientsSumSats: 99_000,
  outputSumSats: 99_000,
  feeSats: 1_000,
  changeSats: 0,
  pendingChangeSats: 0,
  changeMissing: false,
  vsize: 82,
  effectiveSatPerVb: 1_000 / 82,
  outputs: [
    {
      address: ADDR,
      valueSats: 99_000,
      kind: "recipient",
      scriptType: "p2wpkh",
    },
  ],
  opReturnBytes: 0,
  opReturnScriptHex: null,
  selectedCount: 1,
  changeDroppedToFee: false,
  maxSend: false,
  warnings: [],
  errors: [],
  keyErrors: [],
};

describe("parseTxHex", () => {
  it("parses version, inputs, outputs, locktime", () => {
    const tx = parseTxHex(HEX);
    expect(tx.version).toBe(2);
    expect(tx.inputs.length).toBe(1);
    expect(tx.outputs.length).toBe(1);
    expect(tx.outputs[0].valueSats).toBe(99_000);
    expect(tx.locktime).toBe(0);
    expect(tx.hasWitness).toBe(false);
    expect(tx.totalBytes).toBe(82);
    expect(tx.vsize).toBe(82);
  });
});

describe("selfCheckTx", () => {
  const args = {
    rawHex: HEX,
    plan,
    selectedUtxos: [utxo],
    network: "mainnet" as const,
    satPerVb: 5,
    rbf: true,
    unsigned: false,
  };

  it("passes on a matching tx", () => {
    const res = selfCheckTx(args);
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.actualFeeSats).toBe(1_000);
    expect(res.parsed?.vsize).toBe(82);
  });

  it("rejects a tampered output value", () => {
    const bad = HEX.replace("b882010000000000", "b982010000000000");
    const res = selfCheckTx({ ...args, rawHex: bad });
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => /value/i.test(e))).toBe(true);
  });
});
