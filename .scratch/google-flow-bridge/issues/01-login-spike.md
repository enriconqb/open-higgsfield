# 01: Spike login Google di server

Type: task
Status: ready-for-human

**Pertanyaan:** bisakah seseorang menyelesaikan login Google dan membuka **Google Flow** dari Chrome yang berjalan di server?

Server tes: server develop. Hasilnya hanya mewakili produksi kalau produksi memakai mesin atau IP internet yang sama.

## Langkah

1. Salin `scripts/flow-login-spike.sh` ke server.
2. `sudo bash flow-login-spike.sh install`, tinjau daftar paket, lalu ketik `PASANG`.
3. `sudo bash flow-login-spike.sh start`, lalu ikuti petunjuk tunnel yang tampil.
4. Login sendiri dengan akun Google cadangan yang punya akses Flow. Jangan tekan Generate.
5. `sudo bash flow-login-spike.sh restart-chrome`, lalu cek apakah masih login. Ulangi beberapa jam kemudian.
6. `stop` untuk berhenti, `clean` untuk menghapus user dan sesi Google.

Kalau Google menolak login, catat pesannya dan berhenti. Jangan mengakali deteksinya.

## Hasil

- [ ] Login dan 2FA selesai
- [ ] Flow terbuka dan sisa **Flow credits** terlihat
- [ ] Masih login setelah Chrome dibuka ulang
- [ ] Masih login setelah beberapa jam
- Pesan penolakan, kalau ada:
