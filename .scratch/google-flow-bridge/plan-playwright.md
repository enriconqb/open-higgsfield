Status: tahap 0 sampai 3 dan 5 selesai. Tahap 4 sudah ditulis, tetapi mematikan server di tengah job belum diuji.

# Rencana: Vicend memakai akun Google Flow user lewat Playwright

Tanggal: 2026-12-29.

## Tujuan

User login Google satu kali di jendela Edge biasa. Setelah itu Vicend mengirim prompt ke **Google Flow** memakai sesi itu dan menyimpan hasilnya ke galeri. Berjalan di background jika Google menerimanya, dan memakai jendela terlihat jika tidak.

## Kenapa login masih ditolak sebelum tahap 0

- Halaman `signin/rejected` terbuka di Edge headless milik frame, bukan di jendela dari tombol **Sign in with Edge** (diperiksa di proses yang berjalan).
- Profil Vicend belum pernah berisi sesi Google. Login di jendela Edge biasa jadi belum teruji.
- Frame masih bisa diklik dan diketik, sehingga mengajak user login di tempat yang pasti ditolak. Itu cacat desain, jadi frame dihapus.

## Hasil riset

| Proyek | Cara kerja | Pelajaran |
| --- | --- | --- |
| [ffroliva/gflow-cli](https://github.com/ffroliva/gflow-cli) (2.681 bintang, MIT, aktif) | Login di jendela terlihat, lalu sebagian besar perintah headless | Background mungkin, tanpa menyamarkan `HeadlessChrome`. Sebagian perintah tetap perlu jendela |
| [crisng95/flowkit](https://github.com/crisng95/flowkit) (1.241 bintang, MIT) | Ekstensi Chrome memanggil endpoint privat Flow | [Rusak mendadak 22 September 2026](https://github.com/crisng95/flowkit/issues/58), sedangkan klik otomatis di UI tetap jalan |
| [rne09/flow-mcp](https://github.com/rne09/flow-mcp) (MIT) | Node, `playwright-core`, Chrome atau Edge, klik UI | Paling mirip kebutuhan Vicend. Kecil, belum banyak dipakai |
| [munderel/flow-browser](https://github.com/munderel/flow-browser) (MIT) | Python, Playwright, klik UI | Semua selector dikumpulkan di satu berkas |

Batas dari luar:

- Google [bisa menolak login](https://support.google.com/accounts/answer/7675428?hl=en) dari browser yang dikendalikan otomasi atau disematkan.
- Flow bisa menolak generate dengan `PUBLIC_ERROR_UNUSUAL_ACTIVITY`. [Catatan gflow-cli](https://github.com/ffroliva/gflow-cli/blob/HEAD/docs/ACCOUNT_SAFETY.md): sekitar 14 kiriman dalam 10 menit memicu penolakan, dan pemulihannya 30 menit sampai lebih dari 3 jam.
- Kredit dipotong saat generate dimulai, dan [dikembalikan dalam satu jam](https://support.google.com/labs/answer/16353333) jika gagal.
- Tidak ditemukan API resmi yang memakai Flow credits. Gemini API ditagih terpisah.

## Keputusan rancangan

1. **Login:** jendela Edge biasa tanpa Playwright dan tanpa debugger.
2. **Generate:** `playwright-core` dengan Edge yang terpasang, mengklik UI Flow seperti user.
3. **Tidak dipakai:** endpoint privat, token reCAPTCHA buatan sendiri, plugin stealth, pemalsuan user agent, dan layanan pemecah captcha.
4. **Satu profil per user Vicend**, supaya akun Google seseorang tidak terpakai user lain.
5. **Folder profil dipindah** keluar dari `uploads/` dan masuk `.gitignore`, karena berisi sesi Google.

## Tahap

Setiap tahap berhenti jika syarat lulusnya gagal.

### 0. Buktikan login (tanpa kode baru)

User menekan **Sign in with Edge**, login di jendela itu, lalu menutupnya.
**Lulus:** profil berisi sesi Google dan Flow terbuka dalam keadaan login. Jika Google menolak jendela biasa juga, rencana ini berhenti.

### 1. Rapikan Connect

Hapus frame, screencast, dan input jarak jauh dari `local-edge.ts` dan `flow-connect-panel.tsx`. Sisakan status, **Sign in with Edge**, dan **Disconnect**. Pasang `playwright-core`. Pisahkan profil per user.
**Lulus:** setelah jendela ditutup, Vicend menampilkan "Connected" dari pemeriksaan nyata di halaman Flow. User Vicend kedua tetap "Not connected".

### 2. Baca Flow, tanpa generate

Buka Flow lewat Playwright, headless dulu. Baca sisa kredit, model, rasio, dan perkiraan biaya. Semua selector berada di satu berkas.
**Lulus:** angka kredit sama dengan yang terlihat di Flow.

Hasil 2026-12-29, headless, sekitar 7 detik per pembacaan:

- 250 kredit, paket PLUS, sama dengan panel akun Flow.
- Gambar: Nano Banana 2 Lite, 2.1, dan 3. Setelan terpilih (3, x2) memakai 0 kredit.
- Video: Omni 1.2 Flash dan Veo 3.1 - Lite. Setelan terpilih (Omni, 720p, 8 detik, x2) memakai 48 kredit.
- Flow menampilkan biaya hanya untuk setelan yang sedang dipilih, jadi perkiraan untuk setelan lain harus dibaca setelah setelan itu dipasang.
- Model hanya terlihat di dalam project. Akun tanpa project hanya menampilkan kredit.
- `?hl=en` membuat nama tombol berbahasa Inggris, apa pun bahasa akunnya.
- Panel dan mode agen disimpan di server Flow, jadi browser tidak boleh ditutup sebelum simpanannya dibalas.

### 3. Satu gambar, lalu satu video

Jalankan dengan jendela terlihat dulu, lalu ulangi headless. Setiap generate memakai kredit user, jadi user menekan tombolnya sendiri.
**Lulus:** hasil masuk galeri Vicend. Jika headless ditolak, pakai jendela terlihat dan catat hasilnya. Tidak ada penyamaran.

Hasil 2026-12-29, headless, lewat studio di `localhost:3000`:

- Gambar Nano Banana 3, 2K: 33 dan 45 detik sampai masuk galeri, 0 kredit. Dua gambar Nano Banana 2 Lite dalam satu tekan: 21 detik.
- Video Omni 1.2 Flash, 360p, 3 detik: 45 dan 37 detik, masing-masing 3 kredit.
- Tombol Download milik Flow macet di browser ini, jadi berkas diambil dari alamatnya: `=s0` untuk gambar asli, `=m15` untuk video asli. `=m18` adalah salinan yang lebih kecil.
- Server berkas Google bisa lambat atau macet pada satu sambungan. Karena itu berkas diambil per 256 KB, enam bagian sekaligus, dan bagian yang gagal diulang sendiri. Sebelumnya video 720p (3,3 MB) selalu gagal karena diambil utuh.
- Setelah Generate ditekan, id hasil dicatat di `.flow-profiles/<user>/sent-<requestId>.json`. Jika unduhan gagal atau server mati, Vicend mengambil hasil itu lagi tanpa menekan Generate. **Check again** di halaman Google Flow mengulanginya kapan saja. Catatan tetap ada setelah Disconnect.
- Batch gambar yang tetap tidak lengkap setelah semua percobaan disimpan sebagian, tanpa pesan.
- Balasan Flow untuk permintaan generate menyebut ID media yang akan dibuat. Vicend hanya mengambil ID itu, jadi berkas lama atau milik proses lain tidak bisa tertukar.

### 4. Antrean dan kegagalan

Pakai tabel `api_jobs`. Satu job Flow aktif per user. Setelah penolakan "unusual activity", Vicend menunggu 30 menit, juga setelah server mulai ulang. Tidak ada kirim ulang otomatis.
**Lulus:** aturan di model formal juga lolos terhadap kode sungguhan, termasuk saat server dimatikan di tengah job.

### 5. Picker dan composer

Tambah sumber **Google Flow** di picker, sesuai spec. `pnpm verify:studio` harus lolos tanpa menekan Generate.

Sisa kredit tampil di bilah atas, di antara kunci atau saldo tim dan nama akun. Angkanya dibaca setelah Flow menerima generate, dan lagi saat studio dibuka jika umurnya lebih dari 5 menit. Tab kedua untuk membacanya baru dibuka setelah setelan Flow dikembalikan. Jika lebih awal, setelan user tertimpa.

### 6. Lampiran gambar

- Untuk video, panel **+** meminta mode dulu: **Frames** (Start dan End) atau **References**. Hanya gambar pada mode terpilih yang dikirim. Gambar mode lain tetap disimpan. Model gambar langsung memakai referensi.
- End tanpa Start mematikan Generate, sama seperti di Flow.
- Batas referensi: Nano Banana 3 14, model gambar lain 10, Omni 10, Veo 3. Google hanya menyebut angka 14 (support.google.com/flow/answer/16729550). Angka lain berasal dari dokumentasi useapi.net.
- Pertanyaan Google tentang hak atas gambar ditanyakan sekali di Vicend. Jawabannya berlaku untuk akun yang sedang tersambung, dan hilang saat Disconnect atau sesi Google berakhir.
- Gambar diunggah dengan nama unik, dipilih lewat nama itu, dan jumlahnya dihitung sebelum Generate. Gambar yang diunggah tetap ada di project Flow milik user.

**Hasil 29 Desember 2026:** Nano Banana 3 dengan 14 referensi dan Nano Banana 2.1 dengan 10 referensi, 0 kredit, semua gambar muncul di hasil. Omni 1.2 Flash 360p 3 detik dengan Start dan End, lalu dengan 2 referensi, masing-masing 3 kredit. Belum diuji: Veo dengan lampiran, Nano Banana 2 Lite dengan 10 referensi, Omni dengan 10 referensi.

Server produksi tetap menunggu spike di `issues/02-login-spike-server.md`.

## Verifikasi

**Model formal rancangan** (`formal/FlowSession.tla`, dijalankan dengan `node .scratch/google-flow-bridge/formal/run.mjs`): lolos untuk 3 job dan 751.588 keadaan berbeda. Jaminan bahwa setiap job berakhir lolos untuk 2 job dan 28.540 keadaan. Begitu juga jaminan bahwa hasil yang sudah diberi id oleh Flow sampai ke galeri, kecuali Flow menolak atau pengguna memutus sambungan. Hasil satu batch dihitung sebagai satu. Keduanya menganggap server pada akhirnya tetap hidup; yang kedua juga menganggap pengguna menekan Check again Google selesai membuat hasilnya, dan unduhan akhirnya berhasil.

| Janji | Penjaga yang jika dihapus membuat pemeriksaan gagal |
| --- | --- |
| Profil tidak pernah dibuka dua browser | Satu antrean per user, termasuk untuk Disconnect |
| Generate ditekan paling banyak sekali per job | Job yang terputus ditutup, tidak dikirim ulang |
| Tidak ada generate setelah user meminta Disconnect | Permintaan dicatat dan diperiksa tepat sebelum menekan |
| Tidak ada generate saat Flow sedang menolak | Jeda disimpan di disk, juga setelah Disconnect |
| Tidak ada generate di atas harga pada tombol | Harga Flow dibandingkan tepat sebelum menekan |
| Hasil selalu milik job itu sendiri | ID media dari balasan Flow |
| Hanya gambar milik job itu yang ikut terkirim | Isi kotak prompt diperiksa sebelum menekan |
| Tidak ada unggahan tanpa persetujuan hak gambar dari pemilik akun itu | Persetujuan diperiksa sebelum unggah dan dihapus saat sesi berakhir |
| "completed" berarti ada di galeri | Galeri dibaca ulang sebelum status ditulis |
| Hasil yang sudah tersimpan tidak ditandai gagal | Berkas dicatat di job sebelum masuk galeri |
| Setiap job berakhir | Job yang tidak diikuti ditutup saat studio dibuka |

Model ini memeriksa rancangan, bukan kode. Asumsinya ditulis di awal berkas model. Model tidak mencakup perilaku Google, selector UI, atau pemisahan antar-user.

**Uji di PC ini:** cookie dari jendela Edge biasa terbaca oleh Playwright, baik terlihat maupun headless. Browser kedua di profil yang sama ditolak. Uji ini memakai situs lokal, bukan Google.

## Risiko

- [Ketentuan Google](https://policies.google.com/terms) melarang melewati sistem perlindungannya dan memperbolehkan penangguhan akun. Halaman Flow yang dibaca tidak menyebut otomasi, jadi izinnya tidak jelas. Pakai akun Google cadangan untuk uji.
- UI Flow bisa berubah kapan saja dan merusak selector.
- Sesi Google bisa kedaluwarsa, lalu user harus login ulang di jendela Edge.
