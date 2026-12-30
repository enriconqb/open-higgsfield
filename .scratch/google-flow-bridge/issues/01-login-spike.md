# 01: Spike login Google di localhost

Type: task
Status: ready-for-human

**Pertanyaan:** bisakah seseorang menyelesaikan login Google dan membuka **Google Flow** dari tampilan Hubungkan yang disematkan di Vicend `localhost:3000`, memakai browser Chromium di PC Windows yang sama? Di PC ini browser itu adalah Microsoft Edge, karena Chrome tidak terpasang.

Tahap ini uji lokal. Spike server tetap di `02-login-spike-server.md`. Jangan tekan Generate.

## Langkah

1. Jalankan Vicend di `http://localhost:3000`.
2. Buka tampilan Hubungkan, lalu tekan **Sign in with Edge**. Jendela Edge biasa terbuka.
3. Login sendiri di jendela itu dengan akun Google yang punya akses Flow. Selesaikan 2FA jika diminta, lalu tutup jendelanya.
4. Pastikan Hubungkan menampilkan "Connected" dan sisa **Flow credits** terlihat.
5. Tutup lalu buka lagi Chrome dengan profil yang sama. Cek apakah masih login. Ulangi beberapa jam kemudian.

Kalau sematan gagal atau Google menolak login, catat pesannya dan berhenti. Jangan membuka jendela browser diam-diam. Jangan mengakali deteksi Google.

## Hasil

- [x] Login selesai di jendela Edge (2026-12-29)
- [x] Edge headless membuka Flow dalam keadaan login dari profil yang sama
- [x] Flow terbuka dan sisa **Flow credits** terlihat
- [x] Masih login setelah browser dibuka ulang
- [ ] Masih login setelah beberapa jam
- Pesan penolakan, kalau ada: 2026-12-29, login di dalam frame ditolak dengan "Couldn't sign you in. This browser or app may not be secure." Login dipindah ke jendela Edge biasa.
