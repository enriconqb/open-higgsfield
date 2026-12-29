Status: ready-for-human

# Jembatan Vicend ke Google Flow

## Problem Statement

User Vicend yang sudah punya akun Google dan **Flow credits** tetap harus generate gambar dan video lewat kunci OpenRouter atau Higgsfield. Mereka ingin mengetik prompt di Vicend, memakai **Google Flow** milik akun Google mereka sendiri, melihat sisa **Flow credits**, model, resolusi, dan hasil di Vicend, tanpa bekerja langsung di situs Flow. Mereka juga ingin tetap bisa memilih **OpenRouter path** jika mau.

## Solution

Vicend menjadi jembatan studio ke **Google Flow**. User login Vicend seperti sekarang, lalu **Connect Google Flow** dengan akun Google miliknya. Login Google terlihat di tampilan Hubungkan. Setelah terhubung, generate image dan video berjalan tersembunyi di browser pada server Vicend, satu profil per user. Hasil disalin ke galeri Vicend. **Flow credits** akun itu yang terpakai. User dapat beralih ke OpenRouter atau Higgsfield. Audio tetap OpenRouter.

Uji pertama berjalan di `localhost:3000` pada PC Windows pengembang. Chrome Flow untuk tahap itu ada di PC yang sama. Produksi tetap memakai browser di server Vicend.

## SOP

1. User login Vicend dengan username dan password.
2. User membuka Hubungkan Google Flow dari studio atau halaman akun.
3. Vicend membuka tampilan Hubungkan yang menampilkan browser login. User menyelesaikan Google dan 2FA di situ.
4. Jika Google menolak login, atau sematan Hubungkan gagal pada uji lokal, Vicend menampilkan error. Tidak ada fallback diam-diam ke jendela Chrome, endpoint privat, atau akun lain.
5. Setelah berhasil, sesi **Google Flow** disimpan terenkripsi. Tampilan Hubungkan ditutup. User kembali ke studio.
6. Vicend membaca sisa **Flow credits**, model yang akun itu boleh pakai, serta resolusi dan durasi yang diizinkan.
7. User memilih sumber **Google Flow** di picker. Image dan video memakai **Flow path**. Tab Audio tampil; generate audio ditolak sampai user beralih ke OpenRouter, dengan pesan dan kontrol untuk beralih.
8. User menulis prompt. V1 boleh melampirkan gambar diam sebagai referensi jika model Flow yang dipilih mendukungnya.
9. Sebelum Generate, Vicend menampilkan perkiraan **Flow credits** dan sisa kredit. Kredit disegarkan saat hubungkan, buka studio, sebelum Generate, dan setelah job selesai atau gagal.
10. Jika **Flow credits** tidak cukup, sesi mati, atau Flow menolak, job gagal dengan alasan jelas. Tidak ada fallback otomatis ke OpenRouter.
11. Satu generate Flow aktif per user; job berikutnya antre. User Vicend yang berbeda boleh generate bersamaan.
12. User dapat membatalkan job antre, dan Vicend mencoba menghentikan job yang sedang berjalan. Jika Flow sudah memotong kredit, Vicend tidak mengarang pengembalian.
13. Hasil gambar atau video disalin ke galeri Vicend, ditandai sebagai Flow. Share dan unduh sama seperti hasil lain.
14. Job Flow masuk usage dengan biaya dalam **Flow credits**, bukan saldo USD tim.
15. Logout Vicend tidak memutus Flow. Putuskan menghapus sesi dan membatalkan antrean Flow user itu; galeri tetap. Hapus akun Vicend yang sudah ada ikut menghapus sesi Flow tanpa tombol baru.
16. API token dan MCP v1 tidak menggerakkan sesi Flow.

## User Stories

