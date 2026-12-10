Status: ready-for-agent

# Model roster OpenRouter

## Problem Statement

Model baru yang sudah ada di OpenRouter tidak muncul di picker studio sampai seseorang menambahkannya ke katalog. Model yang belum punya pengaturan khusus tidak bisa dipilih, dan generate menolaknya sebagai model yang tidak dikenal. Pengguna ingin model baru langsung bisa dipilih, dengan kontrol bersama, tanpa menambah entri secara manual.

## Solution

Studio menyimpan satu **model roster** bersama. Picker membacanya. Kalau roster terakhir sudah berumur 24 jam, server mengambil daftar OpenRouter sekali lalu menyimpan hasilnya. Superadmin dapat menyegarkan roster yang sama dari blok Model Management di panel admin yang sudah ada.

Slug yang sudah punya **tuned entry** tetap memakai entri itu. Slug lain dengan **surface** image, video, atau audio menjadi **default entry** dan bisa di-generate. Model tanpa surface yang jelas, model chat, dan model yang sudah tidak ditawarkan OpenRouter tidak masuk picker. Job yang sudah tersimpan tidak diubah.

## User Stories

1. As a studio user, I want a new OpenRouter image model to appear in the picker after the roster refreshes, so that I can select it without waiting for a catalog edit.
2. As a studio user, I want a new OpenRouter video model to appear the same way, so that video models are not a special manual list.
3. As a studio user, I want a new OpenRouter audio model to appear the same way, so that speech models are not a special manual list.
4. As a studio user, I want a model I have not seen before to use the shared controls for its surface, so that I can generate without a tuned setup.
5. As a studio user, I want an image default entry to offer the existing aspect ratios and 1K, 2K, and 4K, so that unspecified image models stay consistent with today's image defaults.
6. As a studio user, I want a video default entry to offer 480p, 720p, and 1080p, defaulting to 720p, so that I have a quality choice on an unspecified video model.
7. As a studio user, I want a video default entry to offer duration from 4 to 30 seconds, defaulting to 5, so that short clips work without a tuned duration range.
8. As a studio user, I want an audio default entry to offer mp3 output and no voice list, so that unspecified speech models stay minimal.
9. As a studio user, I want a slug that already has a tuned entry to keep that entry's controls, so that a refresh does not flatten models the studio already knows.
10. As a studio user, I want only one picker row for a slug that has a tuned entry, so that the default entry does not duplicate it.
11. As a studio user, I want chat, embedding, and other non-generation models hidden, so that the picker only lists models the studio can submit.
12. As a studio user, I want a model whose payload does not state an image, video, or audio surface to be hidden, so that the studio does not guess a surface.
13. As a studio user, I want an unusual model (upscale, edit, avatar, lipsync) shown with the generic controls for its surface, so that a missing tuned entry does not hide it.
14. As a studio user, I want generate to accept a default entry I selected, so that picking a new model does not fail as an unknown model.
15. As a studio user, I want the same default controls applied at generate time as in the picker, so that the submitted settings match what I saw.
16. As a studio user, I want the picker to keep showing the current roster when it is younger than 24 hours, so that opening the picker does not call OpenRouter every time.
17. As a studio user, I want the first picker open at or after 24 hours since the last successful fetch to refresh the roster, so that new models show up on a daily cadence.
18. As a studio user, I want every user to see the same roster, so that one refresh is enough for the whole studio.
19. As a studio user, I want a server restart to keep the stored roster, so that a restart does not force a new OpenRouter fetch.
20. As a studio user, I want the picker to show only tuned entries when the OpenRouter fetch fails, so that the studio still opens.
21. As a studio user, I want a failed fetch to leave the previous roster unreplaced, so that the next open can try again.
22. As a studio user, I want a model OpenRouter no longer offers to disappear from the picker after a successful refresh, so that I cannot start a new job on it.
23. As a studio user, I want an existing job to keep its saved model id after that model leaves the roster, so that history is not rewritten.
24. As a studio user, I want the Higgsfield model list to stay the static catalog, so that this roster does not change that provider.
25. As a superadmin, I want a Model Management block on the existing admin panel, so that I can see the roster without a new page.
26. As a superadmin, I want that block to list tuned entries and default entries currently on the roster, so that I can see what the picker is offering.
27. As a superadmin, I want a refresh control in that block, so that I can replace the shared roster immediately.
28. As a superadmin, I want refresh to ignore the 24-hour wait, so that a just-published model can be picked the same day.
29. As a superadmin, I want a successful refresh to become the roster every user sees, so that I do not refresh once per person.
30. As a platform admin, I want no refresh control, so that only a superadmin replaces the roster.
31. As a team admin, I want no refresh control, so that team management stays separate from the roster.
32. As a studio user, I want the browser to keep talking only to the studio server, so that my OpenRouter key is not used from the client to list models.
33. As a studio user, I want a default entry's label to come from OpenRouter's display name, so that the picker names the model the provider named.
34. As a studio user, I want the daily refresh to happen because someone opened the picker, not because a midnight job ran, so that an idle studio does not need a scheduler.

