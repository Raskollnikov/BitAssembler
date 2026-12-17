import * as bitcoin from "bitcoinjs-lib";
import {
  DUST_LIMIT,
  INPUT_VBYTES,
  OUTPUT_VBYTES,
  TX_OVERHEAD_VBYTES,
  opReturnOutputVbytes,
} from "./fees";
import type { Network, Recipient, ScriptType, Utxo } from "./types";
import { isValidAddress, scriptTypeFromHex } from "./validation";
import { matchKeyMaterialToScript } from "./keyring";
import type { KeyMatchResult } from "./keyring";

export interface InputMeta {
  pubkey?: string;
}

export interface PlanInput {
  network: Network;
  utxos: Utxo[];
  recipients: Recipient[];
  opReturn: { enabled: boolean; mode: "Text" | "Hex"; value: string } | null;
  satPerVb: number;
  rbf: boolean;
  changeAddress: string | null;
  wif: string | null;
  inputWifs?: Record<string, string>;
  inputMeta?: Record<string, InputMeta>;
}

export interface PlannedOutput {
  address: string | null;
  valueSats: number;
  kind: "recipient" | "change" | "op_return";
  scriptType?: ScriptType;
  scriptHex?: string;
  label?: string;
}

export interface Plan {
  inputSumSats: number;
  recipientsSumSats: number;
  outputSumSats: number;
  feeSats: number;
  changeSats: number;
  pendingChangeSats: number;
  changeMissing: boolean;
  vsize: number;
  effectiveSatPerVb: number;
  outputs: PlannedOutput[];
  opReturnBytes: number;
  opReturnScriptHex: string | null;
  selectedCount: number;
  changeDroppedToFee: boolean;
  maxSend: boolean;
  warnings: string[];
  errors: string[];
  keyErrors: string[];
}

