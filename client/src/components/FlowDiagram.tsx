import { useMemo, useState } from "react";
import type { PlannedOutput } from "../lib/plan";
import type { Utxo } from "../lib/types";

const short = (s: string, n = 8) =>
  s.length > n * 2 ? `${s.slice(0, n)}…${s.slice(-4)}` : s;

interface FlowItem {
  id: string;
  label: string;
  value: number;
  kind:
    | "input"
    | "recipient"
    | "change"
    | "pending"
    | "fee"
    | "op_return"
    | "unallocated";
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
}

function clampLayout(
  values: number[],
  total: number,
  usable: number,
  minH = 4,
): number[] {
  const safeTotal = Math.max(1, total);
  const raw = values.map((v) => Math.max(minH, (v / safeTotal) * usable));
  const sum = raw.reduce((a, b) => a + b, 0);
  if (sum <= usable) return raw;
  const over = sum - usable;
  const free = raw.reduce((a, h) => a + Math.max(0, h - minH), 0);
  if (free <= 0) return values.map(() => minH);
  return raw.map((h) =>
    h > minH ? Math.max(minH, h - over * ((h - minH) / free)) : h,
  );
}

export function FlowDiagram({
  selectedUtxos,
  outputs,
  inputSumSats,
  outputSumSats,
  feeSats,
  pendingChangeSats = 0,
  vsize,
  rate,
}: Props) {
  const [hover, setHover] = useState<{ label: string; value: number } | null>(
    null,
  );

  const data = useMemo(() => {
    const leftItems: FlowItem[] = [];
    selectedUtxos.slice(0, 8).forEach((u) =>
      leftItems.push({
        id: `${u.txid}:${u.vout}`,
        label: `${short(u.txid, 6)}:${u.vout}`,
        value: u.valueSats,
        kind: "input",
      }),
    );
    if (selectedUtxos.length > 8) {
      const hidden = selectedUtxos.slice(8);
      leftItems.push({
        id: "more",
        label: `+${hidden.length} more`,
        value: hidden.reduce((a, b) => a + b.valueSats, 0),
        kind: "input",
      });
    }

    const rightItems: FlowItem[] = [];
    const recipients = outputs.filter((o) => o.kind === "recipient");
    recipients.slice(0, 6).forEach((o, i) =>
      rightItems.push({
        id: `r${i}`,
        label: short(o.address ?? "", 10),
        value: o.valueSats,
        kind: "recipient",
      }),
    );
    if (recipients.length > 6) {
      const rest = recipients.slice(6);
      rightItems.push({
        id: "rmore",
        label: `+${rest.length} recipients`,
        value: rest.reduce((a, b) => a + b.valueSats, 0),
        kind: "recipient",
      });
    }
    outputs
      .filter((o) => o.kind === "change")
      .forEach((o) =>
        rightItems.push({
          id: "change",
          label: "Change",
          value: o.valueSats,
          kind: "change",
        }),
      );
    if (pendingChangeSats > 0) {
      rightItems.push({
        id: "pending",
        label: "Change (needs addr)",
        value: pendingChangeSats,
        kind: "pending",
      });
    }
    if (outputs.some((o) => o.kind === "op_return")) {
      rightItems.push({
        id: "opret",
        label: "OP_RETURN",
        value: 0,
        kind: "op_return",
      });
    }
    rightItems.push({ id: "fee", label: "Fee", value: feeSats, kind: "fee" });

    const unalloc = inputSumSats - outputSumSats - feeSats - pendingChangeSats;
    if (unalloc !== 0) {
      rightItems.push({
        id: "unalloc",
        label: unalloc > 0 ? "Unallocated" : "Missing",
        value: Math.abs(unalloc),
        kind: "unallocated",
      });
    }

    const W = 760;
    const rows = Math.max(leftItems.length, rightItems.length, 2);
    const H = Math.max(230, rows * 24 + 28);
    const usable = H - 28;
    const totalLeft = Math.max(1, inputSumSats);
    const totalRight = Math.max(
      1,
      outputSumSats +
        feeSats +
        pendingChangeSats +
        Math.abs(Math.min(0, unalloc)),
    );

    const leftHs = clampLayout(
      leftItems.map((i) => i.value),
      totalLeft,
      usable,
      5,
    );
    const rightHs = clampLayout(
      rightItems.map((i) => i.value),
      totalRight,
      usable,
      5,
    );

    const place = (hs: number[]) => {
      const sum = hs.reduce((a, b) => a + b, 0);
      const gap =
        hs.length > 1 ? Math.max(4, (usable - sum) / (hs.length - 1)) : 0;
      let y = 14;
      return hs.map((h) => {
        const pos = { y, h };
        y += h + gap;
        return pos;
      });
    };

    const leftPos = place(leftHs);
    const rightPos = place(rightHs);
    const left = leftItems.map((it, i) => ({ ...it, ...leftPos[i] }));
    const right = rightItems.map((it, i) => ({ ...it, ...rightPos[i] }));

    const centerX = 310;
    const centerW = 120;
    const centerH = Math.max(30, Math.min(usable, usable * 0.55));
    const centerY = (H - centerH) / 2;

    const ribbons: Array<{
      d: string;
      label: string;
      value: number;
      kind: FlowItem["kind"];
    }> = [];
    let cyL = centerY;
    for (const n of left) {
      const lh = Math.max(2, n.h);
      const ch = Math.max(1.5, (n.value / totalLeft) * centerH);
      const x1 = 190;
      const x2 = centerX;
      const y1 = n.y;
      const y2 = cyL;
      const d = `M ${x1} ${y1} C 250 ${y1}, 250 ${y2}, ${x2} ${y2} L ${x2} ${y2 + ch} C 250 ${y2 + ch}, 250 ${y1 + lh}, ${x1} ${y1 + lh} Z`;
      ribbons.push({
        d,
        label: `Input ${n.label} -> Tx`,
        value: n.value,
        kind: "input",
      });
      cyL += ch;
    }
    let cyR = centerY;
    for (const n of right) {
      const rh = Math.max(2, n.h);
      const ch = Math.max(1.5, (n.value / totalRight) * centerH);
      const x1 = centerX + centerW;
      const x2 = 530;
      const y1 = cyR;
      const y2 = n.y;
      const d = `M ${x1} ${y1} C 470 ${y1}, 470 ${y2}, ${x2} ${y2} L ${x2} ${y2 + rh} C 470 ${y2 + rh}, 470 ${y1 + ch}, ${x1} ${y1 + ch} Z`;
      ribbons.push({
        d,
        label: `Tx -> ${n.label}`,
        value: n.value,
        kind: n.kind,
      });
      cyR += ch;
    }

    return { W, H, left, right, ribbons, centerX, centerW, centerH, centerY };
  }, [
    selectedUtxos,
    outputs,
    inputSumSats,
    outputSumSats,
    feeSats,
    pendingChangeSats,
  ]);

  const fillFor = (kind: FlowItem["kind"]) => {
    if (kind === "fee" || kind === "pending") return "#f59e0b";
    if (kind === "unallocated") return "#ef4444";
    if (kind === "change") return "#64748b";
    return "#475569";
  };

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${data.W} ${data.H}`}
        className="w-full h-auto bg-slate-950 border border-slate-800 rounded-lg"
      >
        {data.ribbons.map((r, i) => (
          <path
            key={i}
            d={r.d}
            fill={fillFor(r.kind)}
            fillOpacity={r.kind === "fee" || r.kind === "pending" ? 0.35 : 0.25}
            onMouseEnter={() => setHover({ label: r.label, value: r.value })}
            onMouseLeave={() => setHover(null)}
          />
        ))}

        {data.left.map((n) => (
          <g key={n.id}>
            <rect
              x={110}
              y={n.y}
              width={80}
              height={Math.max(2, n.h)}
              rx={2}
              fill="#1e293b"
              stroke="#334155"
            />
            <text
              x={104}
              y={n.y + n.h / 2 + 3}
              textAnchor="end"
              fontSize={8}
              fill="#cbd5e1"
              fontFamily="monospace"
            >
              {n.label}
            </text>
          </g>
        ))}

        <g>
          <rect
            x={data.centerX}
            y={data.centerY}
            width={data.centerW}
            height={data.centerH}
            rx={6}
            fill="#121620"
            stroke="#334155"
          />
          <text
            x={data.centerX + data.centerW / 2}
            y={data.centerY + data.centerH / 2 - 2}
            textAnchor="middle"
            fontSize={9}
            fill="#e2e8f0"
            fontFamily="monospace"
          >
            Transaction
          </text>
          <text
            x={data.centerX + data.centerW / 2}
            y={data.centerY + data.centerH / 2 + 10}
            textAnchor="middle"
            fontSize={8}
            fill="#64748b"
            fontFamily="monospace"
          >
            ~{Math.ceil(vsize)} vB · {rate} sat/vB
          </text>
        </g>

        {data.right.map((n) => {
          const h = Math.max(2, n.h);
          const isFee = n.kind === "fee";
          const isPending = n.kind === "pending";
          const isUnalloc = n.kind === "unallocated";
          const isChange = n.kind === "change";
          return (
            <g key={n.id}>
              <rect
                x={530}
                y={n.y}
                width={80}
                height={h}
                rx={2}
                fill={
                  isUnalloc
                    ? "#450a0a"
                    : isFee || isPending
                      ? "#451a03"
                      : isChange
                        ? "#1e293b"
                        : "#1e293b"
                }
                stroke={
                  isUnalloc
                    ? "#ef4444"
                    : isFee || isPending
                      ? "#f59e0b"
                      : isChange
                        ? "#64748b"
                        : "#334155"
                }
              />
              <text
                x={616}
                y={n.y + h / 2 + 3}
                fontSize={8}
                fill={
                  isUnalloc
                    ? "#fca5a5"
                    : isFee || isPending
                      ? "#fcd34d"
                      : "#cbd5e1"
                }
                fontFamily="monospace"
              >
                {n.label}
              </text>
            </g>
          );
        })}
      </svg>

      {hover && (
        <div className="absolute top-2 right-2 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[10px] text-slate-200 pointer-events-none">
          {hover.label}: {hover.value.toLocaleString()} sats
        </div>
      )}
    </div>
  );
}