1. As a Vicend user, I want to sign in with my username and password as today, so that Flow does not replace Vicend login.
2. As a Vicend user, I want Connect Google Flow as a separate step, so that I can link my own Google account after I am already in Vicend.
3. As a Vicend user, I want the Google login window to be visible, so that I can complete 2FA and captcha myself.
4. As a Vicend user, I want generate to run hidden after I am connected, so that I stay in the Vicend studio.
5. As a Vicend user, I want Vicend to operate my own Google Flow session, so that generation spends my Flow credits.
6. As a Vicend user, I want Vicend not to use another user's Google account, so that credits and results stay on my account.
7. As a Vicend user, I want a superadmin not to operate my Flow session, so that my Google account stays mine.
8. As an active Vicend user, I want to connect Flow myself, so that pending accounts cannot link Google.
9. As a Vicend user, I want Connect Google Flow in the studio and on the account page, so that I can link or check status from either place.
10. As a Vicend user, I want the Flow session stored encrypted until I disconnect, so that I do not log into Google on every generate.
11. As a Vicend user, I want Vicend logout to leave Flow connected, so that signing back into Vicend does not force a new Google login.
12. As a Vicend user, I want Disconnect to delete the stored session and cancel my Flow queue, so that Vicend can no longer operate that Google account.
13. As a Vicend user, I want gallery items to remain after Disconnect, so that copied results are not lost.
14. As a Vicend user, I want deleting my Vicend account to delete my stored Flow session, so that no leftover Google session remains.
15. As a Vicend user, I want a third picker source named Google Flow beside OpenRouter and Higgsfield, so that I can choose the path.
16. As a Vicend user, I want Flow models to be the ones my Google account may use, so that the picker does not offer a model Flow will refuse.
17. As a Vicend user, I want image and video on the Flow path, so that those surfaces can spend Flow credits.
18. As a Vicend user, I want text-to-image on Flow, so that a prompt alone can make a still.
19. As a Vicend user, I want text-to-video on Flow, so that a prompt alone can make a clip.
20. As a Vicend user, I want to attach still images as references when the chosen Flow model supports it, so that image and video can follow my pictures.
21. As a Vicend user, I want video-to-video, extend, and scenebuilder left out of v1, so that the first bridge stays limited to stills, prompts, and clips.
22. As a Vicend user, I want the Audio tab to stay visible on the Flow source, so that audio is not hidden.
23. As a Vicend user, I want audio generate on the Flow source to be refused until I switch to OpenRouter, so that Flow is not asked to do speech.
24. As a Vicend user, I want a clear audio message and a control to switch to OpenRouter, so that I know how to continue.
25. As a Vicend user, I want the Flow path to work without an OpenRouter key, so that Flow credits are enough for Flow generates.
26. As a Vicend user, I want the OpenRouter path to still require the platform key, so that OpenRouter billing stays as today.
27. As a Vicend user, I want remaining Flow credits shown in the studio, so that I know what the Google account can still spend.
28. As a Vicend user, I want allowed resolutions and durations shown for the chosen Flow model, so that I only submit settings Flow accepts.
29. As a Vicend user, I want an estimated Flow credit cost before Generate, so that I can decide before spending.
30. As a Vicend user, I want Flow credits refreshed on connect, studio open, before Generate, and after a job ends, so that the number stays close to Google's.
31. As a Vicend user, I want Generate blocked when Flow credits are insufficient, so that Vicend does not start a job Flow will refuse.
32. As a Vicend user, I want no automatic switch to OpenRouter when Flow credits are short, so that I choose the other path myself.
33. As a Vicend user, I want one running Flow generate per user and a queue for the rest, so that one Google session is not driven by two jobs at once.
34. As a Vicend user, I want other users' Flow generates to run at the same time, so that my queue is not blocked by someone else's job.
35. As a Vicend user, I want OpenRouter generates not to wait in the Flow queue, so that the two paths stay independent.
36. As a Vicend user, I want a dead Google session to fail the job and ask me to Connect Google Flow again, so that login is never opened in secret.
37. As a Vicend user, I want Flow refusals shown with Flow's reason, so that peak hours, plan limits, region, or age blocks are understandable.
38. As a Vicend user, I want a refused Flow job not to fall back to OpenRouter, so that a failure stays on the path I chose.
39. As a Vicend user, I want to cancel a queued Flow job, so that I can drop work I no longer want.
40. As a Vicend user, I want Vicend to try to stop a running Flow job when I cancel, so that a long clip can be abandoned when Flow allows it.
41. As a Vicend user, I want Vicend not to invent a Flow credit refund after cancel, so that the displayed balance stays honest.
42. As a Vicend user, I want finished Flow images and videos copied into the Vicend gallery, so that I do not download them from Flow myself.
43. As a Vicend user, I want Flow results in the same gallery as other jobs, tagged as Flow, so that I can tell the source apart.
44. As a Vicend user, I want to share and download Flow results like other gallery items, so that copied files behave as Vicend media.
45. As a Vicend user, I want Flow jobs recorded in usage with Flow credits, so that spend is visible without converting to team USD.
46. As a team member, I want Flow generates to spend my own Flow credits, so that team OpenRouter balance is not charged.
47. As a team member, I want team credits to keep applying only to OpenRouter or Higgsfield team-key use, so that the two wallets stay separate.
48. As a Vicend user, I want a server Google-login failure to show an error on the Connect view, so that I know the link did not succeed.
49. As a Vicend user, I want Vicend not to switch to private Flow endpoints or another Google account after a login failure, so that the chosen path stays the one I approved.
50. As an API or MCP client, I want v1 generate to keep using the platform key path, so that a machine token cannot drive a stored Google Flow session.
51. As a Vicend user, I want Higgsfield to remain available as today, so that adding Flow does not remove the existing third catalog.
52. As a Vicend user, I want job status shown while Flow is working, so that a hidden generate is still visible in the studio.

