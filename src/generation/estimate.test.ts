import assert from "node:assert/strict";
import test from "node:test";

import { estimateUsd, type OpenRouterQuote } from "./estimate";

const fast: OpenRouterQuote = {
  kind: "video",
  skus: {
    video_tokens: 0.0000056,
    video_tokens_without_audio: 0.0000056,
    video_tokens_with_video_input: 0.0000033,
  },
  sizes: ["480x640", "854x480", "720x960", "1280x720"],
};

test("Seedance Fast 480p 3:4 bills the encoded 560x752 frame, not the advertised 480x640", () => {
  const quoted = estimateUsd(fast, {
    resolution: "480p",
    aspectRatio: "3:4",
    duration: 15,
    images: 3,
    videos: 0,
    audios: 0,
    batch: 1,
  });
  assert.equal(quoted?.toFixed(3), "0.831");
});

test("Seedance Fast 480p 16:9 matches a 5 second bill at 864x496", () => {
  const quoted = estimateUsd(fast, {
    resolution: "480p",
    aspectRatio: "16:9",
    duration: 5,
    images: 0,
    videos: 0,
    audios: 0,
    batch: 1,
  });
  assert.equal(quoted?.toFixed(3), "0.284");
});

const happyWan: OpenRouterQuote = {
  kind: "video",
  skus: {
    duration_seconds_480p: 0.05,
    duration_seconds_720p: 0.1,
    duration_seconds_1080p: 0.2,
    input_video_seconds_480p: 0.05,
    input_video_seconds_720p: 0.1,
    input_video_seconds_1080p: 0.2,
  },
};

test("HappyWan 720p bills $0.10 per output second", () => {
  const quoted = estimateUsd(happyWan, {
    resolution: "720p",
    duration: 5,
    images: 0,
    videos: 0,
    audios: 0,
    batch: 1,
  });
  assert.equal(quoted, 0.5);
});

test("HappyWan adds the reference clip at the same per-second rate", () => {
  const quoted = estimateUsd(happyWan, {
    resolution: "1080p",
    duration: 5,
    images: 2,
    videos: 1,
    referenceSeconds: 10,
    audios: 1,
    batch: 1,
  });
  assert.equal(quoted, 3);
});

test("a reference clip is added at the video-input rate on the real frame", () => {
  const quoted = estimateUsd(fast, {
    resolution: "480p",
    aspectRatio: "3:4",
    duration: 15,
    images: 0,
    videos: 1,
    referenceSeconds: 10,
    audios: 0,
    batch: 1,
  });
  assert.equal(quoted?.toFixed(3), "0.816");
});
