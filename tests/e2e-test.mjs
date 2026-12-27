/* Uji end-to-end BayarLink di Stellar Testnet.
 *
 * Meniru alur nyata, tanpa browser:
 *  1. Buat dua akun uji (penjual + pembeli), danai lewat Friendbot.
 *  2. Penjual "membuat link": to=penjual, amount, memo unik (BL-XXXXXX).
 *  3. Pembeli membayar: transaksi Payment XLM + memo, ditandatangani
 *     dengan secret key pembeli (HANYA di skrip uji ini — aplikasi web
 *     tidak pernah menyentuh secret key; pembeli menandatangani lewat
 *     Freighter di browser).
 *  4. Verifikasi dengan logika yang sama seperti app.js findPayment():
 *     cari transaksi ke penjual yang memonya cocok, lalu pastikan
 *     operasinya adalah payment XLM dengan jumlah yang sama.
 *  5. Kasus negatif: memo salah dan jumlah salah harus TIDAK ketemu.
 *
 * Jalan:  node tests/e2e-test.mjs
 */
import StellarSdk from '@stellar/stellar-sdk';

const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const FRIENDBOT_URL = 'https://friendbot.stellar.org';
const NETWORK = StellarSdk.Networks.TESTNET;
const EXPLORER_TX = 'https://stellar.expert/explorer/testnet/tx/';

const server = new StellarSdk.Horizon.Server(HORIZON_URL);

function toStroops(str) {
  const [w, f = ''] = String(str).split('.');
  return BigInt(w) * 10000000n + BigInt((f + '0000000').slice(0, 7));
}

async function horizonGet(path) {
  const res = await fetch(`${HORIZON_URL}${path}`, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Horizon ${res.status} on ${path}`);
  return res.json();
}

/* Sama persis dengan findPayment() di app.js */
async function findPayment({ seller, memo, amount }) {
  const txs = await horizonGet(`/accounts/${seller}/transactions?order=desc&limit=30`);
  const want = toStroops(amount);
  for (const tx of txs._embedded.records) {
    if (tx.memo !== memo || tx.memo_type !== 'text') continue;
    const ops = await horizonGet(`/transactions/${tx.hash}/operations`);
    for (const op of ops._embedded.records) {
      if (
        op.type === 'payment' &&
        op.to === seller &&
        op.asset_type === 'native' &&
        toStroops(op.amount) === want
      ) {
        return { hash: tx.hash, createdAt: tx.created_at, from: op.from, amount: op.amount, ledger: tx.ledger };
      }
    }
  }
  return null;
}

async function fund(pubkey) {
  const res = await fetch(`${FRIENDBOT_URL}/?addr=${pubkey}`, { method: 'POST' });
  if (!res.ok) throw new Error(`Friendbot ${res.status} untuk ${pubkey}`);
  await res.json();
}

function makeMemo() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  const buf = new Uint32Array(6);
  crypto.getRandomValues(buf);
  for (let i = 0; i < 6; i++) code += alphabet[buf[i] % alphabet.length];
  return `BL-${code}`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  console.log('=== BayarLink e2e test (Stellar Testnet) ===\n');

  // 1. Akun uji
  const seller = StellarSdk.Keypair.random();
  const buyer = StellarSdk.Keypair.random();
  console.log('Penjual:', seller.publicKey());
  console.log('Pembeli:', buyer.publicKey());

  console.log('\n[1/5] Mendanai kedua akun lewat Friendbot…');
  await fund(seller.publicKey());
  await fund(buyer.publicKey());
  console.log('OK — masing-masing 10.000 XLM testnet.');

  // 2. Link bayar
  const amount = '12.5';
  const memo = makeMemo();
  const item = 'Ikan Tuna 1 kg';
  console.log(`\n[2/5] Link dibuat: item="${item}", amount=${amount} XLM, memo=${memo}`);

  // 3. Pembeli membayar
  console.log('\n[3/5] Pembeli membayar via transaksi Payment + memo…');
  const buyerAccount = await server.loadAccount(buyer.publicKey());
  const tx = new StellarSdk.TransactionBuilder(buyerAccount, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: NETWORK,
  })
    .addOperation(StellarSdk.Operation.payment({
      destination: seller.publicKey(),
      asset: StellarSdk.Asset.native(),
      amount,
    }))
    .addMemo(StellarSdk.Memo.text(memo))
    .setTimeout(60)
    .build();
  tx.sign(buyer);
  const res = await server.submitTransaction(tx);
  console.log('OK — tx hash:', res.hash);
  console.log('Explorer:', EXPLORER_TX + res.hash);

  // Tunggu sebentar supaya Horizon mengindeks.
  console.log('\n[4/5] Menunggu Horizon mengindeks (5 dtk)…');
  await sleep(5000);

  // 4. Verifikasi (logika app.js)
  const found = await findPayment({ seller: seller.publicKey(), memo, amount });
  if (!found) {
    console.error('\nFAIL — pembayaran tidak ditemukan oleh findPayment()!');
    process.exit(1);
  }
  console.log('OK — pembayaran terverifikasi:');
  console.log('  hash   :', found.hash);
  console.log('  dari   :', found.from);
  console.log('  jumlah :', found.amount, 'XLM');
  console.log('  waktu  :', found.createdAt);
  console.log('  ledger :', found.ledger);
  if (found.hash !== res.hash) {
    console.error('FAIL — hash yang ditemukan tidak sama dengan hash pembayaran!');
    process.exit(1);
  }

  // 5. Kasus negatif
  console.log('\n[5/5] Kasus negatif (harus TIDAK ketemu)…');
  const wrongMemo = await findPayment({ seller: seller.publicKey(), memo: 'BL-SALAH1', amount });
  const wrongAmount = await findPayment({ seller: seller.publicKey(), memo, amount: '99.5' });
  console.log('  memo salah  :', wrongMemo ? 'KETEMU (SALAH!)' : 'tidak ketemu ✓');
  console.log('  jumlah salah:', wrongAmount ? 'KETEMU (SALAH!)' : 'tidak ketemu ✓');
  if (wrongMemo || wrongAmount) {
    console.error('FAIL — verifikasi terlalu longgar!');
    process.exit(1);
  }

  console.log('\n=== SEMUA UJI LULUS ✓ ===');
  console.log(JSON.stringify({
    seller: seller.publicKey(),
    buyer: buyer.publicKey(),
    item,
    amount,
    memo,
    txHash: res.hash,
    explorer: EXPLORER_TX + res.hash,
  }, null, 2));
}

main().catch((e) => {
  console.error('\nERROR:', e.message || e);
  if (e.response?.data?.extras) console.error(JSON.stringify(e.response.data.extras, null, 2));
  process.exit(1);
});
