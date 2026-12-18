import { useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useApp } from "../store";
import { groupUtxosByScript } from "../lib/keyring";
import type { PrivacyLevel, Utxo } from "../lib/types";

const satsToBtc = (s: number) => (s / 1e8).toFixed(8);
const short = (s: string, n = 8) =>
  s.length > n * 2 ? `${s.slice(0, n)}…${s.slice(-4)}` : s;

const privacyDot = (p: PrivacyLevel) =>
  p === "high"
    ? "text-emerald-400"
    : p === "medium"
      ? "text-amber-300"
      : "text-red-400";

function TagEditor({ utxo, onDone }: { utxo: Utxo; onDone: () => void }) {
  const setUtxoTag = useApp((s) => s.setUtxoTag);
  const clearUtxoTag = useApp((s) => s.clearUtxoTag);
  const key = `${utxo.txid}:${utxo.vout}`;
  const [label, setLabel] = useState(utxo.label ?? "");
  const [privacy, setPrivacy] = useState<string>(utxo.privacy ?? "");

  const save = () => {
    const patch: { label?: string; privacy?: PrivacyLevel } = {};
    if (label.trim()) patch.label = label.trim();
    if (privacy) patch.privacy = privacy as PrivacyLevel;
    if (!patch.label && !patch.privacy) clearUtxoTag(key);
    else setUtxoTag(key, patch);
    onDone();
  };

  return (
    <div className="bg-slate-950 border border-slate-700 rounded-md p-2 mt-1 space-y-1.5">
      <input
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        placeholder="label (e.g. mining, exchange, coinjoin)"
        spellCheck={false}
        className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-[10px] font-mono"
      />
      <div className="flex gap-2 items-center">
        <select
          value={privacy}
          onChange={(e) => setPrivacy(e.target.value)}
          className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-[10px]"
        >
          <option value="">no privacy tag</option>
          <option value="high">high</option>
          <option value="medium">medium</option>
          <option value="low">low</option>
        </select>
        <div className="flex-1" />
        <button
          onClick={save}
          className="text-[10px] border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-100 px-2 py-1 rounded"
        >
          Save
        </button>
        <button
          onClick={() => {
            clearUtxoTag(key);
            onDone();
          }}
          className="text-[10px] text-slate-400 hover:text-slate-200"
        >
          Clear
        </button>
        <button
          onClick={onDone}
          className="text-[10px] text-slate-400 hover:text-slate-200"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function OfflineImportPanel() {
  const importFromJson = useApp((s) => s.importFromJson);
  const [text, setText] = useState("");
  const [result, setResult] = useState<{
    ok: boolean;
    utxos: number;
    prevTxs: number;
    errors: string[];
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const handleImport = (sourceText = text) => {
    if (!sourceText.trim()) return;
    const res = importFromJson(sourceText);
    setResult(res);
    if (res.ok && (res.utxos > 0 || res.prevTxs > 0)) setText("");
  };

  const handleFile = async (file: File) => {
    const content = await file.text();
    setText(content);
    handleImport(content);
  };

  const example = `{
  "utxos": [
    {
      "txid": "${"ab".repeat(32)}",
      "vout": 0,
      "valueSats": 100000,
      "scriptPubKeyHex": "0014…40 hex…",
      "address": "bc1q…",
      "confirmations": 10,
      "label": "mining",
      "privacy": "high"
    }
  ],
  "prevTxs": {
    "${"cd".repeat(32)}": "0200000001…"
  }
}`;

  return (
    <div className="space-y-2">
      <div className="text-[10px] text-slate-400">
        Offline mode - no network calls. Import UTXOs from JSON (paste or file).
        <br />
        Prev tx hex is only needed for legacy P2PKH inputs.
      </div>
      <textarea
        id="offline-import"
        name="offline-import"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={6}
        placeholder={example}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        className="w-full bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-[10px] font-mono"
      />
      <div className="flex gap-2 flex-wrap">
        <button
          onClick={() => handleImport()}
          disabled={!text.trim()}
          className="border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-xs px-3 py-1.5 rounded-md"
        >
          Import JSON
        </button>
        <button
          onClick={() => fileRef.current?.click()}
          className="border border-slate-700 bg-slate-950 hover:bg-slate-800 text-slate-300 text-xs px-3 py-1.5 rounded-md"
        >
          Load file
        </button>
        <button
          onClick={() => navigator.clipboard?.writeText(example)}
          className="border border-slate-700 bg-slate-950 hover:bg-slate-800 text-slate-300 text-xs px-3 py-1.5 rounded-md"
        >
          Copy example
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])}
        />
      </div>
      {result && (
        <div
          className={`text-[10px] space-y-0.5 ${
            result.ok ? "text-emerald-400" : "text-amber-300"
          }`}
        >
          {result.utxos > 0 && <div>Imported {result.utxos} UTXO(s).</div>}
          {result.prevTxs > 0 && (
            <div>Imported {result.prevTxs} prev tx hex(es).</div>
          )}
          {result.errors.map((e, i) => (
            <div key={i}>{e}</div>
          ))}
        </div>
      )}
      <div className="text-[10px] text-amber-300">
        Offline mode cannot verify spentness. Double-check UTXOs are unspent
        before signing.
      </div>
    </div>
  );
}

