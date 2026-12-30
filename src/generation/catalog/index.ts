import { flowModel } from "./flow";
import { dop } from "./dop";
import { flux2 } from "./flux-2";
import { flux3 } from "./flux-3";
import { grokImagine2 } from "./grok-imagine-2";
import { grokImagineVideo15 } from "./grok-imagine-video-1.5";
import { happyHorse1 } from "./happy-horse-1";
import { happyHorse11 } from "./happy-horse-1.1";
import { happyWan } from "./happy-wan";
import { ideogram4 } from "./ideogram-4";
import { kling25 } from "./kling-2.5";
import { kling26 } from "./kling-2.6";
import {
  kling34k,
  kling3MotionPro,
  kling3MotionStd,
  kling3Pro,
  kling3Std,
  kling3Turbo,
} from "./kling-3";
import { klingO1 } from "./kling-o1";
import { klingO3 } from "./kling-o3";
import { ltx25Fast } from "./ltx-2.5-fast";
import { ltx25Pro } from "./ltx-2.5-pro";
import { minimaxH3 } from "./minimax-h3";
import { minimaxHailuo23 } from "./minimax-hailuo-2.3";
import { parseSettings } from "./parse-settings";
import { pixverse6 } from "./pixverse-6";
import { qwenImage3 } from "./qwen-image-3";
import { recraft41 } from "./recraft-4.1";
import {
  seedance2,
  seedance2Edit,
  seedance2Extend,
  seedance2Fast,
  seedance2FastEdit,
  seedance2FastExtend,
  seedance2Mini,
} from "./seedance-2";
import { seedance25, seedance25Edit, seedance25Extend } from "./seedance-2.5";
import { OPENROUTER_EXTRAS } from "./openrouter-extra";
import { OPENROUTER_SPEECH_EXTRAS } from "./openrouter-speech-extra";
import { listedOnOpenRouter, openRouterSlug, openRouterSlugOrder } from "./openrouter-slugs";
import { runtimeModel } from "./roster";
import { soul2, soulCinema } from "./soul";
import { TTS_MODELS } from "./tts";
import type { ModelEntry } from "./types";
import { wan26 } from "./wan-2.6";
import { wan27 } from "./wan-2.7";
import { wan3 } from "./wan-3";
import { wan3Prime } from "./wan-3-prime";
import { zImageTurbo } from "./z-image-turbo";

export const MODELS: readonly ModelEntry[] = [
  soul2,
  soulCinema,
  seedance25,
  seedance25Edit,
  seedance25Extend,
  seedance2,
  seedance2Edit,
  seedance2Extend,
  seedance2Fast,
  seedance2FastEdit,
  seedance2FastExtend,
  seedance2Mini,
  kling3Turbo,
  kling3Std,
  kling3Pro,
  kling34k,
  kling3MotionStd,
  kling3MotionPro,
  flux2,
  grokImagine2,
  ideogram4,
  recraft41,
  qwenImage3,
  zImageTurbo,
  happyWan,
  wan3,
  wan3Prime,
  wan27,
  wan26,
  flux3,
  minimaxH3,
  minimaxHailuo23,
  happyHorse1,
  happyHorse11,
  kling26,
  kling25,
  klingO3,
  klingO1,
  ltx25Fast,
  ltx25Pro,
  grokImagineVideo15,
  pixverse6,
  dop,
];

const ALL_MODELS: readonly ModelEntry[] = [
  ...MODELS,
  ...OPENROUTER_EXTRAS,
  ...TTS_MODELS,
  ...OPENROUTER_SPEECH_EXTRAS,
];

export function modelsFor(kind: "higgsfield" | "openrouter" | null): readonly ModelEntry[] {
  if (kind === "higgsfield") return MODELS;
  const bySlug = new Map<string, ModelEntry[]>();
  for (const entry of ALL_MODELS) {
    if (!listedOnOpenRouter(entry.id)) continue;
    const slug = openRouterSlug(entry.id);
    const list = bySlug.get(slug) ?? [];
    list.push(entry);
    bySlug.set(slug, list);
  }
  const pick = (list: ModelEntry[]) => {
    const studio = list.filter((entry) => !entry.id.startsWith("or-"));
    return studio.length ? studio : list.slice(0, 1);
  };
  const ordered = openRouterSlugOrder().flatMap((slug) => pick(bySlug.get(slug) ?? []));
  for (const list of bySlug.values()) {
    for (const entry of pick(list)) {
      if (!ordered.includes(entry)) ordered.push(entry);
    }
  }
  return ordered;
}

export function tunedOpenRouterModels(): ModelEntry[] {
  return ALL_MODELS.filter((entry) => listedOnOpenRouter(entry.id));
}

export function getModel(id: string): ModelEntry {
  const model = flowModel(id) ?? runtimeModel(id) ?? ALL_MODELS.find((entry) => entry.id === id);
  if (!model) throw new Error(`Unknown model: ${id}`);
  return model;
}

export type { GenerationPlane, MediaItem, MediaRole, ModelEntry, PlatformPaths, Surface } from "./types";
export {
  attachedItems,
  attachedMentions,
  attachmentModeOf,
  flowAttachmentProblem,
  flowCreditsFor,
  hasAttachmentModes,
  inAttachmentMode,
  installFlowModels,
  isFlowModel,
  type AttachmentMode,
} from "./flow";
export { parseSettings };
