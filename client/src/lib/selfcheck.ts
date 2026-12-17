import type { Network, Utxo } from "./types";
import type { Plan } from "./plan";
import { toOutputScriptHex } from "./validation";

export interface ParsedInput {
  txid: string;
  vout: number;
  scriptSig: string;
  sequence: number;
}
export interface ParsedOutput {
  valueSats: number;
  scriptHex: string;
}
export interface ParsedTx {
  version: number;
  locktime: number;
  inputs: ParsedInput[];
  outputs: ParsedOutput[];
  hasWitness: boolean;
  weight: number;
  vsize: number;
  totalBytes: number;
}

export function parseTxHex(hex: string): ParsedTx {
  const buf = Buffer.from(hex, "hex");
  let o = 0;
  const need = (n: number) => {
    if (o + n > buf.length) throw new Error("Unexpected end of tx");
  };
  const u8 = () => {
    need(1);
    return buf[o++];
  };
  const u16 = () => {
    need(2);
    const v = buf.readUInt16LE(o);
    o += 2;
    return v;
  };
  const u32 = () => {
    need(4);
    const v = buf.readUInt32LE(o);
    o += 4;
    return v;
  };
  const u64 = () => {
    need(8);
    const v = buf.readBigUInt64LE(o);
    o += 8;
    return Number(v);
  };
  const varint = () => {
    const f = u8();
    if (f < 0xfd) return f;
    if (f === 0xfd) return u16();
    if (f === 0xfe) return u32();
    need(8);
    const v = buf.readBigUInt64LE(o);
    o += 8;
    return Number(v);
  };
  const sliceHex = (n: number) => {
    need(n);
    const s = buf.slice(o, o + n).toString("hex");
    o += n;
    return s;
  };

  const version = u32();
  let hasWitness = false;
  if (buf[o] === 0x00 && buf[o + 1] === 0x01) {
    hasWitness = true;
    o += 2;
  }

  const inCount = varint();
  const inputs: ParsedInput[] = [];
  for (let i = 0; i < inCount; i++) {
    need(32);
    const txid = Buffer.from(buf.slice(o, o + 32))
      .reverse()
      .toString("hex");
    o += 32;
    const vout = u32();
    const scriptLen = varint();
    const scriptSig = sliceHex(scriptLen);
    const sequence = u32();
    inputs.push({ txid, vout, scriptSig, sequence });
  }

  const outCount = varint();
  const outputs: ParsedOutput[] = [];
  for (let i = 0; i < outCount; i++) {
    const valueSats = u64();
    const scriptLen = varint();
    const scriptHex = sliceHex(scriptLen);
    outputs.push({ valueSats, scriptHex });
  }

  const witnessStart = o;
  if (hasWitness) {
    for (let i = 0; i < inCount; i++) {
      const items = varint();
      for (let j = 0; j < items; j++) {
        const len = varint();
        sliceHex(len);
      }
    }
  }
  const witnessEnd = o;
  const locktime = u32();
  if (o !== buf.length) throw new Error("Trailing bytes in tx");

  const totalBytes = buf.length;
  let weight: number;
  if (hasWitness) {
    const baseSize = 4 + (witnessStart - 6) + 4;
    weight = baseSize * 4 + 2 + (witnessEnd - witnessStart);
  } else {
    weight = totalBytes * 4;
  }
  const vsize = Math.ceil(weight / 4);

  return {
    version,
    locktime,
    inputs,
    outputs,
    hasWitness,
    weight,
    vsize,
    totalBytes,
  };
}

export interface SelfCheckResult {
  ok: boolean;
  errors: string[];
  parsed: ParsedTx | null;
  inputSumSats: number;
  outputSumSats: number;
  actualFeeSats: number;
  actualSatPerVb: number;
  underpaid: boolean;
}