function GroupKeyInput({ scriptHex }: { scriptHex: string }) {
  const setGroupKey = useApp((s) => s.setGroupKey);
  const [val, setVal] = useState("");

  const submit = (text = val) => {
    if (!text.trim()) return;
    setGroupKey(scriptHex, text);
    setVal("");
  };

  return (
    <div className="mt-1 space-y-1">
      <textarea
        id={`key-${scriptHex.slice(0, 8)}`}
        name={`key-${scriptHex.slice(0, 8)}`}
        value={val}
        onChange={(e) => setVal(e.target.value)}
        onPaste={(e) => {
          e.preventDefault();
          submit(e.clipboardData.getData("text"));
        }}
        onBlur={() => submit()}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            submit();
          }
        }}
        rows={2}
        placeholder="WIF or pubkey hex (paste; multi-line ok)"
        spellCheck={false}
        autoComplete="new-password"
        autoCapitalize="off"
        autoCorrect="off"
        className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-[10px] font-mono"
      />
      <div className="text-[9px] text-slate-500">
        Pubkey hex (33-byte or 32-byte x-only) is non-secret and sufficient for
        PSBT export of P2SH-P2WPKH/P2TR. A WIF is required to sign locally.
      </div>
    </div>
  );
}

function BatchWifBox() {
  const addWifsBatch = useApp((s) => s.addWifsBatch);
  const [val, setVal] = useState("");

  const submit = (text = val) => {
    if (!text.trim()) return;
    addWifsBatch(text);
    setVal("");
  };

  return (
    <div className="mb-2 shrink-0 border border-slate-800 rounded-md bg-slate-950/60 p-2">
      <div className="text-[10px] text-slate-400 mb-1">
        Paste multiple WIFs / pubkeys (auto-match to loaded groups)
      </div>
      <textarea
        id="batch-wifs"
        name="batch-wifs"
        value={val}
        onChange={(e) => setVal(e.target.value)}
        onPaste={(e) => {
          e.preventDefault();
          submit(e.clipboardData.getData("text"));
        }}
        onBlur={() => submit()}
        rows={2}
        placeholder={"WIF for addr1\nWIF for addr2\nWIF for addr3"}
        spellCheck={false}
        autoComplete="new-password"
        autoCapitalize="off"
        autoCorrect="off"
        className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-[10px] font-mono"
      />
      <div className="mt-1 text-[9px] text-slate-500">
        Each key is matched by scriptPubKey across all loaded UTXO groups.
      </div>
    </div>
  );
}

