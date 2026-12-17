import * as bitcoin from "bitcoinjs-lib";
import { ECPairFactory } from "ecpair";
import { randomBytes } from "crypto";
import ecc from "./lib/ecc";
import { buildTransaction } from "./lib/builder";
import { toBitcoinNetwork } from "./lib/validation";
const ECPair = ECPairFactory(ecc);
const net = toBitcoinNetwork("testnet");
let ok = 0,
  fail = 0;
const reasons: Record<string, number> = {};
for (let it = 0; it < 600; it++) {
  const type = it % 2 ? "p2wpkh" : "p2sh-p2wpkh";
  const pair = ECPair.makeRandom({ network: net });
  const pk = Buffer.from(pair.publicKey);
  const w = bitcoin.payments.p2wpkh({ pubkey: pk, network: net });
  const p =
    type === "p2wpkh" ? w : bitcoin.payments.p2sh({ redeem: w, network: net });
  const spk = Buffer.from(p.output!).toString("hex");
  const n = 1 + (it % 4);
  const utxos = Array.from({ length: n }, (_, i) => ({
    txid: randomBytes(32).toString("hex"),
    vout: i,
    valueSats: 200000 + i * 1000,
    confirmations: 5,
    scriptPubKeyHex: spk,
    address: p.address!,
    selected: true,
  }));
  const rate = 1 + (it % 17);
  const wif = pair.toWIF();
  const other = bitcoin.payments.p2wpkh({
    pubkey: Buffer.from(ECPair.makeRandom({ network: net }).publicKey),
    network: net,
  }).address!;
  const op = (u: any) => `${u.txid}:${u.vout}`;
  try {
    const r = await buildTransaction({
      network: "testnet",
      utxos,
      recipients: [{ id: "a", address: other, amount: "30000", unit: "SATS" }],
      opReturn: null,
      satPerVb: rate,
      rbf: true,
      changeAddress: p.address!,
      wif: null,
      inputWifs: Object.fromEntries(utxos.map((u) => [op(u), wif])),
      sign: true,
      getPrevTxHex: async () => {
        throw new Error("n/a");
      },
    });
    if (r.signed && r.selfCheck?.ok) ok++;
    else {
      fail++;
      reasons["notok"] = (reasons["notok"] ?? 0) + 1;
    }
  } catch (e: any) {
    fail++;
    const k = String(e.message).slice(0, 60);
    reasons[k] = (reasons[k] ?? 0) + 1;
  }
}
console.log({ ok, fail, reasons });
