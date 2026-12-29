# 01: Spike login Google di localhost

Type: task
Status: ready-for-human

**Pertanyaan:** bisakah seseorang menyelesaikan login Google dan membuka **Google Flow** dari tampilan Hubungkan yang disematkan di Vicend `localhost:3000`, memakai browser Chromium di PC Windows yang sama? Di PC ini browser itu adalah Microsoft Edge, karena Chrome tidak terpasang.

Tahap ini uji lokal. Spike server tetap di `02-login-spike-server.md`. Jangan tekan Generate.

## Langkah

1. Jalankan Vicend di `http://localhost:3000`.
2. Buka tampilan Hubungkan yang menampilkan login Google di dalam halaman Vicend.
3. Login sendiri dengan akun Google yang punya akses Flow. Selesaikan 2FA jika diminta.
4. Pastikan Flow terbuka dan sisa **Flow credits** terlihat.
5. Tutup lalu buka lagi Chrome dengan profil yang sama. Cek apakah masih login. Ulangi beberapa jam kemudian.

Kalau sematan gagal atau Google menolak login, catat pesannya dan berhenti. Jangan membuka jendela Chrome diam-diam. Jangan mengakali deteksi Google.

## Hasil

- [ ] Login dan 2FA selesai di tampilan Hubungkan
- [ ] Flow terbuka dan sisa **Flow credits** terlihat
- [ ] Masih login setelah Chrome dibuka ulang
- [ ] Masih login setelah beberapa jam
- Pesan penolakan, kalau ada:
