import { describe, expect, it } from "vitest";
import { btcToSats, computePlan, satsFromRecipient } from "./plan";
import type { Utxo } from "./types";

const ADDR = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
const SPK = "0014751e76e8199196d454941c45d1b3a323f1433bd6";

function utxo(valueSats: number, selected = true): Utxo {
  return {
    txid: "aa".repeat(32),
    vout: 0,
    valueSats,
    confirmations: 6,
    scriptPubKeyHex: SPK,
    address: ADDR,
    selected,
  };
}

describe("btcToSats", () => {
  it("parses without float drift", () => {
    expect(btcToSats("0.1")).toBe(10_000_000);
    expect(btcToSats("0.00000001")).toBe(1);
    expect(btcToSats("1.23456789")).toBe(123_456_789);
    expect(btcToSats("abc")).toBeNull();
    expect(btcToSats("0.000000001")).toBeNull();
  });
});

describe("satsFromRecipient", () => {
  it("handles MAX, BTC, SATS", () => {
    expect(
      satsFromRecipient({
        id: "1",
        address: ADDR,
        amount: "MAX",
        unit: "SATS",
      }),
    ).toBe(0);
    expect(
      satsFromRecipient({
        id: "1",
        address: ADDR,
        amount: "0.001",
        unit: "BTC",
      }),
    ).toBe(100_000);
    expect(
      satsFromRecipient({
        id: "1",
        address: ADDR,
        amount: "50000",
        unit: "SATS",
      }),
    ).toBe(50_000);
  });
});

describe("computePlan — conservation + fee math", () => {
  const base = {
    network: "mainnet" as const,
    opReturn: null,
    rbf: true,
    changeAddress: ADDR,
    wif: null,
  };

  it("basic send conserves: input = outputs + fee", () => {
    const plan = computePlan({
      ...base,
      utxos: [utxo(100_000)],
      recipients: [{ id: "r1", address: ADDR, amount: "50000", unit: "SATS" }],
      satPerVb: 5,
    });
    expect(plan.errors).toEqual([]);
    expect(plan.inputSumSats).toBe(100_000);
    expect(plan.feeSats).toBe(703);
    expect(plan.changeSats).toBe(49_297);
    expect(plan.outputSumSats + plan.feeSats).toBe(100_000);
  });

  it("sub-dust change is folded into fee", () => {
    const plan = computePlan({
      ...base,
      utxos: [utxo(100_000)],
      recipients: [{ id: "r1", address: ADDR, amount: "99700", unit: "SATS" }],
      satPerVb: 1,
    });
    expect(plan.changeDroppedToFee).toBe(true);
    expect(plan.changeSats).toBe(0);
    expect(plan.feeSats).toBe(300);
    expect(plan.outputSumSats + plan.feeSats).toBe(100_000);
  });

  it("MAX recipient sweeps everything after fee (no change output)", () => {
    const plan = computePlan({
      ...base,
      utxos: [utxo(100_000)],
      recipients: [{ id: "r1", address: ADDR, amount: "MAX", unit: "SATS" }],
      satPerVb: 5,
    });
    expect(plan.maxSend).toBe(true);
    expect(plan.changeSats).toBe(0);
    expect(plan.feeSats).toBe(548);
    expect(plan.recipientsSumSats).toBe(99_452);
    expect(plan.inputSumSats).toBe(plan.recipientsSumSats + plan.feeSats);
  });

  it("empty inputs → blocking error", () => {
    const plan = computePlan({
      ...base,
      utxos: [],
      recipients: [{ id: "r1", address: ADDR, amount: "50000", unit: "SATS" }],
      satPerVb: 5,
    });
    expect(plan.errors.length).toBeGreaterThan(0);
    expect(plan.errors[0]).toMatch(/Select at least one UTXO/);
  });
});
