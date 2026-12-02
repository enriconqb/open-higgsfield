import assert from "node:assert/strict";
import test from "node:test";

import { applySavedMedia, retainPlayedMedia, type RunRecord } from "./history";

function video(patch: Partial<RunRecord>): RunRecord {
  return {
    id: "req-1",
    surface: "video",
    modelId: "model",
    modelLabel: "Model",
    prompt: "a clip",
    ratio: "16 / 9",
    meta: "video",
    kind: "video",
    urls: [],
    status: "running",
    art: "none",
    createdAt: 1,
    createdBy: "member",
    ...patch,
  };
}

test("a late empty gallery save does not clear the member's video", () => {
  const shown = video({
    status: "completed",
    urls: ["/api/uploads/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"],
    remoteUrls: ["https://cdn.example/clip.mp4"],
  });
  const stale = video({ status: "running", urls: [] });
  const [next] = applySavedMedia([shown], [stale]);
  assert.equal(next?.urls[0], shown.urls[0]);
  assert.equal(next?.remoteUrls?.[0], shown.remoteUrls?.[0]);
  assert.equal(next?.status, "completed");
});

test("a running payload does not replace a stored video", () => {
  const stored = video({
    status: "completed",
    urls: ["/api/uploads/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"],
  });
  const incoming = video({ status: "running", urls: [] });
  const kept = retainPlayedMedia(stored, incoming);
  assert.deepEqual(kept.urls, stored.urls);
  assert.equal(kept.status, "completed");
});

test("a newer file still replaces the previous url", () => {
  const stored = video({ status: "completed", urls: ["/api/uploads/old"] });
  const incoming = video({ status: "completed", urls: ["/api/uploads/new"] });
  assert.equal(retainPlayedMedia(stored, incoming).urls[0], "/api/uploads/new");
});
