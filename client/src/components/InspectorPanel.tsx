import { useEffect, useMemo, useState } from "react";
import {
  inspectTx,
  diffTxHex,
  type FieldSegment,
  type FieldKind,
  type InspectedTx,
} from "../lib/txInspect";
import {
  inspectPsbt,
  type PsbtEntry,
  type InspectedPsbt,
} from "../lib/psbtInspect";

interface Props {
  rawHex: string | null;
  unsignedHex: string | null;
  psbtBase64: string | null;
}

type SubTab = "tx" | "diff" | "psbt";
type HexSize = 10 | 12.5 | 14;

const FIELD_COLOR: Record<FieldKind, string> = {
  version: "text-sky-400",
  marker_flag: "text-pink-400",
  input_count: "text-slate-300",
  input_outpoint: "text-emerald-400",
  input_script_len: "text-slate-500",
  input_script: "text-amber-300",
  input_sequence: "text-violet-400",
  output_count: "text-slate-300",
  output_value: "text-orange-400",
  output_script_len: "text-slate-500",
  output_script: "text-cyan-400",
  witness_count: "text-pink-400",
  witness_item_len: "text-slate-500",
  witness_item: "text-fuchsia-400",
  locktime: "text-sky-400",
};

export function InspectorPanel({ rawHex, unsignedHex, psbtBase64 }: Props) {
  const [tab, setTab] = useState<SubTab>("tx");
  const [hovered, setHovered] = useState<FieldSegment | null>(null);
  const [picked, setPicked] = useState<FieldSegment | null>(null);
  const [hexSize, setHexSize] = useState<HexSize>(12.5);

  const primaryHex = rawHex ?? unsignedHex;
  const usingSigned = !!rawHex;

  useEffect(() => {
    setHovered(null);
    setPicked(null);
  }, [primaryHex]);

  const tx = useMemo<{ data: InspectedTx | null; error: string | null }>(() => {
    if (!primaryHex) return { data: null, error: null };
    try {
      return { data: inspectTx(primaryHex), error: null };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : String(e) };
    }
  }, [primaryHex]);

  const psbt = useMemo<{
    data: InspectedPsbt | null;
    error: string | null;
  }>(() => {
    if (!psbtBase64) return { data: null, error: null };
    try {
      return { data: inspectPsbt(psbtBase64), error: null };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : String(e) };
    }
  }, [psbtBase64]);

  const diff = useMemo(() => {
    if (!unsignedHex || !rawHex) return null;
    try {
      return diffTxHex(unsignedHex, rawHex);
    } catch {
      return null;
    }
  }, [unsignedHex, rawHex]);

  if (!primaryHex && !psbtBase64) {
    return (
      <div className="text-[10px] text-slate-500">
        Nothing to inspect yet, add inputs and recipients to build a transaction
      </div>
    );
  }

  
  const active = hovered ?? picked;

  return (
    <div className="space-y-2">
      <div className="flex gap-2 border-b border-slate-800 text-[10px]">
        {(
          [
            ["tx", "TX fields"],
            ["diff", "Unsigned / signed diff"],
            ["psbt", "PSBT map"],
          ] as [SubTab, string][]
        ).map(([k, lbl]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`pb-1 ${tab === k ? "text-orange-400 border-b border-orange-500 font-medium" : "text-slate-400 hover:text-slate-200"}`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {tab === "tx" && (
        <TxFieldsView
          tx={tx.data}
          error={tx.error}
          active={active}
          picked={picked}
          hovered={hovered}
          onHover={setHovered}
          onPick={(seg) => setPicked(seg === picked ? null : seg)}
          usingSigned={usingSigned}
          hexSize={hexSize}
          onHexSizeChange={setHexSize}
        />
      )}

      {tab === "diff" && (
        <DiffView
          diff={diff}
          hasSigned={!!rawHex}
          hasUnsigned={!!unsignedHex}
        />
      )}

      {tab === "psbt" && <PsbtMapView psbt={psbt.data} error={psbt.error} />}
    </div>
  );
}

function TxFieldsView({
  tx,
  error,
  active,
  picked,
  hovered,
  onHover,
  onPick,
  usingSigned,
  hexSize,
  onHexSizeChange,
}: {
  tx: InspectedTx | null;
  error: string | null;
  active: FieldSegment | null;
  picked: FieldSegment | null;
  hovered: FieldSegment | null;
  onHover: (s: FieldSegment | null) => void;
  onPick: (s: FieldSegment) => void;
  usingSigned: boolean;
  hexSize: HexSize;
  onHexSizeChange: (v: HexSize) => void;
}) {
  if (error) {
    return <div className="text-[10px] text-amber-300">{error}</div>;
  }
  if (!tx) {
    return <div className="text-[10px] text-slate-500">No hex to inspect.</div>;
  }

  return (
    <>
      <div className="text-[10px] text-slate-500">
        {usingSigned ? "Signed transaction" : "Unsigned structural hex"} ·{" "}
        {tx.totalBytes} bytes · weight {tx.weight} · {tx.vsize} vB ·{" "}
        {tx.hasWitness ? "SegWit (has witness)" : "legacy (no witness)"}
      </div>

      <div className="bg-slate-900 border border-slate-800 rounded p-2.5 text-[11px] h-[96px] overflow-auto space-y-1">
        {active ? (
          <>
            <div className="flex justify-between gap-2">
              <span className="font-mono text-slate-200">{active.label}</span>
              <span className="text-slate-500 shrink-0">
                byte {active.start}–{active.end - 1}
              </span>
            </div>
            <div className="text-slate-300">{active.description}</div>
            <div className="font-mono text-[10px] break-all text-slate-400">
              {active.hex.length > 80
                ? `${active.hex.slice(0, 80)}… (${active.hex.length / 2} bytes)`
                : active.hex || "(empty)"}
            </div>
          </>
        ) : (
          <div className="text-slate-500">
            Hover a colored field to see what it means; click to pin.
          </div>
        )}
      </div>

      <pre
        style={{ fontSize: `${hexSize}px` }}
        className="bg-slate-950 border border-slate-800 rounded p-3 font-mono break-all whitespace-pre-wrap max-h-[340px] overflow-auto leading-6 tracking-tight"
        onMouseLeave={() => onHover(null)}
      >
        {tx.segments.map((seg, i) => {
          const isPicked = picked === seg;
          const isHovered = hovered === seg;
          return (
            <span
              key={i}
              className={`${FIELD_COLOR[seg.kind]} ${
                isPicked
                  ? "bg-orange-950/60 underline"
                  : isHovered
                    ? "bg-slate-800"
                    : "hover:bg-slate-800/70"
              } cursor-pointer`}
              onMouseEnter={() => onHover(seg)}
              onClick={() => onPick(seg)}
            >
              {seg.hex}
            </span>
          );
        })}
      </pre>

      <div className="flex items-center justify-between text-[10px] text-slate-500">
        <span>Hover a colored field to see what it means; click to pin.</span>
        <div className="flex gap-1">
          {([10, 12.5, 14] as const).map((z) => (
            <button
              key={z}
              onClick={() => onHexSizeChange(z)}
              className={`px-1.5 py-0.5 rounded border text-[10px] ${
                hexSize === z
                  ? "border-slate-500 bg-slate-800 text-slate-100"
                  : "border-slate-700 text-slate-400 hover:text-slate-200"
              }`}
            >
              {z === 10 ? "S" : z === 12.5 ? "M" : "L"}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-1">
        <div className="text-[10px] text-slate-500">Outputs</div>
        {tx.outputs.map((o) => (
          <div
            key={o.index}
            className="bg-slate-950 border border-slate-800 rounded p-1.5 text-[10px]"
          >
            <div className="flex justify-between gap-2">
              <span className="font-mono text-slate-300">
                output[{o.index}]
              </span>
              <span className="font-mono text-orange-400">
                {o.valueSats.toLocaleString()} sats
              </span>
            </div>
            <div className="text-slate-400 break-all font-mono text-[11px]">
              {o.scriptHex.length > 60
                ? `${o.scriptHex.slice(0, 60)}…`
                : o.scriptHex || "(empty)"}
            </div>
            <div className="text-slate-500">{o.scriptDescription}</div>
          </div>
        ))}
      </div>
    </>
  );
}

function DiffView({
  diff,
  hasSigned,
  hasUnsigned,
}: {
  diff: ReturnType<typeof diffTxHex> | null;
  hasSigned: boolean;
  hasUnsigned: boolean;
}) {
  if (!hasUnsigned) {
    return (
      <div className="text-[10px] text-slate-500">
        Unsigned hex is not available, build a PSBT to compare unsigned vs
        signed
      </div>
    );
  }
  if (!hasSigned) {
    return (
      <div className="text-[10px] text-slate-500">
        Sign the transaction ( or import a signed PSBT ) to see the unsigned →
        signed diff
      </div>
    );
  }
  if (!diff) {
    return (
      <div className="text-[10px] text-amber-300">
        Could not compute a diff for these two hexes.
      </div>
    );
  }

  if (!diff.hasChanges) {
    return (
      <div className="text-[10px] text-slate-500">
        No byte-level differences between unsigned and signed hex.
      </div>
    );
  }

  return (
    <>
      <div className="bg-slate-900 border border-slate-800 rounded p-2 text-[10px] space-y-0.5">
        <div className="flex justify-between gap-2">
          <span className="text-slate-400">Unsigned</span>
          <span className="font-mono text-slate-300">
            {diff.unsignedBytes} bytes
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-400">Signed</span>
          <span className="font-mono text-slate-300">
            {diff.signedBytes} bytes
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-400">Signing added</span>
          <span
            className={`font-mono ${diff.addedBytes >= 0 ? "text-emerald-400" : "text-red-400"}`}
          >
            {diff.addedBytes >= 0 ? "+" : ""}
            {diff.addedBytes} bytes
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-400">Common prefix</span>
          <span className="font-mono text-slate-500">
            {diff.commonPrefixBytes} bytes
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-400">Common suffix</span>
          <span className="font-mono text-slate-500">
            {diff.commonSuffixBytes} bytes
          </span>
        </div>
      </div>

      <pre className="bg-slate-950 border border-slate-800 rounded p-2 font-mono text-[10px] break-all whitespace-pre-wrap max-h-[260px] overflow-auto leading-relaxed">
        {diff.segments.map((seg, i) => (
          <span
            key={i}
            className={
              seg.side === "both"
                ? "text-slate-600"
                : seg.side === "unsigned"
                  ? "text-red-400 bg-red-950/40"
                  : "text-emerald-400 bg-emerald-950/40"
            }
          >
            {seg.hex}
          </span>
        ))}
      </pre>

      <div className="flex gap-3 text-[10px] text-slate-500">
        <span>
          <span className="text-slate-600">gray</span> = unchanged
        </span>
        <span>
          <span className="text-red-400">red</span> = unsigned-only
        </span>
        <span>
          <span className="text-emerald-400">green</span> = signed-only
        </span>
      </div>

      <div className="text-[10px] text-slate-500">
        Signing changes only the scriptSig and/or witness stack. Version, input
        outpoints, output values/scripts and locktime are byte-identical - that
        is what this diff proves.
      </div>
    </>
  );
}

function PsbtMapView({
  psbt,
  error,
}: {
  psbt: InspectedPsbt | null;
  error: string | null;
}) {
  if (error) {
    return <div className="text-[10px] text-amber-300">{error}</div>;
  }
  if (!psbt) {
    return (
      <div className="text-[10px] text-slate-500">
        No PSBT available - build a PSBT to inspect its maps.
      </div>
    );
  }

  const status = psbt.isFinalized
    ? "finalized (ready to extract)"
    : psbt.isSigned
      ? "signed, not finalized"
      : "unsigned";

  return (
    <div className="space-y-2">
      <div className="text-[10px] text-slate-500">
        PSBT v{psbt.version} · {psbt.inputCount} input
        {psbt.inputCount === 1 ? "" : "s"} · {psbt.outputCount} output
        {psbt.outputCount === 1 ? "" : "s"}
        {psbt.feeSats !== null &&
          ` · fee ${psbt.feeSats.toLocaleString()} sats`}
        {" · "}
        {status}
      </div>

      <PsbtSection title="Global map" entries={psbt.globalEntries} />
      {psbt.inputEntries.map((entries, i) => (
        <PsbtSection key={`in-${i}`} title={`Input ${i}`} entries={entries} />
      ))}
      {psbt.outputEntries.map((entries, i) => (
        <PsbtSection key={`out-${i}`} title={`Output ${i}`} entries={entries} />
      ))}
    </div>
  );
}

function PsbtSection({
  title,
  entries,
}: {
  title: string;
  entries: PsbtEntry[];
}) {
  if (entries.length === 0) {
    return (
      <div>
        <div className="text-[10px] text-slate-500 mb-1">{title}</div>
        <div className="text-[10px] text-slate-600 pl-2">(no entries)</div>
      </div>
    );
  }
  return (
    <div>
      <div className="text-[10px] text-slate-500 mb-1">{title}</div>
      <div className="space-y-1">
        {entries.map((e, i) => (
          <div
            key={i}
            className="bg-slate-950 border border-slate-800 rounded p-1.5 text-[10px]"
          >
            <div className="flex justify-between gap-2">
              <span className="font-mono text-slate-200">{e.keyLabel}</span>
              {e.summary && (
                <span className="text-slate-400 truncate">{e.summary}</span>
              )}
            </div>
            <div className="text-slate-500">{e.description}</div>
            {e.valueHex && (
              <div className="font-mono text-slate-600 break-all mt-0.5">
                {e.valueHex.length > 80
                  ? `${e.valueHex.slice(0, 80)}… (${e.valueHex.length} hex chars)`
                  : e.valueHex}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
