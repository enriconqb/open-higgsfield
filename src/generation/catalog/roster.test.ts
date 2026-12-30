import assert from "node:assert/strict";
import test from "node:test";

import { getModel, modelsFor } from "./index";
import { openRouterSlug } from "./openrouter-slugs";
import { installRoster, resolveModelRoster, rosterFromPayload, type RosterRemote } from "./roster";
import type { ModelEntry } from "./types";

const DAY = 24 * 60 * 60 * 1000;

const tunedVideo: ModelEntry = {
  id: "seedance-2.5",
  surface: "video",
  label: "Seedance 2.5",
  roles: { start: 1 },
  settings: {
    resolution: { type: "enum", values: ["720p", "1080p"], default: "720p" },
    duration: { type: "range", min: 4, max: 15, default: 5 },
  },
};

const tunedImage: ModelEntry = {
  id: "flux-2",
  surface: "image",
  label: "Flux 2",
  roles: {},
  settings: {
    resolution: { type: "enum", values: ["1K", "2K"], default: "1K" },
  },
};

const slugs: Record<string, string> = {
  "seedance-2.5": "bytedance/seedance-2.5",
  "flux-2": "black-forest-labs/flux.2-pro",
};

function slugOf(id: string): string | null {
  return slugs[id] ?? null;
}

const remote: RosterRemote[] = [
  { slug: "bytedance/seedance-2.5", name: "Seedance 2.5", surface: "video" },
  { slug: "new/image", name: "New Image", surface: "image" },
  { slug: "new/video", name: "New Video", surface: "video" },
  { slug: "new/speech", name: "New Speech", surface: "audio" },
  { slug: "openai/gpt", name: "Chat", surface: null },
];

test("a tuned slug is shown once with its own controls", async () => {
  let calls = 0;
  const decision = await resolveModelRoster({
    now: 1_000,
    stored: null,
    tuned: [tunedVideo],
    slugOf,
    force: false,
    fetch: async () => {
      calls += 1;
      return remote;
    },
  });
  assert.equal(calls, 1);
  assert.equal(decision.models.filter((model) => model.id === "seedance-2.5").length, 1);
  assert.equal(decision.models.some((model) => model.id.startsWith("or-") && model.label === "Seedance 2.5"), false);
  const shown = decision.models.find((model) => model.id === "seedance-2.5");
  assert.deepEqual(shown?.settings.resolution, tunedVideo.settings.resolution);
  assert.equal(decision.next?.fetchedAt, 1_000);
});

test("a new image, video, and audio slug use the shared default controls", async () => {
  const decision = await resolveModelRoster({
    now: 1_000,
    stored: null,
    tuned: [tunedVideo],
    slugOf,
    force: false,
    fetch: async () => remote,
  });
  const image = decision.models.find((model) => model.label === "New Image");
  const video = decision.models.find((model) => model.label === "New Video");
  const audio = decision.models.find((model) => model.label === "New Speech");
  assert.equal(image?.surface, "image");
  assert.deepEqual(image?.settings.resolution, {
    type: "enum",
    values: ["1K", "2K", "4K"],
    default: "1K",
  });
  assert.deepEqual(video?.settings.resolution, {
    type: "enum",
    values: ["480p", "720p", "1080p"],
    default: "720p",
  });
  assert.deepEqual(video?.settings.duration, { type: "range", min: 4, max: 30, default: 5 });
  assert.deepEqual(audio?.settings.outputFormat, { type: "enum", values: ["mp3"], default: "mp3" });
  assert.equal(decision.models.some((model) => model.label === "Chat"), false);
  installRoster(decision.models);
  assert.equal(image && getModel(image.id).label, "New Image");
  assert.equal(image && openRouterSlug(image.id), "new/image");
});

test("a roster younger than 24 hours does not fetch", async () => {
  let calls = 0;
  const decision = await resolveModelRoster({
    now: DAY,
    stored: { fetchedAt: 1, models: remote },
    tuned: [tunedVideo],
    slugOf,
    force: false,
    fetch: async () => {
      calls += 1;
      return remote;
    },
  });
  assert.equal(calls, 0);
  assert.equal(decision.next, null);
  assert.equal(decision.models.some((model) => model.label === "New Video"), true);
});

