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
  progress: number;
  error?: string;
}

export class PsbtUrCollector {
  private decoder: URDecoder = new URDecoder();
  private lastError: string | null = null;
  private frameCount = 0;

  addFrame(frame: string): CollectResult {
    const s = frame.trim();
    if (!s.startsWith("ur:")) {
      return {
        done: false,
        progress: this.decoder.getProgress(),
        error: "Not a UR QR code (expected ur:crypto-psbt/...)",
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
          const cryptoPsbt = CryptoPSBT.fromCBOR(ur.cbor);
          const psbtBuf = cryptoPsbt.getPSBT();
          return {
            done: true,
            psbtBase64: psbtBuf.toString("base64"),
            progress: 1,
          };
        } catch (e) {
          return {
            done: true,
            progress: 1,
            error: `UR decoded but PSBT extraction failed: ${e instanceof Error ? e.message : String(e)}`,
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
  const m = /^ur:[^/]+\/(\d+)-(\d+)\//.exec(frame.trim());
  if (!m) return null;
  const total = Number(m[2]);
  return Number.isFinite(total) && total > 0 ? total : null;
}
