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
