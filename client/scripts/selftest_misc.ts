import * as bitcoin from "bitcoinjs-lib";
import { ECPairFactory } from "ecpair";
import ecc from "./lib/ecc";
import { computePlan } from "./lib/plan";
import { toBitcoinNetwork } from "./lib/validation";
import { useApp } from "./store";
const ECPair = ECPairFactory(ecc);
const net = toBitcoinNetwork("testnet");
const mkAddr = () => {
  const p = bitcoin.payments.p2wpkh({
    pubkey: Buffer.from(ECPair.makeRandom({ network: net }).publicKey),
    network: net,
  });
  return {
    addr: p.address!,
    spk: Buffer.from(p.output!).toString("hex"),
    pair: null as any,
  };
};
const a = mkAddr(),
  b = mkAddr();
const U = (v: number, sel = true) => ({
  txid: "aa".repeat(32),
  vout: 0,
  valueSats: v,
  confirmations: 3,
  scriptPubKeyHex: a.spk,
  address: a.addr,
  selected: sel,
});

const p = computePlan({
  network: "testnet",
  utxos: [U(10_000)],
  recipients: [{ id: "r", address: b.addr, amount: "50000", unit: "SATS" }],
  opReturn: null,
  satPerVb: 5,
  rbf: true,
  changeAddress: a.addr,
  wif: null,
});
console.log("1 errors:", p.errors);
const p2 = computePlan({
  network: "testnet",
  utxos: [U(500)],
  recipients: [{ id: "r", address: b.addr, amount: "MAX", unit: "SATS" }],
  opReturn: null,
  satPerVb: 5,
  rbf: true,
  changeAddress: a.addr,
  wif: null,
});
console.log("1b errors:", p2.errors);
const p3 = computePlan({
  network: "testnet",
  utxos: [U(500_000)],
  recipients: [{ id: "r", address: b.addr, amount: "100000", unit: "SATS" }],
  opReturn: null,
  satPerVb: 5,
  rbf: true,
  changeAddress: a.addr,
  wif: null,
});
console.log(
  "1c errors:",
  p3.errors,
  "conserved:",
  p3.inputSumSats === p3.outputSumSats + p3.feeSats,
);

useApp.setState({
  network: "testnet",
  recipients: [
    { id: "r", address: b.addr, amount: "0.001", unit: "BTC" },
    { id: "m", address: b.addr, amount: "MAX", unit: "BTC" },
    { id: "x", address: b.addr, amount: "1", unit: "BTC" },
    { id: "s", address: b.addr, amount: "0.00000001", unit: "BTC" },
  ],
});
useApp.getState().setRecipientUnit("SATS");
console.log(
  "2 ->SATS:",
  useApp.getState().recipients.map((r) => r.amount),
);
useApp.getState().setRecipientUnit("BTC");
console.log(
  "2 ->BTC :",
  useApp.getState().recipients.map((r) => r.amount),
);

useApp.setState({
  recipients: [{ id: "r", address: b.addr, amount: "150000", unit: "SATS" }],
  satPerVb: 2,
  utxos: [
    U(40_000, false),
    { ...U(300_000, false), vout: 1 },
    { ...U(90_000, false), vout: 2 },
    { ...U(5_000, false), vout: 3 },
  ],
});
useApp.getState().autoSelect();
console.log(
  "3 selected vouts:",
  useApp
    .getState()
    .utxos.filter((u) => u.selected)
    .map((u) => u.vout),
);

const other = ECPair.makeRandom({ network: net }).toWIF();
useApp.getState().setGroupKey(a.spk, other);
const k = useApp.getState().keysByScript.get(a.spk);
console.log("4 mismatch entry:", {
  matched: k?.matched,
  raw: k?.raw,
  wif: k?.wif,
});

const right = ECPair.makeRandom({ network: net });
const rp = bitcoin.payments.p2wpkh({
  pubkey: Buffer.from(right.publicKey),
  network: net,
});
const rspk = Buffer.from(rp.output!).toString("hex");
useApp.getState().setGroupKey(rspk, right.toWIF());
console.log("4 matched:", useApp.getState().keysByScript.get(rspk)?.matched);
useApp.getState().wipeKeys();
console.log("4 after wipe size:", useApp.getState().keysByScript.size);
process.exit(0);
