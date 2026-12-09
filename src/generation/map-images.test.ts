import assert from "node:assert/strict";
import test from "node:test";

import { mapImages } from "./platform";
import { toPlatform } from "./to-platform";

test("a Seedream https URL is kept beside the archived data URL", () => {
  const images = mapImages({
    data: [
      {
        b64_json: "aGVsbG8=",
        media_type: "image/png",
        url: "https://cdn.example/seedream.png",
      },
    ],
  });
  assert.equal(images[0]?.url, "data:image/png;base64,aGVsbG8=");
  assert.equal(images[0]?.sourceUrl, "https://cdn.example/seedream.png");
});

test("HappyWan sends frames or mixed references, never both", () => {
  const frames = toPlatform({
    model: "happywan",
    prompt: { text: "a street" },
    media: { start: [{ id: "s", url: "https://cdn.example/a.png", role: "start" }] },
    settings: { aspectRatio: "9:16", resolution: "480p", duration: 2, generateAudio: true },
  });
  assert.equal(frames.body.model, "alibaba/happywan");
  assert.equal(frames.body.duration, 2);
  assert.equal(frames.body.generate_audio, true);
  assert.equal((frames.body.frame_images as unknown[]).length, 1);

  assert.throws(
    () =>
      toPlatform({
        model: "happywan",
        prompt: { text: "a street" },
        media: {
          start: [{ id: "s", url: "https://cdn.example/a.png", role: "start" }],
          video: [{ id: "v", url: "https://cdn.example/c.mp4", role: "video" }],
        },
        settings: {},
      }),
    /not both/,
  );
});

test("Seedream image requests ask OpenRouter for a hosted URL", () => {
  const mapped = toPlatform({
    model: "or-bytedance-seed-seedream-5-0-lite",
    prompt: { text: "a portrait" },
    media: {},
    settings: { aspectRatio: "1:1", resolution: "2K" },
  });
  assert.equal(mapped.body.response_format, "url");
});
test("base64 without a provider URL stays a data URL", () => {
  const images = mapImages({ data: [{ b64_json: "aGVsbG8=" }] });
  assert.equal(images[0]?.url, "data:image/png;base64,aGVsbG8=");
  assert.equal(images[0]?.sourceUrl, undefined);
});
