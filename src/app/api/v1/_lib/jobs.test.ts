import assert from "node:assert/strict";
import test from "node:test";

import type { ApiJobRow } from "@/generation/api-jobs";

import { flowJobNeedsRefresh, jobNeedsPoll } from "./jobs";

const running = (requestId: string) => ({ request_id: requestId, kind: "video", status: "queued" }) as ApiJobRow;

test("a running Google Flow video is not asked for at OpenRouter", () => {
  assert.equal(jobNeedsPoll(running("flow-7edf9461-1e77-47a2-9948-1c98342706a4")), false);
  assert.equal(jobNeedsPoll(running("gen-vid-1")), true);
});

test("a running Google Flow job is refreshed from Flow", () => {
  assert.equal(flowJobNeedsRefresh(running("flow-7edf9461-1e77-47a2-9948-1c98342706a4")), true);
  assert.equal(flowJobNeedsRefresh({ ...running("flow-7edf9461-1e77-47a2-9948-1c98342706a4"), status: "completed" }), false);
  assert.equal(flowJobNeedsRefresh(running("gen-vid-1")), false);
});
