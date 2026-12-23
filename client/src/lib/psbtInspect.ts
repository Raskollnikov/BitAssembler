import * as bitcoin from "bitcoinjs-lib";
import { scriptTypeFromHex } from "./validation";

export interface PsbtEntry {
  key: string;
  keyLabel: string;
  description: string;
  summary?: string;
  valueHex: string;
  hasValue: boolean;
}

export interface InspectedPsbt {
  version: number;
  globalEntries: PsbtEntry[];
  inputEntries: PsbtEntry[][];
  outputEntries: PsbtEntry[][];
  isSigned: boolean;
  isFinalized: boolean;
  txid: string;
  inputCount: number;
  outputCount: number;
  feeSats: number | null;
}

const SIGHASH_NAMES: Record<number, string> = {
  0x00: "DEFAULT (ALL)",
  0x01: "ALL",
  0x02: "NONE",
  0x03: "SINGLE",
  0x81: "ALL|ANYONECANPAY",
  0x82: "NONE|ANYONECANPAY",
  0x83: "SINGLE|ANYONECANPAY",
};

export function inspectPsbt(base64: string): InspectedPsbt {
  const psbt = bitcoin.Psbt.fromBase64(base64.trim());
  const g = psbt.data.globalMap as any;
  const psbtInputs: any[] = psbt.data.inputs as any;
  const psbtOutputs: any[] = psbt.data.outputs as any;
  const txInputs: any[] = (psbt as any).txInputs ?? [];

  const globalEntries: PsbtEntry[] = [];

  const unsignedTx: bitcoin.Transaction = bitcoin.Transaction.fromBuffer(
    (g.unsignedTx as any).toBuffer(),
  );
  const txid = unsignedTx.getId();
  globalEntries.push({
    key: "unsigned_tx",
    keyLabel: "unsigned transaction",
    description:
      "The transaction skeleton being signed (BIP174 global key 0x00). Version, inputs, outputs, locktime - but no signatures.",
    summary: `txid ${txid.slice(0, 12)}… · ${unsignedTx.ins.length} input(s) · ${unsignedTx.outs.length} output(s)`,
    valueHex: unsignedTx.toHex(),
    hasValue: true,
  });

  if (g.version !== undefined) {
    globalEntries.push({
      key: "version",
      keyLabel: "PSBT version",
      description: "BIP174 PSBT version (0 = v0 implicit default, 2 = PSBTv2)",
      summary: `v${g.version}`,
      valueHex: g.version.toString(16),
      hasValue: true,
    });
  }

  if (Array.isArray(g.globalXpub) && g.globalXpub.length > 0) {
    globalEntries.push({
      key: "global_xpub",
      keyLabel: "global xpub(s)",
      description:
        "Extended public keys attached to the PSBT so signers can recognize input/output derivations",
      summary: `${g.globalXpub.length} xpub(s)`,
      valueHex: "",
      hasValue: true,
    });
  }

  if (Array.isArray(g.unknownKeyVals) && g.unknownKeyVals.length > 0) {
    globalEntries.push({
      key: "unknown",
      keyLabel: "unknown keys",
      description: "PSBT key/value pairs not recognized by the parser",
      summary: `${g.unknownKeyVals.length} unknown key(s)`,
      valueHex: "",
      hasValue: true,
    });
  }

  const inputEntries: PsbtEntry[][] = [];
  const inputValues: Array<number | null> = [];

  for (let i = 0; i < psbtInputs.length; i++) {
    const inp = psbtInputs[i];
    const entries: PsbtEntry[] = [];
    let inputValue: number | null = null;

    if (inp.witnessUtxo) {
      const wu = inp.witnessUtxo;
      const scriptHex = Buffer.from(wu.script).toString("hex");
      const st = scriptTypeFromHex(scriptHex);
      inputValue = wu.value;
      entries.push({
        key: "witness_utxo",
        keyLabel: "witness UTXO",
        description:
          "The UTXO this input spends: value + scriptPubKey (required for SegWit inputs)",
        summary: `${wu.value.toLocaleString()} sats → ${st ?? "unknown script"}`,
        valueHex: `${wu.value.toString(16)} · ${scriptHex}`,
        hasValue: true,
      });
    }

    if (inp.nonWitnessUtxo) {
      const nwu: Buffer = inp.nonWitnessUtxo;
      let summary = `${nwu.length} bytes (full previous transaction)`;
      try {
        const prevTx = bitcoin.Transaction.fromBuffer(nwu);
        const vout = txInputs[i]?.index ?? 0;
        const refOut = prevTx.outs[vout];
        if (refOut) {
          const valSats = refOut.value;
          const scriptHex = Buffer.from(refOut.script).toString("hex");
          const st = scriptTypeFromHex(scriptHex);
          summary = `prev tx ${prevTx.getId().slice(0, 12)}…:${vout} · ${valSats.toLocaleString()} sats → ${st ?? "unknown script"}`;
          inputValue = valSats;
        }
      } catch {
        //
      }
      entries.push({
        key: "non_witness_utxo",
        keyLabel: "non-witness UTXO",
        description:
          "Full previous transaction (required for legacy P2PKH inputs, optional for SegWit)",
        summary,
        valueHex: nwu.toString("hex"),
        hasValue: true,
      });
    }

    inputValues.push(inputValue);

    if (inp.redeemScript) {
      const hex = Buffer.from(inp.redeemScript).toString("hex");
      entries.push({
        key: "redeem_script",
        keyLabel: "redeem script",
        description:
          "Redeem script defining a P2SH spend (e.g. P2SH-P2WPKH, multisig)",
        summary: `${hex.length / 2} bytes`,
        valueHex: hex,
        hasValue: true,
      });
    }

    if (inp.witnessScript) {
      const hex = Buffer.from(inp.witnessScript).toString("hex");
      entries.push({
        key: "witness_script",
        keyLabel: "witness script",
        description: "Witness script - P2WSH spend (multisig / contract)",
        summary: `${hex.length / 2} bytes`,
        valueHex: hex,
        hasValue: true,
      });
    }

    if (Array.isArray(inp.partialSig) && inp.partialSig.length > 0) {
      entries.push({
        key: "partial_sig",
        keyLabel: "partial signature(s)",
        description:
          "Signature(s) collected so far for this input (not yet finalized)",
        summary: `${inp.partialSig.length} signature(s)`,
        valueHex: "",
        hasValue: true,
      });
    }

    if (inp.sighashType !== undefined) {
      const t: number = inp.sighashType;
      entries.push({
        key: "sighash_type",
        keyLabel: "sighash type",
        description: "Which parts of the transaction this signature commits to",
        summary: `${SIGHASH_NAMES[t] ?? `unknown (0x${t.toString(16)})`} (0x${t.toString(16)})`,
        valueHex: t.toString(16),
        hasValue: true,
      });
    }

    if (Array.isArray(inp.bip32Derivation) && inp.bip32Derivation.length > 0) {
      const parts = inp.bip32Derivation.map((d: any) => {
        const fp = Buffer.from(d.masterFingerprint).toString("hex");
        return `${fp}/${d.path}`;
      });
      entries.push({
        key: "bip32_derivation",
        keyLabel: "BIP32 derivation hints",
        description:
          "Derivation path hints for hardware-wallet signers (which xpub / path controls this input)",
        summary: parts.join(", "),
        valueHex: "",
        hasValue: true,
      });
    }

    if (inp.tapInternalKey) {
      const hex = Buffer.from(inp.tapInternalKey).toString("hex");
      entries.push({
        key: "tap_internal_key",
        keyLabel: "taproot internal key",
        description: "Taproot internal key - for P2TR key-path spends",
        summary: hex,
        valueHex: hex,
        hasValue: true,
      });
    }

    if (inp.tapKeySig) {
      const bufSig = Buffer.from(inp.tapKeySig);
      entries.push({
        key: "tap_key_sig",
        keyLabel: "taproot key signature",
        description: "Taproot key-path Schnorr signature",
        summary: `${bufSig.length} bytes`,
        valueHex: bufSig.toString("hex"),
        hasValue: true,
      });
    }

    if (inp.tapMerkleRoot) {
      const hex = Buffer.from(inp.tapMerkleRoot).toString("hex");
      entries.push({
        key: "tap_merkle_root",
        keyLabel: "taproot merkle root",
        description: "Taproot Merkle root for script-path spends",
        summary: hex,
        valueHex: hex,
        hasValue: true,
      });
    }

    if (inp.finalScriptSig) {
      const bufSs = Buffer.from(inp.finalScriptSig);
      entries.push({
        key: "final_script_sig",
        keyLabel: "final scriptSig",
        description:
          "Finalized scriptSig - this input is signed and ready for extraction",
        summary: `${bufSs.length} bytes`,
        valueHex: bufSs.toString("hex"),
        hasValue: true,
      });
    }

    if (inp.finalScriptWitness) {
      const bufWit = Buffer.from(inp.finalScriptWitness);
      entries.push({
        key: "final_script_witness",
        keyLabel: "final witness",
        description:
          "Finalized witness stack - this input is signed and ready for extraction",
        summary: `${bufWit.length} bytes`,
        valueHex: bufWit.toString("hex"),
        hasValue: true,
      });
    }

    if (Array.isArray(inp.unknownKeyVals) && inp.unknownKeyVals.length > 0) {
      entries.push({
        key: "unknown",
        keyLabel: "unknown keys",
        description: "Unrecognized key/value pairs",
        summary: `${inp.unknownKeyVals.length} unknown`,
        valueHex: "",
        hasValue: true,
      });
    }

    inputEntries.push(entries);
  }

  const outputEntries: PsbtEntry[][] = [];
  for (let i = 0; i < psbtOutputs.length; i++) {
    const out = psbtOutputs[i];
    const entries: PsbtEntry[] = [];

    if (out.redeemScript) {
      const bufRs = Buffer.from(out.redeemScript);
      entries.push({
        key: "redeem_script",
        keyLabel: "redeem script hint",
        description:
          "Redeem script hint for this output - helps the signer recognize it as change",
        summary: `${bufRs.length} bytes`,
        valueHex: bufRs.toString("hex"),
        hasValue: true,
      });
    }

    if (out.witnessScript) {
      const bufWs = Buffer.from(out.witnessScript);
      entries.push({
        key: "witness_script",
        keyLabel: "witness script hint",
        description: "Witness script hint for this output",
        summary: `${bufWs.length} bytes`,
        valueHex: bufWs.toString("hex"),
        hasValue: true,
      });
    }

    if (Array.isArray(out.bip32Derivation) && out.bip32Derivation.length > 0) {
      const parts = out.bip32Derivation.map((d: any) => {
        const fp = Buffer.from(d.masterFingerprint).toString("hex");
        return `${fp}/${d.path}`;
      });
      entries.push({
        key: "bip32_derivation",
        keyLabel: "BIP32 derivation hints",
        description:
          "Derivation hints for the signer to recognize this as a change output",
        summary: parts.join(", "),
        valueHex: "",
        hasValue: true,
      });
    }

    if (out.tapInternalKey) {
      const hex = Buffer.from(out.tapInternalKey).toString("hex");
      entries.push({
        key: "tap_internal_key",
        keyLabel: "taproot internal key",
        description: "Taproot internal key hint for this output",
        summary: hex,
        valueHex: hex,
        hasValue: true,
      });
    }

    if (Array.isArray(out.unknownKeyVals) && out.unknownKeyVals.length > 0) {
      entries.push({
        key: "unknown",
        keyLabel: "unknown keys",
        description: "Unrecognized key/value pairs",
        summary: `${out.unknownKeyVals.length} unknown`,
        valueHex: "",
        hasValue: true,
      });
    }

    outputEntries.push(entries);
  }

  let totalIn = 0;
  let totalOut = 0;
  for (const v of inputValues) if (v !== null) totalIn += v;
  for (const o of unsignedTx.outs) totalOut += o.value;
  const feeSats = inputValues.every((v) => v !== null)
    ? totalIn - totalOut
    : null;

  const isFinalized = psbtInputs.every(
    (inp: any) => inp.finalScriptSig || inp.finalScriptWitness,
  );
  const isSigned = psbtInputs.some(
    (inp: any) =>
      (Array.isArray(inp.partialSig) && inp.partialSig.length > 0) ||
      !!inp.finalScriptSig ||
      !!inp.finalScriptWitness ||
      !!inp.tapKeySig,
  );

  return {
    version: g.version ?? 0,
    globalEntries,
    inputEntries,
    outputEntries,
    isSigned,
    isFinalized,
    txid,
    inputCount: unsignedTx.ins.length,
    outputCount: unsignedTx.outs.length,
    feeSats,
  };
}
