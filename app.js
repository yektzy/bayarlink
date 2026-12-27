/* BayarLink — link bayar XLM di Stellar Testnet.
 *
 * Cara kerja:
 *  1. Penjual mengisi alamat Stellar, nama barang, dan harga XLM.
 *     Aplikasi membuat link bayar berisi: alamat penjual (to), jumlah (amount),
 *     dan kode pembayaran unik (memo). Tidak ada data yang disimpan di server —
 *     semuanya ada di URL link itu sendiri.
 *  2. Pembeli membuka link, menghubungkan Freighter, lalu membayar.
 *     Transaksi Stellar dibuat dengan memo = kode pembayaran, jadi pembayaran
 *     itu bisa dikenali di ledger.
 *  3. Status link dicek langsung ke Horizon: cari transaksi ke alamat penjual
 *     yang memonya cocok, lalu pastikan operasinya adalah pembayaran XLM
 *     dengan jumlah yang sama. Kalau ketemu → LUNAS.
 *
 * Semua pembacaan memakai Horizon testnet publik. Tidak ada backend,
 * tidak ada kunci privat yang disentuh aplikasi ini.
 *
 * Catatan: seluruh kode dibungkus IIFE supaya tidak ada nama yang bocor
 * ke `window` — penting karena ekstensi Freighter menyuntikkan
 * `window.freighterApi` sendiri; menimpa nama itu akan merusak integrasi.
 */
