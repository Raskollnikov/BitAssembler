import { useMemo, useState, useRef } from "react";
import { Copy, Download, ExternalLink, QrCode } from "lucide-react";
import {
  useApp,
  usePlan,
  buildInputKeyMaps,
  expectedConfirmationBlocks,
} from "../store";

import { FlowDiagram } from "./FlowDiagram";
import { buildUnsignedPsbtSync } from "../lib/builder";
import type { Network } from "../lib/types";
import { NodeVerifySection } from "./NodeVerifySection";
import { InspectorPanel } from "./InspectorPanel";

import { blocksToHuman } from "../lib/fees";
import { PsbtQrModal } from "./PsbtQrModal";

const satsToBtc = (s: number) => (s / 1e8).toFixed(8);
const short = (s: string, n = 8) =>
  s.length > n * 2 ? `${s.slice(0, n)}…${s.slice(-4)}` : s;

const EXPLORER_DEFAULT: Record<Network, string> = {
  mainnet: "https://mempool.space/tx/",
  testnet: "https://mempool.space/testnet/tx/",
  signet: "https://mempool.space/signet/tx/",
  testnet4: "https://mempool.space/testnet4/tx/",
};

function explorerUrl(
  network: Network,
  adapterType: string,
  customUrl: string,
  txid: string,
) {
  if (adapterType === "esplora") {
    const base =
      customUrl.trim() ||
      {
        mainnet: "https://mempool.space/api",
        testnet: "https://mempool.space/testnet/api",
        signet: "https://mempool.space/signet/api",
        testnet4: "https://mempool.space/testnet4/api",
      }[network];
    return base.replace(/\/api\/?$/, "") + "/tx/" + txid;
  }
  return EXPLORER_DEFAULT[network] + txid;
}

