import { scriptTypeFromHex } from "./validation";
import type { ScriptType } from "./types";

export type FieldKind =
  | "version"
  | "marker_flag"
  | "input_count"
  | "input_outpoint"
  | "input_script_len"
  | "input_script"
  | "input_sequence"
  | "output_count"
  | "output_value"
  | "output_script_len"
  | "output_script"
  | "witness_count"
  | "witness_item_len"
  | "witness_item"
  | "locktime";

export interface FieldSegment {
  kind: FieldKind;
  label: string;
  description: string;
  hex: string;
  start: number;
  end: number;
  index?: number;
}

export interface InspectedInput {
  index: number;
  txid: string;
  vout: number;
  scriptSigHex: string;
  sequence: number;
  witnessItems: string[];
}

export interface InspectedOutput {
  index: number;
  valueSats: number;
  scriptHex: string;
  scriptType: ScriptType | null;
  scriptDescription: string;
}

export interface InspectedTx {
  hex: string;
  segments: FieldSegment[];
  version: number;
  hasWitness: boolean;
  locktime: number;
  inputs: InspectedInput[];
  outputs: InspectedOutput[];
  totalBytes: number;
  weight: number;
  vsize: number;
  isSigned: boolean;
}

export interface DiffSegment {
  side: "both" | "unsigned" | "signed";
  hex: string;
}

export interface TxDiff {
  segments: DiffSegment[];
  unsignedBytes: number;
  signedBytes: number;
  addedBytes: number;
  commonPrefixBytes: number;
  commonSuffixBytes: number;
  hasChanges: boolean;
}

function readVarInt(buf: Buffer, off: number): { value: number; size: number } {
  const f = buf[off];
  if (f < 0xfd) return { value: f, size: 1 };
  if (f === 0xfd) return { value: buf.readUInt16LE(off + 1), size: 3 };
  if (f === 0xfe) return { value: buf.readUInt32LE(off + 1), size: 5 };
  return { value: Number(buf.readBigUInt64LE(off + 1)), size: 9 };
}

function describeScript(hex: string): { type: ScriptType | null; text: string } {
  if (!hex) return { type: null, text: "Empty script - not spendable" };
  if (hex.startsWith("6a")) {
    return {
      type: null,
      text: "OP_RETURN - embedded data (provably unspendable)",
    };
  }
  const t = scriptTypeFromHex(hex);
  switch (t) {
    case "p2pkh":
      return { type: t, text: "P2PKH - pay to legacy address (1...)" };
    case "p2wpkh":
      return { type: t, text: "P2WPKH - native SegWit v0 (bc1q...)" };
    case "p2sh-p2wpkh":
      return {
        type: t,
        text: "P2SH - pay to script hash (3...); often P2SH-P2WPKH or multisig",
      };
    case "p2wsh":
      return { type: t, text: "P2WSH - SegWit script hash (multisig / contract)" };
    case "p2tr":
      return { type: t, text: "P2TR - Taproot (bc1p...)" };
    default:
      return {
        type: null,
        text: `Unrecognized script (${hex.length / 2} bytes)`,
      };
  }
}

function describeSequence(seq: number): string {
  if (seq === 0xffffffff) return "0xffffffff - final; no locktime, no RBF";
  if (seq === 0xfffffffe) return "0xfffffffe - locktime active, no RBF";
  if (seq === 0xfffffffd) return "0xfffffffd - signals BIP125 Replace-By-Fee";
  return `0x${seq.toString(16).padStart(8, "0")} - custom (< 0xfffffffe); signals RBF and may encode BIP68 relative locktime`;
}

function describeLocktime(v: number): string {
  if (v === 0) return "0 - absolute locktime disabled";
  if (v < 500_000_000) {
    return `Block height ${v.toLocaleString()} - tx is not valid before block ${v.toLocaleString()}`;
  }
  const d = new Date(v * 1000);
  return `Unix timestamp ${v} (${d.toISOString()}) - tx is not valid before this time`;
}

function describeVersion(v: number): string {
  if (v === 1) {
    return "Version 1 - original tx format; disables BIP68 relative locktime and BIP125 RBF";
  }
  if (v === 2) {
    return "Version 2 - enables BIP68 relative locktime and BIP125 RBF signalling";
  }
  return `Version ${v} - non-standard`;
}

