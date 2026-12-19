import * as bitcoin from "bitcoinjs-lib";
import type { ChainAdapter } from "./types";
import type { FeeEstimates, Network, Utxo } from "../types";
import { toBitcoinNetwork } from "../validation";

interface EsploraUtxo {
  txid: string;
  vout: number;
  value: number;
  status?: { confirmed: boolean; block_height?: number };
}
interface EsploraVout {
  value: number;
  scriptpubkey: string;
  scriptpubkey_address?: string;
}
interface EsploraTransaction {
  txid: string;
  vout: EsploraVout[];
  status?: { confirmed: boolean; block_height?: number };
}
interface EsploraOutspend {
  spent: boolean;
}
interface EsploraFeeEstimates {
  [target: string]: number | undefined;
}
interface RecommendedFees {
  fastestFee?: number;
  halfHourFee?: number;
  hourFee?: number;
  economyFee?: number;
  minimumFee?: number;
}

const TXID_RE = /^[0-9a-fA-F]{64}$/;

export class EsploraAdapter implements ChainAdapter {
  name = "Esplora";
  supportsDryRun = false;

  private baseUrl: string;
  private network: Network;
  private txCache = new Map<string, EsploraTransaction>();
  private prevHexCache = new Map<string, string>();
  private tipHeight: number | null = null;
  private tipAt = 0;

  constructor(baseUrl: string, network: Network = "mainnet") {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.network = network;
  }

