import assert from "node:assert/strict";
import test from "node:test";

import { chooseReferenceUrl, collapseSameFiles, probeHeaders } from "./reference-url";

const local = "/api/uploads/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const provider = "https://cdn.example/seedream.png";

test("a live provider link is sent unmodified", () => {
  assert.equal(chooseReferenceUrl(local, provider, true), provider);
});

test("a dead provider link falls back to the local archive", () => {
  assert.equal(chooseReferenceUrl(local, provider, false), local);
});

test("an upload with no provider link stays local", () => {
  assert.equal(chooseReferenceUrl(local, undefined, true), local);
});

test("an OpenRouter link is probed with the key and any other host is not", () => {
  assert.deepEqual(probeHeaders("https://openrouter.ai/api/v1/images/abc", "secret"), {
    Authorization: "Bearer secret",
  });
  assert.equal(probeHeaders("https://cdn.example/seedream.png", "secret"), undefined);
  assert.equal(probeHeaders("https://openrouter.ai/api/v1/images/abc", undefined), undefined);
});

test("a tag and a tray row for the same upload collapse to the provider link", () => {
  const id = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  const collapsed = collapseSameFiles([
    { id: "tray", url: `/api/uploads/${id}`, role: "reference", sourceUrl: provider },
    { id: "tag", url: `http://localhost:3000/api/uploads/${id}`, role: "reference" },
  ]);
  assert.equal(collapsed.length, 1);
  assert.equal(collapsed[0]?.sourceUrl, provider);
  assert.equal(collapsed[0]?.url, `/api/uploads/${id}`);
});