export function btcToSats(input: string): number | null {
  const s = input.trim();
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  if (frac.length > 8) return null;
  const sats =
    BigInt(whole) * 100_000_000n + BigInt((frac + "00000000").slice(0, 8));
  if (sats > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(sats);
}

export function satsFromRecipient(r: Recipient): number | null {
  const a = r.amount.trim();
  if (a.toUpperCase() === "MAX") return 0;
  if (r.unit === "BTC") return btcToSats(a);
  if (!/^\d+$/.test(a)) return null;
  const n = Number(a);
  return Number.isSafeInteger(n) ? n : null;
}

const matchCache = new Map<string, KeyMatchResult>();
export function clearPlanCache() {
  matchCache.clear();
}
function cachedMatch(
  raw: string,
  spk: string,
  network: Network,
): KeyMatchResult {
  const key = `${network}|${spk.toLowerCase()}|${raw}`;
  const hit = matchCache.get(key);
  if (hit) return hit;
  if (matchCache.size > 2000) matchCache.clear();
  const res = matchKeyMaterialToScript(raw, spk, network);
  matchCache.set(key, res);
  return res;
}

export function computePlan(input: PlanInput): Plan {
  const errors: string[] = [];
  const warnings: string[] = [];
  const keyErrors: string[] = [];
  const selected = input.utxos.filter((u) => u.selected);
  if (
    selected.some((u) => scriptTypeFromHex(u.scriptPubKeyHex) === "p2sh-p2wpkh")
  ) {
    warnings.push(
      "P2SH input assumed P2SH-P2WPKH; multisig/other P2SH scripts are not supported",
    );
  }
  const inputSumSats = selected.reduce((s, u) => s + u.valueSats, 0);

  if (selected.length === 0) errors.push("Select at least one UTXO");
  if (selected.length > 0 && inputSumSats <= 0)
    errors.push("Selected UTXOs have zero total value");
  if (input.recipients.length === 0) errors.push("Add at least one recipient");

  const groups = new Map<string, Utxo[]>();
  for (const u of selected) {
    const k = u.scriptPubKeyHex.toLowerCase();
    const list = groups.get(k) ?? [];
    list.push(u);
    groups.set(k, list);
  }
  for (const [spk, list] of groups) {
    const first = list[0];
    const op = `${first.txid}:${first.vout}`;
    const raw = input.inputWifs?.[op] ?? input.wif ?? null;
    if (raw) {
      const m = cachedMatch(raw, spk, input.network);
      if (!m.matched) {
        keyErrors.push(
          `UTXO group ${first.address ?? spk.slice(0, 10)}: ${m.error ?? "key mismatch"}`,
        );
      }
    }
  }

  const privacyLevels = new Set<string>();
  const labels = new Set<string>();
  for (const u of selected) {
    if (u.privacy) privacyLevels.add(u.privacy);
    if (u.label) labels.add(u.label);
  }
  if (privacyLevels.size > 1) {
    warnings.push(
      `Mixing UTXO privacy levels (${[...privacyLevels].join(", ")}) - this links their histories on-chain`,
    );
  }
  if (labels.size > 1) {
    warnings.push(
      `Mixing UTXO labels (${[...labels].join(", ")}) - this links those sources on-chain`,
    );
  }

  let changeAddr = input.changeAddress?.trim() || null;
  let changeType: ScriptType = "p2wpkh";
  if (changeAddr) {
    const c = isValidAddress(changeAddr, input.network);
    if (!c.valid) {
      errors.push(`Change address invalid: ${c.error}`);
      changeAddr = null;
    } else {
      changeType = c.scriptType!;
    }
  }
  const dustChange = DUST_LIMIT[changeType];
  const changeV = OUTPUT_VBYTES[changeType];

  const outputs: PlannedOutput[] = [];
  let recipientsSumSats = 0;
  let maxCount = 0;
  let maxOutIndex: number | null = null;
  let maxScriptType: ScriptType = "p2wpkh";

  input.recipients.forEach((r, i) => {
    const addr = r.address.trim();
    if (!addr) {
      errors.push(`Recipient ${i + 1}: address is empty`);
      return;
    }
    const chk = isValidAddress(addr, input.network);
    if (!chk.valid) {
      errors.push(`Recipient ${i + 1}: ${chk.error}`);
      return;
    }
    if (r.amount.trim().toUpperCase() === "MAX") {
      maxCount++;
      maxOutIndex = outputs.length;
      maxScriptType = chk.scriptType!;
      outputs.push({
        address: addr,
        valueSats: 0,
        kind: "recipient",
        scriptType: chk.scriptType,
        label: r.label,
      });
      return;
    }
    const v = satsFromRecipient(r);
    if (v === null || v <= 0) {
      errors.push(`Recipient ${i + 1}: invalid amount`);
      return;
    }
    const dust = DUST_LIMIT[chk.scriptType!];
    if (v < dust)
      errors.push(`Recipient ${i + 1}: ${v} sats is below dust ( ${dust} )`);
    recipientsSumSats += v;
    outputs.push({
      address: addr,
      valueSats: v,
      kind: "recipient",
      scriptType: chk.scriptType,
      label: r.label,
    });
  });
  if (maxCount > 1) errors.push("Only one MAX recipient is allowed");

  let opReturnBytes = 0;
  let opReturnScriptHex: string | null = null;
  const or = input.opReturn;
  if (or?.enabled && or.value !== "") {
    let data: Buffer;
    if (or.mode === "Hex") {
      const hex = or.value.trim().replace(/^0x/i, "");
      if (!/^([0-9a-fA-F]{2})*$/.test(hex)) {
        errors.push("OP_RETURN: invalid hex");
        data = Buffer.alloc(0);
      } else {
        data = Buffer.from(hex, "hex");
      }
    } else {
      data = Buffer.from(or.value, "utf8");
    }
    opReturnBytes = data.length;
    if (opReturnBytes > 83) {
      errors.push(
        `OP_RETURN: ${opReturnBytes} data bytes exceeds relay limits`,
      );
    } else if (opReturnBytes > 80) {
      warnings.push(
        `OP_RETURN: ${opReturnBytes} data bytes is non-standard before Core v30 and on Knots (relay limit is 83 scriptPubKey bytes); rely on testmempoolaccept`,
      );
    }
    if (opReturnBytes > 0 && opReturnBytes <= 83) {
      opReturnScriptHex = Buffer.from(
        bitcoin.payments.embed({ data: [data] }).output!,
      ).toString("hex");
      outputs.push({
        address: null,
        valueSats: 0,
        kind: "op_return",
        scriptHex: opReturnScriptHex,
      });
    }
  }

  let inputV = 0;
  for (const u of selected) {
    const t = scriptTypeFromHex(u.scriptPubKeyHex);
    if (!t) {
      errors.push(
        `UTXO ${u.txid.slice(0, 8)}…:${u.vout}: unknown scriptPubKey type`,
      );
      continue;
    }
    if (t === "p2wsh") {
      errors.push(
        `UTXO ${u.txid.slice(0, 8)}…:${u.vout}: P2WSH inputs are send-only and not supported`,
      );
      continue;
    }
    inputV += INPUT_VBYTES[t];
  }
  const recipientV = outputs
    .filter((o) => o.kind === "recipient")
    .reduce((s, o) => s + OUTPUT_VBYTES[o.scriptType!], 0);
  const opReturnV = opReturnScriptHex ? opReturnOutputVbytes(opReturnBytes) : 0;
  const baseV = TX_OVERHEAD_VBYTES + inputV + recipientV + opReturnV;

  const rate = input.satPerVb;
  if (!(rate >= 1)) errors.push("Fee rate must be >= 1 sat/vB");

  let vsize: number;
  let feeSats: number;
  let changeSats = 0;
  let pendingChangeSats = 0;
  let changeMissing = false;
  let changeDroppedToFee = false;
  let maxSend = false;

  if (maxOutIndex !== null) {
    maxSend = true;
    const feeNoChange = Math.ceil(baseV * rate);
    const maxVal = inputSumSats - recipientsSumSats - feeNoChange;
    const dust = DUST_LIMIT[maxScriptType];
    if (maxVal < dust) {
      errors.push(
        `MAX output ( ${maxVal} sats ) below dust ( ${dust} ) or insufficient funds`,
      );
    } else {
      outputs[maxOutIndex].valueSats = maxVal;
      recipientsSumSats += maxVal;
    }
    vsize = baseV;
    feeSats = feeNoChange;
    changeSats = 0;
  } else {
    const vsizeWithChange = baseV + changeV;
    const feeWith = Math.ceil(vsizeWithChange * rate);
    const change1 = inputSumSats - recipientsSumSats - feeWith;

    if (change1 < 0) {
      errors.push(
        `Insufficient funds: need ${recipientsSumSats + feeWith} sats, have ${inputSumSats}`,
      );
      vsize = vsizeWithChange;
      feeSats = feeWith;
    } else if (change1 >= dustChange) {
      if (!changeAddr) {
        errors.push("Change address required (or use MAX recipient)");
        changeMissing = true;
        pendingChangeSats = change1;
        vsize = vsizeWithChange;
        feeSats = feeWith;
      } else {
        outputs.push({
          address: changeAddr,
          valueSats: change1,
          kind: "change",
          scriptType: changeType,
        });
        vsize = vsizeWithChange;
        feeSats = feeWith;
        changeSats = change1;
      }
    } else {
      vsize = baseV;
      feeSats = inputSumSats - recipientsSumSats;
      changeSats = 0;
      if (change1 > 0) {
        changeDroppedToFee = true;
        warnings.push(
          `Change ( ${change1} sats ) below dust ( ${dustChange} ), added to fee`,
        );
      }
      if (feeSats < Math.ceil(baseV * rate)) {
        errors.push("Insufficient funds to cover fee");
      }
    }
  }

  if (!maxSend && recipientsSumSats > 0 && feeSats > recipientsSumSats) {
    warnings.push(
      `Fee ( ${feeSats} sats ) exceeds amount sent ( ${recipientsSumSats} sats )`,
    );
  }
  if (inputSumSats > 0 && feeSats / inputSumSats > 0.1) {
    warnings.push(
      `Fee is ${((feeSats / inputSumSats) * 100).toFixed(1)}% of input value`,
    );
  }

  const outputSumSats = recipientsSumSats + changeSats;
  if (errors.length === 0 && inputSumSats >= outputSumSats) {
    const accounted = inputSumSats - outputSumSats - feeSats;
    if (accounted !== pendingChangeSats) {
      errors.push(
        `Internal conservation check failed: unaccounted ${accounted} sats (pending change ${pendingChangeSats})`,
      );
    }
  }

  const effectiveSatPerVb = vsize > 0 ? feeSats / vsize : 0;

  return {
    inputSumSats,
    recipientsSumSats,
    outputSumSats,
    feeSats,
    changeSats,
    pendingChangeSats,
    changeMissing,
    vsize,
    effectiveSatPerVb,
    outputs,
    opReturnBytes,
    opReturnScriptHex,
    selectedCount: selected.length,
    changeDroppedToFee,
    maxSend,
    warnings,
    errors,
    keyErrors,
  };
}
