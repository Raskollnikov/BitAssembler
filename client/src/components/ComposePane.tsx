import { useMemo, useRef } from "react";
import { Upload, Trash2, Hash, FileText } from "lucide-react";
import {
  useApp,
  usePlan,
  effectiveChangeAddress,
  expectedConfirmationBlocks,
} from "../store";
import { parseRecipientsCsv } from "../lib/csv";
import { btcToSats } from "../lib/plan";
import {
  INPUT_VBYTES,
  OUTPUT_VBYTES,
  TX_OVERHEAD_VBYTES,
  opReturnOutputVbytes,
  blocksToHuman,
} from "../lib/fees";
import type { FeeEstimates } from "../lib/types";
import { scriptTypeFromHex } from "../lib/validation";

const copy = (text: string) => navigator.clipboard?.writeText(text);

async function sha256Hex(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function ComposePane() {
  const s = useApp();
  const plan = usePlan();
  const csvInput = useRef<HTMLInputElement>(null);
  const fileHashInput = useRef<HTMLInputElement>(null);

  const est: FeeEstimates = s.feeEstimates ?? {
    slow: 1,
    normal: 2,
    fast: 5,
    source: "fallback",
  };

  const tierSub = (blocks: number | undefined): string | null => {
    if (!blocks || est.source === "fallback") return null;
    return `~${blocks} block${blocks === 1 ? "" : "s"} · ${blocksToHuman(blocks)}`;
  };

  const expectedBlocks = expectedConfirmationBlocks(s);

  const collapsed = est.normal === est.fast;
  const allEqual = est.slow === est.normal && est.normal === est.fast;
  const feeTooHigh = s.satPerVb > Math.max(est.fast * 1.5, est.fast + 2);

  const coinHint = useMemo(() => {
    const selected = s.utxos.filter((u) => u.selected);
    if (selected.length <= 1 || plan.recipientsSumSats <= 0) return null;

    const inputV = (u: (typeof selected)[number]) => {
      const t = scriptTypeFromHex(u.scriptPubKeyHex);
      return t ? INPUT_VBYTES[t] : 68;
    };
    const recipientV = plan.outputs
      .filter((o) => o.kind === "recipient")
      .reduce((a, o) => a + OUTPUT_VBYTES[o.scriptType ?? "p2wpkh"], 0);
    const changeType =
      plan.outputs.find((o) => o.kind === "change")?.scriptType ?? "p2wpkh";
    const changeV =
      plan.outputs.some((o) => o.kind === "change") ||
      plan.pendingChangeSats > 0
        ? OUTPUT_VBYTES[changeType]
        : 0;
    const opV = plan.opReturnScriptHex
      ? opReturnOutputVbytes(plan.opReturnBytes)
      : 0;
    const baseOutV = TX_OVERHEAD_VBYTES + recipientV + opV + changeV;

    const allInV = selected.reduce((a, u) => a + inputV(u), 0);
    const vsAll = plan.vsize > 0 ? plan.vsize : baseOutV + allInV;

    for (const u of selected) {
      const vsOne = baseOutV + inputV(u);
      const feeOne = Math.ceil(vsOne * s.satPerVb);
      if (u.valueSats >= plan.recipientsSumSats + feeOne && vsAll > vsOne) {
        const savings = Math.round((vsAll - vsOne) * s.satPerVb);
        if (savings > 0) {
          const txid = u.txid.slice(0, 6);
          const maxVal = Math.max(...selected.map((x) => x.valueSats));
          const isLargest = u.valueSats === maxVal;
          const zeroConf = u.confirmations === 0;
          const base = `${isLargest ? "Largest input" : "1 input"} (${txid}:${u.vout}) alone covers this - dropping the other ${selected.length - 1} saves ~${savings.toLocaleString()} sats`;
          return zeroConf
            ? `${base}. This input is 0-conf (chains on an unconfirmed parent)`
            : base;
        }
      }
    }
    return null;
  }, [s.utxos, s.satPerVb, plan]);

  const onCsvFile = async (file: File) => {
    const text = await file.text();
    const parsed = parseRecipientsCsv(text, s.network, "SATS");
    const mapped = parsed.recipients.map((r) => {
      const sats =
        r.unit === "BTC"
          ? Math.round(Number(r.amount) * 1e8)
          : Number(r.amount);
      return {
        ...r,
        unit: s.recipientUnit,
        amount:
          s.recipientUnit === "BTC" ? (sats / 1e8).toFixed(8) : String(sats),
      };
    });
    if (mapped.length) s.setRecipients(mapped);
    s.setCsvErrors(parsed.errors);
  };

  const onHashFile = async (file: File) => {
    const hash = await sha256Hex(file);
    s.setOpReturnEnabled(true);
    s.setOpReturnMode("Hex");
    s.setOpReturnValue(hash);
  };

  const defaultChange = effectiveChangeAddress(s);
  const changeIsOverride = !!s.changeOverride.trim();

  const renderTierSub = (blocks: number | undefined) => {
    const sub = tierSub(blocks);
    if (!sub) return null;
    return <div className="text-[9px] text-slate-500">{sub}</div>;
  };

  return (
    <section className="col-span-12 lg:col-span-5 min-w-0 flex flex-col gap-3 min-h-0 overflow-y-auto overflow-x-hidden">
      <div className="bg-[#121620] border border-slate-800 rounded-lg p-3 shrink-0 min-w-0">
        <div className="flex items-center justify-between mb-2">
          <div className="font-semibold text-xs">1. Recipients</div>
          <div className="flex items-center gap-2">
            <div className="flex rounded border border-slate-700 overflow-hidden text-[10px]">
              {(["BTC", "SATS"] as const).map((u) => (
                <button
                  key={u}
                  onClick={() => s.setRecipientUnit(u)}
                  className={`px-2 py-0.5 ${s.recipientUnit === u ? "bg-slate-700 text-white font-medium" : "bg-slate-950 text-slate-400"}`}
                >
                  {u}
                </button>
              ))}
            </div>
            <button
              onClick={() => csvInput.current?.click()}
              className="text-[10px] text-slate-400 hover:text-slate-200 flex items-center gap-1 border border-slate-700 px-1.5 py-0.5 rounded"
            >
              <Upload size={10} /> CSV
            </button>
            <input
              ref={csvInput}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) =>
                e.target.files?.[0] && onCsvFile(e.target.files[0])
              }
            />
          </div>
        </div>

        {s.csvErrors.length > 0 && (
          <div className="mb-2 bg-amber-950/30 border border-amber-800/40 rounded p-2 text-[10px] text-amber-300 space-y-0.5">
            {s.csvErrors.map((e, i) => (
              <div key={i}>{e}</div>
            ))}
          </div>
        )}

        <div className="flex flex-col gap-2">
          {s.recipients.map((r) => {
            const sats =
              s.recipientUnit === "BTC"
                ? btcToSats(r.amount)
                : Number(r.amount);
            const isMax = r.amount.trim().toUpperCase() === "MAX";
            return (
              <div key={r.id} className="space-y-1">
                <div className="flex gap-2 items-center">
                  <input
                    id={`recipient-address-${r.id}`}
                    name={`recipient-address-${r.id}`}
                    value={r.address}
                    onChange={(e) =>
                      s.updateRecipient(r.id, { address: e.target.value })
                    }
                    placeholder="bc1q... / 1... / 3... / bc1p..."
                    className="flex-[2] min-w-0 bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-xs font-mono"
                  />
                  <input
                    id={`recipient-amount-${r.id}`}
                    name={`recipient-amount-${r.id}`}
                    value={r.amount}
                    onChange={(e) =>
                      s.updateRecipient(r.id, { amount: e.target.value })
                    }
                    placeholder={
                      s.recipientUnit === "BTC"
                        ? "0.01 or MAX"
                        : "100000 or MAX"
                    }
                    className="flex-1 min-w-[90px] bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-xs font-mono"
                  />
                  <button
                    onClick={() => s.removeRecipient(r.id)}
                    className="text-slate-500 hover:text-slate-300 p-1"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
                {isMax ? (
                  <div className="text-[10px] text-slate-500 pl-1">
                    = MAX (sweep remaining after fee)
                  </div>
                ) : s.recipientUnit === "BTC" &&
                  sats !== null &&
                  !Number.isNaN(sats) ? (
                  <div className="text-[10px] text-slate-500 pl-1">
                    = {Math.round(sats).toLocaleString()} sats
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
        <button
          onClick={() => s.addRecipient()}
          className="mt-2 text-xs text-slate-300 hover:text-white flex items-center gap-1"
        >
          + Add Recipient
        </button>
      </div>

      <div className="bg-[#121620] border border-slate-800 rounded-lg p-3">
        <div className="flex items-center justify-between mb-2">
          <div className="font-semibold text-xs">2. OP_RETURN ( Optional )</div>
          <button
            type="button"
            className="switch"
            data-on={s.opReturnEnabled}
            onClick={() => s.setOpReturnEnabled(!s.opReturnEnabled)}
            aria-label="Toggle OP_RETURN"
          />
        </div>
        {s.opReturnEnabled && (
          <>
            <div className="flex gap-2">
              <textarea
                id="opreturn-value"
                name="opreturn-value"
                value={s.opReturnValue}
                onChange={(e) => s.setOpReturnValue(e.target.value)}
                rows={2}
                placeholder="your message on-chain..."
                className="flex-1 bg-slate-950 border border-slate-700 rounded-md p-2 text-xs font-mono"
              />
              <div className="flex flex-col gap-1">
                {(["Text", "Hex"] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => s.setOpReturnMode(m)}
                    className={`px-2.5 py-1 text-[10px] rounded border ${s.opReturnMode === m ? "bg-slate-700 border-slate-600 text-white font-medium" : "bg-slate-950 border-slate-700 text-slate-400"}`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[10px]">
              <span
                className={
                  plan.opReturnBytes > 80 ? "text-amber-300" : "text-slate-400"
                }
              >
                {plan.opReturnBytes} bytes •{" "}
                {plan.opReturnBytes <= 80
                  ? "≤ 80 standard"
                  : plan.opReturnBytes <= 83
                    ? ">80 data: non-standard before Core v30/Knots"
                    : "exceeds relay"}
              </span>

              <div className="flex gap-2">
                <button
                  onClick={() => fileHashInput.current?.click()}
                  className="text-slate-400 hover:text-slate-200 flex items-center gap-1 border border-slate-700 px-2 py-0.5 rounded"
                >
                  <Hash size={10} /> Hash file
                </button>
                <input
                  ref={fileHashInput}
                  type="file"
                  className="hidden"
                  onChange={(e) =>
                    e.target.files?.[0] && onHashFile(e.target.files[0])
                  }
                />
                {plan.opReturnScriptHex && (
                  <button
                    onClick={() => copy(plan.opReturnScriptHex!)}
                    className="text-slate-400 hover:text-slate-200 flex items-center gap-1 border border-slate-700 px-2 py-0.5 rounded"
                  >
                    <FileText size={10} /> Script hex
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      <div className="bg-[#121620] border border-slate-800 rounded-lg p-3">
        <div className="font-semibold text-xs mb-2">3. Fee & Change</div>

        <div
          className={`grid ${allEqual ? "grid-cols-1" : collapsed ? "grid-cols-2" : "grid-cols-4"} gap-2 text-xs`}
        >
          {allEqual ? (
            <button
              onClick={() => s.setSatPerVb(est.normal)}
              className={`p-1.5 rounded-md border text-center ${s.satPerVb === est.normal ? "border-slate-500 bg-slate-800 text-white" : "border-slate-700 bg-slate-950 text-slate-300"}`}
            >
              <div className="text-[10px] font-medium">Network</div>
              <div className="text-[10px] text-slate-400">
                ~{est.normal} sat/vB
              </div>
              {renderTierSub(est.normalBlocks)}
            </button>
          ) : (
            <>
              <button
                onClick={() => s.setSatPerVb(est.slow)}
                className={`p-1.5 rounded-md border text-center ${s.satPerVb === est.slow ? "border-slate-500 bg-slate-800 text-white" : "border-slate-700 bg-slate-950 text-slate-300"}`}
              >
                <div className="text-[10px] font-medium">Slow</div>
                <div className="text-[10px] text-slate-400">
                  ~{est.slow} sat/vB
                </div>
                {renderTierSub(est.slowBlocks)}
              </button>
              {collapsed ? (
                <button
                  onClick={() => s.setSatPerVb(est.normal)}
                  className={`p-1.5 rounded-md border text-center ${s.satPerVb === est.normal ? "border-slate-500 bg-slate-800 text-white" : "border-slate-700 bg-slate-950 text-slate-300"}`}
                >
                  <div className="text-[10px] font-medium">Normal / Fast</div>
                  <div className="text-[10px] text-slate-400">
                    ~{est.normal} sat/vB
                  </div>
                  {renderTierSub(est.normalBlocks ?? est.fastBlocks)}
                </button>
              ) : (
                <>
                  <button
                    onClick={() => s.setSatPerVb(est.normal)}
                    className={`p-1.5 rounded-md border text-center ${s.satPerVb === est.normal ? "border-slate-500 bg-slate-800 text-white" : "border-slate-700 bg-slate-950 text-slate-300"}`}
                  >
                    <div className="text-[10px] font-medium">Normal</div>
                    <div className="text-[10px] text-slate-400">
                      ~{est.normal} sat/vB
                    </div>
                    {renderTierSub(est.normalBlocks)}
                  </button>
                  <button
                    onClick={() => s.setSatPerVb(est.fast)}
                    className={`p-1.5 rounded-md border text-center ${s.satPerVb === est.fast ? "border-slate-500 bg-slate-800 text-white" : "border-slate-700 bg-slate-950 text-slate-300"}`}
                  >
                    <div className="text-[10px] font-medium">Fast</div>
                    <div className="text-[10px] text-slate-400">
                      ~{est.fast} sat/vB
                    </div>
                    {renderTierSub(est.fastBlocks)}
                  </button>
                </>
              )}
            </>
          )}
        </div>

        {s.feeEstimates == null && (
          <div className="mt-1 text-[10px] text-amber-300">
            {s.offlineMode
              ? "Offline - fee tiers are defaults ( 1 / 2 / 5 sat/vB ). Set a custom rate you trust."
              : "Fee tiers are fallback defaults - not fetched from a backend."}
          </div>
        )}

        <div className="mt-1.5 flex items-center gap-2 text-[10px] text-slate-400">
          Custom:
          <input
            id="custom-fee"
            name="custom-fee"
            type="number"
            min={1}
            value={s.satPerVb}
            onChange={(e) =>
              s.setSatPerVb(Math.max(1, Number(e.target.value) || 1))
            }
            className="w-14 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-xs font-mono"
          />
          sat/vB
          {expectedBlocks !== null && (
            <span className="ml-auto text-slate-500 whitespace-nowrap">
              ~{expectedBlocks} block{expectedBlocks === 1 ? "" : "s"} ·{" "}
              {blocksToHuman(expectedBlocks)}
            </span>
          )}
        </div>

        {feeTooHigh && (
          <div className="mt-1 text-[10px] text-amber-300">
            Custom rate {s.satPerVb} sat/vB is well above Fast ( ~{est.fast} )
          </div>
        )}

        <div className="mt-2.5">
          <div className="text-[10px] text-slate-400 mb-1">
            Change address ( optional override )
          </div>
          <input
            id="change-override"
            name="change-override"
            value={s.changeOverride}
            onChange={(e) => s.setChangeOverride(e.target.value)}
            placeholder={
              defaultChange
                ? `auto: ${defaultChange}`
                : "bc1q... ( required if change >= dust )"
            }
            className="w-full bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-xs font-mono"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
          />
          <div className="mt-1 text-[10px] text-slate-500">
            {changeIsOverride
              ? "Manual override - change goes to the address above."
              : `Auto: change goes to the largest selected input group's address${defaultChange ? ` (${defaultChange.slice(0, 10)}…)` : " - none"}.`}
          </div>
        </div>

        {plan.pendingChangeSats > 0 && (
          <div className="mt-1.5 text-[10px] text-amber-300">
            Change {plan.pendingChangeSats.toLocaleString()} sats needs a change
            address (or use MAX recipient).
          </div>
        )}

        <label className="mt-2 flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            id="rbf-toggle"
            name="rbf-toggle"
            checked={s.rbf}
            onChange={(e) => s.setRbf(e.target.checked)}
          />
          Enable RBF (sequence 0xfffffffd)
        </label>
      </div>

      {coinHint && (
        <div className="text-[10px] text-slate-400 bg-slate-900/60 border border-slate-800 rounded-md px-2.5 py-1.5">
          {coinHint}
        </div>
      )}
    </section>
  );
}
