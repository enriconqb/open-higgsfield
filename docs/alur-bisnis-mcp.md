# Alur bisnis MCP Vicend

MCP Vicend dipakai supaya AI atau skrip bisa generate gambar, video, atau audio di akun Vicend tanpa membuka studio. Hasil dan biaya tetap tercatat di akun pemilik token.

MCP tidak mengganti studio. Connect Google Flow, galeri, tim, dan pengaturan akun tetap dikerjakan orang di Vicend. Setelah Flow terhubung, token boleh menjalankan model `google-flow/...` yang tampil di daftar.

## Siapa melakukan apa

| Peran | Tugas |
| --- | --- |
| Pemilik akun Vicend | Login, pilih workspace, buat API token, simpan token |
| Klien MCP | Memanggil `/mcp` dengan token itu |
| Vicend | Menjalankan generate lewat kunci platform atau sesi Google Flow yang sudah terhubung, menyimpan job, mengembalikan status dan URL hasil |

## Alur dari awal sampai hasil

1. Orang login ke Vicend.
2. Orang memilih workspace Personal atau tim. Token mengikuti workspace yang aktif saat dibuat.
3. Orang membuka API tokens, menyalin **MCP URL** (`/mcp`), lalu membuat token dengan scope Read jobs dan Start generations.
4. Token `vic_...` disalin sekali. Nilai itu tidak ditampilkan lagi.
5. Klien MCP dipasang dengan URL `https://vicend.vitech.asia/mcp` dan header `Authorization: Bearer vic_...`.
6. Klien memanggil `vicend_whoami` bila perlu memastikan akun dan workspace.
7. Klien memanggil `vicend_list_models` untuk memilih model gambar, video, atau audio.
8. Klien memanggil `vicend_generate` dengan `model` dan `prompt`. Vicend mengembalikan `requestId`.
9. Klien memanggil `vicend_job` dengan `requestId` sampai status `completed` atau `failed`.
10. Jika selesai, jawaban job berisi URL hasil. Orang juga bisa melihat job itu di galeri Vicend.

## Yang boleh dan yang tidak

Boleh:
- Generate model OpenRouter atau Higgsfield yang tampil di `vicend_list_models`
- Generate model `google-flow/...` yang tampil di daftar itu, setelah Google Flow terhubung
- Generate berulang, masing-masing dengan `requestId` sendiri
- Memakai klien MCP mana pun yang mendukung remote MCP dan header Bearer

Tidak boleh lewat MCP:
- Connect Google Flow
- Mengatur galeri, favorit, arsip, tim, atau kata sandi
- Memakai token tanpa scope yang sesuai

## Syarat supaya jalan

- Host publik HTTPS port 443. Produksi: `https://vicend.vitech.asia/mcp`
- Token aktif, belum dicabut, dan belum kedaluwarsa
- Kunci platform tersimpan di akun pemilik token, untuk model OpenRouter atau Higgsfield
- Google Flow terhubung di studio, untuk model `google-flow/...`. Di host Ubuntu, Flow helper di PC Windows harus berjalan
- Klien mengirim JSON-RPC POST, bukan membuka URL itu di browser

## Jika gagal

| Gejala | Yang dicek |
| --- | --- |
| Tool ditolak | Header `Authorization` ada, diawali `Bearer `, token belum dicabut |
| Model tidak ada | Panggil `vicend_list_models` lagi. Pakai id dari daftar itu, termasuk `google-flow/...` bila ada |
| Flow belum terhubung atau helper mati | Baca `error`. Minta orang menghubungkan Google Flow atau menyalakan Flow helper di studio |
| Job gagal | Baca `error` di `vicend_job`. Cek kunci platform, sesi Flow, dan kuota |
| Claude tidak menjangkau | URL harus HTTPS 443. `localhost` tidak terlihat dari Claude |

## Claude

Langkah layar claude.ai ada di [panduan Claude](./panduan-plugin-claude.md). Klien lain mengikuti langkah yang sama: URL `/mcp` plus Bearer token. Panduan umum ada di [panduan MCP](./panduan-mcp.md).
