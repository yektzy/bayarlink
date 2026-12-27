/* Verifikasi BayarLink TANPA submit on-chain.
 *
 * Kenapa script ini ada: dari VM ini, GET ke Horizon testnet jalan,
 * tapi POST (Friendbot + submit transaksi) tidak dijawab — jadi akun uji
 * tidak bisa didanai dan transaksi tidak bisa dikirim dari sini.
 * Script ini membuktikan dua hal yang BISA dibuktikan dari sini:
 *
 *  A. (offline) Transaksi bayar yang dibangun aplikasi — Payment XLM +
 *     memo teks — dibuat dengan benar oleh SDK: tujuan, jumlah, memo,
 *     dan network passphrase-nya persis. Ini kode yang sama persis
 *     dengan yang dipakai tombol "Bayar" di app.js (hanya penandatangan
 *     yang berbeda: di sini secret key uji, di aplikasi Freighter).
 *  B. (live, read-only) Logika verifikasi status di app.js findPayment()
 *     bekerja terhadap data ledger nyata: ambil satu pembayaran
 *     bermemo yang benar-benar ada di testnet, pastikan findPayment()
 *     menemukannya — dan memo/jumlah yang salah TIDAK ketemu.
 *
 * Jalan:  node tests/verify-readonly.mjs
 */
import StellarSdk from '@stellar/stellar-sdk';

const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const NETWORK = StellarSdk.Networks.TESTNET;
const EXPLORER_TX = 'https://stellar.expert/explorer/testnet/tx/';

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

function fail(msg) {
  console.error('FAIL —', msg);
  process.exit(1);
}

/* ---------- A. Bangun + tanda tangan transaksi secara offline ---------- */
console.log('=== A. Uji bangun transaksi bayar (offline) ===\n');

const seller = StellarSdk.Keypair.random();
const buyer = StellarSdk.Keypair.random();
const amount = '12.5';
const memo = 'BL-K7M2QX';

// Akun sumber palsu (sequence sembarang) — cukup untuk membuktikan
// konstruksi transaksi; tidak ada submit ke jaringan.
const fakeSource = new StellarSdk.Account(buyer.publicKey(), '123456789');
const tx = new StellarSdk.TransactionBuilder(fakeSource, {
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

// Decode ulang XDR dan periksa semua field yang penting.
const decoded = StellarSdk.TransactionBuilder.fromXDR(tx.toXDR(), NETWORK);
const op = decoded.operations[0];
console.log('tujuan      :', op.destination);
console.log('jumlah      :', op.amount, 'XLM');
console.log('aset        :', op.asset.isNative() ? 'XLM (native)' : op.asset.code);
console.log('memo        :', decoded.memo.value, `(tipe ${decoded.memo.type})`);
console.log('network     :', decoded.networkPassphrase);
console.log('tandatangan :', decoded.signatures.length, 'buah');

if (op.destination !== seller.publicKey()) fail('tujuan transaksi salah');
if (toStroops(op.amount) !== toStroops(amount)) fail('jumlah transaksi salah');
if (!op.asset.isNative()) fail('aset bukan XLM native');
if (decoded.memo.value.toString() !== memo) fail('memo transaksi salah');
if (decoded.networkPassphrase !== NETWORK) fail('network passphrase salah');
if (decoded.signatures.length !== 1) fail('transaksi tidak bertanda tangan');
console.log('\nOK — transaksi bayar dibangun dengan benar (tujuan, jumlah, memo, network, tanda tangan).');

/* ---------- B. Verifikasi status terhadap ledger nyata ---------- */
console.log('\n=== B. Uji findPayment() terhadap ledger testnet nyata ===\n');

// Cari satu pembayaran XLM bermemo teks yang benar-benar ada di testnet.
// Transaksi membawa memo, jadi pindai /transactions (maks 5 halaman,
// 200 transaksi per halaman) — jauh lebih hemat daripada memeriksa
// setiap operasi satu per satu.
let fixture = null;
let nextUrl = `${HORIZON_URL}/transactions?order=desc&limit=200`;
for (let page = 0; page < 5 && !fixture; page++) {
  const res = await fetch(nextUrl, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Horizon ${res.status} saat memindai transaksi`);
  const pageData = await res.json();
  for (const txRec of pageData._embedded.records) {
    if (txRec.memo_type !== 'text' || !txRec.memo) continue;
    const ops = await horizonGet(`/transactions/${txRec.hash}/operations`);
    const pay = ops._embedded.records.find(
      (o) => o.type === 'payment' && o.asset_type === 'native'
    );
    if (pay) {
      fixture = { to: pay.to, memo: txRec.memo, amount: pay.amount, hash: txRec.hash };
      break;
    }
  }
  nextUrl = pageData._links.next?.href;
  if (!nextUrl) break;
}
if (!fixture) fail('tidak menemukan pembayaran bermemo di 1000 transaksi terakhir testnet');
console.log('Pembayaran nyata dipakai sebagai contoh:');
console.log('  hash  :', fixture.hash);
console.log('  ke    :', fixture.to);
console.log('  memo  :', fixture.memo);
console.log('  jumlah:', fixture.amount, 'XLM');
console.log('  link  :', EXPLORER_TX + fixture.hash);

const found = await findPayment({ seller: fixture.to, memo: fixture.memo, amount: fixture.amount });
if (!found) fail('findPayment() tidak menemukan pembayaran yang jelas-jelas ada di ledger');
if (found.hash !== fixture.hash) fail('findPayment() menemukan hash yang berbeda');
console.log('\nOK — findPayment() menemukan pembayaran yang benar (hash cocok).');

const wrongMemo = await findPayment({ seller: fixture.to, memo: fixture.memo + 'X', amount: fixture.amount });
const wrongAmount = await findPayment({ seller: fixture.to, memo: fixture.memo, amount: '999999.5' });
console.log('  memo salah  :', wrongMemo ? 'KETEMU (SALAH!)' : 'tidak ketemu ✓');
console.log('  jumlah salah:', wrongAmount ? 'KETEMU (SALAH!)' : 'tidak ketemu ✓');
if (wrongMemo || wrongAmount) fail('verifikasi terlalu longgar');

console.log('\n=== SEMUA UJI LULUS ✓ ===');
console.log(JSON.stringify({ fixture, verifiedHash: found.hash }, null, 2));
