import * as bitcoin from "bitcoinjs-lib";
import { CryptoPSBT } from "@keystonehq/bc-ur-registry";
import { URDecoder } from "@ngraveio/bc-ur";

export interface PsbtUrFrames {
  frames: string[];
  totalBytes: number;
  fragmentSize: number;
}

export function psbtToUrFrames(
  base64: string,
  fragmentSize = 200,
): PsbtUrFrames {
  const buf = Buffer.from(base64.trim(), "base64");
  if (buf.length === 0) throw new Error("PSBT is empty");

  const cryptoPsbt = new CryptoPSBT(buf);
  const encoder = cryptoPsbt.toUREncoder(fragmentSize);

  const total = encoder.fragmentsLength;
  const frames: string[] = [];

  for (let i = 0; i < total; i++) {
    frames.push(encoder.nextPart());
  }

  return {
    frames,
    totalBytes: buf.length,
    fragmentSize,
  };
}

export interface CollectResult {
  done: boolean;
  psbtBase64?: string;
  rawHex?: string;
  progress: number;
  error?: string;
}

export class PsbtUrCollector {
  private decoder: URDecoder = new URDecoder();
  private lastError: string | null = null;
  private frameCount = 0;

  addFrame(frame: string): CollectResult {
    // signers emit uppercase UR (QR alphanumeric mode)
    const s = frame.trim().toLowerCase();
    if (!s.startsWith("ur:")) {
      return {
        done: false,
        progress: this.decoder.getProgress(),
        error: "Not a UR QR code (expected ur:crypto-psbt, ur:psbt or ur:bytes)",
      };
    }
    try {
      this.decoder.receivePart(s);
      this.frameCount++;
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : String(e);
    }

    if (this.decoder.isComplete()) {
      if (this.decoder.isSuccess()) {
        try {
          const ur = this.decoder.resultUR();
          // crypto-psbt, psbt and bytes are all a single CBOR byte string
          if (!["crypto-psbt", "psbt", "bytes"].includes(ur.type)) {
            throw new Error(`unsupported UR type ur:${ur.type}`);
          }
          const data = ur.decodeCBOR();
          const isPsbt = data.subarray(0, 5).toString("hex") === "70736274ff";
          return {
            done: true,
            ...(isPsbt
              ? { psbtBase64: data.toString("base64") }
              : { rawHex: data.toString("hex") }),
            progress: 1,
          };
        } catch (e) {
          return {
            done: true,
            progress: 1,
            error: `UR decoded but payload extraction failed: ${e instanceof Error ? e.message : String(e)}`,
          };
        }
      }
      return {
        done: true,
        progress: 1,
        error: this.decoder.resultError() || "UR decoding failed",
      };
    }

    return {
      done: false,
      progress: this.decoder.getProgress(),
      error: this.lastError ?? undefined,
    };
  }

  reset() {
    this.decoder = new URDecoder();
    this.lastError = null;
    this.frameCount = 0;
  }

  get framesSeen(): number {
    return this.frameCount;
  }
}

export function frameCountFromUr(frame: string): number | null {
  const m = /^ur:[^/]+\/(\d+)-(\d+)\//i.exec(frame.trim());
  if (!m) return null;
  const total = Number(m[2]);
  return Number.isFinite(total) && total > 0 ? total : null;
}

// null if the PSBT can't be finalized
export function psbtToRawHex(b64: string): string | null {
  try {
    const psbt = bitcoin.Psbt.fromBase64(b64.trim());
    psbt.data.inputs.forEach((inp, i) => {
      if (!inp.finalScriptSig && !inp.finalScriptWitness) psbt.finalizeInput(i);
    });
    return psbt.extractTransaction().toHex();
  } catch {
    return null;
  }
}

// accepts hex text, raw tx bytes, binary PSBT or base64 PSBT
export function txFileToHex(buf: Uint8Array): string | null {
  const text = new TextDecoder().decode(buf).trim();
  if (text.startsWith("cHNidP")) return psbtToRawHex(text);
  const bytes = Buffer.from(buf);
  if (bytes.subarray(0, 5).toString("hex") === "70736274ff") {
    return psbtToRawHex(bytes.toString("base64"));
  }
  if (/^[0-9a-fA-F\s]+$/.test(text)) return text.replace(/\s+/g, "").toLowerCase();
  return bytes.toString("hex");
}
