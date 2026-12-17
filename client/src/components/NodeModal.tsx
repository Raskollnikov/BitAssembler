import { XCircle } from "lucide-react";
import { useApp } from "../store";

export function NodeModal() {
  const s = useApp();
  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
      <div className="bg-[#121620] border border-slate-700 rounded-xl w-full max-w-lg p-4 text-xs max-h-[90vh] overflow-auto">
        <div className="flex items-center justify-between mb-3">
          <div className="font-bold text-sm">Node Connect</div>
          <button
            onClick={() => s.setNodeModalOpen(false)}
            className="text-slate-400 hover:text-white"
            aria-label="Close"
          >
            <XCircle size={16} />
          </button>
        </div>

        <label className="flex items-start gap-2 bg-slate-950 border border-slate-800 rounded-md p-2.5 mb-3 cursor-pointer">
          <input
            type="checkbox"
            id="offline-toggle"
            name="offline-toggle"
            checked={s.offlineMode}
            onChange={(e) => s.setOfflineMode(e.target.checked)}
          />
          <div className="flex-1 min-w-0">
            <div className="text-slate-200 font-medium">
              Offline / Air-gapped mode
            </div>
            <div className="text-slate-400 text-[10px] mt-0.5">
              Disable all network calls. Import UTXOs from JSON, build PSBTs,
              sign locally, export tx hex. No lookups, no broadcast.
            </div>
          </div>
        </label>

        {s.offlineMode ? (
          <div className="bg-amber-950/20 border border-amber-800/40 rounded-md p-2.5 text-[11px] text-amber-300 space-y-1">
            <div>
              Offline mode is on. Import UTXOs from JSON in the Sources panel.
            </div>
            <div>
              Fee tiers use defaults ( 1 / 2 / 5 sat/vB ), set a custom rate you
              trust.
            </div>
            <div>
              Broadcast and address/TXID lookups are disabled. Export the signed
              tx hex and broadcast on a networked device.
            </div>
          </div>
        ) : (
          <>
            <div className="flex gap-2 mb-3">
              {(["esplora", "rpc"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => s.setAdapterType(t)}
                  className={`px-2.5 py-1 rounded-md border ${s.adapterType === t ? "border-slate-500 bg-slate-800 text-white" : "border-slate-700 bg-slate-950 text-slate-400"}`}
                >
                  {t === "esplora" ? "Esplora / Proxy" : "Bitcoin Core RPC"}
                </button>
              ))}
            </div>

            {s.adapterType === "esplora" ? (
              <div className="space-y-2">
                <input
                  id="esplora-url"
                  name="esplora-url"
                  value={s.customEsploraUrl}
                  onChange={(e) => s.setCustomEsploraUrl(e.target.value)}
                  placeholder="/api (or https://mempool.space/api)"
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  className="w-full bg-slate-950 border border-slate-700 rounded-md px-2.5 py-1.5 font-mono"
                />
                <div className="bg-slate-950 border border-slate-800 rounded-md p-2.5 text-slate-400">
                  Lookups leak txids/addresses and IP to the API operator. Use
                  your own node for privacy.
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <input
                  id="rpc-url"
                  name="rpc-url"
                  value={s.rpc.url}
                  onChange={(e) => s.setRpc({ url: e.target.value })}
                  placeholder="http://127.0.0.1:8332 or http://xxxx.onion:8332"
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  className="w-full bg-slate-950 border border-slate-700 rounded-md px-2.5 py-1.5 font-mono"
                />
                {/^http:\/\//i.test(s.rpc.url) &&
                  !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])/i.test(
                    s.rpc.url,
                  ) && (
                    <div className="bg-amber-950/30 border border-amber-800/40 rounded-md p-2 text-[10px] text-amber-300">
                      Plain http to a non-local host sends RPC credentials in
                      cleartext, and an https page cannot call it (mixed
                      content). Use a tunnel/VPN or TLS.
                    </div>
                  )}
                <div className="flex gap-2">
                  {(["userpass", "cookie"] as const).map((m) => (
                    <button
                      key={m}
                      onClick={() => s.setRpc({ authMode: m })}
                      className={`px-2.5 py-1 rounded-md border ${s.rpc.authMode === m ? "border-slate-500 bg-slate-800 text-white" : "border-slate-700 bg-slate-950 text-slate-400"}`}
                    >
                      {m === "userpass" ? "User / Pass" : "Cookie"}
                    </button>
                  ))}
                </div>
                {s.rpc.authMode === "userpass" ? (
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      id="rpc-user"
                      name="rpc-user"
                      value={s.rpc.user}
                      onChange={(e) => s.setRpc({ user: e.target.value })}
                      placeholder="rpcuser"
                      spellCheck={false}
                      autoCapitalize="off"
                      autoCorrect="off"
                      className="bg-slate-950 border border-slate-700 rounded-md px-2.5 py-1.5 font-mono"
                    />
                    <input
                      id="rpc-pass"
                      name="rpc-pass"
                      type="password"
                      autoComplete="new-password"
                      value={s.rpc.pass}
                      onChange={(e) => s.setRpc({ pass: e.target.value })}
                      placeholder="rpcpassword"
                      spellCheck={false}
                      autoCapitalize="off"
                      autoCorrect="off"
                      className="bg-slate-950 border border-slate-700 rounded-md px-2.5 py-1.5 font-mono"
                    />
                  </div>
                ) : (
                  <input
                    id="rpc-cookie"
                    name="rpc-cookie"
                    value={s.rpc.cookie}
                    onChange={(e) => s.setRpc({ cookie: e.target.value })}
                    placeholder="__cookie__:token"
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    className="w-full bg-slate-950 border border-slate-700 rounded-md px-2.5 py-1.5 font-mono"
                  />
                )}
                <div className="bg-slate-950 border border-slate-800 rounded-md p-2.5 text-slate-400 space-y-1 text-[14px]">
                  <div>
                    • Core&apos;s RPC server sends no CORS headers: browsers
                    need a reverse proxy (e.g. nginx) that adds them and answers
                    OPTIONS.
                  </div>
                  <div>
                    • Use a dedicated rpcauth user with rpcwhitelist limited to
                    getblockchaininfo, testmempoolaccept, sendrawtransaction,
                    gettxout, getrawtransaction, estimatesmartfee, listunspent,
                    scantxoutset (and rpcwhitelistdefault=0).
                  </div>
                  <div>
                    • .onion works natively in Tor Browser; standard browsers
                    need a desktop wrapper for SOCKS.
                  </div>
                  <div>• testmempoolaccept dry-run supported.</div>
                </div>
              </div>
            )}
          </>
        )}

        <div className="mt-3 space-y-2">
          <div
            className={`text-[11px] min-w-0 break-words leading-relaxed ${
              s.offlineMode
                ? "text-slate-400"
                : s.connectionStatus === "connected"
                  ? "text-emerald-400"
                  : s.connectionStatus === "error"
                    ? "text-amber-300"
                    : "text-slate-400"
            }`}
          >
            {s.offlineMode
              ? "Offline mode - no network calls"
              : s.connectionStatus === "connected"
                ? `Connected${s.tipHeight ? ` · ${s.tipHeight.toLocaleString()}` : ""}${
                    s.networkVerified ? "" : " (network unverified)"
                  }`
                : s.connectionStatus === "connecting"
                  ? "Connecting…"
                  : s.connectionStatus === "error"
                    ? `${s.connectionError}`
                    : "Not tested"}
          </div>

          <div className="flex justify-end gap-2">
            {!s.offlineMode && (
              <button
                onClick={() => s.testConnection()}
                disabled={s.connectionStatus === "connecting"}
                className="px-2.5 py-1.5 rounded-md border border-slate-700 hover:bg-slate-800 text-slate-200 disabled:opacity-40"
              >
                Test Connection
              </button>
            )}
            <button
              onClick={() => s.setNodeModalOpen(false)}
              className="px-2.5 py-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-100"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
