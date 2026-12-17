import * as bitcoin from "bitcoinjs-lib";
import type { ECPairInterface } from "ecpair";
import ecc from "./ecc";
import type { Network, Utxo } from "./types";
import type { Plan, PlanInput } from "./plan";
import { computePlan } from "./plan";
import { scriptTypeFromHex, toBitcoinNetwork } from "./validation";
import { matchKeyMaterialToScript } from "./keyring";
import type { ResolvedKey, KeyMatchResult } from "./keyring";
import { selfCheckTx } from "./selfcheck";
import type { SelfCheckResult } from "./selfcheck";

bitcoin.initEccLib(ecc);

export interface BuildInput extends PlanInput {
  sign?: boolean;
  getPrevTxHex: (txid: string) => Promise<string>;
  prevTxHexCache?: Map<string, string>;
}

export interface DraftResult {
  plan: Plan;
  psbtBase64: string;
  rawHex: string | null;
  unsignedHex: string | null;
  unsignedTxid: string | null;
  txid: string | null;
  signed: boolean;
  selfCheck: SelfCheckResult | null;
}

function makeMatcher(network: Network) {
  const memo = new Map<string, KeyMatchResult>();
  return (raw: string, spk: string): KeyMatchResult => {
    const k = `${raw}|${spk.toLowerCase()}`;
    let r = memo.get(k);
    if (!r) {
      r = matchKeyMaterialToScript(raw, spk, network);
      memo.set(k, r);
    }
    return r;
  };
}

function getUnsignedTx(psbt: bitcoin.Psbt): bitcoin.Transaction {
  const raw: any = (psbt.data.globalMap as any).unsignedTx;
  if (typeof raw?.toHex === "function") return raw as bitcoin.Transaction;
  const buf = typeof raw?.toBuffer === "function" ? raw.toBuffer() : raw;
  return bitcoin.Transaction.fromBuffer(buf);
}

interface BuildPsbtArgs {
  plan: Plan;
  selectedUtxos: Utxo[];
  rbf: boolean;
  network: Network;
  inputWifs?: Record<string, string>;
  singleWif?: string | null;
  inputMeta?: Record<string, { pubkey?: string }>;
  prevTxHexCache: Map<string, string>;
}

