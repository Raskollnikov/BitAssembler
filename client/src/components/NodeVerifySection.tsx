import { Copy, Play, Loader2 } from "lucide-react";
import { useApp } from "../store";

const copy = (text: string) => navigator.clipboard?.writeText(text);

interface Props {
  psbtBase64: string | null;
  rawHex: string | null;
}

export function NodeVerifySection({ psbtBase64, rawHex }: Props) {
  const nodeVerify = useApp((s) => s.nodeVerify);
  const runNodeVerify = useApp((s) => s.runNodeVerify);
  const clearNodeVerify = useApp((s) => s.clearNodeVerify);
  const isRpcConnected = useApp(
    (s) => s.adapterType === "rpc" && s.connectionStatus === "connected",
  );

  if (!psbtBase64 && !rawHex) return null;

  const commands: string[] = [];
  if (psbtBase64) {
    commands.push(`# decode / analyze unsigned or signed PSBT`);
    commands.push(`bitcoin-cli decodepsbt '${psbtBase64}'`);
    commands.push(`bitcoin-cli analyzepsbt '${psbtBase64}'`);
  }
  if (rawHex) {
    commands.push(`# dry-run the signed tx against your node's mempool`);
    commands.push(`bitcoin-cli testmempoolaccept '["${rawHex}"]'`);
  }

  const copyAll = () => copy(commands.join("\n"));

  const run = (type: "decodepsbt" | "analyzepsbt" | "testmempoolaccept") => {
    runNodeVerify(
      type,
      type === "testmempoolaccept" ? null : psbtBase64,
      type === "testmempoolaccept" ? rawHex : null,
    );
  };

  return (
    <div className="pt-2 border-t border-slate-800 space-y-2">
      <div className="flex items-center justify-between">
        <div className="text-slate-400 text-[10px]">
          Verify on your own node
        </div>
        <button
          onClick={copyAll}
          className="text-[10px] border border-slate-700 rounded px-2 py-1 hover:bg-slate-800 flex items-center gap-1 text-slate-300"
          title="Copy bitcoin-cli verification commands"
        >
          <Copy size={10} /> Copy CLI
        </button>
      </div>

      {!isRpcConnected && (
        <div className="text-[10px] text-slate-500">
          Copy the CLI commands and run them on a machine with{" "}
          <span className="font-mono text-slate-400">bitcoin-cli</span>. Or
          connect Bitcoin Core RPC (Node modal) to run them in-app.
        </div>
      )}

      {isRpcConnected && (
        <div className="flex gap-1.5 flex-wrap">
          {psbtBase64 && (
            <>
              <button
                onClick={() => run("decodepsbt")}
                disabled={!!nodeVerify?.loading}
                className="text-[10px] border border-slate-700 rounded px-2 py-1 hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1 text-slate-200"
                title="bitcoin-cli decodepsbt"
              >
                {nodeVerify?.loading && nodeVerify.type === "decodepsbt" ? (
                  <Loader2 size={10} className="animate-spin" />
                ) : (
                  <Play size={10} />
                )}
                decodepsbt
              </button>
              <button
                onClick={() => run("analyzepsbt")}
                disabled={!!nodeVerify?.loading}
                className="text-[10px] border border-slate-700 rounded px-2 py-1 hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1 text-slate-200"
                title="bitcoin-cli analyzepsbt"
              >
                {nodeVerify?.loading && nodeVerify.type === "analyzepsbt" ? (
                  <Loader2 size={10} className="animate-spin" />
                ) : (
                  <Play size={10} />
                )}
                analyzepsbt
              </button>
            </>
          )}
          {rawHex && (
            <button
              onClick={() => run("testmempoolaccept")}
              disabled={!!nodeVerify?.loading}
              className="text-[10px] border border-slate-700 rounded px-2 py-1 hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1 text-slate-200"
              title="bitcoin-cli testmempoolaccept"
            >
              {nodeVerify?.loading &&
              nodeVerify.type === "testmempoolaccept" ? (
                <Loader2 size={10} className="animate-spin" />
              ) : (
                <Play size={10} />
              )}
              testmempoolaccept
            </button>
          )}
        </div>
      )}

      {nodeVerify && nodeVerify.loading && (
        <div className="text-[10px] text-slate-400 flex items-center gap-1">
          <Loader2 size={10} className="animate-spin" /> Running{" "}
          <span className="font-mono">{nodeVerify.type}</span>…
        </div>
      )}

      {nodeVerify && !nodeVerify.loading && (
        <div>
          <div className="flex items-center justify-between text-[10px] text-slate-500 mb-1">
            <span className="font-mono">{nodeVerify.type}</span>
            <button
              onClick={clearNodeVerify}
              className="text-slate-500 hover:text-slate-300"
            >
              clear
            </button>
          </div>
          {nodeVerify.error ? (
            <div className="bg-amber-950/30 border border-amber-800/40 rounded p-2 text-[10px] text-amber-300 break-words">
              {nodeVerify.error}
            </div>
          ) : (
            <pre className="bg-slate-950 border border-slate-800 rounded p-2 font-mono text-[10px] break-all whitespace-pre-wrap max-h-[220px] overflow-auto text-slate-300">
              {JSON.stringify(nodeVerify.data, null, 2)}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
