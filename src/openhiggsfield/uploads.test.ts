import assert from "node:assert/strict";
import test from "node:test";

import { mergeUploads, type UploadRecord } from "./uploads";

function row(id: string, favorite?: boolean): UploadRecord {
  return {
    id,
    url: `/api/uploads/${id}`,
    kind: "image",
    name: "shot.png",
    createdAt: 1,
    ...(favorite ? { favorite: true } : {}),
  };
}

test("merging an upload keeps a favorite mark from either copy", () => {
  const kept = mergeUploads([row("a", true)], [{ ...row("a"), createdAt: 2 }]);
  assert.equal(kept[0]?.favorite, true);
});
