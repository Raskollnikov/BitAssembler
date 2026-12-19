import type { ChainAdapter } from "./types";
import type { FeeEstimates, Utxo } from "../types";

const offlineErr = (m: string) =>
  new Error(`Offline mode: ${m}. Turn off offline mode to use the network.`);

export class OfflineAdapter implements ChainAdapter {
  name = "Offline";
  supportsDryRun = false;

  async getUtxos(): Promise<Utxo[]> {
    throw offlineErr("address lookup is disabled");
  }

  async getUtxosByTxid(): Promise<Utxo[]> {
    throw offlineErr("TXID lookup is disabled");
  }

  async getOutspend(): Promise<{ spent: boolean }> {
    throw offlineErr("spend check is disabled");
  }

  async getPrevTxHex(): Promise<string> {
    throw offlineErr(
      "previous transaction fetch is disabled - import prev tx hex via JSON",
    );
  }

  async estimateFees(): Promise<FeeEstimates> {
    return {
      slow: 1,
      normal: 2,
      fast: 5,
      slowBlocks: 6,
      normalBlocks: 3,
      fastBlocks: 1,
      source: "fallback",
    };
  }

  async testAccept(): Promise<{ allowed: boolean; reason?: string }> {
    return { allowed: true, reason: "Offline mode - dry-run skipped" };
  }

  async broadcast(): Promise<string> {
    throw offlineErr(
      "broadcast is disabled - export the signed tx hex and broadcast on a networked device",
    );
  }
}
