# DoraHacks Submission — Stellar Hacks: Full Orbit

## Project

**BayarLink** — Payment links for small sellers on Stellar.

> A fish seller at the dock creates a link, sends it to a buyer on
> WhatsApp, and watches it turn **LUNAS (Paid)** the moment the buyer
> pays in XLM. No sign-up, no backend, no fees — verified straight from
> the Stellar ledger.

- **Repo:** https://github.com/yektzy/bayarlink
- **Live demo:** https://yektzy.github.io/bayarlink/
- **Network:** Stellar Testnet only (no real funds).

## What it does

1. **Seller** enters their Stellar address, item name, and price in XLM.
   The app creates a payment link carrying the seller, amount, and a
   unique payment code (Stellar text memo, e.g. `BL-K7M2QX`) in the URL,
   plus a printable QR code.
2. **Buyer** opens the link, connects Freighter, and pays. The payment
   is a native XLM payment to the seller with the memo attached.
3. **Seller** checks the link status: the app queries Horizon directly
   and shows **LUNAS** only when a transaction to the seller with the
   matching memo **and** the exact amount is confirmed on the ledger
   (hash + Explorer link shown). Auto-refresh every 15 seconds.

## How to run / test (judges)

No build step — static site, open `index.html` from any static server:

```bash
python3 -m http.server 8000   # then open http://localhost:8000/
```

Or open the live demo link above.

**60-second test (no wallet needed):**
1. Click **Buat Link Bayar**, fill any funded testnet address (e.g. the
   one below), item `Ikan Tuna 1 kg`, amount `12.5` → a link + QR appear.
2. Click **Cek Status Link**, paste that link → it shows *Belum dibayar*
   (correct — nothing paid it yet) and re-checks every 15 s.

**Status check against a real testnet payment (no wallet needed):**
paste this link into **Cek Status Link** — it is a real payment that
already exists on testnet, and the app must show **LUNAS**:

```
https://yektzy.github.io/bayarlink/?to=GC7UIFAB4XF5YXACM25VIFSXTUBGWZ64PHQVVL5DHQEEDDLPJ7MHMCTD&amount=0.0000001&memo=parachute%3A%20watching%2092
```

Expected: **LUNAS**, hash
`88747434ffb819ed5bb6b37f9f82522781f2dad41bf73be07f1bd9795cfb8542`
([Explorer](https://stellar.expert/explorer/testnet/tx/88747434ffb819ed5bb6b37f9f82522781f2dad41bf73be07f1bd9795cfb8542)).

**Full pay test (2 minutes, needs Freighter + testnet XLM):**
1. Fund two testnet accounts at the Stellar Laboratory (Friendbot).
2. Create a link with the seller account, open it, connect Freighter
   as the buyer, press **Bayar** and approve in Freighter.
3. Open **Cek Status Link** with the same link → **LUNAS** with the
   new transaction hash.

## Stellar testnet evidence

- **Status verification proven live (read-only):** the app's
  `findPayment()` logic was run against real testnet ledger data and
  correctly identified these genuine payments — and correctly rejected
  a wrong memo and a wrong amount:
  - `88747434ffb819ed5bb6b37f9f82522781f2dad41bf73be07f1bd9795cfb8542`
    — 0.0000001 XLM, memo `parachute: watching 92`
  - `2a3093dc388820ef8e8a60ecf68d535b480062d54f066b4ac5069b95c035eebf`
    — 1 XLM, memo `snapsplit:c4e57d65c80d73afe6`
- **Payment construction proven offline:** the exact transaction the
  **Bayar** button builds (native XLM payment + text memo, testnet
  passphrase) was built, signed, and decoded in Node with destination,
  amount, memo, network, and signature all asserted correct.
- **Browser tests:** headless Chrome — create-link flow, pay-page
  rendering, Freighter-missing message, and the LUNAS status screen,
  with **0 console errors**. Screenshots in `tests/evidence/`.

**Honest note:** the build VM blocks POST requests to Horizon/Friendbot,
so the live buyer payment through Freighter could not be executed from
there — the signing code path is the one proven offline above, and the
2-minute manual check is listed under "Full pay test". No transaction
hash in this submission is presented as a payment made by the app itself.

## Why it fits the hackathon

- **Working product:** a complete, usable app — create link, pay,
  verify status — all running on Stellar testnet, no backend.
- **Innovation:** the payment code (memo) turns a plain Stellar payment
  into an order that the seller can verify without any server — the
  ledger *is* the order system. The link is also the smallest
  agent-payable surface: any software holding XLM can pay it.
- **Market fit:** built for the small sellers Stellar's 2026 story is
  about — a fish seller getting paid by link instead of cash. UI in
  Indonesian, mobile-first, QR for a printed stall sign.
- **Code quality:** vanilla JS, vendored dependencies (no CDN roulette),
  strict verification (memo + amount + destination must all match),
  honest error messages, and tests that state what they prove and what
  they do not.

## Built during the hackathon

Everything in this repo was written fresh for Full Orbit (27–28 Dec
2026). No code was reused from earlier projects. The only third-party
code is the vendored `@stellar/stellar-sdk` 12.3.0 and
`qrcode-generator` 1.4.4 (see `vendor/README.md`).
