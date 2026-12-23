import { useMemo } from "react";
import { create } from "zustand";
import * as bitcoin from "bitcoinjs-lib";
import type {
  Network,
  Utxo,
  Recipient,
  FeeEstimates,
  ScriptType,
} from "./lib/types";
import { computePlan, clearPlanCache, satsFromRecipient } from "./lib/plan";
import {
  INPUT_VBYTES,
  OUTPUT_VBYTES,
  TX_OVERHEAD_VBYTES,
  opReturnOutputVbytes,
} from "./lib/fees";
import type { PlanInput, Plan } from "./lib/plan";
import {
  clearWifCache,
  toBitcoinNetwork,
  scriptTypeFromHex,
  isValidAddress,
  toOutputScriptHex,
} from "./lib/validation";
import { buildTransaction } from "./lib/builder";
import type { DraftResult } from "./lib/builder";
import type { ChainAdapter } from "./lib/adapters/types";
import { EsploraAdapter } from "./lib/adapters/esplora";
import { RpcAdapter } from "./lib/adapters/rpc";
import { OfflineAdapter } from "./lib/adapters/offline";
import type { PrivacyLevel } from "./lib/types";
import { matchKeyMaterialToScript, resolveKeyMaterial } from "./lib/keyring";
import { selfCheckTx } from "./lib/selfcheck";
import type { SelfCheckResult } from "./lib/selfcheck";

type FetchMode = "address" | "txid";
type PreviewTab = "Flow" | "Overview" | "Raw Hex" | "Inspect";
type Unit = "BTC" | "SATS";

interface RpcConfig {
  url: string;
  authMode: "cookie" | "userpass";
  user: string;
  pass: string;
  cookie: string;
}
interface DraftState extends DraftResult {
  dryRun?: { allowed: boolean; reason?: string } | null;
}
export interface GroupKey {
  raw: string;
  kind: "wif" | "pubkey";
  wif?: string;
  pubkeyHex?: string;
  matched: boolean;
  matchedType?: ScriptType;
  uncompressed?: boolean;
  error?: string;
  derivedAddress?: string;
}

const ESPLORA_DEFAULTS: Record<Network, string> = {
  mainnet: "/api",
  testnet: "https://mempool.space/testnet/api",
  signet: "https://mempool.space/signet/api",
  testnet4: "https://mempool.space/testnet4/api",
};

const GENESIS_BY_NETWORK: Record<Network, string> = {
  mainnet: "000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f",
  testnet: "000000000933ea01ad0ee984209779baaec3ced90fa3f408719526f8d77f4943",
  signet: "00000008819873e925422c1ff0f99f7cc9bbb232af63a077a480a3633bee1ef6",
  testnet4: "00000000da84f2bafbbc53dee25a72ae507ff4914b867c565be350b0da8bf043",
};

export function adapterBaseUrl(
  s: Pick<AppState, "adapterType" | "customEsploraUrl" | "rpc" | "network">,
): string {
  if (s.adapterType === "rpc") return s.rpc.url;
  return s.customEsploraUrl.trim() || ESPLORA_DEFAULTS[s.network];
}

const adapterCache = new Map<string, ChainAdapter>();
const offlineAdapter = new OfflineAdapter();

function getAdapter(s: AppState): ChainAdapter {
  if (s.offlineMode) return offlineAdapter;
  const base = adapterBaseUrl(s);
  const key =
    s.adapterType === "rpc"
      ? `rpc|${base}|${s.rpc.authMode}|${s.rpc.user}|${s.rpc.cookie}|${s.network}`
      : `esplora|${base}|${s.network}`;
  let a = adapterCache.get(key);
  if (!a) {
    a =
      s.adapterType === "rpc"
        ? new RpcAdapter(s.rpc)
        : new EsploraAdapter(base, s.network);
    adapterCache.set(key, a);
  }
  return a;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

function utxoKey(u: Pick<Utxo, "txid" | "vout">): string {
  return `${u.txid}:${u.vout}`;
}

type UtxoTag = { label?: string; privacy?: PrivacyLevel };
const TAGS_STORAGE_KEY = "bitassembler:tags:v1";
const isBrowser =
  typeof window !== "undefined" && typeof localStorage !== "undefined";

function loadTags(): Record<string, UtxoTag> {
  if (!isBrowser) return {};
  try {
    const raw = localStorage.getItem(TAGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") return parsed;
  } catch {}
  return {};
}

function saveTags(tags: Record<string, UtxoTag>) {
  if (!isBrowser) return;
  try {
    if (Object.keys(tags).length === 0) {
      localStorage.removeItem(TAGS_STORAGE_KEY);
    } else {
      localStorage.setItem(TAGS_STORAGE_KEY, JSON.stringify(tags));
    }
  } catch {}
}

function applyTags(utxos: Utxo[], tags: Record<string, UtxoTag>): Utxo[] {
  let changed = false;
  const result = utxos.map((u) => {
    const t = tags[utxoKey(u)];
    const newLabel = t?.label;
    const newPrivacy = t?.privacy;
    if (u.label === newLabel && u.privacy === newPrivacy) return u;
    changed = true;
    return { ...u, label: newLabel, privacy: newPrivacy };
  });
  return changed ? result : utxos;
}

function mergeUtxos(prev: Utxo[], incoming: Utxo[]): Utxo[] {
  const map = new Map<string, Utxo>();
  for (const u of prev) map.set(utxoKey(u), u);
  for (const u of incoming) {
    const k = utxoKey(u);
    const existing = map.get(k);
    map.set(
      k,
      existing
        ? {
            ...u,
            selected: existing.selected,
            label: u.label ?? existing.label,
            privacy: u.privacy ?? existing.privacy,
          }
        : { ...u, selected: true },
    );
  }
  return [...map.values()];
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(Math.max(1, limit), items.length) }, () =>
      worker(),
    ),
  );
  return results;
}

