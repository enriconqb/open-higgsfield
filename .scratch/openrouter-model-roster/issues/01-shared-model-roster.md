# 01: Shared model roster

**What to build:** A studio user opens the model picker and sees one shared **model roster**. The server fetches OpenRouter when the stored roster is missing or at least 24 hours old, then saves that roster for every user. A younger roster is shown without another fetch. **Tuned entry** wins over a **default entry** for the same slug. A new image, video, or audio model becomes a **default entry** and can be generated. Image defaults stay the current shared image controls. Video defaults are 480p, 720p, and 1080p (default 720p) and duration 4–30 seconds (default 5). Audio defaults are mp3 with no voice list. Models with no clear **surface**, and models OpenRouter no longer lists after a successful fetch, stay off the picker. A failed fetch shows only **tuned entries** and does not replace the stored roster. Existing jobs keep their model ids. A superadmin sees the roster and a refresh control on the existing admin panel; refresh always fetches and replaces the same roster for everyone. Platform admin and team admin get no refresh control. The block cannot hide models or edit controls. The browser does not call OpenRouter. Database changes are handed to a person to run; the agent does not execute them.

**Blocked by:** None (can start immediately).

**Status:** needs-info

- [x] Opening the picker with no roster, or a roster 24 hours old or older, fetches once and stores one shared roster
- [x] Opening the picker with a younger roster does not fetch
- [x] A server restart keeps the stored roster
- [x] A tuned slug appears once, with its own controls, not a default entry
- [x] A new image slug appears with the existing shared image controls and can be generated
- [ ] A new video slug appears with 480p, 720p, and 1080p (default 720p) and duration 4–30 (default 5), and can be generated
- [ ] A new audio slug appears with mp3 and no voice list, and can be generated
- [x] A model with no image, video, or audio surface does not appear
- [ ] A successful fetch drops models OpenRouter no longer offers; saved jobs are unchanged
- [x] A failed fetch shows only tuned entries and leaves the stored roster in place
- [x] The Higgsfield list stays the static catalog
- [x] Superadmin refresh on the existing admin panel replaces the shared roster immediately, ignoring the 24-hour wait
- [x] Platform admin and team admin cannot refresh
- [x] The roster seam is tested as one pure function with an injected clock and fetch, in the existing generation test style

## Comments

2026-12-28: Three criteria stay open and need a decision.

- **Video default 720p:** with an OpenRouter key, `overlayModel` replaces the default with the lowest resolution (480p). This applies to every model since 3fc609f, not only to default entries.
- **Audio without a voice list:** the same overlay adds the voices and formats OpenRouter reports. Some speech models may require a voice.
- **Dropped models:** e3eccf9 keeps tuned entries that OpenRouter no longer lists, which contradicts the spec.

Checked by unit tests, code review and live calls to the public OpenRouter model list. `pnpm verify:studio` has not passed: local MySQL was not running.
