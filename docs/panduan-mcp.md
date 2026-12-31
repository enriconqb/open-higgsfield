# Pakai Vicend lewat MCP

Vicend punya server MCP di `/mcp`. Klien yang mendukung remote MCP bisa daftar model, mulai generate, dan membaca job tanpa membuka studio.

Generate MCP memakai kunci platform tersimpan (OpenRouter atau Higgsfield) untuk model platform. Jika Google Flow sudah terhubung, `vicend_list_models` juga menampilkan id `google-flow/...` milik akun itu, dan token boleh menjalankannya. Connect Google Flow, galeri, tim, dan pengaturan akun tetap di studio. Di host Ubuntu, generate Flow masih membutuhkan Flow helper di PC Windows.

## Yang dibutuhkan

- Host publik HTTPS di port 443. Contoh produksi: `https://vicend.vitech.asia/mcp`.
- API token Vicend dengan scope Read jobs dan Start generations.
- Klien yang bisa POST JSON-RPC dan mengirim header `Authorization: Bearer vic_...`.

`localhost` hanya untuk uji di mesin yang sama. Klien di internet tidak menjangkau host lokal.

## Langkah

1. Login Vicend. Pilih workspace Personal atau tim.
2. Buka API tokens. Salin **MCP URL**.
3. Buat token. Salin nilai `vic_...` sekali, sebelum kotak ditutup.
4. Di klien MCP, isi URL `https://<host-vicend>/mcp`.
5. Authentication tanpa login Vicend. Header: `Authorization` = `Bearer vic_...`.
6. Panggil tool berurutan: `vicend_list_models`, `vicend_generate`, lalu `vicend_job` sampai status selesai atau gagal.

`vicend_whoami` menjawab username, label token, dan workspace.

Job tercatat di akun pemilik token. Hasil yang selesai bisa dicek di galeri Vicend.

## Tool

| Tool | Fungsi |
| --- | --- |
| `vicend_whoami` | Siapa pemilik token, dan workspace-nya |
| `vicend_list_models` | Model gambar, video, atau audio yang bisa dijalankan token itu |
| `vicend_generate` | Mulai satu generate. Wajib `model` dan `prompt` |
| `vicend_job` | Baca satu job lewat `requestId` |

## Claude

Langkah khusus claude.ai ada di [panduan Claude](./panduan-plugin-claude.md).
