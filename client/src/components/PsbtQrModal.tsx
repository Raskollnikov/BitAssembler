import { useEffect, useMemo, useRef, useState } from "react";
import { XCircle, Copy } from "lucide-react";
import QRCode from "qrcode";
import { BrowserQRCodeReader } from "@zxing/browser";
import type { IScannerControls } from "@zxing/browser";
import { useApp } from "../store";
import {
  psbtToUrFrames,
  psbtToRawHex,
  txFileToHex,
  PsbtUrCollector,
  frameCountFromUr,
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
        ? "Scan signed PSBT QR"
        : qrModal.mode === "export-raw"
          ? "Export signed tx as QR"
          : "Scan signed tx QR";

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
        {qrModal.mode === "import-raw" && (
          <RawImportView onClose={closeQrModal} />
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
  const importSignedPsbt = useApp((s) => s.importSignedPsbt);
  const loadExternalRawTx = useApp((s) => s.loadExternalRawTx);
  const buildStatus = useApp((s) => s.buildStatus);
  const buildError = useApp((s) => s.buildError);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const collectorRef = useRef<PsbtUrCollector>(new PsbtUrCollector());

  const [progress, setProgress] = useState(0);
  const [expectedFrames, setExpectedFrames] = useState<number | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [status, setStatus] = useState<"scanning" | "importing" | "done">(
    "scanning",
  );
  const [manual, setManual] = useState("");
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    collectorRef.current = new PsbtUrCollector();
    setProgress(0);
    setExpectedFrames(null);
    setScanError(null);
    setCameraError(null);
    setStatus("scanning");
    return () => {
      controlsRef.current?.stop();
      controlsRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (status !== "scanning") return;

    let cancelled = false;
    (async () => {
      try {
        const reader = new BrowserQRCodeReader();
        const videoEl = videoRef.current;
        if (!videoEl) return;
        const controls = await reader.decodeFromVideoDevice(
          undefined,
          videoEl,
          (result) => {
            if (cancelled || !result) return;
            handleScannedFrame(result.getText());
          },
        );
        if (cancelled) {
          controls.stop();
          return;
        }
        controlsRef.current = controls;
      } catch (e) {
        if (cancelled) return;
        setCameraError(e instanceof Error ? e.message : String(e));
      }
    })();

    return () => {
      cancelled = true;
      controlsRef.current?.stop();
      controlsRef.current = null;
    };
  }, [status, resetting]);

  const handleScannedFrame = (text: string) => {
    const trimmed = text.trim();

    if (/^cHNidP8/i.test(trimmed)) {
      setStatus("importing");
      controlsRef.current?.stop();
      (async () => {
        await importSignedPsbt(trimmed);
        setStatus("done");
      })();
      return;
    }

    const collector = collectorRef.current;
    const total = frameCountFromUr(trimmed);
    if (total !== null) setExpectedFrames(total);

    const res = collector.addFrame(trimmed);
    setProgress(res.progress);

    if (res.error && !res.done) {
      setScanError(res.error);
    } else if (res.done) {
      if (res.psbtBase64) {
        setStatus("importing");
        controlsRef.current?.stop();
        (async () => {
          await importSignedPsbt(res.psbtBase64!);
          setStatus("done");
        })();
      } else if (res.rawHex) {
        controlsRef.current?.stop();
        const loaded = loadExternalRawTx(res.rawHex);
        if (loaded.ok) onClose();
        else setScanError(loaded.error ?? "Invalid transaction");
      } else {
        setScanError(res.error || "UR decode failed");
      }
    }
  };

  const resetScan = () => {
    collectorRef.current.reset();
    setProgress(0);
    setExpectedFrames(null);
    setScanError(null);
    setStatus("scanning");
    setResetting((x) => !x);
  };

  const submitManual = async () => {
    const v = manual.trim();
    if (!v) return;
    setStatus("importing");
    await importSignedPsbt(v);
    setStatus("done");
  };

  if (status === "done") {
    const success = buildStatus === "ready" && !buildError;
    return (
      <div className="space-y-3">
        <div
          className={`p-3 rounded border text-[11px] ${
            success
              ? "bg-emerald-950/40 border-emerald-800/50 text-emerald-300"
              : "bg-amber-950/30 border-amber-800/40 text-amber-300"
          }`}
        >
          {success
            ? "Signed PSBT imported and verified. Raw Hex tab now shows the broadcastable tx."
            : `Import failed: ${buildError ?? "unknown error"}`}
        </div>
        <div className="flex justify-end gap-2">
          {!success && (
            <button
              onClick={resetScan}
              className="px-2.5 py-1.5 rounded-md border border-slate-700 hover:bg-slate-800 text-slate-200 text-xs"
            >
              Scan again
            </button>
          )}
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded-md bg-orange-500 text-black font-bold text-xs hover:bg-orange-400"
          >
            Close
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="text-[10px] text-slate-400">
        Point the camera at the animated QR of the signed PSBT. Frames may
        arrive in any order, keep the signer's screen visible until the progress
        bar completes.
      </div>

      <div className="relative bg-black rounded-lg overflow-hidden">
        <video
          ref={videoRef}
          className="w-full h-[280px] object-cover"
          muted
          playsInline
        />
        {status === "importing" && (
          <div className="absolute inset-0 bg-black/70 flex items-center justify-center text-slate-100 text-[11px]">
            Verifying and importing PSBT…
          </div>
        )}
      </div>

      {cameraError && (
        <div className="bg-amber-950/30 border border-amber-800/40 rounded p-2 text-[10px] text-amber-300">
          Camera unavailable: {cameraError}. Use manual paste below.
        </div>
      )}

      <div className="space-y-1">
        <div className="flex justify-between text-[10px] text-slate-400">
          <span>Fragments collected</span>
          <span className="font-mono">
            {Math.round(progress * 100)}%
            {expectedFrames &&
              ` · ${expectedFrames} frame${expectedFrames === 1 ? "" : "s"} expected`}
          </span>
        </div>
        <div className="h-1.5 bg-slate-900 rounded overflow-hidden">
          <div
            className="h-full bg-orange-500 transition-all"
            style={{ width: `${Math.max(2, progress * 100)}%` }}
          />
        </div>
        {scanError && (
          <div className="text-[10px] text-amber-300">{scanError}</div>
        )}
      </div>

      <div className="flex items-center gap-2">
        <button
          onClick={resetScan}
          disabled={status === "importing"}
          className="px-2.5 py-1.5 rounded-md border border-slate-700 hover:bg-slate-800 text-slate-200 text-xs disabled:opacity-40"
        >
          Reset scan
        </button>
      </div>

      <div className="border-t border-slate-800 pt-3">
        <div className="text-[10px] text-slate-500 mb-1">
          Or paste signed PSBT base64 directly
        </div>
        <textarea
          id="qr-manual-psbt"
          name="qr-manual-psbt"
          value={manual}
          onChange={(e) => setManual(e.target.value)}
          rows={3}
          placeholder="cHNidP8..."
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          className="w-full bg-slate-950 border border-slate-700 rounded-md p-2 text-[10px] font-mono"
        />
        <button
          onClick={submitManual}
          disabled={!manual.trim() || status === "importing"}
          className="mt-1.5 w-full border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-100 font-medium text-xs rounded-md py-1.5"
        >
          Import pasted PSBT
        </button>
      </div>

      <div className="flex justify-end">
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

function RawImportView({ onClose }: { onClose: () => void }) {
  const loadExternalRawTx = useApp((s) => s.loadExternalRawTx);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const [manual, setManual] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<"scanning" | "done">("scanning");
  const [resultTxid, setResultTxid] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleTxFile = async (file: File) => {
    const hex = txFileToHex(new Uint8Array(await file.arrayBuffer()));
    if (!hex) {
      setError("PSBT is not fully signed");
      return;
    }
    const res = loadExternalRawTx(hex);
    if (res.ok) {
      setResultTxid(res.txid ?? null);
      setStatus("done");
    } else {
      setError(res.error ?? "Invalid transaction file");
    }
  };

  useEffect(() => {
    let cancelled = false;
    const collector = new PsbtUrCollector();
    (async () => {
      try {
        const reader = new BrowserQRCodeReader();
        const videoEl = videoRef.current;
        if (!videoEl) return;
        const controls = await reader.decodeFromVideoDevice(
          undefined,
          videoEl,
          (result) => {
            if (cancelled || !result) return;
            let text = result.getText().trim();
            if (!text) return;
            if (/^ur:/i.test(text)) {
              const ur = collector.addFrame(text);
              if (!ur.done) return;
              const hex =
                ur.rawHex ?? (ur.psbtBase64 && psbtToRawHex(ur.psbtBase64));
              if (!hex) {
                setError(ur.error ?? "PSBT in QR is not fully signed");
                return;
              }
              text = hex;
            }
            const res = loadExternalRawTx(text);
            if (res.ok) {
              setResultTxid(res.txid ?? null);
              setStatus("done");
              controls.stop();
            } else {
              setError(res.error ?? "Invalid transaction QR");
            }
          },
        );
        if (cancelled) {
          controls.stop();
          return;
        }
        controlsRef.current = controls;
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
      controlsRef.current?.stop();
      controlsRef.current = null;
    };
  }, [loadExternalRawTx]);

  if (status === "done") {
    return (
      <div className="space-y-3">
        <div className="p-3 rounded border text-[11px] bg-emerald-950/40 border-emerald-800/50 text-emerald-300">
          Signed tx loaded
          {resultTxid ? ` (txid ${resultTxid.slice(0, 12)}…)` : ""}. You can now
          click Broadcast if the backend is connected.
        </div>
        <div className="flex justify-end">
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded-md bg-orange-500 text-black font-bold text-xs hover:bg-orange-400"
          >
            Close
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="text-[10px] text-slate-400">
        Scan the signed raw transaction QR on an online device to broadcast.
      </div>
      <div className="relative bg-black rounded-lg overflow-hidden">
        <video
          ref={videoRef}
          className="w-full h-[280px] object-cover"
          muted
          playsInline
        />
      </div>
      {error && (
        <div className="bg-amber-950/30 border border-amber-800/40 rounded p-2 text-[10px] text-amber-300">
          {error}
        </div>
      )}
      <div className="border-t border-slate-800 pt-3">
        <div className="text-[10px] text-slate-500 mb-1">
          Or paste signed raw tx hex
        </div>
        <textarea
          id="qr-raw-manual"
          name="qr-raw-manual"
          value={manual}
          onChange={(e) => setManual(e.target.value)}
          rows={3}
          placeholder="0200000001..."
          spellCheck={false}
          className="w-full bg-slate-950 border border-slate-700 rounded-md p-2 text-[10px] font-mono"
        />
        <button
          onClick={() => {
            const res = loadExternalRawTx(manual);
            if (res.ok) {
              setResultTxid(res.txid ?? null);
              setStatus("done");
            } else {
              setError(res.error ?? "Invalid raw tx hex");
            }
          }}
          disabled={!manual.trim()}
          className="mt-1.5 w-full border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-100 font-medium text-xs rounded-md py-1.5"
        >
          Load signed tx
        </button>
        <input
          ref={fileRef}
          type="file"
          className="hidden"
          accept=".tx,.txn,.hex,.txt,.bin,.psbt"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) handleTxFile(file);
          }}
        />
        <button
          onClick={() => fileRef.current?.click()}
          className="mt-1.5 w-full border border-slate-700 bg-slate-950 hover:bg-slate-800 text-slate-200 font-medium text-xs rounded-md py-1.5"
        >
          Load signed tx file
        </button>
      </div>
      <div className="flex justify-end">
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
