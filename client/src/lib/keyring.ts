import * as bitcoin from "bitcoinjs-lib";
import type { ECPairInterface } from "ecpair";
import ecc from "./ecc";
import type { Network, ScriptType, Utxo } from "./types";
import { decodeWif, scriptTypeFromHex, toBitcoinNetwork } from "./validation";

bitcoin.initEccLib(ecc);

export interface ResolvedKey {
  raw: string;
  kind: "wif" | "pubkey";
  pair?: ECPairInterface;
  compressed: boolean;
  uncompressed: boolean;
  pubkeyHex?: string;
  pubkey33?: string;
  internalPubkey32?: string;
  scripts: Partial<Record<ScriptType, string>>;
  addresses: Partial<Record<ScriptType, string>>;
}

export function resolveKeyMaterial(
  raw: string,
  network: Network,
): { key?: ResolvedKey; error?: string } {
  const s = raw.trim();
  if (!s) return { error: "Empty key" };

  if (/^[0-9a-fA-F]{64}$/.test(s)) {
    const b = Buffer.from(s, "hex");
    const net = toBitcoinNetwork(network);
    try {
      const p2tr = bitcoin.payments.p2tr({ internalPubkey: b, network: net });
      const scripts: Partial<Record<ScriptType, string>> = {};
      const addresses: Partial<Record<ScriptType, string>> = {};
      if (p2tr.output && p2tr.address) {
        scripts.p2tr = Buffer.from(p2tr.output).toString("hex");
        addresses.p2tr = p2tr.address;
      }
      return {
        key: {
          raw: s,
          kind: "pubkey",
          compressed: true,
          uncompressed: false,
          pubkeyHex: s.toLowerCase(),
          internalPubkey32: s.toLowerCase(),
          scripts,
          addresses,
        },
      };
    } catch {
      return { error: "Invalid 32-byte x-only pubkey" };
    }
  }

  if (/^[0-9a-fA-F]{66}$/.test(s)) {
    const b = Buffer.from(s, "hex");
    const net = toBitcoinNetwork(network);
    try {
      const scripts: Partial<Record<ScriptType, string>> = {};
      const addresses: Partial<Record<ScriptType, string>> = {};
      const add = (t: ScriptType, p: bitcoin.Payment) => {
        if (!p.output || !p.address) return;
        scripts[t] = Buffer.from(p.output).toString("hex");
        addresses[t] = p.address;
      };

      const p2pkh = bitcoin.payments.p2pkh({ pubkey: b, network: net });
      const p2wpkh = bitcoin.payments.p2wpkh({ pubkey: b, network: net });
      const p2sh = bitcoin.payments.p2sh({ redeem: p2wpkh, network: net });
      const p2tr = bitcoin.payments.p2tr({
        internalPubkey: b.slice(1, 33),
        network: net,
      });

      add("p2pkh", p2pkh);
      add("p2wpkh", p2wpkh);
      add("p2sh-p2wpkh", p2sh);
      add("p2tr", p2tr);

      return {
        key: {
          raw: s,
          kind: "pubkey",
          compressed: true,
          uncompressed: false,
          pubkeyHex: s.toLowerCase(),
          pubkey33: s.toLowerCase(),
          internalPubkey32: s.slice(2).toLowerCase(),
          scripts,
          addresses,
        },
      };
    } catch {
      return { error: "Invalid compressed pubkey" };
    }
  }

  try {
    const d = decodeWif(s, network);
    const pubkeyHex = d.pubkey.toString("hex");
    return {
      key: {
        raw: s,
        kind: "wif",
        pair: d.pair,
        compressed: d.compressed,
        uncompressed: !d.compressed,
        pubkeyHex,
        pubkey33: d.compressed ? pubkeyHex : undefined,
        internalPubkey32: d.compressed ? pubkeyHex.slice(2) : undefined,
        scripts: d.scripts,
        addresses: d.addresses,
      },
    };
  } catch {
    const other: Network = network === "mainnet" ? "testnet" : "mainnet";
    try {
      decodeWif(s, other);
      return { error: `WIF belongs to ${other}, but network is ${network}` };
    } catch {
      return { error: "Invalid WIF or pubkey hex" };
    }
  }
}

export interface KeyMatchResult {
  matched: boolean;
  matchedType?: ScriptType;
  key?: ResolvedKey;
  derivedAddresses?: Partial<Record<ScriptType, string>>;
  error?: string;
}

export function matchKeyMaterialToScript(
  raw: string,
  targetScriptHex: string,
  network: Network,
): KeyMatchResult {
  const res = resolveKeyMaterial(raw, network);
  if (!res.key) return { matched: false, error: res.error ?? "Invalid key" };

  const key = res.key;
  const target = targetScriptHex.toLowerCase();

  for (const [type, script] of Object.entries(key.scripts) as Array<
    [ScriptType, string]
  >) {
    if (script.toLowerCase() === target) {
      return {
        matched: true,
        matchedType: type,
        key,
        derivedAddresses: key.addresses,
      };
    }
  }

  return {
    matched: false,
    key,
    derivedAddresses: key.addresses,
    error: key.uncompressed
      ? "Uncompressed WIF can only sign P2PKH"
      : `Key controls ${key.addresses.p2wpkh ?? key.addresses.p2pkh ?? "unknown"}, not this script`,
  };
}

export interface UtxoGroup {
  scriptPubKeyHex: string;
  address: string;
  scriptType: ScriptType | null;
  utxos: Utxo[];
  totalSats: number;
}

export function groupUtxosByScript(utxos: Utxo[]): UtxoGroup[] {
  const map = new Map<string, UtxoGroup>();
  for (const u of utxos) {
    const key = u.scriptPubKeyHex.toLowerCase();
    let g = map.get(key);
    if (!g) {
      g = {
        scriptPubKeyHex: key,
        address: u.address ?? "(unknown)",
        scriptType: scriptTypeFromHex(key),
        utxos: [],
        totalSats: 0,
      };
      map.set(key, g);
    }
    g.utxos.push(u);
    g.totalSats += u.valueSats;
  }
  return [...map.values()];
}
