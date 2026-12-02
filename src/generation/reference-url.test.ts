import assert from "node:assert/strict";
import test from "node:test";

import { chooseReferenceUrl } from "./reference-url";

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
