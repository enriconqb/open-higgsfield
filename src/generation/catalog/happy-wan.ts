import type { ModelEntry } from "./types";

/** Values taken from OpenRouter `/videos/models` for `alibaba/happywan`. */
const ASPECT = ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9"] as const;
const RESOLUTION = ["480p", "720p", "1080p"] as const;

export const happyWan: ModelEntry = {
  id: "happywan",
  surface: "video",
  label: "HappyWan",
  roles: { start: 1, end: 1, reference: 50, video: 10, audio: 10 },
  settings: {
    aspectRatio: { type: "enum", values: ASPECT, default: "16:9" },
    resolution: { type: "enum", values: RESOLUTION, default: "720p" },
    duration: { type: "range", min: 2, max: 45, default: 5 },
    generateAudio: { type: "boolean", default: true },
  },
};
