import { describe, expect, it } from "vitest";
import { DUST_LIMIT, blocksToHuman, opReturnOutputVbytes } from "./fees";

describe("blocksToHuman", () => {
  it("formats durations", () => {
    expect(blocksToHuman(0)).toBe("now");
    expect(blocksToHuman(1)).toBe("~10 min");
    expect(blocksToHuman(6)).toBe("~1 h");
    expect(blocksToHuman(24)).toBe("~4 h");
    expect(blocksToHuman(144)).toBe("~1 day");
    expect(blocksToHuman(288)).toBe("~2 days");
  });
});

describe("opReturnOutputVbytes", () => {
  it("accounts for OP_PUSHDATA", () => {
    expect(opReturnOutputVbytes(10)).toBe(21);
    expect(opReturnOutputVbytes(75)).toBe(86);
    expect(opReturnOutputVbytes(80)).toBe(92);
  });
});

describe("DUST_LIMIT", () => {
  it("has a threshold per script type", () => {
    expect(DUST_LIMIT.p2wpkh).toBe(294);
    expect(DUST_LIMIT.p2pkh).toBe(546);
    expect(DUST_LIMIT.p2tr).toBe(330);
    expect(DUST_LIMIT["p2sh-p2wpkh"]).toBe(540);
  });
});