export function selfCheckTx(args: {
  rawHex: string;
  plan: Plan;
  selectedUtxos: Utxo[];
  network: Network;
  satPerVb: number;
  rbf: boolean;
  unsigned?: boolean;
}): SelfCheckResult {
  const errors: string[] = [];
  let parsed: ParsedTx | null = null;
  try {
    parsed = parseTxHex(args.rawHex);
  } catch (e: any) {
    return {
      ok: false,
      errors: ["Parse failed: " + e.message],
      parsed: null,
      inputSumSats: 0,
      outputSumSats: 0,
      actualFeeSats: 0,
      actualSatPerVb: 0,
      underpaid: false,
    };
  }

  const prev = new Map(
    args.selectedUtxos.map((u) => [`${u.txid}:${u.vout}`, u]),
  );
  let inputSumSats = 0;
  for (const inp of parsed.inputs) {
    const u = prev.get(`${inp.txid}:${inp.vout}`);
    if (!u)
      errors.push(
        `Input ${inp.txid.slice(0, 8)}…:${inp.vout} not in selected UTXOs`,
      );
    else inputSumSats += u.valueSats;
    const expectedSeq = args.rbf ? 0xfffffffd : 0xfffffffe;
    if (inp.sequence !== expectedSeq) {
      errors.push(
        `Input sequence ${inp.sequence.toString(16)} != expected ${expectedSeq.toString(16)}`,
      );
    }
  }
  if (parsed.inputs.length !== args.selectedUtxos.length)
    errors.push("Input count mismatch");

  if (parsed.version !== 2) errors.push(`Version ${parsed.version} != 2`);
  if (parsed.locktime !== 0) errors.push(`Locktime ${parsed.locktime} != 0`);

  const outputSumSats = parsed.outputs.reduce((s, o) => s + o.valueSats, 0);
  if (parsed.outputs.length !== args.plan.outputs.length) {
    errors.push(
      `Output count ${parsed.outputs.length} != planned ${args.plan.outputs.length}`,
    );
  } else {
    args.plan.outputs.forEach((po, i) => {
      const ao = parsed!.outputs[i];
      if (ao.valueSats !== po.valueSats)
        errors.push(
          `Output ${i} value ${ao.valueSats} != planned ${po.valueSats}`,
        );
      const expectedScript =
        po.kind === "op_return"
          ? po.scriptHex!
          : toOutputScriptHex(po.address!, args.network);
      if (ao.scriptHex.toLowerCase() !== expectedScript.toLowerCase()) {
        errors.push(`Output ${i} script mismatch`);
      }
    });
  }

  const actualFeeSats = inputSumSats - outputSumSats;
  if (actualFeeSats !== args.plan.feeSats) {
    errors.push(
      `Actual fee ${actualFeeSats} != planned fee ${args.plan.feeSats}`,
    );
  }

  const required = Math.max(
    Math.ceil((parsed.weight / 4) * args.satPerVb * 0.99),
    parsed.vsize,
  );
  const underpaid = args.unsigned ? false : actualFeeSats < required;
  if (underpaid) {
    errors.push(
      `Underpaid: fee ${actualFeeSats} < required ${required} (vsize ${parsed.vsize}, rate ${args.satPerVb})`,
    );
  }

  const actualSatPerVb = args.unsigned
    ? 0
    : parsed.vsize > 0
      ? actualFeeSats / parsed.vsize
      : 0;
  return {
    ok: errors.length === 0,
    errors,
    parsed,
    inputSumSats,
    outputSumSats,
    actualFeeSats,
    actualSatPerVb,
    underpaid,
  };
}

export interface VerifyImportedResult {
  ok: boolean;
  errors: string[];
  parsed: ParsedTx | null;
  inputSumSats: number;
  outputSumSats: number;
  actualFeeSats: number;
  actualSatPerVb: number;
}

export function verifyTxAgainstPlan(args: {
  rawHex: string;
  plan: Plan;
  selectedUtxos: Utxo[];
  network: Network;
}): VerifyImportedResult {
  const errors: string[] = [];
  let parsed: ParsedTx | null = null;
  try {
    parsed = parseTxHex(args.rawHex);
  } catch (e: any) {
    return {
      ok: false,
      errors: ["Parse failed: " + e.message],
      parsed: null,
      inputSumSats: 0,
      outputSumSats: 0,
      actualFeeSats: 0,
      actualSatPerVb: 0,
    };
  }

  if (args.plan.errors.length > 0)
    errors.push(
      "Current form has blocking plan errors: " + args.plan.errors[0],
    );
  if (args.plan.pendingChangeSats > 0)
    errors.push(
      "Current plan has change missing; resolve change address before importing",
    );

  const wantIn = args.selectedUtxos.map((u) => `${u.txid}:${u.vout}`).sort();
  const gotIn = parsed.inputs.map((i) => `${i.txid}:${i.vout}`).sort();
  if (JSON.stringify(wantIn) !== JSON.stringify(gotIn)) {
    errors.push("PSBT inputs do not match currently selected UTXOs");
  }

  const expectedOutputs = args.plan.outputs
    .map((o) => {
      const scriptHex =
        o.kind === "op_return"
          ? o.scriptHex!
          : toOutputScriptHex(o.address!, args.network);
      return `${scriptHex.toLowerCase()}:${o.valueSats}`;
    })
    .sort();
  const gotOutputs = parsed.outputs
    .map((o) => `${o.scriptHex.toLowerCase()}:${o.valueSats}`)
    .sort();
  if (JSON.stringify(expectedOutputs) !== JSON.stringify(gotOutputs)) {
    errors.push("PSBT outputs do not match the current recipients/change plan");
  }

  const inputSumSats = args.selectedUtxos.reduce((s, u) => s + u.valueSats, 0);
  const outputSumSats = parsed.outputs.reduce((s, o) => s + o.valueSats, 0);
  const actualFeeSats = inputSumSats - outputSumSats;
  if (actualFeeSats !== args.plan.feeSats) {
    errors.push(
      `PSBT fee ${actualFeeSats} != planned fee ${args.plan.feeSats}`,
    );
  }

  const actualSatPerVb = parsed.vsize > 0 ? actualFeeSats / parsed.vsize : 0;
  return {
    ok: errors.length === 0,
    errors,
    parsed,
    inputSumSats,
    outputSumSats,
    actualFeeSats,
    actualSatPerVb,
  };
}
