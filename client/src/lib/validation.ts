import * as bitcoin from "bitcoinjs-lib";
import { ECPairFactory } from "ecpair";
import type { ECPairInterface } from "ecpair";
import ecc from "./ecc";
import type { Network, ScriptType, Utxo } from "./types";

bitcoin.initEccLib(ecc);
const ECPair = ECPairFactory(ecc);

export function toBitcoinNetwork(n: Network): bitcoin.Network {
  return n === "mainnet" ? bitcoin.networks.bitcoin : bitcoin.networks.testnet;
}

export function scriptTypeFromHex(hex: string): ScriptType | null {
  const h = hex.toLowerCase();
  if (h.length === 50 && h.startsWith("76a914") && h.endsWith("88ac"))
    return "p2pkh";
  if (h.length === 46 && h.startsWith("a914") && h.endsWith("87"))
    return "p2sh-p2wpkh";
  if (h.length === 44 && h.startsWith("0014")) return "p2wpkh";
  if (h.length === 68 && h.startsWith("0020")) return "p2wsh";
  if (h.length === 68 && h.startsWith("5120")) return "p2tr";
  return null;
}

export function toOutputScriptHex(address: string, network: Network): string {
  return Buffer.from(
    bitcoin.address.toOutputScript(address, toBitcoinNetwork(network)),
  ).toString("hex");
}

export interface AddressCheck {
  valid: boolean;
  scriptType?: ScriptType;
  error?: string;
}

export function isValidAddress(
  address: string,
  network: Network,
): AddressCheck {
  const a = address.trim();
  if (!a) return { valid: false, error: "Address is empty" };
  try {
    const script = bitcoin.address.toOutputScript(a, toBitcoinNetwork(network));
    const t = scriptTypeFromHex(Buffer.from(script).toString("hex"));
    if (!t) return { valid: false, error: "Unsupported script type" };
    return { valid: true, scriptType: t };
  } catch {
    return { valid: false, error: "Invalid address for selected network" };
  }
}

export interface DecodedWif {
  pair: ECPairInterface;
  pubkey: Buffer;
  compressed: boolean;
  scripts: Partial<Record<ScriptType, string>>;
  addresses: Partial<Record<ScriptType, string>>;
  primaryType: ScriptType;
  primaryAddress: string;
}

const wifCache = new Map<string, DecodedWif>();
export function clearWifCache() {
  wifCache.clear();
}

export function decodeWif(wif: string, network: Network): DecodedWif {
  const clean = wif.trim();
  const ck = `${network}|${clean}`;
  const hit = wifCache.get(ck);
  if (hit) return hit;

  const net = toBitcoinNetwork(network);
  const pair = ECPair.fromWIF(clean, net);
  const pubkey = Buffer.from(pair.publicKey);
  const scripts: Partial<Record<ScriptType, string>> = {};
  const addresses: Partial<Record<ScriptType, string>> = {};

  const add = (t: ScriptType, p: bitcoin.Payment) => {
    if (!p.output || !p.address) return;
    scripts[t] = Buffer.from(p.output).toString("hex");
    addresses[t] = p.address;
  };

  add("p2pkh", bitcoin.payments.p2pkh({ pubkey, network: net }));

  if (pair.compressed) {
    const w = bitcoin.payments.p2wpkh({ pubkey, network: net });
    add("p2wpkh", w);
    add("p2sh-p2wpkh", bitcoin.payments.p2sh({ redeem: w, network: net }));
    add(
      "p2tr",
      bitcoin.payments.p2tr({
        internalPubkey: pubkey.slice(1, 33),
        network: net,
      }),
    );
  }

  const primaryType: ScriptType = pair.compressed ? "p2wpkh" : "p2pkh";
  const primaryAddress = addresses[primaryType]!;
  const res: DecodedWif = {
    pair,
    pubkey,
    compressed: pair.compressed,
    scripts,
    addresses,
    primaryType,
    primaryAddress,
  };
  wifCache.set(ck, res);
  return res;
}

export function matchUtxoToWif(
  utxo: Utxo,
  wifInfo: DecodedWif,
): { ok: boolean; matchedType?: ScriptType; error?: string } {
  const target = utxo.scriptPubKeyHex.toLowerCase();
  for (const [type, script] of Object.entries(wifInfo.scripts) as Array<
    [ScriptType, string]
  >) {
    if (script.toLowerCase() === target) {
      return { ok: true, matchedType: type };
    }
  }
  return {
    ok: false,
    error: "This WIF cannot spend this UTXO (scriptPubKey mismatch)",
  };
}