function isValidHex(s: string): boolean {
  return s.length > 0 && s.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(s);
}

export function inspectTx(hex: string): InspectedTx {
  const clean = (hex.startsWith("0x") ? hex.slice(2) : hex).trim().toLowerCase();
  if (!isValidHex(clean)) throw new Error("Hex is not valid (must be even-length 0-9a-f)");

  const buf = Buffer.from(clean, "hex");
  if (buf.length < 10) throw new Error("Hex too short to be a Bitcoin transaction");

  const segments: FieldSegment[] = [];
  let o = 0;

  const push = (
    kind: FieldKind,
    label: string,
    description: string,
    size: number,
    index?: number,
  ) => {
    const slice = buf.slice(o, o + size);
    segments.push({
      kind,
      label,
      description,
      hex: slice.toString("hex"),
      start: o,
      end: o + size,
      ...(index !== undefined ? { index } : {}),
    });
    o += size;
  };

  const version = buf.readUInt32LE(o);
  push("version", "version", describeVersion(version), 4);

  let hasWitness = false;
  if (buf[o] === 0x00 && buf[o + 1] === 0x01) {
    hasWitness = true;
    push(
      "marker_flag",
      "marker + flag",
      "Marker 0x00 + flag 0x01 - SegWit witness data follows",
      2,
    );
  }

  const inCountVi = readVarInt(buf, o);
  push(
    "input_count",
    "input count",
    `${inCountVi.value} input${inCountVi.value === 1 ? "" : "s"}`,
    inCountVi.size,
  );

  const inputs: InspectedInput[] = [];
  for (let i = 0; i < inCountVi.value; i++) {
    const txidBytes = buf.slice(o, o + 32);
    const txid = Buffer.from(txidBytes).reverse().toString("hex");
    const vout = buf.readUInt32LE(o + 32);
    push(
      "input_outpoint",
      `input[${i}] outpoint`,
      `Spends output #${vout} of transaction ${txid.slice(0, 12)}…${txid.slice(-6)}`,
      36,
      i,
    );

    const slVi = readVarInt(buf, o);
    push(
      "input_script_len",
      `input[${i}] scriptSig length`,
      `${slVi.value} byte${slVi.value === 1 ? "" : "s"}`,
      slVi.size,
      i,
    );
    const scriptSigHex = slVi.value > 0 ? buf.slice(o, o + slVi.value).toString("hex") : "";
    const scriptSigDesc =
      slVi.value === 0
        ? "Empty scriptSig - input not yet signed, or SegWit (witness carries signature)"
        : `scriptSig (${slVi.value} bytes) - signature and/or redeem script for legacy / P2SH inputs`;
    push("input_script", `input[${i}] scriptSig`, scriptSigDesc, slVi.value, i);

    const sequence = buf.readUInt32LE(o);
    push(
      "input_sequence",
      `input[${i}] sequence`,
      describeSequence(sequence),
      4,
      i,
    );

    inputs.push({
      index: i,
      txid,
      vout,
      scriptSigHex,
      sequence,
      witnessItems: [],
    });
  }

  const outCountVi = readVarInt(buf, o);
  push(
    "output_count",
    "output count",
    `${outCountVi.value} output${outCountVi.value === 1 ? "" : "s"}`,
    outCountVi.size,
  );

  const outputs: InspectedOutput[] = [];
  for (let i = 0; i < outCountVi.value; i++) {
    const valueSats = Number(buf.readBigUInt64LE(o));
    const valDesc =
      valueSats === 0
        ? "0 sats - zero-value output (typically OP_RETURN)"
        : `${valueSats.toLocaleString()} sats (${(valueSats / 1e8).toFixed(8)} BTC)`;
    push("output_value", `output[${i}] value`, valDesc, 8, i);

    const slVi = readVarInt(buf, o);
    push(
      "output_script_len",
      `output[${i}] scriptPubKey length`,
      `${slVi.value} byte${slVi.value === 1 ? "" : "s"}`,
      slVi.size,
      i,
    );
    const scriptHex = slVi.value > 0 ? buf.slice(o, o + slVi.value).toString("hex") : "";
    const d = describeScript(scriptHex);
    push("output_script", `output[${i}] scriptPubKey`, d.text, slVi.value, i);

    outputs.push({
      index: i,
      valueSats,
      scriptHex,
      scriptType: d.type,
      scriptDescription: d.text,
    });
  }

  let witnessBytes = 0;
  if (hasWitness) {
    const wStart = o;
    for (let i = 0; i < inputs.length; i++) {
      const wiVi = readVarInt(buf, o);
      push(
        "witness_count",
        `input[${i}] witness stack count`,
        wiVi.value === 0
          ? "Empty witness stack - no witness data for this input"
          : `${wiVi.value} witness item${wiVi.value === 1 ? "" : "s"}`,
        wiVi.size,
        i,
      );
      for (let j = 0; j < wiVi.value; j++) {
        const lenVi = readVarInt(buf, o);
        push(
          "witness_item_len",
          `input[${i}] witness[${j}] length`,
          `${lenVi.value} byte${lenVi.value === 1 ? "" : "s"}`,
          lenVi.size,
          i,
        );
        const itemHex = lenVi.value > 0 ? buf.slice(o, o + lenVi.value).toString("hex") : "";
        let itemDesc = "Witness data element";
        if (j === 0 && lenVi.value >= 70 && lenVi.value <= 73) {
          itemDesc = "Signature (DER ECDSA)";
        } else if (j === 0 && lenVi.value === 64) {
          itemDesc = "Signature (Schnorr, 64 bytes)";
        } else if (j === 1 && lenVi.value === 33) {
          itemDesc = "Compressed public key";
        } else if (j === 1 && lenVi.value === 65) {
          itemDesc = "Uncompressed public key";
        }
        push("witness_item", `input[${i}] witness[${j}]`, itemDesc, lenVi.value, i);
        inputs[i].witnessItems.push(itemHex);
      }
    }
    witnessBytes = o - wStart;
  }

  const locktime = buf.readUInt32LE(o);
  push("locktime", "locktime", describeLocktime(locktime), 4);

  const totalBytes = buf.length;
  const weight = hasWitness
    ? (totalBytes - 2 - witnessBytes) * 3 + totalBytes
    : totalBytes * 4;
  const vsize = Math.ceil(weight / 4);

  const isSigned = inputs.some(
    (inp) => inp.scriptSigHex.length > 0 || inp.witnessItems.length > 0,
  );

  return {
    hex: clean,
    segments,
    version,
    hasWitness,
    locktime,
    inputs,
    outputs,
    totalBytes,
    weight,
    vsize,
    isSigned,
  };
}

