import { useState } from "react";
import {
  ShieldCheck,
  Loader2,
  Trash2,
  Download,
  Lock,
  Send,
} from "lucide-react";
import * as bitcoin from "bitcoinjs-lib";
import { useApp, usePlan } from "../store";
import { toBitcoinNetwork } from "../lib/validation";

const short = (s: string, n = 8) =>
  s.length > n * 2 ? `${s.slice(0, n)}…${s.slice(-4)}` : s;

const satsToBtc = (n: number) => (n / 1e8).toFixed(8);

export function ActionBar() {
  const s = useApp();
  const [confirming, setConfirming] = useState(false);
  const [netOk, setNetOk] = useState(false);
  const [unverifiedOk, setUnverifiedOk] = useState(false);
  const plan = usePlan();
  const selected = s.utxos.filter((u) => u.selected);

  const allKeyed =
    selected.length > 0 &&
    selected.every((u) => {
      const k = s.keysByScript.get(u.scriptPubKeyHex.toLowerCase());
      return k?.matched && k.kind === "wif";
    });

  const canExportPsbt =
    selected.length > 0 &&
    plan.errors.length === 0 &&
    s.buildStatus !== "building";
  const canSign =
    allKeyed && plan.errors.length === 0 && s.buildStatus !== "building";
  const isSigned = !!s.draft?.rawHex;
  const canBroadcast =
    isSigned &&
    !(s.draft?.dryRun && !s.draft.dryRun.allowed) &&
    !s.broadcastResult?.txid &&
    s.connectionStatus === "connected";
  const verified = !!s.draft?.selfCheck?.ok;
  const outputs = s.draft?.rawHex
    ? bitcoin.Transaction.fromHex(s.draft.rawHex).outs.map((o) => {
        let address = "OP_RETURN / non-address script";
        try {
          address = bitcoin.address.fromOutputScript(
            o.script,
            toBitcoinNetwork(s.network),
          );
        } catch {
          //
        }
        return { address, valueSats: Number(o.value) };
      })
    : [];
  const closeConfirm = () => {
    setConfirming(false);
    setNetOk(false);
    setUnverifiedOk(false);
  };

  const blockingReason = isSigned
    ? s.offlineMode
      ? "Offline mode, export the signed tx hex and broadcast on a networked device"
      : null
    : (plan.errors[0] ??
      (selected.length === 0
        ? "Select at least one UTXO"
        : !allKeyed
          ? "Enter a WIF for every selected UTXO group to sign, or export PSBT"
          : null));

  return (
    <>
      <footer className="h-14 border-t border-slate-800 bg-[#0e1118] px-3 flex items-center justify-between shrink-0">
        <div
          className={`text-xs flex items-center gap-2 min-w-0 ${blockingReason ? "text-amber-300" : s.buildStatus === "error" ? "text-red-400" : "text-emerald-400"}`}
        >
          {s.buildStatus === "building" ? (
            <Loader2 size={14} className="animate-spin shrink-0" />
          ) : !blockingReason ? (
            <ShieldCheck size={14} className="shrink-0" />
          ) : null}
          <span className="truncate max-w-[440px]">
            {s.buildStatus === "building"
              ? "Building…"
              : s.buildError
                ? s.buildError
                : s.broadcastResult?.txid
                  ? `Broadcast: ${short(s.broadcastResult.txid, 10)}`
                  : s.broadcastResult?.error
                    ? `Broadcast failed: ${s.broadcastResult.error}`
                    : (blockingReason ??
                      (isSigned
                        ? "Signed: ready to broadcast"
                        : "Ready: unsigned PSBT live in Review"))}
          </span>
        </div>

        <div className="flex gap-2 shrink-0">
          <button
            onClick={() => s.reset()}
            className="px-2.5 py-1.5 rounded-md border border-slate-700 text-slate-300 text-xs hover:bg-slate-800 flex items-center gap-1"
          >
            <Trash2 size={12} /> Clear All
          </button>

          <button
            onClick={() => s.prepare({ sign: false })}
            disabled={!canExportPsbt}
            className="px-2.5 py-1.5 rounded-md border border-slate-700 text-slate-200 text-xs hover:bg-slate-800 disabled:bg-slate-900 disabled:text-slate-600 disabled:border-slate-800 flex items-center gap-1"
          >
            <Download size={12} /> Export PSBT
          </button>

          <button
            onClick={() => s.prepare({ sign: true })}
            disabled={!canSign || isSigned}
            className="px-3 py-1.5 rounded-md bg-orange-500 text-black font-bold text-xs hover:bg-orange-400 disabled:bg-slate-800 disabled:text-slate-600 disabled:border disabled:border-slate-800 flex items-center gap-1"
          >
            <Lock size={12} /> Sign
          </button>

          <button
            onClick={() => setConfirming(true)}
            disabled={!canBroadcast}
            className="px-3 py-1.5 rounded-md bg-orange-500 text-black font-bold text-xs hover:bg-orange-400 disabled:bg-slate-800 disabled:text-slate-600 disabled:border disabled:border-slate-800 flex items-center gap-1"
          >
            <Send size={12} /> Broadcast
          </button>
        </div>
      </footer>
      {confirming && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
          <div className="bg-[#121620] border border-slate-700 rounded-xl w-full max-w-md p-4 text-xs space-y-3">
            <div className="font-bold text-sm">Broadcast transaction?</div>
            <div className="text-slate-400">
              This is irreversible. Network:{" "}
              <span className="text-slate-200 font-mono">{s.network}</span>
            </div>
            <ul className="space-y-1 font-mono bg-slate-950 p-2 rounded border border-slate-800">
              {outputs.map((o, i) => (
                <li key={i} className="flex justify-between gap-2">
                  <span className="truncate text-slate-300">{o.address}</span>
                  <span className="text-slate-100 shrink-0">
                    {satsToBtc(o.valueSats)} BTC
                  </span>
                </li>
              ))}
            </ul>
            <div className="font-mono text-slate-300">
              Fee{" "}
              {verified
                ? `${s.draft!.selfCheck!.actualFeeSats.toLocaleString()} sats`
                : "unknown"}{" "}
              · txid {short(s.draft?.txid ?? "", 12)}
            </div>
            {!verified && (
              <label className="flex items-start gap-2 text-amber-300">
                <input
                  type="checkbox"
                  checked={unverifiedOk}
                  onChange={(e) => setUnverifiedOk(e.target.checked)}
                />
                <span>
                  Not verified against a plan. I checked every output above.
                </span>
              </label>
            )}
            {!s.networkVerified && (
              <label className="flex items-start gap-2 text-amber-300">
                <input
                  type="checkbox"
                  checked={netOk}
                  onChange={(e) => setNetOk(e.target.checked)}
                />
                <span>
                  The backend could not prove it serves {s.network}. I confirm
                  it does.
                </span>
              </label>
            )}
            <div className="flex justify-end gap-2">
              <button
                onClick={closeConfirm}
                className="px-2.5 py-1.5 rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                disabled={
                  (!s.networkVerified && !netOk) || (!verified && !unverifiedOk)
                }
                onClick={() => {
                  closeConfirm();
                  s.broadcast();
                }}
                className="px-3 py-1.5 rounded-md bg-orange-500 text-black font-bold hover:bg-orange-400 disabled:bg-slate-800 disabled:text-slate-600"
              >
                Broadcast
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
