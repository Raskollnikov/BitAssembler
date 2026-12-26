import { useEffect, useMemo, useRef, useState } from "react";
import { XCircle, Copy } from "lucide-react";
import QRCode from "qrcode";
import { BrowserQRCodeReader } from "@zxing/browser";
import type { IScannerControls } from "@zxing/browser";
import { useApp } from "../store";
import {
  psbtToUrFrames,
  PsbtUrCollector,
} from "../lib/psbtQr";
import { inspectPsbt } from "../lib/psbtInspect";

const copy = (text: string) => navigator.clipboard?.writeText(text);

interface Props {
  psbtBase64: string | null;
  rawHex: string | null;
}

const FRAG_OPTIONS: Array<{ label: string; size: number; hint: string }> = [
  { label: "Easy", size: 100, hint: "smallest QRs, most frames" },
  { label: "Normal", size: 200, hint: "balanced (recommended)" },
  { label: "Compact", size: 300, hint: "fewer frames, denser QRs" },
];

export function PsbtQrModal({ psbtBase64, rawHex }: Props) {
  const qrModal = useApp((s) => s.qrModal);
  const closeQrModal = useApp((s) => s.closeQrModal);

  if (!qrModal) return null;

  const title =
    qrModal.mode === "export"
      ? "Export PSBT as QR"
      : qrModal.mode === "import"
        ? "Scan signed QR"
        : "Export signed tx as QR";

  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
      <div className="bg-[#121620] border border-slate-700 rounded-xl w-full max-w-lg p-4 text-xs max-h-[92vh] overflow-auto">
        <div className="flex items-center justify-between mb-3">
          <div className="font-bold text-sm">{title}</div>
          <button
            onClick={() => closeQrModal()}
            className="text-slate-400 hover:text-white"
            aria-label="Close"
          >
            <XCircle size={16} />
          </button>
        </div>

        {qrModal.mode === "export" && (
          <ExportView psbtBase64={psbtBase64} onClose={closeQrModal} />
        )}
        {qrModal.mode === "import" && <ImportView onClose={closeQrModal} />}
        {qrModal.mode === "export-raw" && (
          <RawExportView rawHex={rawHex} onClose={closeQrModal} />
        )}
      </div>
    </div>
  );
}

