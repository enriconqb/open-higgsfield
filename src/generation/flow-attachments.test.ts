import assert from "node:assert/strict";
import { test } from "node:test";

import {
  attachedItems,
  attachedMentions,
  attachmentModeOf,
  flowAttachmentProblem,
  flowModelId,
  flowRoles,
  inAttachmentMode,
} from "./catalog/flow";
import type { MediaItem, MediaRole, ModelEntry } from "./catalog/types";

const entry = (label: string, surface: "image" | "video"): ModelEntry => {
  const id = flowModelId(label);
  return { id, surface, label, roles: flowRoles(id, surface), settings: {} };
};
const items = (...roles: MediaRole[]): MediaItem[] =>
  roles.map((role, index) => ({ id: String(index), url: `/uploads/${index}`, role }));
const veo = entry("Veo 3.1 - Lite", "video");

test("a Flow video uses only the slots of the chosen mode", () => {
  const tray = items("start", "end", "reference");
  const sent = (mode: "frames" | "references") =>
    attachedItems(inAttachmentMode(veo, mode), tray).map((item) => item.role);
  assert.deepEqual(sent("frames"), ["start", "end"]);
  assert.deepEqual(sent("references"), ["reference"]);
});

test("Flow refuses an end frame alone, both modes at once and too many references", () => {
  assert.equal(flowAttachmentProblem(veo, items("start", "end")), null);
  assert.match(flowAttachmentProblem(veo, items("end")) ?? "", /start frame/);
  assert.match(flowAttachmentProblem(veo, items("start", "start")) ?? "", /one start frame/);
  assert.match(flowAttachmentProblem(veo, items("start", "reference")) ?? "", /not both/);
  assert.match(flowAttachmentProblem(veo, items("reference", "reference", "reference", "reference")) ?? "", /up to 3/);
  assert.match(flowAttachmentProblem(entry("Nano Banana 3", "image"), items("start")) ?? "", /does not take/);
});

test("a mention of an image hidden by the mode is not sent", () => {
  const [start, reference] = items("start", "reference");
  const mentions = [{ url: start!.url }, { url: reference!.url }];
  assert.deepEqual(attachedMentions(veo, mentions, [reference!]), [mentions[1]]);
  assert.equal(attachedMentions({ ...veo, id: "kling-3-std" }, mentions, []), mentions);
});

test("other models keep their slots", () => {
  const other: ModelEntry = { ...veo, id: "kling-3-std" };
  assert.equal(inAttachmentMode(other, "references"), other);
  assert.equal(flowAttachmentProblem(other, items("end")), null);
  assert.equal(attachmentModeOf(items("start")), "frames");
  assert.equal(attachmentModeOf(items("reference")), "references");
});
