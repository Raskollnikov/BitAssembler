import type { FeeEstimates, Utxo } from "../types";

export interface ChainAdapter {
  name: string;
  supportsDryRun: boolean;

  getUtxos(address: string): Promise<Utxo[]>;
  getUtxosByTxid?(txid: string, vout?: number): Promise<Utxo[]>;

  getOutspend(txid: string, vout: number): Promise<{ spent: boolean }>;
  getPrevTxHex(txid: string): Promise<string>;

  estimateFees(): Promise<FeeEstimates>;

  testAccept(rawHex: string): Promise<{ allowed: boolean; reason?: string }>;
  broadcast(rawHex: string): Promise<string>;
}
