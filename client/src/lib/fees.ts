import type { ScriptType } from "./types";

export const DUST_LIMIT: Record<ScriptType, number> = {
  p2pkh: 546,
  "p2sh-p2wpkh": 540,
  p2wpkh: 294,
  p2wsh: 330,
  p2tr: 330,
};

export const INPUT_VBYTES: Record<ScriptType, number> = {
  p2pkh: 148,
  "p2sh-p2wpkh": 91,
  p2wpkh: 68,
  p2wsh: 0,
  p2tr: 57.5,
};

export const OUTPUT_VBYTES: Record<ScriptType, number> = {
  p2pkh: 34,
  "p2sh-p2wpkh": 32,
  p2wpkh: 31,
  p2wsh: 43,
  p2tr: 43,
};

export const TX_OVERHEAD_VBYTES = 10.5;

export function opReturnOutputVbytes(dataBytes: number): number {
  const push = dataBytes <= 75 ? 1 : 2;
  return 8 + 1 + 1 + push + dataBytes;
}

export function feeForVsize(vsize: number, satPerVb: number): number {
  return Math.ceil(vsize * satPerVb);
}

export function blocksToHuman(blocks: number): string {
  if (!Number.isFinite(blocks) || blocks <= 0) return "now";
  const min = blocks * 10;
  if (min < 60) return `~${min} min`;
  if (min < 60 * 24) {
    const hrs = Math.round(min / 60);
    return `~${hrs} h`;
  }
  const days = Math.round(min / (60 * 24));
  return `~${days} day${days === 1 ? "" : "s"}`;
}
