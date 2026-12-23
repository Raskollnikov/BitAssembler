import { describe, expect, it } from "vitest";
import * as bitcoin from "bitcoinjs-lib";
import { ECPairFactory } from "ecpair";
import ecc from "./ecc";
import { decodeWif, isValidAddress, scriptTypeFromHex } from "./validation";

const ECPair = ECPairFactory(ecc);
bitcoin.initEccLib(ecc);

describe("scriptTypeFromHex", () => {
  it("identifies script types", () => {
    expect(scriptTypeFromHex("76a914" + "aa".repeat(20) + "88ac")).toBe(
      "p2pkh",
    );
    expect(scriptTypeFromHex("0014" + "aa".repeat(20))).toBe("p2wpkh");
    expect(scriptTypeFromHex("a914" + "aa".repeat(20) + "87")).toBe(
      "p2sh-p2wpkh",
    );
    expect(scriptTypeFromHex("5120" + "aa".repeat(32))).toBe("p2tr");
    expect(scriptTypeFromHex("0020" + "aa".repeat(32))).toBe("p2wsh");
    expect(scriptTypeFromHex("deadbeef")).toBeNull();
  });
});

describe("isValidAddress", () => {
  it("validates a BIP173 mainnet P2WPKH address", () => {
    const ok = isValidAddress(
      "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
      "mainnet",
    );
    expect(ok.valid).toBe(true);
    expect(ok.scriptType).toBe("p2wpkh");
  });

  it("rejects a bad checksum", () => {
    const bad = isValidAddress(
      "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5",
      "mainnet",
    );
    expect(bad.valid).toBe(false);
  });
});

describe("decodeWif", () => {
  it("derives a compressed P2WPKH primary address", () => {
    const pair = ECPair.makeRandom({ network: bitcoin.networks.bitcoin });
    const wif = pair.toWIF();
    const decoded = decodeWif(wif, "mainnet");
    expect(decoded.compressed).toBe(true);
    expect(decoded.primaryType).toBe("p2wpkh");
    expect(decoded.primaryAddress).toMatch(/^bc1q/);
  });
});