function ExportView({
  psbtBase64,
  onClose,
}: {
  psbtBase64: string | null;
  onClose: () => void;
}) {
  const [fragIdx, setFragIdx] = useState(1);
  const [playing, setPlaying] = useState(true);
  const [frameIdx, setFrameIdx] = useState(0);
  const [qrUrls, setQrUrls] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const summary = useMemo(() => {
    if (!psbtBase64) return null;
    try {
      return inspectPsbt(psbtBase64);
    } catch {
      return null;
    }
  }, [psbtBase64]);

  const urFrames = useMemo(() => {
    if (!psbtBase64) return null;
    try {
      return psbtToUrFrames(psbtBase64, FRAG_OPTIONS[fragIdx].size);
    } catch (e) {
      return {
        error: e instanceof Error ? e.message : String(e),
      } as const;
    }
  }, [psbtBase64, fragIdx]);

  useEffect(() => {
    if (!urFrames || "error" in urFrames) return;
    setQrUrls([]);
    setFrameIdx(0);
    setError(null);

    const opts = { width: 320, margin: 1, errorCorrectionLevel: "L" as const };
    Promise.all(urFrames.frames.map((f) => QRCode.toDataURL(f, opts)))
      .then(setQrUrls)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [urFrames]);

  useEffect(() => {
    if (!playing || qrUrls.length <= 1) return;
    const t = setInterval(
      () => setFrameIdx((i) => (i + 1) % qrUrls.length),
      250,
    );
    return () => clearInterval(t);
  }, [playing, qrUrls.length]);

  if (!psbtBase64) {
    return (
      <div className="text-[10px] text-amber-300">
        No PSBT available - add inputs and recipients to build one first.
      </div>
    );
  }

  if (!urFrames) return null;

  if ("error" in urFrames) {
    return (
      <div className="text-[10px] text-amber-300">
        Cannot encode PSBT as UR: {urFrames.error}
      </div>
    );
  }

  const totalFrames = urFrames.frames.length;
  const isSingleFrame = totalFrames === 1;

  return (
    <div className="space-y-3">
      {summary && (
        <div className="bg-slate-950 border border-slate-800 rounded p-2 text-[10px] text-slate-400 space-y-0.5">
          <div>
            {summary.inputCount} input{summary.inputCount === 1 ? "" : "s"} ·{" "}
            {summary.outputCount} output{summary.outputCount === 1 ? "" : "s"}
            {summary.feeSats !== null &&
              ` · fee ${summary.feeSats.toLocaleString()} sats`}
            {" · "}
            {summary.isFinalized
              ? "finalized"
              : summary.isSigned
                ? "signed, not finalized"
                : "unsigned"}
          </div>
          <div className="text-slate-500">
            UR payload: {urFrames.totalBytes} bytes · {totalFrames} frame
            {totalFrames === 1 ? "" : "s"} · {urFrames.fragmentSize} bytes/frame
          </div>
        </div>
      )}

      <div className="bg-white rounded-lg p-3 flex items-center justify-center min-h-[340px]">
        {error ? (
          <div className="text-[11px] text-red-700">{error}</div>
        ) : qrUrls.length === 0 ? (
          <div className="text-[11px] text-slate-500">Generating QR…</div>
        ) : (
          <img
            src={qrUrls[frameIdx]}
            alt={`PSBT QR frame ${frameIdx + 1} of ${qrUrls.length}`}
            className="w-[320px] h-[320px] [image-rendering:pixelated]"
          />
        )}
      </div>

      <div className="flex items-center justify-between text-[10px] text-slate-400">
        <div>
          Frame {frameIdx + 1} / {qrUrls.length || totalFrames}
          {isSingleFrame && " (static)"}
        </div>
        {!isSingleFrame && (
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPlaying((p) => !p)}
              className="px-2 py-0.5 rounded border border-slate-700 hover:bg-slate-800 text-slate-200"
            >
              {playing ? "Pause" : "Play"}
            </button>
            <span className="text-slate-500">~4 fps</span>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 text-[10px]">
        <span className="text-slate-500">Density:</span>
        <div className="flex rounded border border-slate-700 overflow-hidden">
          {FRAG_OPTIONS.map((o, i) => (
            <button
              key={o.label}
              onClick={() => setFragIdx(i)}
              title={o.hint}
              className={`px-2 py-0.5 ${
                fragIdx === i
                  ? "bg-slate-700 text-white"
                  : "bg-slate-950 text-slate-400 hover:text-slate-200"
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
        <span className="text-slate-500">({FRAG_OPTIONS[fragIdx].hint})</span>
      </div>

      <div className="bg-slate-950 border border-slate-800 rounded p-2 text-[10px] text-slate-500 space-y-1">
        <div>
          Scan with a BC-UR-aware signer (Sparrow, Keystone, Passport, or
          BitBox). Sign there, then scan the signed PSBT back here.
        </div>
        <div>
          Animated QR recycles the frames automatically - keep the signer's
          camera pointed at the code until it confirms.
        </div>
      </div>

      <div className="flex justify-end gap-2">
        <button
          onClick={() => copy(psbtBase64)}
          className="px-2.5 py-1.5 rounded-md border border-slate-700 hover:bg-slate-800 text-slate-200 text-xs flex items-center gap-1"
        >
          <Copy size={12} /> Copy base64
        </button>
        <button
          onClick={onClose}
          className="px-2.5 py-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs"
        >
          Close
        </button>
      </div>
    </div>
  );
}

function ImportView({ onClose }: { onClose: () => void }) {
  const importSigned = useApp((s) => s.importSigned);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const [attempt, setAttempt] = useState(0);

  const load = async (value: string) => {
    const res = await importSigned(value);
    if (res.ok) onClose();
    else setError(res.error ?? "Import failed");
  };

  useEffect(() => {
    let cancelled = false;
    let handled = false;
    let controls: IScannerControls | null = null;
    const collector = new PsbtUrCollector();
    new BrowserQRCodeReader()
      .decodeFromVideoDevice(undefined, videoRef.current!, (result) => {
        if (cancelled || handled || !result) return;
        let value = result.getText().trim();
        if (/^ur:/i.test(value)) {
          const ur = collector.addFrame(value);
          setProgress(ur.progress);
          if (ur.error) setError(ur.error);
          if (!ur.done) return;
          const payload = ur.psbtBase64 ?? ur.rawHex;
          if (!payload) return;
          value = payload;
        }
        handled = true;
        void load(value);
      })
      .then((c) => {
        if (cancelled) c.stop();
        else controls = c;
      })
      .catch((e) => setError("Camera unavailable: " + e.message));
    return () => {
      cancelled = true;
      controls?.stop();
    };
  }, [attempt]);

  return (
    <div className="space-y-3">
      <div className="text-[10px] text-slate-400">
        Scan the signed QR from your wallet (PSBT or final transaction). The
        format is detected automatically.
      </div>
      <video
        ref={videoRef}
        className="w-full h-[280px] object-cover bg-black rounded-lg"
        muted
        playsInline
      />
      {progress > 0 && (
        <div className="text-[10px] text-slate-400">
          {Math.round(progress * 100)}% collected
        </div>
      )}
      {error && <div className="text-[10px] text-amber-300">{error}</div>}
      <button
        onClick={() => {
          setError(null);
          setProgress(0);
          setAttempt((n) => n + 1);
        }}
        className="px-2.5 py-1.5 rounded-md border border-slate-700 hover:bg-slate-800 text-slate-200 text-xs"
      >
        Reset scan
      </button>
      <textarea
        value={manual}
        onChange={(e) => setManual(e.target.value)}
        rows={3}
        placeholder="Or paste a signed PSBT or transaction"
        spellCheck={false}
        className="w-full bg-slate-950 border border-slate-700 rounded-md p-2 text-[10px] font-mono"
      />
      <button
        onClick={() => load(manual)}
        disabled={!manual.trim()}
        className="w-full border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-100 text-xs rounded-md py-1.5"
      >
        Import pasted data
      </button>
    </div>
  );
}

function RawExportView({
  rawHex,
  onClose,
}: {
  rawHex: string | null;
  onClose: () => void;
}) {
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!rawHex) return;
    setError(null);
    setQrUrl(null);
    QRCode.toDataURL(rawHex, {
      width: 340,
      margin: 1,
      errorCorrectionLevel: "M",
    })
      .then(setQrUrl)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [rawHex]);

  if (!rawHex) {
    return (
      <div className="text-[10px] text-amber-300">
        No signed transaction hex available — sign first.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="text-[10px] text-slate-400">
        Scan on an online device to broadcast. Signed raw transaction hex.
      </div>
      <div className="bg-white rounded-lg p-3 flex items-center justify-center min-h-[340px]">
        {error ? (
          <div className="text-[11px] text-red-700">{error}</div>
        ) : qrUrl ? (
          <img
            src={qrUrl}
            alt="Signed tx QR"
            className="w-[320px] h-[320px] [image-rendering:pixelated]"
          />
        ) : (
          <div className="text-[11px] text-slate-500">Generating QR…</div>
        )}
      </div>
      <div className="text-[10px] text-slate-500 font-mono break-all max-h-[80px] overflow-auto">
        {rawHex.slice(0, 200)}
        {rawHex.length > 200 ? "…" : ""}
      </div>
      <div className="flex justify-end gap-2">
        <button
          onClick={() => navigator.clipboard?.writeText(rawHex)}
          className="px-2.5 py-1.5 rounded-md border border-slate-700 hover:bg-slate-800 text-slate-200 text-xs flex items-center gap-1"
        >
          <Copy size={12} /> Copy hex
        </button>
        <button
          onClick={onClose}
          className="px-2.5 py-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs"
        >
          Close
        </button>
      </div>
    </div>
  );
}
