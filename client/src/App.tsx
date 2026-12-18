import { useEffect } from "react";
import { Radio } from "lucide-react";
import { useApp, adapterBaseUrl } from "./store";
import type { Network } from "./lib/types";
import { SourcesPane } from "./components/SourcesPane";
import { ComposePane } from "./components/ComposePane";
import { ReviewPane } from "./components/ReviewPane";
import { ActionBar } from "./components/ActionBar";
import { NodeModal } from "./components/NodeModal";

const EXPLORER: Record<Network, string> = {
  mainnet: "https://mempool.space/tx/",
  testnet: "https://mempool.space/testnet/tx/",
  signet: "https://mempool.space/signet/tx/",
  testnet4: "https://mempool.space/testnet4/tx/",
};

export default function App() {
  const s = useApp();

  useEffect(() => {
    useApp.getState().testConnection();
  }, []);

  const backendLabel = adapterBaseUrl(s)
    .replace(/^https?:\/\//, "")
    .replace(/\/api$/, "");
  const tipText = s.tipHeight ? ` · ${s.tipHeight.toLocaleString()}` : "";
  const activeNav =
    s.previewTab === "Raw Hex" || s.previewTab === "Inspect" ? "psbt" : "build";

  return (
    <div className="h-screen overflow-hidden bg-[#0b0d12] text-slate-100 flex flex-col text-sm">
      <header className="h-12 border-b border-slate-800 bg-[#0e1118] px-3 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center font-bold text-orange-400 text-base">
            ₿
          </div>
          <div className="font-bold text-sm leading-tight">BitAssembler</div>
        </div>

        <nav className="flex items-center gap-4 text-xs text-slate-400">
          <button
            onClick={() => s.setPreviewTab("Flow")}
            className={`pb-1 ${activeNav === "build" ? "text-orange-400 border-b-2 border-orange-500 font-medium" : "hover:text-slate-200"}`}
          >
            Build
          </button>
          <button
            onClick={() => s.setPreviewTab("Raw Hex")}
            className={`pb-1 ${activeNav === "psbt" ? "text-orange-400 border-b-2 border-orange-500 font-medium" : "hover:text-slate-200"}`}
          >
            PSBT
          </button>
          <button
            onClick={() => s.setNodeModalOpen(true)}
            className="hover:text-slate-200"
          >
            Node
          </button>
          {s.broadcastResult?.txid && (
            <a
              href={`${EXPLORER[s.network]}${s.broadcastResult.txid}`}
              target="_blank"
              rel="noreferrer"
              className="hover:text-slate-200"
            >
              Explorer
            </a>
          )}
        </nav>

        <div className="flex items-center gap-2">
          <select
            id="network-select"
            name="network"
            value={s.network}
            onChange={(e) => s.setNetwork(e.target.value as Network)}
            className="bg-slate-900 border border-slate-700 rounded-md px-2 py-1 text-[11px]"
          >
            <option value="mainnet">Mainnet</option>
            <option value="testnet">Testnet3</option>
            <option value="signet">Signet</option>
            <option value="testnet4">Testnet4</option>
          </select>
          <button
            onClick={() => s.setNodeModalOpen(true)}
            title={
              s.offlineMode
                ? "Offline mode, no network calls"
                : s.connectionStatus === "connected"
                  ? `Connected${s.tipHeight ? ` · block ${s.tipHeight.toLocaleString()}` : ""}`
                  : s.connectionStatus === "error"
                    ? (s.connectionError ?? "Connection error")
                    : "Not connected"
            }
            className={`px-2.5 py-1 rounded-md text-[11px] flex items-center gap-1.5 border ${
              s.offlineMode
                ? "bg-slate-900 border-slate-700 text-slate-400"
                : s.connectionStatus === "connected"
                  ? "bg-emerald-950/50 border-emerald-800/60 text-emerald-400"
                  : s.connectionStatus === "error"
                    ? "bg-amber-950/40 border-amber-800/50 text-amber-300"
                    : "bg-slate-900 border-slate-700 text-slate-400"
            }`}
          >
            <Radio size={11} />
            <span className="font-mono">
              {s.offlineMode ? "Offline" : `${backendLabel}${tipText}`}
            </span>
          </button>
        </div>
      </header>

      <main className="flex-1 min-h-0 min-w-0 grid grid-cols-12 gap-3 p-3 overflow-hidden">
        <SourcesPane />
        <ComposePane />
        <ReviewPane />
      </main>

      <ActionBar />
      {s.nodeModalOpen && <NodeModal />}
    </div>
  );
}