## Implementation Decisions

- The Google path that spends **Flow credits** is a **Flow path**: Vicend operates the user's own **Google Flow** session in a controlled browser. Official Gemini API and Vertex AI are a different product and are out of this spec.
- Production keeps the browser on the Vicend server, one isolated profile per Vicend user. If Google blocks server login, the Connect view shows the error; the design does not silently change path.
- Local trial on `localhost:3000` uses Chrome on that same Windows PC, with one browser profile per Vicend user. Local generate stays unbuilt until the local login spike succeeds.
- Google login and 2FA happen in a visible Connect view inside Vicend. On the local trial Google refuses sign-in inside the embed, so the user presses a button that opens a normal Edge window, signs in there, and closes it. Vicend then checks the same profile with headless Edge and shows Connected. Vicend never opens that window on its own. See ADR-0002. After the session is stored, generate is hidden. The user remains in the studio.
- The stored Flow session is encrypted at rest, bound to that Vicend user, and deleted on Disconnect or Vicend account deletion. Vicend logout does not delete it.
- Generate, quote, catalog, and session control stay on the server. The studio browser does not call Google Flow, OpenRouter, or `/api/v1/videos` or `/api/v1/images`.
- New Flow models are not hardcoded as a second list in the UI. The picker reads what the connected Flow session may use for image and video.
- The Flow path does not require an OpenRouter key. The OpenRouter path still does.
- Audio generate is refused while the picker source is Google Flow.
- One Flow worker slot per user; other users may run in parallel. OpenRouter jobs are not placed on the Flow queue.
- Finished media is copied into Vicend storage and gallery. Share and download use the Vicend copy.
- Usage rows for Flow jobs store **Flow credits**, not team USD.
- API tokens and MCP stay on the existing platform-key generate path in v1.
- Database writes, if a later implementation needs them, are handed to a person to run.

## Testing Decisions

- Test external behaviour: connect, disconnect, picker source, credit display, blocked generate, queue, cancel, gallery tag, audio refusal, and API/MCP remaining on the platform-key path.
- Do not treat a live Google login as a required unit test. The local login spike is a human check on the Windows PC that serves `localhost:3000`. The server-login spike is a later human check on the host that will run Vicend in production.
- Studio proof stays on the existing verify-studio gate for UI that does not spend Flow credits. A Flow generate that spends real credits is a human check, not an unattended verify run.
- Prefer existing studio and generation seams: picker source, server generate, gallery, usage, account page.

## Out of Scope

- Official Gemini API or Vertex AI billing
- Spending Flow credits through undocumented private Flow endpoints
- A shared Google account for a team or for the whole studio
- Superadmin operating another user's Flow session
- Login with Google as a replacement for Vicend username and password
- Video-to-video, extend, scenebuilder, Flow Agent, and Flow Tools creation
- Audio generation on Google Flow
- API token or MCP generate on the Flow path
- Automatic fallback from Flow to OpenRouter
- Converting Flow credits into team USD
- A new Delete account button

## Roadmap

1. **Spike login lokal.** On the Windows PC that serves `localhost:3000`, prove a person can complete Google login in the Edge window opened from the Connect view, and that Vicend can then open Flow signed in from the same profile. If Google refuses that window too, stop. Do not build local generate before this spike succeeds.
2. **Connect and session, local.** Connect Google Flow on localhost, encrypted session, Disconnect, logout keeps session, account delete removes session.
3. **Read Flow state, local.** Remaining Flow credits, allowed models, resolutions, durations, refresh points.
4. **Picker and composer, local.** Third source Google Flow, no OpenRouter key required, audio refusal and switch control, still-image references when the model supports them, estimated Flow credit cost.
5. **Generate image and video, local.** Hidden run on the local Chrome profile, status, copy result to gallery, tag Flow.
6. **Failure and cancel, local.** Insufficient credits, dead session, Flow refusal text, cancel, no fallback.
7. **Usage and share, local.** Record Flow credits, share and download from the Vicend copy.
8. **Spike login server.** On the real Vicend host, prove a person can complete Google login and open Flow. If Google refuses, stop and redesign the browser location before building production generate.
9. **Pindah ke server.** Move the Flow browser to the Vicend server, one profile per user, then repeat connect, generate, queue, and gallery on that host.
10. **Hold the line.** API and MCP stay off the Flow session. Higgsfield and OpenRouter keep working.

## Further Notes

Google Flow has no official public API. Driving a signed-in Flow session can break when Flow changes, and Google may refuse or limit automated use. This spec records the product path the user chose; it is not a claim that Google endorses the bridge.

**Flow credits**, Vicend team credits, and OpenRouter cost are three different balances.

Local implementation should not start until the local login spike in roadmap step 1 succeeds. Production implementation should not start until the server login spike in roadmap step 8 succeeds on the host that will run Vicend.