test("a roster 24 hours old fetches once and replaces the store", async () => {
  let calls = 0;
  const decision = await resolveModelRoster({
    now: 1 + DAY,
    stored: { fetchedAt: 1, models: remote },
    tuned: [tunedVideo],
    slugOf,
    force: false,
    fetch: async () => {
      calls += 1;
      return [remote[1]!];
    },
  });
  assert.equal(calls, 1);
  assert.deepEqual(
    decision.models.map((model) => model.label),
    ["Seedance 2.5", "New Image"],
  );
  assert.equal(decision.next?.fetchedAt, 1 + DAY);
});

test("a catalog slug missing from OpenRouter stays on the roster", async () => {
  const decision = await resolveModelRoster({
    now: 1_000,
    stored: null,
    tuned: [tunedVideo, tunedImage],
    slugOf,
    force: false,
    fetch: async () => [remote[1]!],
  });
  assert.deepEqual(
    decision.models.map((model) => model.id),
    ["seedance-2.5", "flux-2", "or-new-image"],
  );
});

test("a failed fetch shows only tuned entries and does not replace the store", async () => {
  const decision = await resolveModelRoster({
    now: 1 + DAY,
    stored: { fetchedAt: 1, models: remote },
    tuned: [tunedVideo, tunedImage],
    slugOf,
    force: false,
    fetch: async () => null,
  });
  assert.deepEqual(
    decision.models.map((model) => model.id),
    ["seedance-2.5", "flux-2"],
  );
  assert.equal(decision.next, null);
});

test("refresh fetches even when the roster is young", async () => {
  let calls = 0;
  const decision = await resolveModelRoster({
    now: 50,
    stored: { fetchedAt: 1, models: [remote[0]!] },
    tuned: [tunedVideo],
    slugOf,
    force: true,
    fetch: async () => {
      calls += 1;
      return [remote[2]!];
    },
  });
  assert.equal(calls, 1);
  assert.deepEqual(
    decision.models.map((model) => model.label),
    ["Seedance 2.5", "New Video"],
  );
  assert.equal(decision.next?.fetchedAt, 50);
});

test("the Higgsfield list stays the static catalog", () => {
  const ids = modelsFor("higgsfield").map((model) => model.id);
  assert.equal(ids.includes("seedance-2.5"), true);
  assert.equal(ids.some((id) => id.startsWith("or-")), false);
});

test("an OpenRouter speech model reaches the picker as an audio default entry", async () => {
  const payload = {
    data: [
      { id: "new/tts", name: "New TTS", architecture: { output_modalities: ["speech"] } },
      { id: "new/clip", name: "New Clip", architecture: { output_modalities: ["video"] } },
      { id: "new/chat", name: "New Chat", architecture: { output_modalities: ["text"] } },
      { id: "new/stt", name: "New STT", architecture: { output_modalities: ["transcription"] } },
    ],
  };
  const decision = await resolveModelRoster({
    now: 1_000,
    stored: null,
    tuned: [],
    slugOf,
    force: false,
    fetch: async () => rosterFromPayload(payload),
  });
  assert.deepEqual(
    decision.models.map((model) => [model.label, model.surface]),
    [
      ["New TTS", "audio"],
      ["New Clip", "video"],
    ],
  );
});

test("a payload without a model list counts as a failed fetch", async () => {
  const stored = { fetchedAt: 1, models: remote };
  const decision = await resolveModelRoster({
    now: 1 + DAY,
    stored,
    tuned: [tunedVideo],
    slugOf,
    force: false,
    fetch: async () => rosterFromPayload({ error: "down" }),
  });
  assert.deepEqual(
    decision.models.map((model) => model.id),
    ["seedance-2.5"],
  );
  assert.equal(decision.next, null);
});
