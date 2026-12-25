# BitAssembler

[![Tests](https://github.com/Raskollnikov/BitAssembler/actions/workflows/test.yml/badge.svg)](https://github.com/Raskollnikov/BitAssembler/actions/workflows/test.yml)

A bitcoin transaction workbench that runs in your browser. Build a transaction, look inside it, dry-run it, and sign it ( or don't sign it here and let your hardware wallet do that part ).

I built this as part of my bitcoin developer journey ( https://github.com/Raskollnikov/bitcoin-developer-journey ). Most wallets hide everything between "i have coins" and "the network accepted my transaction". I wanted a tool that shows all of it: which utxos get spent, what the fee is made of, what the raw bytes look like.

It is not a wallet. It doesn't store keys or seeds, and it isn't a node.

![BitAssembler workbench](/client/docs/screenshots/1.png)

---

## What it does

- Loads utxos from one or more addresses, or from a single txid
- Lets you pick inputs by hand ( coin control ) or use Auto-select
- Builds transactions with several recipients, OP_RETURN, MAX sweep and RBF
- Exports an unsigned PSBT as base64, as a `.psbt` file, or as an animated BC-UR QR code
- Signs locally with WIFs, or hands the PSBT to an external signer and takes the signed one back
- Re-checks every transaction with a separate parser before it signs, exports or broadcasts
- Dry-runs against Bitcoin Core ( `testmempoolaccept` ) when you connect your own node
- Shows the raw tx / PSBT field by field with a plain-english explanation for each part

---

## Run it

Two small pieces. A proxy for mempool.space, and the client.

```bash
# proxy ( talks to mempool.space for the Esplora backend )
cd server && npm install && node index.js     # :3001

# client ( vite proxies /api to :3001 )
cd client && npm install && npm run dev       # :5173
```

Production build:

```bash
cd client && npm run build                    # output goes to dist/
```

If you plan to use mainnet, read the _Releases_ part below first.

---

## How i use it

### Coin control

- Paste one address or several ( one per line, or comma separated ) and hit Fetch. Every fetch adds to the list, it never replaces it. Use Clear list to start over.
- Utxos load **unselected** on purpose. Tick the ones you want, or press Auto-select ( biggest first until the amount plus fee is covered ).
- Utxos are grouped by scriptPubKey, so one address = one group.
- You can label utxos ( mining, exchange, coinjoin, ... ) and mark a privacy level. If you mix levels in one transaction you get a warning.
- Unconfirmed inputs get a `0-conf` badge, and the spent-check runs before a build.
- There's also a JSON import ( paste or file ) for building with no network at all.

### Keys

Paste your WIFs ( as many as you want, one per line ) into the keys box. Each key is matched to every group it controls by comparing the scriptPubKey, so you can spend utxos from several addresses in one transaction. A pubkey works too ( it isn't secret ) and is enough to export a PSBT for P2SH-P2WPKH inputs.

If one group has no key, Sign stays off, but you can still export the PSBT.

Keys live in memory only. They are wiped after signing, after an idle timeout, on reset, and when you switch network.

### Building

- Recipients with a global BTC / SATS switch ( amounts convert when you flip it ), or `MAX` to sweep
- OP_RETURN as text or hex, with a byte counter. There's a local SHA-256 file helper if you want to timestamp a file
- Fee: Slow / Normal / Fast from your backend ( Esplora estimates or Core `estimatesmartfee` ), or your own sat/vB
- RBF on / off ( sequence `0xfffffffd` )
- Change goes back to the largest selected input group by default. You can override it, and a custom change address is flagged in amber in Review
- Dust limits per script type. Change below dust gets folded into the fee ( you'll see a warning )
- Warnings for a fee that is bigger than the amount sent, or a big share of the input

### PSBT and air-gapped signing

1. Build the transaction
2. Raw Hex tab, then Show QR ( animated BC-UR, three density settings )
3. Scan it with a signer that speaks `ur:crypto-psbt`
4. Sign there, show the signed PSBT QR
5. Back in BitAssembler, Scan signed PSBT QR ( or paste the base64 )
6. The self-check runs against your plan, then you broadcast, or move the signed tx somewhere else

There's also a plain QR of the final raw transaction, for carrying it to an online device. Scan it there, then broadcast.

### Signet round-trip ( tested with Sparrow )

End-to-end PSBT flow on Signet:

1. Build transaction in BitAssembler ( 6-input consolidation, OP_RETURN, sub-dust change folded into fee )
2. Export unsigned PSBT ( `.psbt` file or BC-UR QR )
3. Open in Sparrow -> sign
4. Return signed PSBT / finalized tx to BitAssembler ( file, base64, or `UR:BYTES` QR )
5. `SELF-CHECK OK` -> **Broadcast**
6. Confirmed on Signet

|                                                         |                                                                |
| ------------------------------------------------------- | -------------------------------------------------------------- |
| ![PSBT export](docs/screenshots/02-raw-hex-psbt.png)    | ![Sparrow signed](docs/screenshots/03-sparrow-signed.png)      |
| ![Broadcast](docs/screenshots/04-broadcast-confirm.png) | ![Signet confirmed](docs/screenshots/05-mempool-confirmed.png) |

Test transaction: [`8e81560ea4148e815de5da63b7069debd767f92a92da0783ff2465d3ee347214`](https://mempool.space/signet/tx/8e81560ea4148e815de5da63b7069debd767f92a92da0783ff2465d3ee347214)

Keystone, Passport, BitBox and Coldcard not yet tested

### Check it on your own node

- Copy the `bitcoin-cli` commands ( `decodepsbt`, `analyzepsbt`, `testmempoolaccept` ) and run them yourself
- If Core RPC is connected, the app runs them for you and shows the JSON
- With Core connected, `testmempoolaccept` runs automatically before every broadcast

### Inspect tab

- **TX fields**: coloured hex, hover or click a field to see what it is ( version, inputs, outputs, witness, locktime )
- **Unsigned / signed diff**: which bytes the signing added
- **PSBT map**: walks the BIP174 key-value maps ( `witness_utxo`, `redeem_script`, `partial_sig`, `tap_*` and so on )

All local, no network calls.

---

## Backends

| backend                                    | lookups                       | broadcast | dry-run             | privacy                             |
| ------------------------------------------ | ----------------------------- | --------- | ------------------- | ----------------------------------- |
| Esplora ( mempool.space or your proxy )    | utxo, outspend, prev tx, fees | yes       | no                  | the operator sees your txids and IP |
| Bitcoin Core RPC ( local, remote, .onion ) | utxo, outspend, prev tx, fees | yes       | `testmempoolaccept` | your own node                       |
| Offline                                    | JSON import only              | off       | skipped             | nothing leaves the machine          |

Notes:

- On connect it checks the network: genesis hash for Esplora, `getblockchaininfo.chain` for Core. If it can't prove the backend serves the network you picked, the broadcast dialog makes you confirm by hand.
- Core RPC from a browser needs CORS, and Core doesn't send CORS headers. Put a small reverse proxy ( nginx or similar ) in front that adds them.
- For the RPC user, i'd make a dedicated `rpcauth` user and limit it with `rpcwhitelist` ( getblockchaininfo, testmempoolaccept, sendrawtransaction, gettxout, getrawtransaction, estimatesmartfee, listunspent, scantxoutset ). The credentials sit in page JS, so keep that user boring.
- `.onion` nodes work in Tor Browser. A normal browser needs a desktop wrapper with SOCKS.
- If the address isn't in your Core wallet, utxo lookup falls back to `scantxoutset`. That can take minutes.

Networks: mainnet, testnet3, signet, testnet4.

---

## Script types

| type              | starts with      | sign with WIF                | verify / import PSBT | export PSBT                                  |
| ----------------- | ---------------- | ---------------------------- | -------------------- | -------------------------------------------- |
| P2PKH             | `1`              | yes                          | yes                  | yes ( needs the previous tx, it fetches it ) |
| P2SH-P2WPKH       | `3`              | yes                          | yes                  | yes ( needs the pubkey, or a WIF )           |
| P2WPKH            | `bc1q` ( short ) | yes                          | yes                  | yes                                          |
| P2TR ( key-path ) | `bc1p`           | **no**, use external signing | yes                  | yes                                          |
| P2WSH             | `bc1q` ( long )  | send-only                    | yes                  | not as an input                              |

Every P2SH input is assumed to be P2SH-P2WPKH. Multisig or other P2SH scripts get a warning and aren't signed.

P2TR signing with a WIF is left out on purpose for now. Taproot goes through PSBT / QR.

P2WSH is a script hash, so a single WIF can't spend it. You can send to one, that's all.

---

## The safety checks ( and what they are not )

Before a transaction is signed, exported or broadcast it goes through three gates:

1. **Plan** ( `plan.ts` ). Dust per script type, change folded into fee when it's too small, MAX handling, and a conservation check: inputs = outputs + fee, to the satoshi.
2. **Build** ( `builder.ts` ). The scriptPubKey derived from your key must equal the one on the utxo. Signatures are low-R, so the vsize estimates are an upper bound. After signing, the txid of a native segwit tx must not have changed.
3. **Self-check** ( `selfcheck.ts` ). A separate little parser reads the final raw hex again and compares inputs, outputs, scripts, values and fee against the plan. Any mismatch and it stops. The fee also has to be above the 1 sat/vB relay minimum, with a 1% margin against your chosen rate ( signature sizes vary by a byte or so ).

An imported signed PSBT is checked against the current plan the same way before it's accepted.

This is a second pair of eyes, not a proof. It can catch my bugs, it can't catch a bug in bitcoinjs-lib or in your browser.

---

## Threat model

What it protects:

- Your keys stay in browser memory and get wiped ( sign, idle, reset, network switch )
- Construction is verified by an independent parser before anything leaves the page
- Imported PSBTs must match your plan
- In Offline mode every network call throws

What it doesn't protect you from:

- **Esplora lookups leak.** The operator ( mempool.space, or whoever runs your proxy ) sees your txids, addresses and IP. Use your own Core node, or Offline mode.
- **A hosted copy can be swapped.** If the page changes, so does the code that touches your key. For mainnet, build it yourself ( see _Releases_ ).
- **A compromised browser tab.** XSS or a bad extension can read a key while it's loaded. Only use real keys on a machine and a profile you control.
- **Seed phrases.** There's no seed or xprv input and i don't plan to add one. Bring WIFs, or use PSBT and sign somewhere else.

Honest status: this hasn't been audited. The test suite covers the safety-critical paths ( plan, self-check, PSBT-vs-plan, QR encode/decode ), but tests aren't a proof. Use it for amounts you can afford to lose, and use signet to learn it.

---

## Releases

Same idea as my other tools ( ShapeSeed, DropSeed ):

- The hosted demo is for signet / testnet4 only. No real coins.
- For mainnet, don't trust a hosted copy you can't verify. Build `dist/` yourself from a tagged commit, or use the release artifact and check it:

```bash
sha256sum dist/assets/index-*.js     # compare with the hash in the release notes
```

---

## Testing

Vitest, focused on safety-critical transaction logic:

- `plan.ts` - conservation invariant, sub-dust change fold, MAX recipient, fee math, `btcToSats` precision
- `fees.ts` - `blocksToHuman`, OP_RETURN vbytes, dust limits per script type
- `validation.ts` - script type detection, address validation, WIF decoding
- `selfcheck.ts` - `parseTxHex`, positive `selfCheckTx`, tampered-output rejection
- `psbtQr.ts` - BC-UR encode/decode round-trip, frame count parsing
- `txInspect.ts` - transaction field parsing, unsigned→signed diff

Planned: BIP143 (SegWit) and BIP341 (Taproot) sighash vectors.

```bash
cd client
npm test         # vitest - safety-critical paths
npm run build    # typecheck + production build
```

---

## Not in scope

- A wallet or an HD wallet ( no seed, no xprv, WIF only )
- A node ( no validation, no mempool )
- Coinjoin or mixing
- A multisig coordinator ( P2WSH is send-only )
- WIF signing for Taproot
- A mobile app

---
