import { useEffect, useId, useMemo, useRef, useState } from "react";
import { INPUT_VBYTES } from "../lib/fees";
import { scriptTypeFromHex } from "../lib/validation";
import type { PlannedOutput } from "../lib/plan";
import type { Utxo } from "../lib/types";

const HOVER_IN = 80;
const HOVER_OUT = 80;

type Kind =
  | "input"
  | "recipient"
  | "change"
  | "pending"
  | "fee"
  | "op_return"
  | "unallocated";

interface FlowItem {
  id: string;
  title: string;
  sub: string;
  value: number;
  kind: Kind;
  detail?: string;
  flag?: "unconfirmed" | "uneconomical";
  badge?: string;
  note?: string;
}

interface Props {
  selectedUtxos: Utxo[];
  outputs: PlannedOutput[];
  inputSumSats: number;
  outputSumSats: number;
  feeSats: number;
  pendingChangeSats?: number;
  vsize: number;
  rate: number;
  changeCustom?: boolean;
}

const short = (s: string, n = 8) =>
  s.length > n * 2 ? `${s.slice(0, n)}…${s.slice(-4)}` : s;
const btc = (s: number) => (s / 1e8).toFixed(8);

const COLORS: Record<Kind, { main: string; text: string; name: string }> = {
  input: { main: "#60a5fa", text: "#bfdbfe", name: "Input" },
  recipient: { main: "#34d399", text: "#a7f3d0", name: "Recipient" },
  change: { main: "#a78bfa", text: "#ddd6fe", name: "Change" },
  pending: { main: "#fbbf24", text: "#fde68a", name: "Change (needs address)" },
  fee: { main: "#f59e0b", text: "#fcd34d", name: "Network fee" },
  op_return: { main: "#94a3b8", text: "#cbd5e1", name: "OP_RETURN" },
  unallocated: { main: "#ef4444", text: "#fca5a5", name: "Unallocated" },
};

const W = 720;
const X0 = 30;
const TOP = 44;
const BOTTOM = 14;
const NODE_W = 12;
const X_L = 172;
const X_C = 352;
const CENTER_W = 16;
const X_R = 536;
const MIN_H = 6;
const SLOT_MIN = 48;
const GAP = 8;

type Placed = FlowItem & { y: number; h: number; cy: number };

function sizeColumn(
  items: FlowItem[],
  mode: "compressed" | "linear",
  target: number,
) {
  const total = items.reduce((a, i) => a + Math.max(0, i.value), 0) || 1;
  const w = items.map((i) => {
    const r = Math.max(0, i.value) / total;
    return mode === "compressed" ? Math.sqrt(r) : r;
  });
  const sumW = w.reduce((a, b) => a + b, 0) || 1;
  const budget = Math.max(0, target - items.length * MIN_H);
  return w.map((x) => MIN_H + (x / sumW) * budget);
}

function placeColumn(items: FlowItem[], hs: number[], offsetY: number) {
  let y = 0;
  const placed: Placed[] = items.map((it, i) => {
    const h = hs[i];
    const slot = Math.max(h, SLOT_MIN);
    const node = {
      ...it,
      h,
      y: offsetY + y + (slot - h) / 2,
      cy: offsetY + y + slot / 2,
    };
    y += slot + GAP;
    return node;
  });
  return { placed, height: Math.max(0, y - GAP) };
}

const chip =
  "border rounded px-1.5 py-0.5 whitespace-nowrap border-slate-800 bg-slate-900/60";
const chipWarn =
  "border rounded px-1.5 py-0.5 whitespace-nowrap border-amber-800/50 bg-amber-950/30 text-amber-300";
const chipDanger =
  "border rounded px-1.5 py-0.5 whitespace-nowrap border-red-800/50 bg-red-950/30 text-red-300";