## Implementation Decisions

- One shared **model roster** is stored in the studio database. It records the models from the last successful OpenRouter fetch and the time of that fetch. A restart does not clear it.
- The picker does not call OpenRouter from the browser. The server reads the roster when the picker opens. If the stored fetch is 24 hours old or older, the server fetches once, merges, and stores the result. Younger than 24 hours, it uses the stored roster and does not fetch.
- There is no midnight cron. Age is measured from the last successful fetch time.
- Superadmin refresh uses the same merge and store path and always fetches, regardless of age. It lives as a block on the existing admin panel, not a new page and not inside the picker. The block lists the current roster and can refresh it. It cannot hide a model or edit controls.
- Only the platform superadmin role can refresh. Platform admin and team admin cannot.
- Merge rules, in order: drop any OpenRouter model whose surface is not image, video, or audio. If a slug has a tuned entry, the picker shows that tuned entry and not a default entry. Otherwise build one default entry. A model absent from a successful fetch is absent from the new roster.
- A failed fetch does not replace the stored roster. The picker falls back to tuned entries only for that open.
- Default image controls stay the shared image controls already used for unspecified image models: aspect ratio plus 1K, 2K, and 4K. Default video controls are 480p, 720p, and 1080p (default 720p) and duration 4 through 30 (default 5). Default audio controls are output format mp3 and no voice list. Tuned entries are not rewritten to these values.
- The OpenRouter parameter schema is not read. Odd models still get the generic controls for their surface.
- Generate resolves a default entry through the same merge the picker uses. Selecting a roster model must not fail as an unknown model.
- Higgsfield continues to use the static catalog only.
- Schema changes are described for a person to run by hand. The agent does not execute database writes.

## Testing Decisions

- One seam: a pure function that, given tuned entries, the stored roster and its fetch time, the current time, and an OpenRouter fetch result (success or failure), returns the models the picker shows and whether the roster must be stored again. Clock and fetch are injected.
- A good test asserts that external result: which models appear, which controls they carry, whether a fetch was required, and whether the stored roster is replaced. Tests do not assert SQL, private helpers, or markup.
- Cover the stories that change the roster result: younger than 24 hours does not fetch; 24 hours or older fetches once; superadmin refresh fetches even when young; fetch failure yields tuned entries only and does not replace the store; tuned slug wins over a default entry; a new image, video, and audio slug becomes a default entry with the controls above; missing surface and non-generation models are omitted; a model missing from a successful fetch is omitted; generate resolution accepts a default entry id.
- Prior art is the existing `node:test` modules under generation. No browser test is required for the admin block.
- The database and the admin block are outside this seam. The function's "store again" flag is the contract the server uses to persist.

## Out of Scope

- Hiding a model from the picker without removing it from OpenRouter.
- Editing default or tuned controls from Model Management.
- Reading OpenRouter parameter schemas to build per-model controls.
- Changing controls on tuned entries to the new video range.
- Listing chat, embedding, or other non-generation models.
- Changing the Higgsfield catalog or fetching it from OpenRouter.
- A midnight scheduler, a per-user roster, or an in-memory roster that dies on restart.
- Rewriting stored jobs when a model leaves the roster.
- Calling OpenRouter from the browser.

## Further Notes

- Glossary terms for this spec: **surface**, **tuned entry**, **default entry**, **model roster**.
- A failed fetch shows tuned entries only, even if an older roster is still stored. The older roster remains stored for the next attempt; it is not what that failed open displays.
- An unusual model may fail at generate time until it has a tuned entry. That is accepted. The picker still shows it.
