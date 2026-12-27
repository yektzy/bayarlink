# vendor/

Pustaka JavaScript yang dipakai aplikasi, di-vendor langsung di repo supaya
demo berjalan dari GitHub Pages tanpa dependensi CDN eksternal.

- `stellar-sdk.min.js` — `@stellar/stellar-sdk` **12.3.0** (lisensi Apache-2.0),
  diambil dari `node_modules/@stellar/stellar-sdk/dist/stellar-sdk.min.js`.
  Mengekspos global `StellarSdk` di browser.
- `qrcode.min.js` — `qrcode-generator` **1.4.4** (lisensi MIT),
  diambil dari https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js.
  Mengekspos global `qrcode`. Dipakai untuk QR link bayar (opsional —
  kalau gagal dimuat, link tetap bisa dipakai).

Untuk memperbarui versi: ganti file-file ini dengan build `dist`/`min.js`
dari versi yang diinginkan, lalu jalankan ulang `tests/browser-test.mjs`
dan `tests/verify-readonly.mjs` (skrip uji Node memakai SDK versi yang
sama dari npm — samakan versinya).
