export type Network = "mainnet" | "testnet" | "signet" | "testnet4";
export type ScriptType = "p2pkh" | "p2sh-p2wpkh" | "p2wpkh" | "p2wsh" | "p2tr";
export type Unit = "BTC" | "SATS";
export type PrivacyLevel = "high" | "medium" | "low";

export interface Utxo {
  txid: string;
  vout: number;
  valueSats: number;
  confirmations: number;
  scriptPubKeyHex: string;
  address?: string;
  selected: boolean;
  label?: string;
  privacy?: PrivacyLevel;
}

export interface Recipient {
  id: string;
  address: string;
  amount: string;
  unit: Unit;
  label?: string;
}

export interface FeeEstimates {
  slow: number;
  normal: number;
  fast: number;
  slowBlocks?: number;
  normalBlocks?: number;
  fastBlocks?: number;
  source?: "rpc" | "esplora" | "fallback";
}