  private async json<T>(path: string): Promise<T> {
    const res = await fetch(this.baseUrl + path, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Esplora ${res.status}: ${await res.text()}`);
    return (await res.json()) as T;
  }

  private async text(path: string, init?: RequestInit): Promise<string> {
    const res = await fetch(this.baseUrl + path, {
      ...init,
      signal: AbortSignal.timeout(15_000),
    });
    const body = await res.text();
    if (!res.ok) throw new Error(`Esplora ${res.status}: ${body}`);
    return body;
  }

  async getTipHeight(): Promise<number | null> {
    if (this.tipHeight !== null && Date.now() - this.tipAt < 30_000)
      return this.tipHeight;
    try {
      const raw = await this.text("/blocks/tip/height");
      const n = Number(raw.trim());
      if (!Number.isFinite(n)) return null;
      this.tipHeight = n;
      this.tipAt = Date.now();
      return n;
    } catch {
      return null;
    }
  }

  private confirmationsFor(
    status: { confirmed: boolean; block_height?: number } | undefined,
    tip: number | null,
  ): number {
    if (!status?.confirmed) return 0;
    if (tip == null || status.block_height == null) return 1;
    return Math.max(1, tip - status.block_height + 1);
  }

  async getTx(txid: string): Promise<EsploraTransaction> {
    const clean = txid.trim().toLowerCase();
    const cached = this.txCache.get(clean);
    if (cached) return cached;
    const tx = await this.json<EsploraTransaction>(`/tx/${clean}`);
    this.txCache.set(clean, tx);
    return tx;
  }

  async getTxOutspends(txid: string): Promise<EsploraOutspend[]> {
    const clean = txid.trim().toLowerCase();
    return this.json<EsploraOutspend[]>(`/tx/${clean}/outspends`);
  }

  async getTxOutspend(txid: string, vout: number): Promise<EsploraOutspend> {
    const clean = txid.trim().toLowerCase();
    try {
      return await this.json<EsploraOutspend>(`/tx/${clean}/outspend/${vout}`);
    } catch {
      const all = await this.getTxOutspends(clean);
      const item = all[vout];
      if (!item)
        throw new Error(`Esplora: no outspend info for ${clean}:${vout}`);
      return item;
    }
  }

  async getGenesisHash(): Promise<string | null> {
    try {
      return (await this.text("/block-height/0")).trim();
    } catch {
      return null;
    }
  }

  async getUtxos(address: string): Promise<Utxo[]> {
    const addr = address.trim();
    if (!addr) throw new Error("Enter a Bitcoin address");
    if (TXID_RE.test(addr)) {
      throw new Error(
        "That is a transaction ID (txid), not an address. Switch to TXID mode.",
      );
    }

    let spk: string;
    try {
      spk = Buffer.from(
        bitcoin.address.toOutputScript(addr, toBitcoinNetwork(this.network)),
      ).toString("hex");
    } catch {
      throw new Error(`Invalid ${this.network} address`);
    }

    const list = await this.json<EsploraUtxo[]>(
      `/address/${encodeURIComponent(addr)}/utxo`,
    );
    const tip = await this.getTipHeight();

    return list.map((u) => ({
      txid: u.txid,
      vout: u.vout,
      valueSats: u.value,
      confirmations: this.confirmationsFor(u.status, tip),
      scriptPubKeyHex: spk,
      address: addr,
      selected: true,
    }));
  }

  async getUtxosByTxid(txid: string, vout?: number): Promise<Utxo[]> {
    const clean = txid.trim().toLowerCase();
    if (!TXID_RE.test(clean))
      throw new Error("Invalid txid: must be 64 hex characters");

    const tx = await this.getTx(clean);
    const tip = await this.getTipHeight();
    const conf = this.confirmationsFor(tx.status, tip);

    if (vout !== undefined && vout !== null && !Number.isNaN(vout)) {
      const idx = Number(vout);
      if (!Number.isInteger(idx) || idx < 0 || idx >= tx.vout.length) {
        throw new Error(
          `Invalid vout ${vout}: tx has ${tx.vout.length} outputs (0..${tx.vout.length - 1})`,
        );
      }
      const sp = await this.getTxOutspend(clean, idx);
      if (sp.spent) throw new Error(`Output ${clean}:${idx} is already spent`);
      const v = tx.vout[idx];
      return [
        {
          txid: clean,
          vout: idx,
          valueSats: v.value,
          confirmations: conf,
          scriptPubKeyHex: v.scriptpubkey,
          address: v.scriptpubkey_address,
          selected: true,
        },
      ];
    }

    const outspends = await this.getTxOutspends(clean);
    const out: Utxo[] = [];
    tx.vout.forEach((v, i) => {
      if (!outspends[i]?.spent) {
        out.push({
          txid: clean,
          vout: i,
          valueSats: v.value,
          confirmations: conf,
          scriptPubKeyHex: v.scriptpubkey,
          address: v.scriptpubkey_address,
          selected: true,
        });
      }
    });
    if (out.length === 0)
      throw new Error("All outputs of this transaction are already spent");
    return out;
  }

  async getOutspend(txid: string, vout: number): Promise<{ spent: boolean }> {
    const r = await this.getTxOutspend(txid, vout);
    return { spent: !!r.spent };
  }

  async getPrevTxHex(txid: string): Promise<string> {
    const clean = txid.trim().toLowerCase();
    const cached = this.prevHexCache.get(clean);
    if (cached) return cached;
    const hex = await this.text(`/tx/${clean}/hex`);
    this.prevHexCache.set(clean, hex);
    return hex;
  }

  async estimateFees(): Promise<FeeEstimates> {
    try {
      const e = await this.json<EsploraFeeEstimates>("/fee-estimates");
      const pick = (target: string, fallback: number): number =>
        Math.max(1, Math.ceil(e[target] ?? fallback));
      return {
        slow: pick("6", 1),
        normal: pick("3", 2),
        fast: pick("1", 3),
        slowBlocks: 6,
        normalBlocks: 3,
        fastBlocks: 1,
        source: "esplora",
      };
    } catch {}
    try {
      const f = await this.json<RecommendedFees>("/v1/fees/recommended");
      return {
        slow: Math.max(1, Math.ceil(f.hourFee ?? f.economyFee ?? 1)),
        normal: Math.max(1, Math.ceil(f.halfHourFee ?? f.hourFee ?? 2)),
        fast: Math.max(1, Math.ceil(f.fastestFee ?? f.halfHourFee ?? 3)),
        slowBlocks: 6,
        normalBlocks: 3,
        fastBlocks: 1,
        source: "esplora",
      };
    } catch {}
    try {
      const f = await this.json<RecommendedFees>("/fees");
      return {
        slow: Math.max(1, Math.ceil(f.hourFee ?? f.economyFee ?? 1)),
        normal: Math.max(1, Math.ceil(f.halfHourFee ?? f.hourFee ?? 2)),
        fast: Math.max(1, Math.ceil(f.fastestFee ?? f.halfHourFee ?? 3)),
        slowBlocks: 6,
        normalBlocks: 3,
        fastBlocks: 1,
        source: "esplora",
      };
    } catch (e) {
      throw new Error(
        `Cannot fetch fee estimates: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  async testAccept(
    _rawHex: string,
  ): Promise<{ allowed: boolean; reason: string }> {
    return {
      allowed: true,
      reason:
        "Esplora does not support testmempoolaccept, use Bitcoin Core RPC for dry-run",
    };
  }

  async broadcast(rawHex: string): Promise<string> {
    const first = await fetch(`${this.baseUrl}/tx`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: rawHex,
      signal: AbortSignal.timeout(20_000),
    });
    if (first.ok) {
      const text = await first.text();
      try {
        const j = JSON.parse(text) as { txid?: string };
        if (j.txid) return j.txid;
      } catch {}
      return text.trim();
    }
    const firstBody = await first.text();
    if (first.status !== 404 && first.status !== 405) {
      throw new Error(`Broadcast rejected: ${firstBody}`);
    }
    const second = await fetch(`${this.baseUrl}/broadcast`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hex: rawHex }),
      signal: AbortSignal.timeout(20_000),
    });
    const secondText = await second.text();
    if (!second.ok) throw new Error(`Broadcast rejected: ${secondText}`);
    try {
      const j = JSON.parse(secondText) as { txid?: string; error?: string };
      if (j.error) throw new Error(`Broadcast rejected: ${j.error}`);
      if (j.txid) return j.txid;
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("Broadcast rejected"))
        throw e;
    }
    return secondText.trim();
  }
}