function PrivacyFilter({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const options: Array<{ k: string; label: string }> = [
    { k: "all", label: "All" },
    { k: "high", label: "High" },
    { k: "medium", label: "Medium" },
    { k: "low", label: "Low" },
    { k: "unlabeled", label: "Unlabeled" },
  ];
  return (
    <div className="flex gap-1 text-[10px] mb-2 shrink-0 flex-wrap">
      {options.map((o) => (
        <button
          key={o.k}
          onClick={() => onChange(o.k)}
          className={`px-2 py-0.5 rounded border ${
            value === o.k
              ? "bg-slate-700 text-white border-slate-600"
              : "bg-slate-950 text-slate-400 border-slate-800 hover:border-slate-700"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function UtxoGroupCard({
  group,
}: {
  group: ReturnType<typeof groupUtxosByScript>[number];
}) {
  const keyState = useApp((s) =>
    s.keysByScript.get(group.scriptPubKeyHex.toLowerCase()),
  );
  const toggleUtxo = useApp((s) => s.toggleUtxo);
  const clearGroupKey = useApp((s) => s.clearGroupKey);

  const [keyOpen, setKeyOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);

  const visible = showAll
    ? group.utxos
    : group.utxos.filter((u, i) => u.selected || i < 20);
  const selectedCount = group.utxos.filter((u) => u.selected).length;

  const chip = keyState?.matched
    ? `${keyState.matchedType?.toUpperCase()} · ${keyState.kind}`
    : keyState?.error
      ? "key mismatch"
      : "add key/pubkey";

  return (
    <div className="border border-slate-800 rounded-md overflow-hidden">
      <div className="bg-slate-900/70 px-2 py-1.5 flex items-center justify-between gap-2 text-[10px]">
        <div className="min-w-0">
          <span className="font-mono text-slate-300">
            {short(group.address, 10)}
          </span>
          <span className="text-slate-500"> · {group.utxos.length} UTXOs</span>
          {selectedCount > 0 && (
            <span className="text-slate-400"> · {selectedCount} sel</span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-slate-500">
            {group.scriptType?.toUpperCase() ?? "?"}
          </span>
          <button
            onClick={() => setKeyOpen((v) => !v)}
            className={`px-1.5 py-0.5 rounded border text-[10px] ${
              keyState?.matched
                ? "border-emerald-800/60 text-emerald-400 bg-emerald-950/30"
                : keyState?.error
                  ? "border-amber-700/60 text-amber-300 bg-amber-950/30"
                  : "border-slate-700 text-slate-300 bg-slate-950"
            }`}
          >
            {chip}
          </button>
        </div>
      </div>

      {keyOpen && (
        <div className="px-2 py-1.5 bg-slate-950/60 border-t border-slate-800">
          {keyState?.matched ? (
            <div className="flex items-center justify-between gap-2 text-[10px] text-emerald-400">
              <div className="min-w-0">
                <div>Key matched ({keyState.matchedType?.toUpperCase()})</div>
                {keyState.derivedAddress && (
                  <div className="font-mono text-[9px] text-slate-400 truncate">
                    {keyState.derivedAddress}
                  </div>
                )}
              </div>
              <button
                onClick={() => clearGroupKey(group.scriptPubKeyHex)}
                className="text-slate-400 hover:text-slate-200 shrink-0"
              >
                Clear
              </button>
            </div>
          ) : (
            <>
              <GroupKeyInput scriptHex={group.scriptPubKeyHex} />
              {keyState?.error && (
                <div className="mt-1 text-[10px] text-amber-300">
                  {keyState.error}
                </div>
              )}
              {keyState?.uncompressed && (
                <div className="mt-1 text-[10px] text-amber-300">
                  Uncompressed WIF: can only sign P2PKH
                </div>
              )}
            </>
          )}
        </div>
      )}

      <div className="divide-y divide-slate-800/70">
        {visible.map((u) => {
          const key = `${u.txid}:${u.vout}`;
          const isEditing = editingKey === key;
          const tagged = !!(u.label || u.privacy);
          return (
            <div key={key}>
              <label className="flex items-center justify-between gap-2 px-2 py-1.5 text-[11px] hover:bg-slate-900/40 cursor-pointer">
                <div className="flex items-center gap-2 min-w-0">
                  <input
                    type="checkbox"
                    id={`utxo-${u.txid.slice(0, 8)}-${u.vout}`}
                    name={`utxo-${u.txid.slice(0, 8)}-${u.vout}`}
                    checked={u.selected}
                    onChange={() => toggleUtxo(u.txid, u.vout)}
                  />
                  <span className="font-mono text-slate-300 truncate">
                    {short(u.txid, 6)}:{u.vout}
                  </span>
                  {tagged && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        setEditingKey(isEditing ? null : key);
                      }}
                      className="text-[9px] px-1 rounded border border-slate-700 text-slate-400 hover:text-slate-200 flex items-center gap-1"
                    >
                      {u.privacy && (
                        <span className={privacyDot(u.privacy)}>●</span>
                      )}
                      {u.label && (
                        <span className="max-w-[70px] truncate">{u.label}</span>
                      )}
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      setEditingKey(isEditing ? null : key);
                    }}
                    className="text-[9px] text-slate-500 hover:text-slate-300"
                    title="Tag this UTXO"
                  >
                    {tagged ? "✎" : "+tag"}
                  </button>
                  <span className="font-mono text-slate-300">
                    {satsToBtc(u.valueSats)}
                  </span>
                  <span
                    className={`text-[10px] ${u.confirmations === 0 ? "text-amber-300" : "text-slate-500"}`}
                  >
                    {u.confirmations === 0 ? "0-conf" : `${u.confirmations}c`}
                  </span>
                </div>
              </label>
              {isEditing && (
                <div className="px-2 pb-2">
                  <TagEditor utxo={u} onDone={() => setEditingKey(null)} />
                </div>
              )}
            </div>
          );
        })}
        {group.utxos.length > 20 && (
          <button
            onClick={() => setShowAll((v) => !v)}
            className="w-full py-1 text-[10px] text-slate-400 hover:text-slate-200"
          >
            {showAll ? "Show less" : `Show all ${group.utxos.length} UTXOs`}
          </button>
        )}
      </div>
    </div>
  );
}

export function SourcesPane() {
  const utxos = useApp((s) => s.utxos);
  const keysByScript = useApp((s) => s.keysByScript);
  const fetchMode = useApp((s) => s.fetchMode);
  const adapterType = useApp((s) => s.adapterType);
  const fetchAddress = useApp((s) => s.fetchAddress);
  const fetchTxid = useApp((s) => s.fetchTxid);
  const fetchVout = useApp((s) => s.fetchVout);
  const fetchingUtxos = useApp((s) => s.fetchingUtxos);
  const connectionError = useApp((s) => s.connectionError);
  const offlineMode = useApp((s) => s.offlineMode);
  const utxoTags = useApp((s) => s.utxoTags);

  const setFetchMode = useApp((s) => s.setFetchMode);
  const setFetchAddress = useApp((s) => s.setFetchAddress);
  const setFetchTxid = useApp((s) => s.setFetchTxid);
  const setFetchVout = useApp((s) => s.setFetchVout);
  const fetchUtxos = useApp((s) => s.fetchUtxos);
  const clearUtxos = useApp((s) => s.clearUtxos);
  const autoSelect = useApp((s) => s.autoSelect);
  const selectAll = useApp((s) => s.selectAll);
  const exportUtxosJson = useApp((s) => s.exportUtxosJson);
  const clearAllUtxoTags = useApp((s) => s.clearAllUtxoTags);

  const [privacyFilter, setPrivacyFilter] = useState("all");

  const groups = useMemo(() => groupUtxosByScript(utxos), [utxos]);
  const filteredGroups = useMemo(() => {
    if (privacyFilter === "all") return groups;
    return groups
      .map((g) => ({
        ...g,
        utxos: g.utxos.filter((u) =>
          privacyFilter === "unlabeled"
            ? !u.privacy
            : u.privacy === privacyFilter,
        ),
      }))
      .filter((g) => g.utxos.length > 0);
  }, [groups, privacyFilter]);

  const totalSelected = utxos
    .filter((u) => u.selected)
    .reduce((a, u) => a + u.valueSats, 0);

  const matchedGroups = groups.filter(
    (g) => keysByScript.get(g.scriptPubKeyHex.toLowerCase())?.matched,
  ).length;

  const txidOnRpc = fetchMode === "txid" && adapterType === "rpc";

  return (
    <section className="col-span-12 lg:col-span-3 min-w-0 flex flex-col gap-3 min-h-0 overflow-hidden">
      <div className="bg-[#121620] border border-slate-800 rounded-lg p-3 shrink-0 min-w-0">
        <div className="flex items-center justify-between mb-2">
          <div className="font-semibold text-xs">Sources</div>
          {!offlineMode && (
            <div className="flex rounded border border-slate-700 overflow-hidden text-[10px]">
              <button
                onClick={() => setFetchMode("address")}
                className={`px-2 py-0.5 ${fetchMode === "address" ? "bg-slate-700 text-white" : "bg-slate-950 text-slate-400"}`}
              >
                Address
              </button>
              <button
                onClick={() => setFetchMode("txid")}
                className={`px-2 py-0.5 ${fetchMode === "txid" ? "bg-slate-700 text-white" : "bg-slate-950 text-slate-400"}`}
              >
                TXID
              </button>
            </div>
          )}
        </div>

        {offlineMode ? (
          <OfflineImportPanel />
        ) : fetchMode === "address" ? (
          <div className="space-y-1.5">
            <textarea
              id="fetch-address"
              name="fetch-address"
              value={fetchAddress}
              onChange={(e) => setFetchAddress(e.target.value)}
              rows={2}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              placeholder={
                "bc1q... / 1... / 3...\n(one per line or comma separated)"
              }
              className="w-full bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-xs font-mono"
            />
            <button
              onClick={() => fetchUtxos()}
              disabled={fetchingUtxos || !fetchAddress.trim()}
              className="w-full border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-xs px-3 py-1.5 rounded-md flex items-center justify-center gap-1"
            >
              {fetchingUtxos ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                "Fetch UTXOs"
              )}
            </button>
          </div>
        ) : (
          <div className="space-y-1.5">
            {txidOnRpc && (
              <div className="bg-amber-950/30 border border-amber-800/40 rounded px-2 py-1 text-[10px] text-amber-300">
                TXID lookup is Esplora-only. Use an Esplora backend or fetch by
                address with Core RPC.
              </div>
            )}
            <input
              id="fetch-txid"
              name="fetch-txid"
              value={fetchTxid}
              onChange={(e) => setFetchTxid(e.target.value)}
              placeholder="txid (64 hex)"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              className="w-full bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-xs font-mono"
            />
            <div className="flex gap-2">
              <input
                id="fetch-vout"
                name="fetch-vout"
                value={fetchVout}
                onChange={(e) => setFetchVout(e.target.value)}
                placeholder="vout (blank = all)"
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                className="flex-1 bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-xs font-mono"
              />
              <button
                onClick={() => fetchUtxos()}
                disabled={fetchingUtxos || !fetchTxid.trim() || txidOnRpc}
                className="border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-xs px-3 rounded-md"
              >
                {fetchingUtxos ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  "Fetch"
                )}
              </button>
            </div>
          </div>
        )}
        {connectionError && (
          <div className="mt-1.5 text-[10px] text-amber-300 break-words">
            {connectionError}
          </div>
        )}
      </div>

      <div className="bg-[#121620] border border-slate-800 rounded-lg p-3 flex-1 min-h-0 min-w-0 flex flex-col">
        <div className="flex items-center justify-between mb-2 shrink-0 min-w-0">
          <div className="font-semibold text-xs">
            UTXOs ({utxos.length})
            {groups.length > 0 && (
              <span className="text-slate-500 font-normal">
                {" "}
                · keys {matchedGroups}/{groups.length}
              </span>
            )}
          </div>
          {utxos.length > 0 && (
            <div className="flex gap-2 shrink-0">
              <button
                onClick={() =>
                  navigator.clipboard?.writeText(exportUtxosJson())
                }
                className="text-[10px] text-slate-400 hover:text-slate-200"
                title="Copy selected UTXOs as JSON"
              >
                Copy JSON
              </button>
              <button
                onClick={() => clearUtxos()}
                className="text-[10px] text-slate-400 hover:text-slate-200"
              >
                Clear list
              </button>
            </div>
          )}
        </div>

        {utxos.length === 0 ? (
          <div className="text-xs text-slate-500 text-center py-6">
            {offlineMode
              ? "Offline mode - import UTXOs from JSON above."
              : "No UTXOs loaded."}
          </div>
        ) : (
          <>
            <PrivacyFilter value={privacyFilter} onChange={setPrivacyFilter} />
            <BatchWifBox />
            <div className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden space-y-3 pr-1">
              {filteredGroups.map((g) => (
                <UtxoGroupCard key={g.scriptPubKeyHex} group={g} />
              ))}
              {filteredGroups.length === 0 && (
                <div className="text-[10px] text-slate-500 text-center py-3">
                  No UTXOs match filter "{privacyFilter}".
                </div>
              )}
            </div>
          </>
        )}

        <div className="mt-2 pt-2 shrink-0 min-w-0 border-t border-slate-800 flex flex-wrap items-center justify-between gap-y-1 gap-x-3 text-[11px]">
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            <button
              onClick={() => autoSelect()}
              disabled={!utxos.length}
              className="text-slate-400 hover:text-slate-200 disabled:opacity-40 whitespace-nowrap"
            >
              Auto-select
            </button>
            <button
              onClick={() => selectAll()}
              disabled={!utxos.length}
              className="text-slate-400 hover:text-slate-200 disabled:opacity-40 whitespace-nowrap"
            >
              Select All
            </button>
            {Object.keys(utxoTags).length > 0 && (
              <button
                onClick={() => {
                  if (
                    confirm(
                      "Clear all saved UTXO labels and privacy tags? This cannot be undone.",
                    )
                  ) {
                    clearAllUtxoTags();
                  }
                }}
                className="text-slate-500 hover:text-slate-300 whitespace-nowrap"
                title="Clear all saved labels/tags"
              >
                Clear tags
              </button>
            )}
          </div>
          <div className="text-slate-400 whitespace-nowrap">
            Total:{" "}
            <span className="font-mono text-slate-200">
              {satsToBtc(totalSelected)} BTC
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