const copy = (text: string) => navigator.clipboard?.writeText(text);
function download(name: string, text: string) {
  const blob = new Blob([text], { type: "text/plain" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

function ImportPsbtBox() {
  const importSignedPsbt = useApp((s) => s.importSignedPsbt);
  const [val, setVal] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handlePsbtFile = async (file: File) => {
    const buf = new Uint8Array(await file.arrayBuffer());
    const asText = new TextDecoder().decode(buf).trim();

    let b64: string | null = null;

    if (/^cHNidP8[A-Za-z0-9+/=\s]*$/.test(asText)) {
      b64 = asText.replace(/\s+/g, "");
    } else if (
      /^[0-9a-fA-F\s]+$/.test(asText) &&
      asText.replace(/\s+/g, "").length >= 8
    ) {
      const hex = asText.replace(/\s+/g, "");
      if (hex.length % 2 === 0) {
        b64 = btoa(
          hex
            .match(/.{1,2}/g)!
            .map((b) => String.fromCharCode(parseInt(b, 16)))
            .join(""),
        );
      }
    } else {
      let bin = "";
      for (const b of buf) bin += String.fromCharCode(b);
      b64 = btoa(bin);
    }

    if (!b64) {
      alert(
        "Could not parse .psbt file — expected binary PSBT, base64 or hex.",
      );
      return;
    }
    await importSignedPsbt(b64);
  };

  return (
    <div className="pt-2 border-t border-slate-800">
      <div className="text-slate-400 text-[10px] mb-1">
        Import signed PSBT (base64)
      </div>

      <textarea
        id="import-psbt"
        name="import-psbt"
        value={val}
        onChange={(e) => setVal(e.target.value)}
        rows={3}
        placeholder="cHNidP8... (paste signed PSBT base64)"
        className="w-full bg-slate-950 border border-slate-700 rounded-md p-2 text-[10px] font-mono"
      />

      <div className="flex flex-col gap-1.5 mt-1.5">
        <button
          onClick={() => importSignedPsbt(val)}
          disabled={!val.trim()}
          className="w-full border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-100 font-medium text-xs rounded-md py-1.5"
        >
          Finalize & Load Signed PSBT
        </button>

        <input
          ref={fileRef}
          type="file"
          accept=".psbt,.txt,.base64"
          className="hidden"
          onChange={(e) =>
            e.target.files?.[0] && handlePsbtFile(e.target.files[0])
          }
        />
        <button
          onClick={() => fileRef.current?.click()}
          className="w-full border border-slate-700 bg-slate-950 hover:bg-slate-800 text-slate-200 font-medium text-xs rounded-md py-1.5 flex items-center justify-center gap-1"
        >
          load signed PSBT (.psbt)
        </button>

        <button
          onClick={() => useApp.getState().openQrModal("import")}
          className="w-full border border-slate-700 bg-slate-950 hover:bg-slate-800 text-slate-200 font-medium text-xs rounded-md py-1.5 flex items-center justify-center gap-1"
        >
          <QrCode size={12} /> Scan signed PSBT QR
        </button>
        <button
          onClick={() => useApp.getState().openQrModal("import-raw")}
          className="w-full border border-slate-700 bg-slate-950 hover:bg-slate-800 text-slate-200 font-medium text-xs rounded-md py-1.5 flex items-center justify-center gap-1"
        >
          <QrCode size={12} /> Scan signed tx QR
        </button>
      </div>
    </div>
  );
}

export function ReviewPane() {
  const s = useApp();
  const plan = usePlan();
  const selected = s.utxos.filter((u) => u.selected);

  const live = useMemo(() => {
    if (plan.errors.length > 0 || selected.length === 0) {
      return {
        issue: plan.errors[0] ?? "Select inputs",
        psbtBase64: null as string | null,
        unsignedHex: null as string | null,
        selfCheck: null,
      };
    }
    const { inputMeta } = buildInputKeyMaps(s);
    return buildUnsignedPsbtSync({
      plan,
      selectedUtxos: selected,
      rbf: s.rbf,
      network: s.network,
      inputMeta,
      prevTxHexCache: s.prevTxHexCache,
    });
  }, [plan, s.utxos, s.rbf, s.network, s.keysByScript, s.prevTxHexCache]);

  const psbtBase64 = s.draft?.psbtBase64 ?? live.psbtBase64;
  const unsignedHex = s.draft?.unsignedHex ?? live.unsignedHex;
  const selfCheck = s.draft?.selfCheck ?? live.selfCheck;
  const changeOutput = plan.outputs.find((o) => o.kind === "change");
  const changeCustom = !!s.changeOverride.trim();

  return (
    <section className="col-span-12 lg:col-span-4 min-w-0 bg-[#121620] border border-slate-800 rounded-lg p-3 flex flex-col min-h-0 overflow-hidden">
      <div className="font-semibold text-xs mb-2">Review</div>
      <div className="flex gap-3 border-b border-slate-800 mb-2 text-xs">
        {(["Flow", "Overview", "Raw Hex", "Inspect"] as const).map((t) => (
          <button
            key={t}
            onClick={() => s.setPreviewTab(t)}
            className={`pb-1.5 ${s.previewTab === t ? "text-orange-400 border-b-2 border-orange-500 font-medium" : "text-slate-400 hover:text-slate-200"}`}
          >
            {t}
          </button>
        ))}
      </div>
      <div className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden text-[11px] space-y-2.5">
        {s.previewTab === "Flow" && (
          <>
            <div className="text-[10px] text-slate-400 font-mono flex flex-wrap gap-x-3 gap-y-0.5">
              <span className="whitespace-nowrap">
                In {satsToBtc(plan.inputSumSats)}
              </span>
              <span className="whitespace-nowrap">
                → Out {satsToBtc(plan.outputSumSats)}
              </span>
              <span className="whitespace-nowrap">
                + Fee {plan.feeSats.toLocaleString()} sats ({s.satPerVb} sat/vB)
              </span>
              {plan.pendingChangeSats > 0 && (
                <span className="text-amber-300 whitespace-nowrap">
                  Change {satsToBtc(plan.pendingChangeSats)} (needs address)
                </span>
              )}
              {plan.pendingChangeSats === 0 && changeOutput && (
                <span className="whitespace-nowrap">
                  Change {satsToBtc(changeOutput.valueSats)}
                </span>
              )}
            </div>
            <FlowDiagram
              selectedUtxos={selected}
              outputs={plan.outputs}
              inputSumSats={plan.inputSumSats}
              outputSumSats={plan.outputSumSats}
              feeSats={plan.feeSats}
              pendingChangeSats={plan.pendingChangeSats}
              vsize={Math.ceil(plan.vsize)}
              rate={s.satPerVb}
              changeCustom={changeCustom}
            />
          </>
        )}

        {s.previewTab === "Overview" && (
          <>
            <div className="grid grid-cols-2 gap-2 text-[10px]">
              <div>
                <span className="text-slate-500">Network:</span>{" "}
                <span className="font-mono text-slate-200">{s.network}</span>
              </div>
              <div>
                <span className="text-slate-500">RBF:</span>{" "}
                <span className="font-mono text-slate-200">
                  {s.rbf ? "0xfffffffd" : "0xfffffffe"}
                </span>
              </div>
            </div>

            <div>
              <div className="text-slate-500 mb-1">From</div>
              <div className="font-mono bg-slate-950 p-2 rounded border border-slate-800 break-all text-slate-300">
                {selected[0]?.address ?? "No selected UTXO address"}
              </div>
            </div>

            <div>
              <div className="text-slate-500 mb-1">
                To ({plan.outputs.filter((o) => o.kind === "recipient").length})
              </div>
              <ul className="space-y-1 font-mono bg-slate-950 p-2 rounded border border-slate-800">
                {plan.outputs
                  .filter((o) => o.kind === "recipient")
                  .map((o, i) => (
                    <li key={i} className="flex justify-between gap-2">
                      <span className="truncate text-slate-300">
                        {short(o.address ?? "", 14)}
                      </span>
                      <span className="text-slate-200">
                        {satsToBtc(o.valueSats)} BTC
                      </span>
                    </li>
                  ))}
                {plan.outputs.filter((o) => o.kind === "recipient").length ===
                  0 && <li className="text-slate-500">No recipients yet</li>}
              </ul>
            </div>

            {(changeOutput || plan.pendingChangeSats > 0) && (
              <div>
                <div className="text-slate-500 mb-1">
                  Change{" "}
                  {changeCustom
                    ? "(custom override)"
                    : "(same as largest input group)"}
                </div>
                {plan.pendingChangeSats > 0 ? (
                  <div className="font-mono p-2 rounded border bg-amber-950/20 border-amber-800/40 text-amber-200 break-all">
                    {satsToBtc(plan.pendingChangeSats)} BTC | needs address
                  </div>
                ) : (
                  <div
                    className={`font-mono p-2 rounded border break-all ${changeCustom ? "bg-amber-950/20 border-amber-800/40 text-amber-200" : "bg-slate-950 border-slate-800 text-slate-300"}`}
                  >
                    {changeOutput?.address}
                  </div>
                )}
              </div>
            )}

            {s.opReturnEnabled && s.opReturnValue && (
              <div>
                <div className="text-slate-500 mb-1">
                  OP_RETURN ({plan.opReturnBytes} bytes)
                </div>
                <div className="bg-slate-950 p-2 rounded border border-slate-800 font-mono break-all text-slate-300">
                  {short(s.opReturnValue, 40)}
                </div>
              </div>
            )}

            {(() => {
              const blocks = expectedConfirmationBlocks(s);
              return (
                <div className="bg-slate-900/50 border border-slate-800 rounded p-2 text-[10px] text-slate-400">
                  Fee {plan.feeSats.toLocaleString()} sats (
                  {plan.effectiveSatPerVb.toFixed(2)} eff sat/vB) · Size ~
                  {Math.ceil(plan.vsize)} vB
                  {blocks !== null && (
                    <>
                      {" "}
                      · ~{blocks} block{blocks === 1 ? "" : "s"} (
                      {blocksToHuman(blocks)})
                    </>
                  )}
                </div>
              );
            })()}

            <div className="bg-amber-950/30 border border-amber-800/40 rounded p-2 text-[10px] text-amber-300 flex gap-2">
              <div>
                Bitcoin transactions are irreversible. Double-check all
                addresses and amounts.
              </div>
            </div>

            {s.broadcastResult?.txid && (
              <a
                href={explorerUrl(
                  s.network,
                  s.adapterType,
                  s.customEsploraUrl,
                  s.broadcastResult.txid,
                )}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-center gap-1 border border-slate-700 rounded py-1.5 text-slate-200 hover:bg-slate-800"
              >
                View on Explorer <ExternalLink size={11} />
              </a>
            )}
          </>
        )}

        {s.previewTab === "Raw Hex" && (
          <>
            {selfCheck && (
              <div
                className={`p-2 rounded border text-[10px] ${selfCheck.ok ? "bg-emerald-950/40 border-emerald-800/50 text-emerald-400" : "bg-red-950/40 border-red-800/50 text-red-300"}`}
              >
                {selfCheck.ok ? "SELF-CHECK OK" : "Self-check failed"}:{" "}
                {selfCheck.actualFeeSats.toLocaleString()} sats
                {!s.draft?.rawHex && " (unsigned structure)"}
              </div>
            )}

            {s.draft?.rawHex ? (
              <>
                <div className="flex gap-2">
                  <button
                    onClick={() => copy(s.draft!.rawHex!)}
                    className="text-[10px] border border-slate-700 rounded px-2 py-1 hover:bg-slate-800 flex items-center gap-1"
                  >
                    <Copy size={10} /> Copy hex
                  </button>
                  <button
                    onClick={() =>
                      download("bitassembler-tx.hex", s.draft!.rawHex!)
                    }
                    className="text-[10px] border border-slate-700 rounded px-2 py-1 hover:bg-slate-800 flex items-center gap-1"
                  >
                    <Download size={10} /> Download
                  </button>
                  <button
                    onClick={() => s.openQrModal("export-raw")}
                    className="text-[10px] border border-slate-700 rounded px-2 py-1 hover:bg-slate-800 flex items-center gap-1"
                    title="Show QR of signed raw tx for air-gapped broadcast"
                  >
                    <QrCode size={10} /> Show QR
                  </button>
                </div>
                <pre className="bg-slate-950 border border-slate-800 rounded p-2 font-mono text-[10px] break-all whitespace-pre-wrap max-h-[240px] overflow-auto text-slate-300">
                  {s.draft.rawHex}
                </pre>
              </>
            ) : psbtBase64 ? (
              <>
                <div className="text-slate-400 text-[10px]">
                  Unsigned PSBT (live)
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => copy(psbtBase64)}
                    className="text-[10px] border border-slate-700 rounded px-2 py-1 hover:bg-slate-800 flex items-center gap-1"
                  >
                    <Copy size={10} /> Copy PSBT
                  </button>
                  <button
                    onClick={() =>
                      download("bitassembler-unsigned.psbt", psbtBase64)
                    }
                    className="text-[10px] border border-slate-700 rounded px-2 py-1 hover:bg-slate-800 flex items-center gap-1"
                  >
                    <Download size={10} /> Download .psbt
                  </button>
                  <button
                    onClick={() => s.openQrModal("export")}
                    className="text-[10px] border border-slate-700 rounded px-2 py-1 hover:bg-slate-800 flex items-center gap-1"
                    title="Show animated QR for air-gapped signing"
                  >
                    <QrCode size={10} /> Show QR
                  </button>
                </div>
                <pre className="bg-slate-950 border border-slate-800 rounded p-2 font-mono text-[10px] break-all whitespace-pre-wrap max-h-[160px] overflow-auto text-slate-400">
                  {psbtBase64}
                </pre>
              </>
            ) : (
              <div className="text-[10px] text-amber-300">{live.issue}</div>
            )}

            {!s.draft?.rawHex && unsignedHex && (
              <>
                <div className="text-slate-400 text-[10px]">
                  Unsigned structural tx hex (from PSBT unsignedTx)
                </div>
                <pre className="bg-slate-950 border border-slate-800 rounded p-2 font-mono text-[10px] break-all whitespace-pre-wrap max-h-[120px] overflow-auto text-slate-400">
                  {unsignedHex}
                </pre>
              </>
            )}

            <ImportPsbtBox />

            {s.draft?.dryRun && (
              <div
                className={`p-2 rounded border text-[10px] ${s.draft.dryRun.allowed ? "bg-emerald-950/40 border-emerald-800/50 text-emerald-400" : "bg-amber-950/30 border-amber-800/50 text-amber-300"}`}
              >
                {s.draft.dryRun.allowed
                  ? "testmempoolaccept: allowed"
                  : `testmempoolaccept: ${s.draft.dryRun.reason}`}
              </div>
            )}
            <NodeVerifySection
              psbtBase64={psbtBase64}
              rawHex={s.draft?.rawHex ?? null}
            />
          </>
        )}

        {s.previewTab === "Inspect" && (
          <InspectorPanel
            rawHex={s.draft?.rawHex ?? null}
            unsignedHex={unsignedHex}
            psbtBase64={psbtBase64}
          />
        )}

        {plan.errors.length > 0 && (
          <div className="bg-red-950/40 border border-red-800/50 rounded p-2 text-[10px] text-red-300 space-y-0.5">
            {plan.errors.map((e, i) => (
              <div key={i}>{e}</div>
            ))}
          </div>
        )}
        {plan.warnings.length > 0 && (
          <div className="bg-amber-950/30 border border-amber-800/40 rounded p-2 text-[10px] text-amber-300 space-y-0.5">
            {plan.warnings.map((w, i) => (
              <div key={i}>{w}</div>
            ))}
          </div>
        )}
        {plan.keyErrors.length > 0 && (
          <div className="bg-amber-950/30 border border-amber-800/40 rounded p-2 text-[10px] text-amber-300 space-y-0.5">
            {plan.keyErrors.map((e, i) => (
              <div key={i}>{e}</div>
            ))}
          </div>
        )}
      </div>

      {s.qrModal && (
        <PsbtQrModal psbtBase64={psbtBase64} rawHex={s.draft?.rawHex ?? null} />
      )}
    </section>
  );
}