function buildPsbtSync(args: BuildPsbtArgs): {
  psbt?: bitcoin.Psbt;
  pairs: (ECPairInterface | null)[];
  issue?: string;
} {
  const {
    plan,
    selectedUtxos,
    rbf,
    network,
    inputWifs,
    singleWif,
    inputMeta,
    prevTxHexCache,
  } = args;

  const net = toBitcoinNetwork(network);
  const match = makeMatcher(network);
  const psbt = new bitcoin.Psbt({ network: net });
  const sequence = rbf ? 0xfffffffd : 0xfffffffe;
  const pairs: (ECPairInterface | null)[] = [];

  for (const u of selectedUtxos) {
    const outpoint = `${u.txid}:${u.vout}`;
    const type = scriptTypeFromHex(u.scriptPubKeyHex);
    if (!type)
      return { pairs: [], issue: `Unknown script type for ${outpoint}` };
    if (type === "p2wsh") {
      return {
        pairs: [],
        issue: `P2WSH inputs are send-only and not supported ( ${outpoint} )`,
      };
    }

    const wif = inputWifs?.[outpoint] ?? singleWif ?? null;
    const metaPub = inputMeta?.[outpoint]?.pubkey ?? null;
    let keyInfo: ResolvedKey | null = null;
    let pair: ECPairInterface | null = null;

    if (wif) {
      const m = match(wif, u.scriptPubKeyHex);
      if (!m.matched || !m.key) {
        return {
          pairs: [],
          issue: `UTXO ${u.txid.slice(0, 8)}…:${u.vout}: ${m.error ?? "WIF does not match script"}`,
        };
      }
      keyInfo = m.key;
      pair = m.key.pair ?? null;
      if (keyInfo.uncompressed && m.matchedType !== "p2pkh") {
        return {
          pairs: [],
          issue: `Uncompressed WIF can only sign P2PKH ( ${outpoint} )`,
        };
      }
    } else if (metaPub) {
      const m = match(metaPub, u.scriptPubKeyHex);
      if (!m.matched || !m.key) {
        return {
          pairs: [],
          issue: `Pubkey does not match script for ${outpoint}: ${m.error}`,
        };
      }
      keyInfo = m.key;
    }
    pairs.push(pair);

    if (type === "p2pkh") {
      const prev = prevTxHexCache.get(u.txid);
      if (!prev) {
        return {
          pairs: [],
          issue: `Legacy P2PKH input ${u.txid.slice(0, 8)}…:${u.vout} needs previous tx hex`,
        };
      }
      psbt.addInput({
        hash: u.txid,
        index: u.vout,
        sequence,
        nonWitnessUtxo: Buffer.from(prev, "hex"),
      });
    } else if (type === "p2wpkh") {
      psbt.addInput({
        hash: u.txid,
        index: u.vout,
        sequence,
        witnessUtxo: {
          script: Buffer.from(u.scriptPubKeyHex, "hex"),
          value: u.valueSats,
        },
      });
    } else if (type === "p2sh-p2wpkh") {
      if (!keyInfo?.compressed || !keyInfo.pubkey33) {
        return {
          pairs: [],
          issue: `P2SH-P2WPKH needs a compressed WIF or 33-byte pubkey ( ${outpoint} )`,
        };
      }
      const pubkey = Buffer.from(keyInfo.pubkey33, "hex");
      const redeem = bitcoin.payments.p2wpkh({ pubkey, network: net });
      const spk = bitcoin.payments.p2sh({ redeem, network: net }).output!;
      if (Buffer.compare(spk, Buffer.from(u.scriptPubKeyHex, "hex")) !== 0) {
        return {
          pairs: [],
          issue: `Pubkey does not match this P2SH script ( ${outpoint} )`,
        };
      }
      psbt.addInput({
        hash: u.txid,
        index: u.vout,
        sequence,
        witnessUtxo: {
          script: Buffer.from(u.scriptPubKeyHex, "hex"),
          value: u.valueSats,
        },
        redeemScript: redeem.output!,
      });
    } else {
      const internalHex = keyInfo?.internalPubkey32;
      if (internalHex) {
        const internal = Buffer.from(internalHex, "hex");
        const spk = bitcoin.payments.p2tr({
          internalPubkey: internal,
          network: net,
        }).output!;
        if (Buffer.compare(spk, Buffer.from(u.scriptPubKeyHex, "hex")) !== 0) {
          return {
            pairs: [],
            issue: `Pubkey does not match this P2TR script ( ${outpoint} )`,
          };
        }
        psbt.addInput({
          hash: u.txid,
          index: u.vout,
          sequence,
          witnessUtxo: {
            script: Buffer.from(u.scriptPubKeyHex, "hex"),
            value: u.valueSats,
          },
          tapInternalKey: internal,
        });
      } else {
        psbt.addInput({
          hash: u.txid,
          index: u.vout,
          sequence,
          witnessUtxo: {
            script: Buffer.from(u.scriptPubKeyHex, "hex"),
            value: u.valueSats,
          },
        });
      }
    }
  }

  for (const o of plan.outputs) {
    if (o.kind === "op_return") {
      psbt.addOutput({ script: Buffer.from(o.scriptHex!, "hex"), value: 0 });
    } else {
      psbt.addOutput({ address: o.address!, value: o.valueSats });
    }
  }

  return { psbt, pairs };
}

export function buildUnsignedPsbtSync(args: {
  plan: Plan;
  selectedUtxos: Utxo[];
  rbf: boolean;
  network: Network;
  inputMeta?: Record<string, { pubkey?: string }>;
  prevTxHexCache: Map<string, string>;
}): {
  psbtBase64: string | null;
  unsignedHex: string | null;
  unsignedTxid: string | null;
  issue: string | null;
  selfCheck: SelfCheckResult | null;
} {
  const { plan, selectedUtxos, rbf, network, inputMeta, prevTxHexCache } = args;
  if (plan.errors.length > 0) {
    return {
      psbtBase64: null,
      unsignedHex: null,
      unsignedTxid: null,
      issue: plan.errors[0],
      selfCheck: null,
    };
  }
  if (selectedUtxos.length === 0) {
    return {
      psbtBase64: null,
      unsignedHex: null,
      unsignedTxid: null,
      issue: "Select at least one UTXO",
      selfCheck: null,
    };
  }

  const res = buildPsbtSync({
    plan,
    selectedUtxos,
    rbf,
    network,
    inputMeta,
    prevTxHexCache,
  });
  if (!res.psbt) {
    return {
      psbtBase64: null,
      unsignedHex: null,
      unsignedTxid: null,
      issue: res.issue ?? "Cannot build PSBT",
      selfCheck: null,
    };
  }

  const tx = getUnsignedTx(res.psbt);
  const unsignedHex = tx.toHex();
  const unsignedTxid = tx.getId();
  const selfCheck = selfCheckTx({
    rawHex: unsignedHex,
    plan,
    selectedUtxos,
    network,
    satPerVb: 0,
    rbf,
    unsigned: true,
  });

  return {
    psbtBase64: res.psbt.toBase64(),
    unsignedHex,
    unsignedTxid,
    issue: null,
    selfCheck,
  };
}

