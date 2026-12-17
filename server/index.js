import express from "express";
import cors from "cors";

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.text({ type: "text/plain" }));

const MEMPOOL = "https://mempool.space/api";

async function proxyJson(res, url) {
  try {
    const r = await fetch(url);
    const text = await r.text();
    if (!r.ok) return res.status(r.status).json({ error: text });
    try {
      res.json(JSON.parse(text));
    } catch {
      res.type("text/plain").send(text);
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}

app.get("/api/blocks/tip/height", async (_req, res) => {
  try {
    const r = await fetch(`${MEMPOOL}/blocks/tip/height`);
    res.type("text/plain").send(await r.text());
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/address/:address/utxo", (req, res) => {
  proxyJson(
    res,
    `${MEMPOOL}/address/${encodeURIComponent(req.params.address)}/utxo`,
  );
});

app.get("/api/tx/:txid/hex", async (req, res) => {
  try {
    const r = await fetch(`${MEMPOOL}/tx/${req.params.txid}/hex`);
    const text = await r.text();
    if (!r.ok) return res.status(r.status).json({ error: text });
    res.type("text/plain").send(text);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/tx/:txid/outspend/:vout", (req, res) => {
  proxyJson(
    res,
    `${MEMPOOL}/tx/${req.params.txid}/outspend/${req.params.vout}`,
  );
});

app.get("/api/tx/:txid/outspends", (req, res) => {
  proxyJson(res, `${MEMPOOL}/tx/${req.params.txid}/outspends`);
});

app.get("/api/tx/:txid", (req, res) => {
  proxyJson(res, `${MEMPOOL}/tx/${req.params.txid}`);
});

app.get("/api/fee-estimates", async (_req, res) => {
  try {
    const r = await fetch(`${MEMPOOL}/v1/fees/recommended`);
    const f = await r.json();
    res.json({
      1: f.fastestFee,
      3: f.halfHourFee,
      6: f.hourFee,
      144: f.economyFee ?? f.minimumFee,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/fees", (_req, res) => {
  proxyJson(res, `${MEMPOOL}/v1/fees/recommended`);
});

async function handleBroadcast(req, res) {
  try {
    const hex = typeof req.body === "string" ? req.body.trim() : req.body?.hex;
    if (!hex) return res.status(400).json({ error: "Missing tx hex" });

    const r = await fetch(`${MEMPOOL}/tx`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: hex,
    });
    const text = await r.text();
    if (r.ok) return res.json({ txid: text.trim() });
    return res.status(400).json({ error: text });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}

app.post("/api/tx", handleBroadcast);
app.post("/api/broadcast", handleBroadcast);

app.listen(3001, () => console.log("proxy running on :3001"));
