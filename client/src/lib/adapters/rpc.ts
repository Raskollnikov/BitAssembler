import type { ChainAdapter } from "./types";
import type { FeeEstimates, Utxo } from "../types";

export interface RpcOptions {
  url: string;
  authMode: "cookie" | "userpass";
  user?: string;
  pass?: string;
  cookie?: string;
}

class RpcHttpError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "RpcHttpError";
    this.status = status;
  }
}

class RpcMethodError extends Error {
  code?: number;
  constructor(message: string, code?: number) {
    super(message);
    this.name = "RpcMethodError";
    this.code = code;
  }
}

export class RpcAdapter implements ChainAdapter {
  name = "Bitcoin Core RPC";
  supportsDryRun = true;
  private opts: RpcOptions;

  constructor(opts: RpcOptions) {
    this.opts = opts;
  }

  private async call(method: string, params: any[] = []): Promise<any> {
    const auth =
      this.opts.authMode === "cookie"
        ? (this.opts.cookie ?? "")
        : `${this.opts.user ?? ""}:${this.opts.pass ?? ""}`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    let res: Response;
    try {
      res = await fetch(this.opts.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Basic " + btoa(auth),
        },
        body: JSON.stringify({
          jsonrpc: "1.0",
          id: "bitassembler",
          method,
          params,
        }),
        signal: controller.signal,
      });
    } catch (e) {
      throw new Error(
        `Cannot reach RPC at ${this.opts.url}  is bitcoind running and is CORS/proxy configured? ( ${e instanceof Error ? e.message : String(e)} )`,
      );
    } finally {
      clearTimeout(timeout);
    }

    if (!res.ok) {
      const body = await res.text();
      throw new RpcHttpError(
        `RPC HTTP ${res.status} ( ${res.statusText} )${body ? `: ${body.slice(0, 200)}` : ""}`,
        res.status,
      );
    }

    const json = await res.json();
    if (json.error) {
      throw new RpcMethodError(
        `${method}: ${json.error.message}`,
        json.error.code,
      );
    }
    return json.result;
  }

  async getChain(): Promise<string | null> {
    const info = await this.call("getblockchaininfo");
    return info?.chain ?? null;
  }

  async getTipHeight(): Promise<number | null> {
    const count = await this.call("getblockcount");
    return typeof count === "number" ? count : null;
  }

  async getUtxos(address: string): Promise<Utxo[]> {
    try {
      const list: any[] = await this.call("listunspent", [
        0,
        9999999,
        [address],
      ]);
      return list.map((u) => ({
        txid: u.txid,
        vout: u.vout,
        valueSats: Math.round(u.amount * 1e8),
        confirmations: u.confirmations,
        scriptPubKeyHex: u.scriptPubKey,
        address: u.address,
        selected: true,
      }));
    } catch (e) {
      if (!(e instanceof RpcMethodError)) throw e;

      const scan = await this.call("scantxoutset", [
        "start",
        [`addr( ${address} )`],
      ]);
      const out: Utxo[] = [];
      for (const u of scan?.unspents ?? []) {
        const outpoint = String(u.txid);
        let txid = outpoint;
        let vout = Number(u.vout ?? 0);
        if (outpoint.includes(":")) {
          const [t, v] = outpoint.split(":");
          txid = t;
          vout = Number(v);
        }
        const txout = await this.call("gettxout", [txid, vout, true]).catch(
          () => null,
        );
        out.push({
          txid,
          vout,
          valueSats: Math.round(u.amount * 1e8),
          confirmations: txout?.confirmations ?? 0,
          scriptPubKeyHex: u.scriptPubKey,
          address,
          selected: true,
        });
      }
      return out;
    }
  }

  async getOutspend(txid: string, vout: number): Promise<{ spent: boolean }> {
    const r = await this.call("gettxout", [txid, vout, true]);
    return { spent: r === null };
  }

  async getPrevTxHex(txid: string): Promise<string> {
    return this.call("getrawtransaction", [txid, false]);
  }

  async estimateFees(): Promise<FeeEstimates> {
    await this.call("getblockchaininfo");

    const est = async (
      targetBlocks: number,
      fallback: number,
    ): Promise<{ rate: number; blocks: number }> => {
      try {
        const r = await this.call("estimatesmartfee", [targetBlocks]);
        const btcPerKvB = r?.feerate;
        const blocks =
          typeof r?.blocks === "number" && r.blocks > 0
            ? r.blocks
            : targetBlocks;
        if (!btcPerKvB) return { rate: fallback, blocks };
        return {
          rate: Math.max(1, Math.ceil((btcPerKvB * 1e8) / 1000)),
          blocks,
        };
      } catch (e) {
        if (e instanceof RpcMethodError)
          return { rate: fallback, blocks: targetBlocks };
        throw e;
      }
    };

    const slow = await est(6, 1);
    const normal = await est(3, 2);
    const fast = await est(1, 3);

    return {
      slow: slow.rate,
      normal: normal.rate,
      fast: fast.rate,
      slowBlocks: slow.blocks,
      normalBlocks: normal.blocks,
      fastBlocks: fast.blocks,
      source: "rpc",
    };
  }

  async testAccept(
    rawHex: string,
  ): Promise<{ allowed: boolean; reason?: string }> {
    const r = await this.call("testmempoolaccept", [[rawHex]]);
    const first = Array.isArray(r) ? r[0] : r;
    return { allowed: !!first?.allowed, reason: first?.["reject-reason"] };
  }

  async decodePsbt(psbtBase64: string): Promise<any> {
    return this.call("decodepsbt", [psbtBase64]);
  }

  async analyzePsbt(psbtBase64: string): Promise<any> {
    return this.call("analyzepsbt", [psbtBase64]);
  }

  async testAcceptRaw(rawHex: string): Promise<any> {
    return this.call("testmempoolaccept", [[rawHex]]);
  }

  async broadcast(rawHex: string): Promise<string> {
    return this.call("sendrawtransaction", [rawHex]);
  }
}