let idleTimer: ReturnType<typeof setTimeout> | null = null;
function armIdleClear(clear: () => void) {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(clear, 5 * 60 * 1000);
}
function disarmIdleClear() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

let pendingKeyLines: string[] = [];

function matchKeyLinesToGroups(
  lines: string[],
  utxos: Utxo[],
  network: Network,
  existing: Map<string, GroupKey>,
): { next: Map<string, GroupKey>; unmatched: string[] } {
  const next = new Map(existing);
  const knownScripts = new Set(
    utxos.map((u) => u.scriptPubKeyHex.toLowerCase()),
  );
  const unmatched: string[] = [];

  for (const line of lines) {
    const resolved = resolveKeyMaterial(line, network);
    if (!resolved.key) continue;
    let matchedAny = false;
    for (const [type, scriptHex] of Object.entries(
      resolved.key.scripts,
    ) as Array<[ScriptType, string]>) {
      const scriptKey = scriptHex.toLowerCase();
      if (!knownScripts.has(scriptKey)) continue;
      matchedAny = true;
      next.set(scriptKey, {
        raw: line,
        kind: resolved.key.kind,
        wif: resolved.key.kind === "wif" ? line : undefined,
        pubkeyHex: resolved.key.pubkeyHex,
        matched: true,
        matchedType: type,
        uncompressed: resolved.key.uncompressed,
        derivedAddress: resolved.key.addresses[type],
      });
    }
    if (!matchedAny) unmatched.push(line);
  }
  return { next, unmatched };
}

export interface AppState {
  offlineMode: boolean;
  setOfflineMode: (v: boolean) => void;

  importFromJson: (jsonText: string) => {
    ok: boolean;
    utxos: number;
    prevTxs: number;
    errors: string[];
  };
  exportUtxosJson: () => string;

  utxoTags: Record<string, UtxoTag>;
  setUtxoTag: (key: string, patch: Partial<UtxoTag>) => void;
  clearUtxoTag: (key: string) => void;
  clearAllUtxoTags: () => void;
  addWifsBatch: (raw: string) => void;

  network: Network;
  setNetwork: (n: Network) => void;

  keysByScript: Map<string, GroupKey>;
  setGroupKey: (scriptHex: string, raw: string) => void;
  clearGroupKey: (scriptHex: string) => void;
  wipeKeys: () => void;
  clearAllKeys: () => void;

  changeOverride: string;
  setChangeOverride: (v: string) => void;

  fetchMode: FetchMode;
  setFetchMode: (m: FetchMode) => void;
  fetchAddress: string;
  setFetchAddress: (v: string) => void;
  fetchTxid: string;
  setFetchTxid: (v: string) => void;
  fetchVout: string;
  setFetchVout: (v: string) => void;

  utxos: Utxo[];
  fetchingUtxos: boolean;
  fetchUtxos: () => Promise<void>;
  toggleUtxo: (txid: string, vout: number) => void;
  selectAll: () => void;
  autoSelect: () => void;
  clearUtxos: () => void;

  recipients: Recipient[];
  recipientUnit: Unit;
  setRecipientUnit: (u: Unit) => void;
  addRecipient: () => void;
  updateRecipient: (id: string, patch: Partial<Recipient>) => void;
  removeRecipient: (id: string) => void;
  setRecipients: (r: Recipient[]) => void;
  csvErrors: string[];
  setCsvErrors: (e: string[]) => void;

  opReturnEnabled: boolean;
  setOpReturnEnabled: (v: boolean) => void;
  opReturnMode: "Text" | "Hex";
  setOpReturnMode: (v: "Text" | "Hex") => void;
  opReturnValue: string;
  setOpReturnValue: (v: string) => void;

  satPerVb: number;
  setSatPerVb: (v: number) => void;
  feeEstimates: FeeEstimates | null;
  rbf: boolean;
  setRbf: (v: boolean) => void;

  adapterType: "esplora" | "rpc";
  setAdapterType: (t: "esplora" | "rpc") => void;
  customEsploraUrl: string;
  setCustomEsploraUrl: (v: string) => void;
  rpc: RpcConfig;
  setRpc: (patch: Partial<RpcConfig>) => void;
  connectionStatus:
    | "disconnected"
    | "connecting"
    | "connected"
    | "error"
    | "offline";
  connectionError: string | null;
  tipHeight: number | null;
  networkVerified: boolean;
  testConnection: () => Promise<void>;

  draft: DraftState | null;
  buildStatus: "idle" | "building" | "ready" | "error";
  buildError: string | null;
  prepare: (opts: { sign: boolean }) => Promise<void>;
  broadcast: () => Promise<void>;
  broadcastResult: { txid?: string; error?: string } | null;
  importSignedPsbt: (b64: string) => Promise<void>;
  reset: () => void;

  prevTxHexCache: Map<string, string>;
  fetchPrevTxHex: (txid: string) => Promise<string>;

  previewTab: PreviewTab;
  setPreviewTab: (t: PreviewTab) => void;
  nodeModalOpen: boolean;
  setNodeModalOpen: (v: boolean) => void;

  nodeVerify: {
    type: "decodepsbt" | "analyzepsbt" | "testmempoolaccept";
    loading: boolean;
    data?: any;
    error?: string;
  } | null;
  runNodeVerify: (
    type: "decodepsbt" | "analyzepsbt" | "testmempoolaccept",
    psbtBase64: string | null,
    rawHex: string | null,
  ) => Promise<void>;
  clearNodeVerify: () => void;

  qrModal: { mode: "export" | "import" | "export-raw" | "import-raw" } | null;
  openQrModal: (
    mode: "export" | "import" | "export-raw" | "import-raw",
  ) => void;
  closeQrModal: () => void;
  loadExternalRawTx: (rawHex: string) => {
    ok: boolean;
    error?: string;
    txid?: string;
  };
}