export async function buildTransaction(
  input: BuildInput,
): Promise<DraftResult> {
  const plan = computePlan(input);
  if (plan.errors.length) throw new Error(plan.errors.join("\n"));

  const selected = input.utxos.filter((u) => u.selected);
  if (selected.length === 0) throw new Error("Select at least one UTXO");

  const inputMeta: Record<string, { pubkey?: string }> = {
    ...(input.inputMeta ?? {}),
  };
  const matchAny = makeMatcher(input.network);
  for (const u of selected) {
    const op = `${u.txid}:${u.vout}`;
    if (inputMeta[op]?.pubkey) continue;
    const raw = input.inputWifs?.[op] ?? input.wif ?? null;
    if (raw) {
      const m = matchAny(raw, u.scriptPubKeyHex);
      if (m.matched && m.key) {
        if (m.key.compressed && m.key.pubkey33) {
          inputMeta[op] = { pubkey: m.key.pubkey33 };
        } else if (m.key.internalPubkey32) {
          inputMeta[op] = { pubkey: m.key.internalPubkey32 };
        }
      }
    }
  }

  const prevCache = new Map<string, string>(input.prevTxHexCache ?? []);
  for (const u of selected) {
    const t = scriptTypeFromHex(u.scriptPubKeyHex);
    if (t === "p2pkh" && !prevCache.has(u.txid)) {
      const hex = await input.getPrevTxHex(u.txid);
      prevCache.set(u.txid, hex);
    }
  }

  const built = buildPsbtSync({
    plan,
    selectedUtxos: selected,
    rbf: input.rbf,
    network: input.network,
    inputWifs: input.inputWifs,
    singleWif: input.wif,
    inputMeta,
    prevTxHexCache: prevCache,
  });
  if (!built.psbt) throw new Error(built.issue ?? "Cannot build PSBT");

  const psbt = built.psbt;
  const pairs = built.pairs;
  const unsignedTx = getUnsignedTx(psbt);
  const unsignedHex = unsignedTx.toHex();
  const unsignedTxid = unsignedTx.getId();

  const shouldSign = !!input.sign;
  if (!shouldSign) {
    const selfCheck = selfCheckTx({
      rawHex: unsignedHex,
      plan,
      selectedUtxos: selected,
      network: input.network,
      satPerVb: input.satPerVb,
      rbf: input.rbf,
      unsigned: true,
    });
    return {
      plan,
      psbtBase64: psbt.toBase64(),
      rawHex: null,
      unsignedHex,
      unsignedTxid,
      txid: unsignedTxid,
      signed: false,
      selfCheck,
    };
  }

  for (let i = 0; i < selected.length; i++) {
    const u = selected[i];
    const t = scriptTypeFromHex(u.scriptPubKeyHex);
    if (t === "p2tr") {
      throw new Error(
        "P2TR key-path WIF signing is not enabled, export PSBT and sign externally",
      );
    }
    if (!pairs[i]) {
      throw new Error(
        `Missing WIF for selected input ${u.txid.slice(0, 8)}…:${u.vout}`,
      );
    }
  }

  for (let i = 0; i < selected.length; i++) {
    pairs[i]!.lowR = true;
    psbt.signInput(i, pairs[i]!);
  }

  const ok = psbt.validateSignaturesOfAllInputs(
    (pubkey: Buffer, msghash: Buffer, signature: Buffer) =>
      ecc.verify(msghash, pubkey, signature),
  );
  if (!ok) throw new Error("Signature validation failed");

  psbt.finalizeAllInputs();
  const tx = psbt.extractTransaction();
  const rawHex = tx.toHex();
  const txid = tx.getId();

  const allNativeSegwit = selected.every((u) => {
    const t = scriptTypeFromHex(u.scriptPubKeyHex);
    return t === "p2wpkh" || t === "p2tr";
  });
  if (allNativeSegwit && txid !== unsignedTxid) {
    throw new Error("Txid changed after signing native segwit inputs");
  }

  const selfCheck = selfCheckTx({
    rawHex,
    plan,
    selectedUtxos: selected,
    network: input.network,
    satPerVb: input.satPerVb,
    rbf: input.rbf,
    unsigned: false,
  });
  if (!selfCheck.ok) {
    throw new Error("Self-check failed: " + selfCheck.errors.join("; "));
  }

  return {
    plan,
    psbtBase64: psbt.toBase64(),
    rawHex,
    unsignedHex,
    unsignedTxid,
    txid,
    signed: true,
    selfCheck,
  };
}