(function () {
'use strict';

const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015';
const EXPLORER_TX = 'https://stellar.expert/explorer/testnet/tx/';
const FREIGHTER_URL = 'https://www.freighter.app/';
const POLL_MS = 15000;

/* ---------- util ---------- */

const $ = (id) => document.getElementById(id);

function show(el) { el.classList.remove('hidden'); }
function hide(el) { el.classList.add('hidden'); }

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function shortAddr(addr) {
  return addr ? addr.slice(0, 6) + '…' + addr.slice(-4) : '';
}

/** Normalisasi jumlah XLM: string desimal, maks 7 digit di belakang koma. */
function normalizeAmount(raw) {
  const s = String(raw).trim();
  if (!/^\d+(\.\d{1,7})?$/.test(s)) return null;
  const [w, f = ''] = s.split('.');
  const frac = (f + '0000000').slice(0, 7).replace(/0+$/, '');
  const out = frac ? `${w}.${frac}` : w;
  return Number(out) > 0 ? out : null;
}

/** Jumlah XLM (string) → stroops (BigInt), untuk perbandingan yang persis. */
function toStroops(str) {
  const [w, f = ''] = String(str).split('.');
  return BigInt(w) * 10000000n + BigInt((f + '0000000').slice(0, 7));
}

/** Kode pembayaran unik, mis. BL-K7M2QX (memo teks, maks 28 byte). */
function makeMemo() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  const buf = new Uint32Array(6);
  crypto.getRandomValues(buf);
  for (let i = 0; i < 6; i++) code += alphabet[buf[i] % alphabet.length];
  return `BL-${code}`;
}

function payLinkUrl({ to, amount, memo, item, note }) {
  const base = `${location.origin}${location.pathname}`;
  const q = new URLSearchParams({ to, amount, memo });
  if (item) q.set('item', item);
  if (note) q.set('note', note);
  return `${base}?${q.toString()}`;
}

function parsePayParams(search) {
  const q = new URLSearchParams(search);
  return {
    to: q.get('to') || '',
    amount: q.get('amount') || '',
    memo: q.get('memo') || '',
    item: q.get('item') || '',
    note: q.get('note') || '',
  };
}

async function horizonGet(path) {
  const res = await fetch(`${HORIZON_URL}${path}`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    const err = new Error(`Horizon ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

function sdk() {
  if (typeof StellarSdk === 'undefined') {
    throw new Error('Pustaka Stellar SDK gagal dimuat. Periksa koneksi internet lalu muat ulang halaman.');
  }
  return StellarSdk;
}

/* ---------- Freighter ---------- */

/** Objek API yang disuntikkan ekstensi Freighter (null kalau belum terpasang). */
function getFreighterApi() {
  const api = window.freighterApi;
  if (!api || typeof api.getPublicKey !== 'function' || typeof api.signTransaction !== 'function') {
    return null;
  }
  return api;
}

async function getFreighterPublicKey() {
  const api = getFreighterApi();
  if (!api) {
    throw new Error(
      `Freighter belum terpasang. Pasang dulu dompet Freighter (${FREIGHTER_URL}), lalu muat ulang halaman ini.`
    );
  }
  try {
    if (typeof api.requestAccess === 'function') await api.requestAccess();
    return await api.getPublicKey();
  } catch (e) {
    if (e && /rejected|denied|user/i.test(e.message || '')) {
      throw new Error('Kamu menolak koneksi di Freighter. Coba lagi dan tekan Allow / Izinkan.');
    }
    throw e;
  }
}

async function signWithFreighter(xdr) {
  const api = getFreighterApi();
  if (!api) throw new Error('Freighter belum terpasang.');
  const out = await api.signTransaction(xdr, {
    networkPassphrase: NETWORK_PASSPHRASE,
  });
  // Freighter versi baru mengembalikan { signedTxXdr }, versi lama string langsung.
  if (typeof out === 'string') return out;
  if (out && out.signedTxXdr) return out.signedTxXdr;
  throw new Error('Freighter tidak mengembalikan transaksi yang ditandatangani.');
}

/* ---------- Verifikasi pembayaran di ledger ---------- */

/**
 * Cari pembayaran yang cocok dengan link: transaksi ke alamat penjual yang
 * memonya sama, dengan operasi payment XLM sejumlah yang sama.
 * Mengembalikan detail pembayaran, atau null kalau belum ada.
 */
async function findPayment({ seller, memo, amount }) {
  const txs = await horizonGet(
    `/accounts/${seller}/transactions?order=desc&limit=30`
  );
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
        return {
          hash: tx.hash,
          createdAt: tx.created_at,
          from: op.from,
          amount: op.amount,
          ledger: tx.ledger,
        };
      }
    }
  }
  return null;
}

/* ---------- View: Buat Link ---------- */

function initCreateView() {
  $('btn-fill-seller').addEventListener('click', async () => {
    const btn = $('btn-fill-seller');
    btn.disabled = true;
    try {
      $('seller-address').value = await getFreighterPublicKey();
    } catch (e) {
      alert(e.message || 'Gagal menghubungkan Freighter.');
    } finally {
      btn.disabled = false;
    }
  });

  $('create-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const errEl = $('create-error');
    hide(errEl);
    const S = sdk();

    const seller = $('seller-address').value.trim();
    const item = $('item-name').value.trim();
    const amount = normalizeAmount($('amount').value);
    const note = $('note').value.trim();

    if (!S.StrKey.isValidEd25519PublicKey(seller)) {
      errEl.textContent = 'Alamat Stellar penjual tidak valid. Alamat publik diawali huruf G dan panjang 56 karakter.';
      show(errEl);
      return;
    }
    if (!item) {
      errEl.textContent = 'Isi dulu nama barang / pesanannya.';
      show(errEl);
      return;
    }
    if (!amount) {
      errEl.textContent = 'Harga tidak valid. Pakai angka, contoh: 12.5 (maks 7 angka desimal).';
      show(errEl);
      return;
    }

    const memo = makeMemo();
    const link = payLinkUrl({ to: seller, amount, memo, item, note });

    $('memo-code').textContent = memo;
    $('pay-link').value = link;
    show($('link-result'));

    // QR (opsional — kalau pustaka QR gagal dimuat, link tetap bisa dipakai).
    const qrBox = $('qr-box');
    qrBox.innerHTML = '';
    try {
      if (typeof qrcode !== 'undefined') {
        const qr = qrcode(0, 'M');
        qr.addData(link);
        qr.make();
        qrBox.innerHTML = qr.createImgTag(4, 0);
        show(qrBox);
      } else {
        hide(qrBox);
      }
    } catch (e) {
      hide(qrBox);
    }

    $('pay-link').focus();
    $('pay-link').select();
  });

  $('btn-copy').addEventListener('click', async () => {
    const link = $('pay-link').value;
    try {
      await navigator.clipboard.writeText(link);
      $('btn-copy').textContent = 'Disalin ✓';
    } catch (e) {
      $('pay-link').select();
      document.execCommand('copy');
      $('btn-copy').textContent = 'Disalin ✓';
    }
    setTimeout(() => { $('btn-copy').textContent = 'Salin Link'; }, 2000);
  });

  $('btn-open-status').addEventListener('click', () => {
    switchTab('status');
    $('status-link').value = $('pay-link').value;
    $('status-form').requestSubmit();
  });
}

/* ---------- View: Bayar ---------- */

let payCtx = null;

function initPayView(params) {
  const details = $('pay-details');
  const result = $('pay-result');
  hide(result);

  const S = sdk();
  const amount = normalizeAmount(params.amount);
  const valid =
    S.StrKey.isValidEd25519PublicKey(params.to) &&
    amount &&
    params.memo &&
    new TextEncoder().encode(params.memo).length <= 28;

  if (!valid) {
    details.innerHTML = '<p class="error">Link bayar ini tidak lengkap atau tidak valid. ' +
      'Minta penjual kirim ulang linknya.</p>';
    hide($('pay-actions'));
    return;
  }

  payCtx = { ...params, amount };
  details.innerHTML = `
    <div class="row"><span>Barang</span><span class="value">${escapeHtml(params.item || '(tanpa nama)')}</span></div>
    <div class="row"><span>Jumlah bayar</span><span class="value pay-amount">${escapeHtml(amount)} XLM</span></div>
    <div class="row"><span>Penjual</span><span class="value">${escapeHtml(shortAddr(params.to))}</span></div>
    <div class="row"><span>Kode bayar</span><span class="value">${escapeHtml(params.memo)}</span></div>
    ${params.note ? `<div class="row"><span>Catatan</span><span class="value">${escapeHtml(params.note)}</span></div>` : ''}`;

  $('btn-connect').addEventListener('click', async () => {
    const btn = $('btn-connect');
    btn.disabled = true;
    try {
      const pub = await getFreighterPublicKey();
      payCtx.buyer = pub;
      const server = new S.Horizon.Server(HORIZON_URL);
      let balance = '—';
      try {
        const acc = await server.loadAccount(pub);
        const native = acc.balances.find((b) => b.asset_type === 'native');
        balance = native ? `${native.balance} XLM` : '0 XLM';
      } catch (e) {
        balance = 'akun belum aktif di testnet';
      }
      const info = $('buyer-info');
      info.innerHTML = `Dompet: <strong>${escapeHtml(shortAddr(pub))}</strong><br>Saldo: <strong>${escapeHtml(balance)}</strong>`;
      show(info);
      hide(btn);
      const payBtn = $('btn-pay');
      payBtn.textContent = `Bayar ${amount} XLM`;
      show(payBtn);
    } catch (e) {
      alert(e.message || 'Gagal menghubungkan Freighter.');
      btn.disabled = false;
    }
  });

  $('btn-pay').addEventListener('click', async () => {
    const btn = $('btn-pay');
    btn.disabled = true;
    hide(result);
    try {
      const server = new S.Horizon.Server(HORIZON_URL);
      const account = await server.loadAccount(payCtx.buyer);
      const tx = new S.TransactionBuilder(account, {
        fee: S.BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(S.Operation.payment({
          destination: payCtx.to,
          asset: S.Asset.native(),
          amount: payCtx.amount,
        }))
        .addMemo(S.Memo.text(payCtx.memo))
        .setTimeout(60)
        .build();

      const signedXdr = await signWithFreighter(tx.toXDR());
      const parsed = S.TransactionBuilder.fromXDR(signedXdr, NETWORK_PASSPHRASE);
      const res = await server.submitTransaction(parsed);

      const statusLink = payLinkUrl({
        to: payCtx.to, amount: payCtx.amount, memo: payCtx.memo,
      });
      result.innerHTML = `
        <div class="status-paid">
          <h3>✓ Pembayaran terkirim</h3>
          <p><strong>${escapeHtml(payCtx.amount)} XLM</strong> sudah dibayar ke penjual.</p>
          <p>Hash transaksi:<br><span class="kv">${escapeHtml(res.hash)}</span></p>
          <p><a href="${EXPLORER_TX}${res.hash}" target="_blank" rel="noopener">Lihat di Stellar Explorer →</a></p>
          <p class="hint">Penjual bisa memverifikasi lewat halaman status dengan kode <strong>${escapeHtml(payCtx.memo)}</strong>.</p>
        </div>`;
      show(result);
      hide($('pay-actions'));
    } catch (e) {
      const msg = (e && e.message) || '';
      let friendly = 'Pembayaran gagal: ' + msg;
      if (/rejected|denied|user/i.test(msg)) friendly = 'Pembayaran dibatalkan di Freighter.';
      else if (e && e.response && e.response.data && e.response.data.extras) {
        const codes = (e.response.data.extras.result_codes || {});
        if (codes.transaction === 'tx_insufficient_balance' || codes.operations) {
          friendly = 'Saldo XLM tidak cukup (butuh harga + fee jaringan 0,00001 XLM). Minta XLM testnet di Stellar Laboratory (Friendbot).';
        }
      } else if (/not found|404/i.test(msg)) {
        friendly = 'Akun pembeli belum aktif di testnet. Minta XLM testnet dulu di Stellar Laboratory (Friendbot).';
      }
      result.innerHTML = `<p class="error">${escapeHtml(friendly)}</p>`;
      show(result);
      btn.disabled = false;
    }
  });
}

/* ---------- View: Cek Status ---------- */

let pollTimer = null;

function stopPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
}

async function runStatusCheck({ seller, memo, amount }) {
  const result = $('status-result');
  const errEl = $('status-error');
  hide(errEl);
  result.innerHTML = '<p class="muted">Mengecek ledger Stellar…</p>';
  show(result);

  try {
    // Pastikan alamat penjual sudah aktif di testnet.
    await horizonGet(`/accounts/${seller}`);
  } catch (e) {
    if (e.status === 404) {
      errEl.textContent = 'Alamat penjual belum aktif di testnet (belum pernah didanai). ' +
        'Minta XLM testnet dulu lewat Stellar Laboratory (Friendbot).';
    } else {
      errEl.textContent = 'Tidak bisa menghubungi Horizon testnet. Coba lagi sebentar lagi.';
    }
    show(errEl);
    hide(result);
    return false;
  }

  try {
    const found = await findPayment({ seller, memo, amount });
    const now = new Date().toLocaleTimeString('id-ID');
    if (found) {
      stopPolling();
      result.innerHTML = `
        <div class="status-paid">
          <h3>✓ LUNAS</h3>
          <p>Pembayaran <strong>${escapeHtml(found.amount)} XLM</strong> dengan kode
            <strong>${escapeHtml(memo)}</strong> sudah terkonfirmasi di ledger.</p>
          <p>Dibayar oleh: <span class="kv">${escapeHtml(found.from)}</span></p>
          <p>Waktu: ${escapeHtml(new Date(found.createdAt).toLocaleString('id-ID'))}
            · Ledger #${escapeHtml(String(found.ledger))}</p>
          <p>Hash transaksi:<br><span class="kv">${escapeHtml(found.hash)}</span></p>
          <p><a href="${EXPLORER_TX}${found.hash}" target="_blank" rel="noopener">Lihat di Stellar Explorer →</a></p>
        </div>
        <p class="hint">Dicek terakhir ${escapeHtml(now)} WIB.</p>`;
    } else {
      result.innerHTML = `
        <div class="status-unpaid">
          <h3>Belum dibayar</h3>
          <p>Belum ada pembayaran <strong>${escapeHtml(amount)} XLM</strong> dengan kode
            <strong>${escapeHtml(memo)}</strong> ke alamat ini di ledger.</p>
          <p>Halaman ini mengecek ulang otomatis setiap 15 detik.</p>
        </div>
        <p class="hint">Dicek terakhir ${escapeHtml(now)} WIB.</p>`;
    }
    show(result);
    return !!found;
  } catch (e) {
    errEl.textContent = 'Tidak bisa menghubungi Horizon testnet. Coba lagi sebentar lagi.';
    show(errEl);
    return false;
  }
}

function initStatusView() {
  $('status-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const errEl = $('status-error');
    hide(errEl);
    const S = sdk();

    let seller = $('status-seller').value.trim();
    let memo = $('status-memo').value.trim();
    let amount = normalizeAmount($('status-amount').value);

    const pasted = $('status-link').value.trim();
    if (pasted) {
      try {
        const u = new URL(pasted);
        const p = parsePayParams(u.search);
        if (p.to) seller = p.to;
        if (p.memo) memo = p.memo;
        if (p.amount) amount = normalizeAmount(p.amount);
      } catch (e) {
        errEl.textContent = 'Link yang ditempel tidak bisa dibaca. Pastikan itu link bayar BayarLink yang lengkap.';
        show(errEl);
        return;
      }
    }

    if (!S.StrKey.isValidEd25519PublicKey(seller)) {
      errEl.textContent = 'Alamat Stellar penjual tidak valid.';
      show(errEl);
      return;
    }
    if (!memo) {
      errEl.textContent = 'Isi kode pembayaran (memo), contoh: BL-A1B2C3.';
      show(errEl);
      return;
    }
    if (!amount) {
      errEl.textContent = 'Jumlah XLM tidak valid.';
      show(errEl);
      return;
    }

    const ctx = { seller, memo, amount };
    stopPolling();
    runStatusCheck(ctx).then((paid) => {
      if (!paid) {
        pollTimer = setInterval(() => {
          runStatusCheck(ctx).then((p) => { if (p) stopPolling(); });
        }, POLL_MS);
      }
    });
  });
}

/* ---------- Tabs & routing ---------- */

function switchTab(name) {
  document.querySelectorAll('.tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.tab === name);
  });
  $('create-view').classList.toggle('hidden', name !== 'create');
  $('status-view').classList.toggle('hidden', name !== 'status');
  if (name !== 'status') stopPolling();
}

document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.tab').forEach((t) => {
    t.addEventListener('click', () => switchTab(t.dataset.tab));
  });

  try {
    sdk();
  } catch (e) {
    document.querySelector('main').insertAdjacentHTML('afterbegin',
      `<p class="error">${escapeHtml(e.message)}</p>`);
    return;
  }

  const params = parsePayParams(location.search);
  if (params.to) {
    // Mode bayar: sembunyikan tab utama, tampilkan halaman bayar.
    hide($('main-tabs'));
    hide($('create-view'));
    hide($('status-view'));
    show($('pay-view'));
    initPayView(params);
  } else {
    initCreateView();
    initStatusView();
    // Kalau dibuka dengan ?check=... langsung ke tab status.
    const q = new URLSearchParams(location.search);
    if (q.get('check')) switchTab('status');
  }
});


})();