export function FlowDiagram({
  selectedUtxos,
  outputs,
  inputSumSats,
  outputSumSats,
  feeSats,
  pendingChangeSats = 0,
  vsize,
  rate,
  changeCustom = false,
}: Props) {
  const uid = useId().replace(/:/g, "");
  const [hovered, setHovered] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [mode, setMode] = useState<"compressed" | "linear">("compressed");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && setPinned(null);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const active = pinned ?? hovered;

  const schedule = (id: string | null) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setHovered(id), id ? HOVER_IN : HOVER_OUT);
  };

  const pct = (v: number) => {
    if (inputSumSats <= 0) return "";
    const p = (v / inputSumSats) * 100;
    if (p > 0 && p < 0.01) return "<0.01%";
    return `${p.toFixed(p >= 10 ? 1 : 2)}%`;
  };

  const compactDetail = (item: FlowItem) => {
    const lines = (item.detail ?? "").split("\n").filter(Boolean);
    if (lines.length === 0) return "";
    const aggregate = lines.find((l) => /^\d+ additional /.test(l));
    if (aggregate) return aggregate;
    const addrLine =
      lines.find((l) => /^(bc1|tb1|bcrt1|[13mn2])[a-zA-Z0-9]{20,}$/.test(l)) ??
      lines[0];
    return addrLine.length > 44 ? short(addrLine, 14) : addrLine;
  };

  const data = useMemo(() => {
    const sortedInputs = [...selectedUtxos].sort(
      (a, b) => b.valueSats - a.valueSats,
    );

    const leftItems: FlowItem[] = sortedInputs.slice(0, 7).map((u) => {
      const t = scriptTypeFromHex(u.scriptPubKeyHex);
      const inputVb = t ? INPUT_VBYTES[t] : 68;
      const netAfterSpend = u.valueSats - Math.ceil(inputVb * rate);
      const unconfirmed = u.confirmations === 0;
      const uneconomical =
        !unconfirmed && netAfterSpend < 546 && u.valueSats > 0;
      const flag: FlowItem["flag"] = unconfirmed
        ? "unconfirmed"
        : uneconomical
          ? "uneconomical"
          : undefined;
      const flagNote = unconfirmed
        ? "Unconfirmed parent: if it's replaced ( RBF ), this tx is invalid"
        : uneconomical
          ? `Costs ~${Math.ceil(inputVb * rate)} sats to spend; net ~${netAfterSpend} ( below 546 dust )`
          : "";
      return {
        id: `in:${u.txid}:${u.vout}`,
        title: `${short(u.txid, 6)}:${u.vout}`,
        sub: `${btc(u.valueSats)} BTC`,
        value: u.valueSats,
        kind: "input",
        flag,
        badge: unconfirmed ? "0-conf" : undefined,
        detail: `${u.txid}:${u.vout}${u.address ? `\n${u.address}` : ""}`,
        note: flagNote || undefined,
      };
    });

    if (sortedInputs.length > 7) {
      const hidden = sortedInputs.slice(7);
      const v = hidden.reduce((a, b) => a + b.valueSats, 0);
      const topHidden = hidden
        .slice(0, 3)
        .map((u) => `${u.txid.slice(0, 8)}:${u.vout} (${btc(u.valueSats)} BTC)`)
        .join("\n");
      leftItems.push({
        id: "in:more",
        title: `+${hidden.length} more inputs`,
        sub: `${btc(v)} BTC`,
        value: v,
        kind: "input",
        detail: `${hidden.length} additional inputs (aggregated)\n${topHidden}`,
      });
    }

    const right: FlowItem[] = [];
    const recipients = outputs.filter((o) => o.kind === "recipient");
    recipients.slice(0, 6).forEach((o, i) =>
      right.push({
        id: `out:r${i}`,
        title: short(o.address ?? "", 10),
        sub: `${btc(o.valueSats)} BTC · ${pct(o.valueSats)}`,
        value: o.valueSats,
        kind: "recipient",
        detail: o.address ?? undefined,
      }),
    );
    if (recipients.length > 6) {
      const rest = recipients.slice(6);
      const v = rest.reduce((a, b) => a + b.valueSats, 0);
      right.push({
        id: "out:rmore",
        title: `+${rest.length} recipients`,
        sub: `${btc(v)} BTC · ${pct(v)}`,
        value: v,
        kind: "recipient",
        detail: `${rest.length} additional recipients (aggregated)`,
      });
    }
    outputs
      .filter((o) => o.kind === "change")
      .forEach((o, i) =>
        right.push({
          id: `out:change${i}`,
          title: `Change ${short(o.address ?? "", 5)}${changeCustom ? " ✎" : ""}`,
          sub: `${btc(o.valueSats)} BTC · ${pct(o.valueSats)}`,
          value: o.valueSats,
          kind: "change",
          detail: `${o.address ?? ""}${changeCustom ? "\n(custom change address)" : "\n(default: largest input group)"}`,
        }),
      );
    if (pendingChangeSats > 0) {
      right.push({
        id: "out:pending",
        title: "Change · needs address",
        sub: `${btc(pendingChangeSats)} BTC · ${pct(pendingChangeSats)}`,
        value: pendingChangeSats,
        kind: "pending",
        detail: "Set a change address or the change will not be created.",
      });
    }
    if (outputs.some((o) => o.kind === "op_return")) {
      right.push({
        id: "out:opret",
        title: "OP_RETURN",
        sub: "0 sats · data",
        value: 0,
        kind: "op_return",
      });
    }
    const eff = vsize > 0 ? feeSats / vsize : 0;
    right.push({
      id: "out:fee",
      title: `Fee · ${eff.toFixed(2)} sat/vB`,
      sub: `${feeSats.toLocaleString()} sats`,
      value: feeSats,
      kind: "fee",
      detail: `${feeSats.toLocaleString()} sats paid to miners (target ${rate} sat/vB, ~${Math.ceil(vsize)} vB)`,
    });
    const unalloc = inputSumSats - outputSumSats - feeSats - pendingChangeSats;
    if (unalloc !== 0) {
      right.push({
        id: "out:unalloc",
        title: unalloc > 0 ? "Unallocated" : "Missing",
        sub: `${Math.abs(unalloc).toLocaleString()} sats`,
        value: Math.abs(unalloc),
        kind: "unallocated",
        detail:
          unalloc > 0
            ? "Inputs exceed outputs + fee: this would be burned as extra fee."
            : "Outputs + fee exceed inputs: transaction is invalid.",
      });
    }

    const n = Math.max(leftItems.length, right.length);
    const target = Math.min(400, Math.max(260, n * 40));

    const lhs = sizeColumn(leftItems, mode, target);
    const rhs = sizeColumn(right, mode, target);

    const probeL = placeColumn(leftItems, lhs, 0).height;
    const probeR = placeColumn(right, rhs, 0).height;
    const colH = Math.max(probeL, probeR, target);
    const H = TOP + colH + BOTTOM;

    const L = placeColumn(leftItems, lhs, TOP + (colH - probeL) / 2);
    const R = placeColumn(right, rhs, TOP + (colH - probeR) / 2);

    const midY = TOP + colH / 2;
    const centerTop = midY - target / 2;

    const ribbons: { id: string; kind: Kind; d: string }[] = [];
    const xl1 = X_L + NODE_W;
    const xm1 = (xl1 + X_C) / 2;
    let cy = centerTop;
    L.placed.forEach((nd) => {
      const ch = nd.h;
      ribbons.push({
        id: nd.id,
        kind: "input",
        d: `M ${xl1} ${nd.y} C ${xm1} ${nd.y}, ${xm1} ${cy}, ${X_C} ${cy} L ${X_C} ${cy + ch} C ${xm1} ${cy + ch}, ${xm1} ${nd.y + nd.h}, ${xl1} ${nd.y + nd.h} Z`,
      });
      cy += ch;
    });
    const xc1 = X_C + CENTER_W;
    const xm2 = (xc1 + X_R) / 2;
    cy = centerTop;
    R.placed.forEach((nd) => {
      const ch = nd.h;
      ribbons.push({
        id: nd.id,
        kind: nd.kind,
        d: `M ${xc1} ${cy} C ${xm2} ${cy}, ${xm2} ${nd.y}, ${X_R} ${nd.y} L ${X_R} ${nd.y + nd.h} C ${xm2} ${nd.y + nd.h}, ${xm2} ${cy + ch}, ${xc1} ${cy + ch} Z`,
      });
      cy += ch;
    });

    const byId = new Map<string, FlowItem>();
    [...leftItems, ...right].forEach((i) => byId.set(i.id, i));

    return {
      H,
      left: L.placed,
      right: R.placed,
      ribbons,
      centerTop,
      centerH: target,
      byId,
    };
  }, [
    selectedUtxos,
    outputs,
    inputSumSats,
    outputSumSats,
    feeSats,
    pendingChangeSats,
    vsize,
    rate,
    changeCustom,
    mode,
  ]);

  useEffect(() => {
    if (pinned && !data.byId.has(pinned)) setPinned(null);
  }, [data, pinned]);

  const recipientsSum = outputs
    .filter((o) => o.kind === "recipient")
    .reduce((a, b) => a + b.valueSats, 0);
  const feePctOfSent =
    recipientsSum > 0 ? (feeSats / recipientsSum) * 100 : null;
  const changeSum =
    outputs
      .filter((o) => o.kind === "change")
      .reduce((a, b) => a + b.valueSats, 0) + pendingChangeSats;
  const changePct = inputSumSats > 0 ? (changeSum / inputSumSats) * 100 : 0;
  const nonOpretOut = outputs.filter((o) => o.kind !== "op_return").length;
  const consolidation =
    selectedUtxos.length >= 4 && selectedUtxos.length > nonOpretOut * 2;
  const dustOut = outputs.some(
    (o) => o.kind !== "op_return" && o.valueSats > 0 && o.valueSats < 546,
  );
  const unconfCount = selectedUtxos.filter((u) => u.confirmations === 0).length;

  const activeItem = active ? data.byId.get(active) : null;
  const ribbonOpacity = (id: string) =>
    active === null ? 0.6 : active === id ? 1 : 0.1;
  const nodeOpacity = (id: string) =>
    active === null ? 1 : active === id ? 1 : 0.35;

  const hoverProps = (id: string) => ({
    onMouseEnter: () => schedule(id),
    onMouseLeave: () => schedule(null),
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation();
      clearTimeout(timer.current);
      setPinned((p) => (p === id ? null : id));
    },
    style: { cursor: "pointer" } as React.CSSProperties,
  });

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-[9px] text-slate-400">
        <div className="flex flex-wrap gap-x-2.5 gap-y-1">
          {(["input", "recipient", "change", "fee"] as Kind[]).map((k) => (
            <span key={k} className="flex items-center gap-1">
              <span
                className="inline-block w-2 h-2 rounded-sm"
                style={{ background: COLORS[k].main }}
              />
              {COLORS[k].name}
            </span>
          ))}
        </div>
        <div className="flex border border-slate-700 rounded overflow-hidden shrink-0">
          {(["compressed", "linear"] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`px-1.5 py-0.5 capitalize ${mode === m ? "bg-slate-700 text-slate-100" : "hover:bg-slate-800"}`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      <svg
        onClick={() => setPinned(null)}
        viewBox={`${X0} 0 ${W - X0} ${data.H}`}
        className="w-full h-auto bg-slate-950 border border-slate-800 rounded-lg"
      >
        <defs>
          <linearGradient id={`${uid}-input`} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor={COLORS.input.main} stopOpacity="0.85" />
            <stop offset="1" stopColor="#64748b" stopOpacity="0.3" />
          </linearGradient>
          {(
            [
              "recipient",
              "change",
              "pending",
              "fee",
              "op_return",
              "unallocated",
            ] as Kind[]
          ).map((k) => (
            <linearGradient
              key={k}
              id={`${uid}-${k}`}
              x1="0"
              x2="1"
              y1="0"
              y2="0"
            >
              <stop offset="0" stopColor="#64748b" stopOpacity="0.3" />
              <stop offset="1" stopColor={COLORS[k].main} stopOpacity="0.85" />
            </linearGradient>
          ))}
        </defs>

        <g
          fontFamily="monospace"
          fontSize={11}
          fill="#94a3b8"
          letterSpacing={1}
        >
          <text x={X_L + NODE_W} y={18} textAnchor="end">
            INPUTS · {selectedUtxos.length}
          </text>
          <text
            x={X_C + CENTER_W / 2}
            y={18}
            textAnchor="middle"
            fill="#cbd5e1"
          >
            TRANSACTION
          </text>
          <text x={X_R} y={18}>
            OUTPUTS · {outputs.length + (pendingChangeSats > 0 ? 1 : 0)}
          </text>
        </g>

        {mode === "compressed" && (
          <text
            x={W - 6}
            y={18}
            textAnchor="end"
            fontSize={10}
            fill="#94a3b8"
            fontFamily="monospace"
          >
            scale: √
          </text>
        )}

        {data.ribbons.map((r) => {
          const hp = hoverProps(r.id);
          return (
            <path
              key={`rb-${r.id}`}
              d={r.d}
              fill={`url(#${uid}-${r.kind})`}
              opacity={ribbonOpacity(r.id)}
              {...hp}
              style={{ ...hp.style, transition: "opacity 380ms ease" }}
            />
          );
        })}

        <rect
          x={X_C}
          y={data.centerTop}
          width={CENTER_W}
          height={data.centerH}
          rx={3}
          fill="#121620"
          stroke="#475569"
        />
        <text
          x={X_C + CENTER_W / 2}
          y={30}
          textAnchor="middle"
          fontSize={11}
          fill="#94a3b8"
          fontFamily="monospace"
        >
          ~{Math.ceil(vsize)} vB · {rate} sat/vB
        </text>

        {data.left.map((n) => (
          <g
            key={n.id}
            opacity={nodeOpacity(n.id)}
            {...hoverProps(n.id)}
            style={{ cursor: "pointer", transition: "opacity 380ms ease" }}
          >
            {n.flag && (
              <circle
                cx={X_L - 6}
                cy={n.cy}
                r={3.2}
                fill={n.flag === "unconfirmed" ? "#f59e0b" : "#f97316"}
                stroke="#020617"
                strokeWidth={1}
              />
            )}
            <rect
              x={X_L}
              y={n.y}
              width={NODE_W}
              height={n.h}
              rx={2}
              fill={COLORS.input.main}
            />
            <text
              x={X_L - 12}
              y={n.cy - 3}
              textAnchor="end"
              fontSize={13}
              fill="#e2e8f0"
              fontFamily="monospace"
            >
              {n.title}
            </text>
            <text
              x={X_L - 12}
              y={n.cy + 12}
              textAnchor="end"
              fontSize={12}
              fill={COLORS.input.text}
              fontFamily="monospace"
              opacity={0.85}
            >
              {n.sub}
            </text>
            {n.badge && (
              <text
                x={X_L - 12}
                y={n.cy + 24}
                textAnchor="end"
                fontSize={10}
                fill="#fbbf24"
                fontFamily="monospace"
              >
                {n.badge}
              </text>
            )}
          </g>
        ))}

        {data.right.map((n) => {
          const c = COLORS[n.kind];
          return (
            <g
              key={n.id}
              opacity={nodeOpacity(n.id)}
              {...hoverProps(n.id)}
              style={{ cursor: "pointer", transition: "opacity 380ms ease" }}
            >
              <rect
                x={X_R}
                y={n.y}
                width={NODE_W}
                height={n.h}
                rx={2}
                fill={c.main}
                stroke={n.kind === "pending" ? "#fff" : "none"}
                strokeDasharray={n.kind === "pending" ? "2 2" : undefined}
                strokeOpacity={0.7}
              />
              <text
                x={X_R + NODE_W + 8}
                y={n.cy - 2}
                fontSize={11}
                fill={n.kind === "recipient" ? "#e2e8f0" : c.text}
                fontFamily="monospace"
                fontWeight={n.kind === "fee" || n.kind === "change" ? 600 : 400}
              >
                {n.title}
              </text>
              <text
                x={X_R + NODE_W + 8}
                y={n.cy + 11}
                fontSize={10}
                fill={c.text}
                fontFamily="monospace"
                opacity={0.8}
              >
                {n.sub}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="sticky bottom-0 z-10 bg-[#121620] pt-1.5 pb-1 space-y-1.5 border-t border-slate-800">
        <div
          className={`shrink-0 rounded border text-[10px] font-mono flex flex-col h-[112px] overflow-hidden ${
            pinned
              ? "bg-slate-900 border-orange-500/50"
              : "bg-slate-900/60 border-slate-800"
          }`}
        >
          <div className="flex-1 min-h-0 px-2 pt-1.5 overflow-hidden">
            {activeItem ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="font-semibold truncate"
                    style={{ color: COLORS[activeItem.kind].text }}
                  >
                    {pinned && "pinned · "}
                    {COLORS[activeItem.kind].name}
                  </span>
                  <span className="text-slate-200 whitespace-nowrap">
                    {activeItem.value.toLocaleString()} sats ·{" "}
                    {btc(activeItem.value)} BTC · {pct(activeItem.value)}
                  </span>
                </div>
                {activeItem.detail && (
                  <div
                    className="text-slate-400 break-all whitespace-pre-line"
                    style={{
                      display: "-webkit-box",
                      WebkitLineClamp: pinned ? 4 : 2,
                      WebkitBoxOrient: "vertical",
                      overflow: "hidden",
                    }}
                  >
                    {pinned ? activeItem.detail : compactDetail(activeItem)}
                  </div>
                )}

                {activeItem.note && (
                  <div
                    className={`mt-0.5 ${activeItem.flag === "unconfirmed" ? "text-amber-300" : "text-orange-300"}`}
                    style={{
                      display: "-webkit-box",
                      WebkitLineClamp: pinned ? 3 : 1,
                      WebkitBoxOrient: "vertical",
                      overflow: "hidden",
                    }}
                  >
                    {activeItem.note}
                  </div>
                )}
              </>
            ) : (
              <div
                className="text-slate-500 font-sans"
                style={{
                  display: "-webkit-box",
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: "vertical",
                  overflow: "hidden",
                }}
              >
                Hover to trace a flow, click to pin it (Esc to unpin).
                {mode === "compressed" &&
                  " Heights are compressed so small flows stay visible; labels show true amounts."}
              </div>
            )}
          </div>

          <div className="shrink-0 h-[26px] px-2 border-t border-slate-800/70 flex items-center justify-between">
            <span className="text-[9px] text-slate-500 truncate">
              {pinned
                ? "Pinned - Copy gives the full detail"
                : activeItem
                  ? "Hovering"
                  : ""}
            </span>
            <div className="flex gap-1.5">
              {pinned && activeItem && (
                <>
                  {activeItem.detail && (
                    <button
                      onClick={() => {
                        navigator.clipboard?.writeText(activeItem.detail!);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1200);
                      }}
                      className="border border-slate-700 rounded px-1.5 py-0.5 hover:bg-slate-800 text-slate-200 text-[10px]"
                    >
                      {copied ? "Copied" : "Copy"}
                    </button>
                  )}
                  <button
                    onClick={() => setPinned(null)}
                    className="border border-slate-700 rounded px-1.5 py-0.5 hover:bg-slate-800 text-slate-300 text-[10px]"
                  >
                    Unpin
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 text-[9px] text-slate-400">
          {feePctOfSent !== null && (
            <span className={chip} title="Fee as % of amount sent">
              Fee{" "}
              {feePctOfSent < 0.01 ? "<0.01%" : `${feePctOfSent.toFixed(2)}%`}
            </span>
          )}
          <span className={chip} title="Change as % of total inputs">
            Change {changePct.toFixed(1)}%
          </span>
          {consolidation && (
            <span className={chipWarn}>
              {selectedUtxos.length} in → {nonOpretOut} out
            </span>
          )}
          {selectedUtxos.length > 0 && feeSats > 0 && (
            <span className={chip} title="Average fee per input">
              ~{Math.round(feeSats / selectedUtxos.length).toLocaleString()}{" "}
              sat/input
            </span>
          )}
          {unconfCount > 0 && (
            <span
              className={chipWarn}
              title="Unconfirmed parents: if a parent is replaced, this tx becomes invalid"
            >
              {unconfCount} unconfirmed input{unconfCount > 1 ? "s" : ""}
            </span>
          )}
          {dustOut && <span className={chipDanger}>Dust output &lt;546</span>}
        </div>
      </div>
    </div>
  );
}
