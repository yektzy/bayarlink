# BayarLink — Payment Links for Small Sellers on Stellar

**BayarLink** lets a small seller create a payment link, send it to a buyer
(WhatsApp, printed QR, anywhere), and watch its status flip to **LUNAS
(Paid)** the moment the buyer pays — verified straight from the Stellar
ledger. No sign-up, no backend, no fees, no database. Built for
**Stellar Hacks: Full Orbit 2026** (DoraHacks).

Made for the sellers the hackathon's "2026 mixtape" is really about: a
fish seller at the dock, a vegetable stall, any small trader who wants to
get paid by link instead of by cash — and for the buyers who already have
a Stellar wallet. It also touches the year's "agents got wallets" theme:
a payment link is the smallest possible agent-payable surface — any
software holding XLM can pay it, no account needed.

## How it works

1. **Seller creates a link** — Stellar address, item name, price in XLM.
   The app generates a unique payment code (a Stellar text memo, e.g.
   `BL-K7M2QX`) and a link that carries everything in its URL:
   `?to=G…&amount=12.5&memo=BL-K7M2QX&item=Ikan+Tuna+1+kg`.
   A QR code is generated too, for printing at a stall.
2. **Buyer opens the link** — sees the item, the amount, and the seller.
   They connect [Freighter](https://www.freighter.app/), press **Bayar**,
   and sign a Stellar payment to the seller with the memo attached.
3. **Seller checks the status** — paste the link (or the memo) and the app
   queries Horizon directly: it looks for a transaction to the seller
   whose memo matches, then confirms the operation is a native-XLM
   payment for the exact amount. Match → **LUNAS**, with the transaction
   hash and an Explorer link. The page re-checks every 15 seconds.

Everything runs on **Stellar Testnet** — no real funds anywhere.

## Run it

No build step. It is a static site:

```bash
# from this folder
python3 -m http.server 8000
# open http://localhost:8000/
```

Or deploy as-is to GitHub Pages (repo root, no build). The payment links
use `location.origin + location.pathname`, so they work on any host.

## Tech

- Vanilla HTML/CSS/JS, no framework, no backend, no secrets.
- `@stellar/stellar-sdk` **12.3.0** (vendored in `vendor/`, Apache-2.0) —
  builds the payment transaction and reads Horizon.
- Freighter wallet (`window.freighterApi`) — the buyer signs in their own
  wallet; the app never sees a secret key.
- `qrcode-generator` **1.4.4** (vendored in `vendor/`, MIT) — QR codes.
- Reads: `https://horizon-testnet.stellar.org` (public Horizon).

## Tests

```bash
npm install   # dev-only: @stellar/stellar-sdk (tests) + playwright-core
npm test      # runs both suites below
```

- `tests/verify-readonly.mjs` — (a) builds + signs a payment transaction
  offline and asserts destination, amount, memo, network passphrase and
  signature are exactly right; (b) runs the app's `findPayment()` logic
  against **real testnet ledger data** — it finds a genuine memo payment
  and correctly rejects a wrong memo and a wrong amount.
- `tests/browser-test.mjs` — headless Chrome (Playwright): page loads with
  zero console errors; the create-link flow produces a valid link + QR;
  the pay page renders the order correctly; the Freighter-missing case
  shows a friendly install message; the status page shows **LUNAS** with
  the right hash for a real testnet payment. Screenshots in
  `tests/evidence/`.
- `tests/e2e-test.mjs` — the full live loop (fund two accounts via
  Friendbot, pay with the memo, verify status). It needs POST access to
  Friendbot/Horizon, which some sandboxed networks block; it is kept as
  the reference for a normal network.

### What is verified, honestly

| Check | Result |
|---|---|
| Payment transaction construction (destination, amount, memo, network, signature) | ✅ verified offline |
| Status verification against real testnet payments (found + negative cases) | ✅ verified live (read-only) |
| Create-link / pay-page / status UI in a real browser, 0 console errors | ✅ verified headless |
| Buyer pays through Freighter in a real browser | ⚠️ **not executed here** — no Freighter extension in headless Chrome, and POST to Friendbot/Horizon is blocked from this VM. The signing code is the same SDK path proven offline; the 2-minute manual check is in `SUBMISSION.md` |

## Limitations (stated plainly)

- **Freighter required to pay.** The buyer needs the Freighter extension
  (desktop) or a Freighter-compatible wallet. Phone users are told so
  on the pay page instead of hitting a dead end.
- **Testnet only.** All XLM here is play money; nothing in this app
  touches mainnet.
- **Status check scans the seller's last 30 transactions.** A payment
  older than that won't be found until the limit is raised. The check is
  strict on purpose: memo **and** amount **and** destination must all
  match, so a wrong payment can never show as LUNAS.
- **No server, no notifications.** The seller has to open the status page
  to see LUNAS — that is the trade-off for having no backend at all.

## Project layout

```
index.html      UI (Indonesian — the sellers it is built for)
app.js          all logic (link building, Freighter pay, Horizon status check)
style.css       styling, mobile-first
vendor/         vendored SDK + QR library (no CDN dependency)
tests/          verify-readonly, browser-test, e2e-test + evidence screenshots
README.md       this file
SUBMISSION.md   DoraHacks submission summary
LICENSE         MIT
```

## License

MIT — see `LICENSE`.