export function diffTxHex(unsignedHex: string, signedHex: string): TxDiff {
  const clean = (s: string) => (s.startsWith("0x") ? s.slice(2) : s).trim().toLowerCase();
  const a = clean(unsignedHex);
  const b = clean(signedHex);
  if (!isValidHex(a) || !isValidHex(b)) {
    throw new Error("Hex is not valid (must be even-length 0-9a-f)");
  }
  const ab = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");

  let start = 0;
  while (start < ab.length && start < bb.length && ab[start] === bb[start]) start++;
  let endA = ab.length;
  let endB = bb.length;
  while (endA > start && endB > start && ab[endA - 1] === bb[endB - 1]) {
    endA--;
    endB--;
  }

  const toHex = (buf: Buffer, s: number, e: number) => buf.slice(s, e).toString("hex");
  const segments: DiffSegment[] = [];
  if (start > 0) segments.push({ side: "both", hex: toHex(ab, 0, start) });
  if (endA > start) segments.push({ side: "unsigned", hex: toHex(ab, start, endA) });
  if (endB > start) segments.push({ side: "signed", hex: toHex(bb, start, endB) });
  if (endA < ab.length) segments.push({ side: "both", hex: toHex(ab, endA, ab.length) });

  const commonSuffixBytes = ab.length - endA;
  const hasChanges = segments.some((s) => s.side !== "both");

  return {
    segments,
    unsignedBytes: ab.length,
    signedBytes: bb.length,
    addedBytes: bb.length - ab.length,
    commonPrefixBytes: start,
    commonSuffixBytes,
    hasChanges,
  };
}