export function buildInputKeyMaps(s: AppState): {
  inputWifs: Record<string, string>;
  inputMeta: Record<string, { pubkey?: string }>;
} {
  const inputWifs: Record<string, string> = {};
  const inputMeta: Record<string, { pubkey?: string }> = {};
  for (const u of s.utxos) {
    if (!u.selected) continue;
    const k = s.keysByScript.get(u.scriptPubKeyHex.toLowerCase());
    if (!k?.matched) continue;
    const op = `${u.txid}:${u.vout}`;
    if (k.kind === "wif" && k.wif) inputWifs[op] = k.wif;
    if (k.pubkeyHex && k.pubkeyHex.length <= 66) {
      inputMeta[op] = { pubkey: k.pubkeyHex };
    }
  }
  return { inputWifs, inputMeta };
}

export function largestSelectedGroupAddress(s: AppState): string | null {
  const sums = new Map<string, { address: string; sum: number }>();
  for (const u of s.utxos) {
    if (!u.selected || !u.address) continue;
    const k = u.scriptPubKeyHex.toLowerCase();
    const cur = sums.get(k) ?? { address: u.address, sum: 0 };
    cur.sum += u.valueSats;
    sums.set(k, cur);
  }
  let best: { address: string; sum: number } | null = null;
  for (const v of sums.values()) {
    if (!best || v.sum > best.sum) best = v;
  }
  return best?.address ?? null;
}

export function effectiveChangeAddress(s: AppState): string | null {
  return s.changeOverride.trim() || largestSelectedGroupAddress(s);
}

export function expectedConfirmationBlocks(s: AppState): number | null {
  const f = s.feeEstimates;
  if (!f || f.source === "fallback") return null;
  const tiers = [
    { blocks: f.fastBlocks, rate: f.fast },
    { blocks: f.normalBlocks, rate: f.normal },
    { blocks: f.slowBlocks, rate: f.slow },
  ].filter(
    (t): t is { blocks: number; rate: number } => t.blocks !== undefined,
  );
  if (tiers.length === 0) return null;
  const highestRate = Math.max(...tiers.map((t) => t.rate));
  if (s.satPerVb >= highestRate) {
    return tiers.find((t) => t.rate === highestRate)?.blocks ?? null;
  }
  let best = tiers[0];
  let bestDiff = Math.abs(s.satPerVb - best.rate);
  for (const t of tiers.slice(1)) {
    const d = Math.abs(s.satPerVb - t.rate);
    if (d < bestDiff) {
      best = t;
      bestDiff = d;
    }
  }
  return best.blocks;
}

export function planInputFromState(s: AppState): PlanInput {
  const { inputWifs, inputMeta } = buildInputKeyMaps(s);
  return {
    network: s.network,
    utxos: s.utxos,
    recipients: s.recipients,
    opReturn: s.opReturnEnabled
      ? { enabled: true, mode: s.opReturnMode, value: s.opReturnValue }
      : null,
    satPerVb: s.satPerVb,
    rbf: s.rbf,
    changeAddress: effectiveChangeAddress(s),
    wif: null,
    inputWifs,
    inputMeta,
  };
}

const convertRecipient = (r: Recipient, to: Unit): Recipient => {
  const a = r.amount.trim();
  if (r.unit === to || !a || a.toUpperCase() === "MAX")
    return { ...r, unit: to };
  const sats = satsFromRecipient(r);
  if (sats === null) return { ...r, unit: to };
  const amount =
    to === "SATS"
      ? String(sats)
      : `${Math.floor(sats / 1e8)}.${String(sats % 1e8).padStart(8, "0")}`.replace(
          /\.?0+$/,
          "",
        );
  return { ...r, unit: to, amount };
};

export const useApp = create<AppState>((set, get) => ({
  offlineMode: false,

  utxoTags: loadTags(),

  network: "mainnet",
  setNetwork: (n) => {
    clearWifCache();
    clearPlanCache();

    adapterCache.clear();
    pendingKeyLines = [];
    disarmIdleClear();
    set({
      network: n,
      utxos: [],
      keysByScript: new Map(),
      draft: null,
      nodeVerify: null,
      buildError: null,
      broadcastResult: null,
      changeOverride: "",
      fetchAddress: "",
      fetchTxid: "",
      fetchVout: "",
      networkVerified: false,
      connectionStatus: get().offlineMode ? "offline" : "disconnected",
      connectionError: null,
    });
    if (!get().offlineMode) get().testConnection();
  },
  setOfflineMode: (v) => {
    const s = get();
    if (s.offlineMode === v) return;
    adapterCache.clear();
    set({
      offlineMode: v,
      connectionStatus: v ? "offline" : "disconnected",
      connectionError: null,
      tipHeight: null,
      feeEstimates: null,
      networkVerified: false,
      buildError: null,
      broadcastResult: null,
      draft: null,
      nodeVerify: null,
    });
    if (!v) get().testConnection();
  },

  importFromJson: (jsonText) => {
    const s = get();
    const errors: string[] = [];

    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch (e) {
      return {
        ok: false,
        utxos: 0,
        prevTxs: 0,
        errors: ["Invalid JSON: " + msg(e)],
      };
    }

    let utxoItems: unknown[] = [];
    const prevTxMap: Record<string, string> = {};

    if (Array.isArray(parsed)) {
      utxoItems = parsed;
    } else if (parsed && typeof parsed === "object") {
      const obj = parsed as any;
      if (Array.isArray(obj.utxos)) utxoItems = obj.utxos;
      if (obj.prevTxs && typeof obj.prevTxs === "object") {
        for (const [k, v] of Object.entries(obj.prevTxs)) {
          if (typeof v === "string") prevTxMap[k] = v;
        }
      }
    } else {
      return {
        ok: false,
        utxos: 0,
        prevTxs: 0,
        errors: ["Expected a JSON array of UTXOs or { utxos: [...] }"],
      };
    }

    const incoming: Utxo[] = [];
    for (let i = 0; i < utxoItems.length; i++) {
      const it = utxoItems[i];
      if (!it || typeof it !== "object") {
        errors.push(`Item ${i + 1}: not an object`);
        continue;
      }
      const o = it as any;
      const txid = String(o.txid ?? "").toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(txid)) {
        errors.push(`Item ${i + 1}: invalid txid`);
        continue;
      }
      const vout = Number(o.vout ?? 0);
      if (!Number.isInteger(vout) || vout < 0) {
        errors.push(`Item ${i + 1}: invalid vout`);
        continue;
      }

      let valueSats: number | null = null;
      if (
        typeof o.valueSats === "number" &&
        Number.isInteger(o.valueSats) &&
        o.valueSats > 0
      ) {
        valueSats = o.valueSats;
      } else if (
        typeof o.value === "number" &&
        Number.isInteger(o.value) &&
        o.value > 0
      ) {
        valueSats = o.value;
      } else if (typeof o.amount === "number" || typeof o.amount === "string") {
        const amt = Number(o.amount);
        const unit = String(o.unit ?? "SATS").toUpperCase();
        if (Number.isFinite(amt) && amt > 0) {
          valueSats = unit === "BTC" ? Math.round(amt * 1e8) : Math.round(amt);
        }
      }
      if (valueSats === null || valueSats <= 0) {
        errors.push(`Item ${i + 1}: missing or invalid valueSats`);
        continue;
      }

      let scriptPubKeyHex =
        typeof o.scriptPubKeyHex === "string"
          ? o.scriptPubKeyHex.toLowerCase()
          : "";
      const address =
        typeof o.address === "string" ? o.address.trim() : undefined;

      if (scriptPubKeyHex && !/^[0-9a-f]+$/.test(scriptPubKeyHex)) {
        errors.push(`Item ${i + 1}: invalid scriptPubKeyHex`);
        continue;
      }
      if (!scriptPubKeyHex && !address) {
        errors.push(`Item ${i + 1}: needs scriptPubKeyHex or address`);
        continue;
      }
      if (!scriptPubKeyHex && address) {
        try {
          scriptPubKeyHex = toOutputScriptHex(address, s.network);
        } catch {
          errors.push(
            `Item ${i + 1}: address "${address.slice(0, 12)}…" is not valid for ${s.network}`,
          );
          continue;
        }
      }

      const confirmations =
        typeof o.confirmations === "number" &&
        Number.isInteger(o.confirmations) &&
        o.confirmations >= 0
          ? o.confirmations
          : 0;

      incoming.push({
        txid,
        vout,
        valueSats,
        confirmations,
        scriptPubKeyHex,
        address,
        selected: true,
        label: typeof o.label === "string" ? o.label : undefined,
        privacy:
          o.privacy === "high" || o.privacy === "medium" || o.privacy === "low"
            ? o.privacy
            : undefined,
      });
    }

    const nextPrevCache = new Map(s.prevTxHexCache);
    let prevAdded = 0;
    for (const [txid, hex] of Object.entries(prevTxMap)) {
      const t = txid.toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(t)) {
        errors.push(`prevTx: invalid txid ${txid.slice(0, 12)}…`);
        continue;
      }
      if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length % 2 !== 0) {
        errors.push(`prevTx: invalid hex for ${t.slice(0, 12)}…`);
        continue;
      }
      nextPrevCache.set(t, hex.toLowerCase());
      prevAdded++;
    }

    const nextTags = { ...s.utxoTags };
    for (const u of incoming) {
      if (u.label !== undefined || u.privacy !== undefined) {
        const k = utxoKey(u);
        nextTags[k] = {
          ...(nextTags[k] ?? {}),
          ...(u.label !== undefined ? { label: u.label } : {}),
          ...(u.privacy !== undefined ? { privacy: u.privacy } : {}),
        };
      }
    }
    saveTags(nextTags);

    const merged = mergeUtxos(s.utxos, incoming);
    const finalUtxos = applyTags(merged, nextTags);

    set({
      utxos: finalUtxos,
      utxoTags: nextTags,
      prevTxHexCache: nextPrevCache,
      draft: null,
    });

    return {
      ok: errors.length === 0,
      utxos: incoming.length,
      prevTxs: prevAdded,
      errors,
    };
  },
  exportUtxosJson: () => {
    const s = get();
    const utxos = s.utxos
      .filter((u) => u.selected)
      .map((u) => ({
        txid: u.txid,
        vout: u.vout,
        valueSats: u.valueSats,
        scriptPubKeyHex: u.scriptPubKeyHex,
        ...(u.address ? { address: u.address } : {}),
        confirmations: u.confirmations,
        ...(u.label ? { label: u.label } : {}),
        ...(u.privacy ? { privacy: u.privacy } : {}),
      }));
    return JSON.stringify({ utxos }, null, 2);
  },

  setUtxoTag: (key, patch) => {
    const s = get();
    const next = { ...s.utxoTags };
    const cur = next[key] ?? {};
    const updated = { ...cur, ...patch };
    if (updated.label === undefined && updated.privacy === undefined) {
      delete next[key];
    } else {
      next[key] = updated;
    }
    saveTags(next);
    set({
      utxoTags: next,
      utxos: applyTags(s.utxos, next),
      draft: null,
    });
  },
  clearUtxoTag: (key) => {
    const s = get();
    const next = { ...s.utxoTags };
    delete next[key];
    saveTags(next);
    set({
      utxoTags: next,
      utxos: applyTags(s.utxos, next),
      draft: null,
    });
  },
  clearAllUtxoTags: () => {
    saveTags({});
    const s = get();
    set({
      utxoTags: {},
      utxos: applyTags(
        s.utxos.map((u) => ({ ...u, label: undefined, privacy: undefined })),
        {},
      ),
      draft: null,
    });
  },

  keysByScript: new Map(),
  setGroupKey: (scriptHex, raw) => {
    const s = get();
    const key = scriptHex.toLowerCase();
    const lines = raw
      .split(/[\s,;]+/)
      .map((l) => l.trim())
      .filter(Boolean);
    const next = new Map(s.keysByScript);

    if (lines.length === 0) {
      next.delete(key);
      set({ keysByScript: next, draft: null });
      return;
    }

    let chosen: GroupKey | null = null;
    for (const line of lines) {
      const m = matchKeyMaterialToScript(line, scriptHex, s.network);
      const entry: GroupKey = {
        raw: m.matched ? line : "",
        kind: m.key?.kind ?? "wif",
        wif: m.matched && m.key?.kind === "wif" ? line : undefined,
        pubkeyHex: m.key?.pubkeyHex,
        matched: m.matched,
        matchedType: m.matchedType,
        uncompressed: m.key?.uncompressed,
        error: m.matched ? undefined : (m.error ?? "Key mismatch"),
        derivedAddress: m.matchedType
          ? m.derivedAddresses?.[m.matchedType]
          : (m.derivedAddresses?.p2wpkh ??
            m.derivedAddresses?.p2pkh ??
            m.derivedAddresses?.p2tr),
      };
      if (m.matched) {
        chosen = entry;
        break;
      }
      if (!chosen) chosen = entry;
    }
    if (chosen) next.set(key, chosen);
    set({ keysByScript: next, draft: null });
    armIdleClear(() => get().wipeKeys());
  },
  clearGroupKey: (scriptHex) => {
    const next = new Map(get().keysByScript);
    next.delete(scriptHex.toLowerCase());
    set({ keysByScript: next, draft: null });
  },
  addWifsBatch: (raw) => {
    const s = get();
    const lines = raw
      .split(/[\s,;]+/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    const combined = [...pendingKeyLines, ...lines];
    const { next, unmatched } = matchKeyLinesToGroups(
      combined,
      s.utxos,
      s.network,
      s.keysByScript,
    );
    pendingKeyLines = unmatched;

    set({ keysByScript: next, draft: null });
    armIdleClear(() => get().wipeKeys());
  },
  wipeKeys: () => {
    clearWifCache();
    clearPlanCache();
    pendingKeyLines = [];
    disarmIdleClear();
    set({ keysByScript: new Map() });
  },
  clearAllKeys: () => {
    get().wipeKeys();
  },

  changeOverride: "",
  setChangeOverride: (v) => set({ changeOverride: v, draft: null }),

  fetchMode: "address",
  setFetchMode: (m) => set({ fetchMode: m, connectionError: null }),
  fetchAddress: "",
  setFetchAddress: (v) => set({ fetchAddress: v }),
  fetchTxid: "",
  setFetchTxid: (v) => set({ fetchTxid: v, connectionError: null }),
  fetchVout: "",
  setFetchVout: (v) => set({ fetchVout: v, connectionError: null }),

  utxos: [],
  fetchingUtxos: false,
  fetchUtxos: async () => {
    const s = get();
    if (s.offlineMode) {
      set({
        connectionError:
          "Offline mode is on - disable it to fetch from a network source, or import UTXOs from JSON.",
      });
      return;
    }
    set({ fetchingUtxos: true, connectionError: null });
    try {
      let incoming: Utxo[] = [];
      let partialError: string | null = null;

      if (s.fetchMode === "address") {
        const raw = s.fetchAddress.trim();
        if (!raw) throw new Error("Enter one or more Bitcoin addresses");

        const addresses = raw
          .split(/[\s,;]+/)
          .map((a) => a.trim())
          .filter(Boolean);

        if (addresses.length === 0)
          throw new Error("Enter at least one address");

        for (const addr of addresses) {
          if (/^[0-9a-fA-F]{64}$/.test(addr)) {
            throw new Error(
              `"${addr.slice(0, 12)}…" is a txid, not an address. Switch to TXID mode.`,
            );
          }
        }

        const adapter = getAdapter(s);
        const limit = s.adapterType === "rpc" ? 1 : 4;

        const settled = await mapLimit(addresses, limit, async (addr) => {
          try {
            const list = await adapter.getUtxos(addr);
            return { ok: true as const, addr, list };
          } catch (e) {
            return { ok: false as const, addr, error: msg(e) };
          }
        });

        const failed = settled.filter(
          (r): r is { ok: false; addr: string; error: string } => !r.ok,
        );
        incoming = settled.flatMap((r) => (r.ok ? r.list : []));

        if (failed.length > 0) {
          const summary = failed
            .map((f) => `${f.addr.slice(0, 12)}…: ${f.error}`)
            .join("; ");
          if (incoming.length === 0) throw new Error(summary);
          partialError = `Some addresses failed: ${summary}`;
        }
      } else {
        if (s.adapterType !== "esplora") {
          throw new Error(
            "TXID lookup is supported with Esplora only, use Address mode with Bitcoin Core RPC",
          );
        }
        const txid = s.fetchTxid.trim();
        if (!txid) throw new Error("Enter a transaction ID");
        const vout =
          s.fetchVout.trim() === "" ? undefined : Number(s.fetchVout.trim());
        if (vout !== undefined && !Number.isInteger(vout)) {
          throw new Error("vout must be an integer");
        }
        const adapter = getAdapter(s) as EsploraAdapter;
        incoming = await adapter.getUtxosByTxid(txid, vout);
      }

      const adapter = getAdapter(s);
      let tip: number | null = s.tipHeight;
      try {
        const a: any = adapter;
        if (typeof a.getTipHeight === "function") tip = await a.getTipHeight();
      } catch {}

      const merged = mergeUtxos(get().utxos, incoming);
      const finalUtxos = applyTags(merged, get().utxoTags);

      let nextKeys = s.keysByScript;
      if (pendingKeyLines.length > 0) {
        const { next, unmatched } = matchKeyLinesToGroups(
          pendingKeyLines,
          finalUtxos,
          s.network,
          s.keysByScript,
        );
        pendingKeyLines = unmatched;
        nextKeys = next;
      }

      set({
        utxos: finalUtxos,
        keysByScript: nextKeys,
        connectionStatus: "connected",
        connectionError: partialError,
        tipHeight: tip ?? get().tipHeight,
        draft: null,
      });
    } catch (e) {
      set({ connectionError: msg(e) });
    } finally {
      set({ fetchingUtxos: false });
    }
  },
  toggleUtxo: (txid, vout) => {
    set({
      utxos: get().utxos.map((u) =>
        u.txid === txid && u.vout === vout
          ? { ...u, selected: !u.selected }
          : u,
      ),
      draft: null,
    });
  },
  selectAll: () => {
    const all = get().utxos.every((u) => u.selected);
    set({
      utxos: get().utxos.map((u) => ({ ...u, selected: !all })),
      draft: null,
    });
  },
  autoSelect: () => {
    const s = get();
    let need = 0;
    let max = false;
    for (const r of s.recipients) {
      if (r.amount.trim().toUpperCase() === "MAX") {
        max = true;
        continue;
      }
      need += satsFromRecipient(r) ?? 0;
    }
    const sorted = [...s.utxos].sort((a, b) => b.valueSats - a.valueSats);
    const pick = new Set<string>();

    let recipientVb = 0;
    for (const r of s.recipients) {
      const chk = isValidAddress(r.address.trim(), s.network);
      const t: ScriptType = chk.valid ? (chk.scriptType ?? "p2wpkh") : "p2wpkh";
      recipientVb += OUTPUT_VBYTES[t];
    }
    const changeVb = OUTPUT_VBYTES.p2wpkh;
    const opVb =
      s.opReturnEnabled && s.opReturnValue
        ? opReturnOutputVbytes(new TextEncoder().encode(s.opReturnValue).length)
        : 0;
    const baseOutVb = TX_OVERHEAD_VBYTES + recipientVb + changeVb + opVb;

    if (max) {
      for (const u of sorted) pick.add(`${u.txid}:${u.vout}`);
    } else {
      let sum = 0;
      let vb = baseOutVb;
      for (const u of sorted) {
        const t = scriptTypeFromHex(u.scriptPubKeyHex);
        if (!t || t === "p2wsh") continue;
        pick.add(`${u.txid}:${u.vout}`);
        sum += u.valueSats;
        vb += INPUT_VBYTES[t];
        if (sum >= need + Math.ceil(vb * s.satPerVb)) break;
      }
    }
    set({
      utxos: s.utxos.map((u) => ({
        ...u,
        selected: pick.has(`${u.txid}:${u.vout}`),
      })),
      draft: null,
    });
  },
  clearUtxos: () => {
    pendingKeyLines = [];
    set({ utxos: [], draft: null });
  },

  recipients: [{ id: "r1", address: "", amount: "", unit: "BTC" }],
  recipientUnit: "BTC",
  setRecipientUnit: (u) => {
    set({
      recipientUnit: u,
      recipients: get().recipients.map((r) => convertRecipient(r, u)),
      draft: null,
    });
  },
  addRecipient: () =>
    set({
      recipients: [
        ...get().recipients,
        {
          id: `r-${Date.now()}`,
          address: "",
          amount: "",
          unit: get().recipientUnit,
        },
      ],
      draft: null,
    }),
  updateRecipient: (id, patch) =>
    set({
      recipients: get().recipients.map((r) =>
        r.id === id ? { ...r, ...patch } : r,
      ),
      draft: null,
    }),
  removeRecipient: (id) =>
    set({
      recipients: get().recipients.filter((r) => r.id !== id),
      draft: null,
    }),
  setRecipients: (r) => set({ recipients: r, draft: null }),
  csvErrors: [],
  setCsvErrors: (e) => set({ csvErrors: e }),

  opReturnEnabled: false,
  setOpReturnEnabled: (v) => set({ opReturnEnabled: v, draft: null }),
  opReturnMode: "Text",
  setOpReturnMode: (v) => set({ opReturnMode: v, draft: null }),
  opReturnValue: "",
  setOpReturnValue: (v) => set({ opReturnValue: v, draft: null }),

  satPerVb: 2,
  setSatPerVb: (v) => set({ satPerVb: Math.max(1, v), draft: null }),
  feeEstimates: null,
  rbf: true,
  setRbf: (v) => set({ rbf: v, draft: null }),

  adapterType: "esplora",
  setAdapterType: (t) => {
    if (get().offlineMode) return;
    adapterCache.clear();
    set({
      adapterType: t,
      connectionStatus: "disconnected",
      connectionError: null,
      networkVerified: false,
      tipHeight: null,
      feeEstimates: null,
    });
  },
  customEsploraUrl: "",
  setCustomEsploraUrl: (v) => {
    if (get().offlineMode) return;
    adapterCache.clear();
    set({
      customEsploraUrl: v,
      connectionStatus: "disconnected",
      connectionError: null,
      networkVerified: false,
      tipHeight: null,
      feeEstimates: null,
    });
  },
  rpc: {
    url: "http://127.0.0.1:8332",
    authMode: "userpass",
    user: "",
    pass: "",
    cookie: "",
  },
  setRpc: (patch) => {
    if (get().offlineMode) return;
    adapterCache.clear();
    set({
      rpc: { ...get().rpc, ...patch },
      connectionStatus: "disconnected",
      connectionError: null,
      networkVerified: false,
      tipHeight: null,
      feeEstimates: null,
    });
  },
  connectionStatus: "disconnected",
  connectionError: null,
  tipHeight: null,
  networkVerified: false,
  testConnection: async () => {
    const s0 = get();
    if (s0.offlineMode) {
      set({
        connectionStatus: "offline",
        connectionError: null,
        tipHeight: null,
        networkVerified: false,
      });
      return;
    }
    set({
      connectionStatus: "connecting",
      connectionError: null,
      tipHeight: null,
    });
    try {
      const s = get();
      const adapter = getAdapter(s);

      let tip: number | null = null;
      let verified = false;
      let mismatch: string | null = null;

      if (s.adapterType === "rpc") {
        const rpc = adapter as RpcAdapter;
        const chain = await rpc.getChain();
        if (!chain) throw new Error("RPC returned no chain info");
        const expected =
          s.network === "mainnet"
            ? "main"
            : s.network === "testnet"
              ? "test"
              : s.network;
        if (chain !== expected) {
          mismatch = `RPC chain "${chain}" does not match ${s.network}`;
        } else {
          verified = true;
        }
        tip = await rpc.getTipHeight();
      } else {
        const esplora = adapter as EsploraAdapter;
        tip = await esplora.getTipHeight();
        if (tip === null) throw new Error("Esplora did not return tip height");

        const g = await esplora.getGenesisHash();
        if (g && g.toLowerCase() !== GENESIS_BY_NETWORK[s.network]) {
          mismatch = `Backend genesis ${g.slice(0, 8)}… does not match ${s.network}`;
        } else if (g) {
          verified = true;
        }
      }

      if (mismatch) throw new Error(mismatch);

      const est = await adapter.estimateFees();
      set({
        connectionStatus: "connected",
        feeEstimates: est,
        tipHeight: tip,
        networkVerified: verified,
        connectionError: null,
      });
    } catch (e) {
      set({
        connectionStatus: "error",
        connectionError: msg(e),
        networkVerified: false,
        tipHeight: null,
        feeEstimates: null,
      });
    }
  },

  draft: null,
  buildStatus: "idle",
  buildError: null,
  broadcastResult: null,

  prevTxHexCache: new Map(),
  fetchPrevTxHex: async (txid) => {
    const cached = get().prevTxHexCache.get(txid);
    if (cached) return cached;
    const hex = await getAdapter(get()).getPrevTxHex(txid);
    const next = new Map(get().prevTxHexCache);
    next.set(txid, hex);
    set({ prevTxHexCache: next });
    return hex;
  },

  prepare: async ({ sign }) => {
    const s = get();
    set({
      buildStatus: "building",
      buildError: null,
      broadcastResult: null,
      draft: null,
      nodeVerify: null,
    });
    try {
      const adapter = getAdapter(s);
      const selected = s.utxos.filter((u) => u.selected);
      if (selected.length === 0) throw new Error("Select at least one UTXO");

      if (sign) {
        for (const u of selected) {
          const k = s.keysByScript.get(u.scriptPubKeyHex.toLowerCase());
          if (!k?.matched || k.kind !== "wif") {
            throw new Error(
              `Missing WIF for selected input ${u.txid.slice(0, 8)}…:${u.vout}`,
            );
          }
        }
      }

      if (!s.offlineMode) {
        await mapLimit(selected, 4, async (u) => {
          const st = await adapter.getOutspend(u.txid, u.vout);
          if (st.spent) {
            throw new Error(
              `UTXO ${u.txid.slice(0, 8)}…:${u.vout} is already spent`,
            );
          }
          return true;
        });
      }

      const input = planInputFromState(s);
      const res = await buildTransaction({
        ...input,
        sign,
        getPrevTxHex: (txid) => s.fetchPrevTxHex(txid),
        prevTxHexCache: s.prevTxHexCache,
      });

      let dryRun: DraftState["dryRun"] = null;
      if (res.rawHex && adapter.supportsDryRun) {
        dryRun = await adapter.testAccept(res.rawHex);
      }

      set({ draft: { ...res, dryRun }, buildStatus: "ready" });
      if (sign) get().wipeKeys();
    } catch (e) {
      set({ buildStatus: "error", buildError: msg(e) });
    }
  },
  broadcast: async () => {
    const s = get();
    const raw = s.draft?.rawHex;
    if (!raw) return;
    if (s.broadcastResult?.txid) return;
    if (s.offlineMode) {
      set({
        broadcastResult: {
          error:
            "Offline mode is on, export the signed tx hex and broadcast on a networked device",
        },
      });
      return;
    }
    if (s.connectionStatus !== "connected") {
      set({
        broadcastResult: {
          error:
            "Backend not connected, test the connection before broadcasting",
        },
      });
      return;
    }
    if (s.draft?.dryRun && !s.draft.dryRun.allowed) {
      set({
        broadcastResult: {
          error:
            "Rejected by testmempoolaccept: " +
            (s.draft.dryRun.reason ?? "unknown"),
        },
      });
      return;
    }
    try {
      const txid = await getAdapter(s).broadcast(raw);
      if (s.draft?.txid && txid !== s.draft.txid) {
        set({
          broadcastResult: {
            error: `Backend returned txid ${txid}, expected ${s.draft.txid}, check an explorer before retrying`,
          },
        });
        return;
      }
      set({ broadcastResult: { txid } });
    } catch (e) {
      set({ broadcastResult: { error: msg(e) } });
    }
  },
  importSignedPsbt: async (b64) => {
    const s = get();
    set({ nodeVerify: null });
    try {
      const psbt = bitcoin.Psbt.fromBase64(b64.trim(), {
        network: toBitcoinNetwork(s.network),
      });
      const selected = s.utxos.filter((u) => u.selected);
      const plan = computePlan(planInputFromState(s));
      if (plan.errors.length) {
        throw new Error(
          "Fix current form errors before importing: " + plan.errors[0],
        );
      }

      for (let i = 0; i < psbt.data.inputs.length; i++) {
        const inp = psbt.data.inputs[i];
        if (!inp.finalScriptSig && !inp.finalScriptWitness) {
          try {
            psbt.finalizeInput(i);
          } catch (e) {
            throw new Error(`Input ${i} not signed/finalizable: ${msg(e)}`);
          }
        }
      }

      const tx = psbt.extractTransaction();
      const rawHex = tx.toHex();

      const sc: SelfCheckResult = selfCheckTx({
        rawHex,
        plan,
        selectedUtxos: selected,
        network: s.network,
        satPerVb: s.satPerVb,
        rbf: s.rbf,
        unsigned: false,
      });
      if (!sc.ok) {
        throw new Error(
          "Imported tx doesn't match your plan: " + sc.errors.join("; "),
        );
      }

      const adapter = getAdapter(s);
      const dryRun = adapter.supportsDryRun
        ? await adapter.testAccept(rawHex)
        : null;

      set({
        draft: {
          plan,
          psbtBase64: b64.trim(),
          rawHex,
          unsignedHex: null,
          unsignedTxid: null,
          txid: tx.getId(),
          signed: true,
          selfCheck: sc,
          dryRun,
        },
        buildStatus: "ready",
        buildError: null,
      });
    } catch (e) {
      set({
        buildStatus: "error",
        buildError: "PSBT import failed: " + msg(e),
      });
    }
  },
  reset: () => {
    clearWifCache();
    clearPlanCache();
    pendingKeyLines = [];
    disarmIdleClear();
    set({
      utxos: [],
      recipients: [
        {
          id: `r-${Date.now()}`,
          address: "",
          amount: "",
          unit: get().recipientUnit,
        },
      ],
      opReturnEnabled: false,
      opReturnMode: "Text",
      opReturnValue: "",
      draft: null,
      nodeVerify: null,
      buildStatus: "idle",
      buildError: null,
      broadcastResult: null,
      fetchAddress: "",
      fetchTxid: "",
      fetchVout: "",
      fetchMode: "address",
      changeOverride: "",
      csvErrors: [],
      keysByScript: new Map(),
      prevTxHexCache: new Map(),
    });
  },

  previewTab: "Flow",
  setPreviewTab: (t) => set({ previewTab: t }),
  nodeModalOpen: false,
  setNodeModalOpen: (v) => set({ nodeModalOpen: v }),
  nodeVerify: null,
  runNodeVerify: async (type, psbtBase64Arg, rawHexArg) => {
    const s = get();
    if (s.adapterType !== "rpc" || s.connectionStatus !== "connected") {
      set({
        nodeVerify: {
          type,
          loading: false,
          error:
            "Bitcoin Core RPC is not connected — copy the CLI commands and run them on your node instead",
        },
      });
      return;
    }
    const adapter = getAdapter(s) as RpcAdapter;
    set({ nodeVerify: { type, loading: true } });
    try {
      let data: any;
      if (type === "decodepsbt") {
        const psbt = psbtBase64Arg ?? s.draft?.psbtBase64 ?? null;
        if (!psbt) throw new Error("No PSBT available — export or sign first");
        data = await adapter.decodePsbt(psbt);
      } else if (type === "analyzepsbt") {
        const psbt = psbtBase64Arg ?? s.draft?.psbtBase64 ?? null;
        if (!psbt) throw new Error("No PSBT available — export or sign first");
        data = await adapter.analyzePsbt(psbt);
      } else {
        const raw = rawHexArg ?? s.draft?.rawHex ?? null;
        if (!raw) throw new Error("No signed tx hex available — sign first");
        data = await adapter.testAcceptRaw(raw);
      }
      set({ nodeVerify: { type, loading: false, data } });
    } catch (e) {
      set({ nodeVerify: { type, loading: false, error: msg(e) } });
    }
  },

  clearNodeVerify: () => set({ nodeVerify: null }),

  qrModal: null,
  openQrModal: (mode) => set({ qrModal: { mode } }),
  closeQrModal: () => set({ qrModal: null }),
  loadExternalRawTx: (rawHex) => {
    const s = get();
    try {
      const clean = rawHex.trim().toLowerCase().replace(/^0x/, "");
      if (!/^[0-9a-f]+$/.test(clean) || clean.length % 2 !== 0) {
        return { ok: false, error: "Invalid hex (must be even-length 0-9a-f)" };
      }
      const tx = bitcoin.Transaction.fromHex(clean);
      const txid = tx.getId();
      const plan = computePlan(planInputFromState(s));
      set({
        draft: {
          plan,
          psbtBase64: "",
          rawHex: clean,
          unsignedHex: null,
          unsignedTxid: null,
          txid,
          signed: true,
          selfCheck: null,
          dryRun: null,
        },
        buildStatus: "ready",
        buildError: null,
        broadcastResult: null,
        nodeVerify: null,
      });
      return { ok: true, txid };
    } catch (e) {
      return { ok: false, error: msg(e) };
    }
  },
}));

export function usePlan(): Plan {
  const s = useApp();
  return useMemo(
    () => computePlan(planInputFromState(s)),
    [
      s.network,
      s.utxos,
      s.recipients,
      s.opReturnEnabled,
      s.opReturnMode,
      s.opReturnValue,
      s.satPerVb,
      s.rbf,
      s.keysByScript,
      s.changeOverride,
    ],
  );
}
