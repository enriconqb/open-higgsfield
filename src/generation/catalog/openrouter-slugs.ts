import { OPENROUTER_EXTRA_SLUGS } from "./openrouter-extra";
import { runtimeSlug } from "./roster";
import {
  OPENROUTER_SPEECH_EXTRA_SLUGS,
  OPENROUTER_SPEECH_SLUG_ORDER,
} from "./openrouter-speech-extra";

/** Studio model id → OpenRouter slug. Seedance 2.5, Edit, and Extend share one slug. */
const SLUGS: Record<string, string> = {
  "seedance-2.5": "bytedance/seedance-2.5",
  "seedance-2.5-edit": "bytedance/seedance-2.5",
  "seedance-2.5-extend": "bytedance/seedance-2.5",
  "seedance-2": "bytedance/seedance-2.0",
  "seedance-2-edit": "bytedance/seedance-2.0",
  "seedance-2-extend": "bytedance/seedance-2.0",
  "seedance-2-fast": "bytedance/seedance-2.0-fast",
  "seedance-2-fast-edit": "bytedance/seedance-2.0-fast",
  "seedance-2-fast-extend": "bytedance/seedance-2.0-fast",
  "seedance-2-mini": "bytedance/seedance-2.0-mini",
  "kling-3-std": "kwaivgi/kling-v3.0-std",
  "kling-3-pro": "kwaivgi/kling-v3.0-pro",
  "kling-o1": "kwaivgi/kling-video-o1",
  "wan-3": "alibaba/wan-3.0",
  "wan-3-prime": "alibaba/wan-3.0-prime",
  "wan-2.7": "alibaba/wan-2.7",
  "wan-2.6": "alibaba/wan-2.6",
  "minimax-h3": "minimax/hailuo-3",
  "minimax-hailuo-2.3": "minimax/hailuo-2.3",
  "happywan": "alibaba/happywan",
  "happy-horse-1": "alibaba/happyhorse-1.0",
  "happy-horse-1.1": "alibaba/happyhorse-1.1",
  "grok-imagine-video-1.5": "x-ai/grok-imagine-video-1.5",
  "flux-3": "black-forest-labs/flux-3-video",
  "flux-2": "black-forest-labs/flux.2-pro",
  "grok-imagine-2": "x-ai/grok-imagine-image-2.0",
  "recraft-4.1": "recraft/recraft-v4.1",
  "qwen-image-3": "qwen/qwen-image-3",
  "voxtral-mini": "mistralai/voxtral-mini-tts-2603",
  "eleven-flash": "elevenlabs/eleven-flash-v2.5",
  "eleven-multilingual": "elevenlabs/eleven-multilingual-v2",
  "kokoro": "hexgrad/kokoro-82m",
  "grok-voice": "x-ai/grok-voice-tts-1.0",
};

export function openRouterSlug(modelId: string): string {
  const slug = SLUGS[modelId] ?? OPENROUTER_EXTRA_SLUGS[modelId] ?? OPENROUTER_SPEECH_EXTRA_SLUGS[modelId] ?? runtimeSlug(modelId);
  if (!slug) throw new Error(`No OpenRouter model for ${modelId}`);
  return slug;
}

export function listedOnOpenRouter(modelId: string): boolean {
  return modelId in SLUGS || modelId in OPENROUTER_EXTRA_SLUGS || modelId in OPENROUTER_SPEECH_EXTRA_SLUGS;
}

const VIDEO_SLUGS = [
  "x-ai/grok-imagine-video-1.5-lite",
  "heygen/heygen-video-1",
  "black-forest-labs/flux-video-edit",
  "minimax/hailuo-3-max",
  "alibaba/happywan",
  "alibaba/wan-3.0-prime",
  "alibaba/wan-3.0",
  "heygen/avatar-iv",
  "black-forest-labs/flux-video-upscale",
  "bytedance/seedance-2.0-mini",
  "bytedance/seedance-2.5",
  "black-forest-labs/flux-3-video",
  "minimax/hailuo-3",
  "runway/aleph-2",
  "runway/gen-4.5",
  "x-ai/grok-imagine-video-1.5",
  "alibaba/happyhorse-1.1",
  "alibaba/happyhorse-1.0",
  "x-ai/grok-imagine-video",
  "kwaivgi/kling-v3.0-pro",
  "kwaivgi/kling-v3.0-std",
  "google/veo-3.1-fast",
  "google/veo-3.1-lite",
  "kwaivgi/kling-video-o1",
  "minimax/hailuo-2.3",
  "alibaba/wan-2.7",
  "bytedance/seedance-2.0-fast",
  "bytedance/seedance-2.0",
  "alibaba/wan-2.6",
  "bytedance/seedance-1-5-pro",
  "google/veo-3.1",
];

/** Claimed image slugs, inserted after the extra that precedes them in the models API. */
const IMAGE_AFTER: Record<string, string> = {
  "bytedance-seed/seedream-5-0-pro": "x-ai/grok-imagine-image-2.0",
  "qwen/qwen-image-3-pro": "qwen/qwen-image-3",
  "recraft/recraft-v4.1-pro": "recraft/recraft-v4.1",
  "black-forest-labs/flux.2-flex": "black-forest-labs/flux.2-pro",
};

export function openRouterSlugOrder(): string[] {
  const videos = new Set(VIDEO_SLUGS);
  const audio = new Set(OPENROUTER_SPEECH_SLUG_ORDER);
  const images = Object.values(OPENROUTER_EXTRA_SLUGS).filter((slug) => !videos.has(slug) && !audio.has(slug));
  const orderedImages: string[] = [];
  for (const slug of images) {
    orderedImages.push(slug);
    const insert = IMAGE_AFTER[slug];
    if (insert) orderedImages.push(insert);
  }
  return [...VIDEO_SLUGS, ...orderedImages, ...OPENROUTER_SPEECH_SLUG_ORDER];
}

export function seedanceReferences(modelId: string): boolean {
  const slug = SLUGS[modelId] ?? OPENROUTER_EXTRA_SLUGS[modelId] ?? OPENROUTER_SPEECH_EXTRA_SLUGS[modelId] ?? "";
  return slug.startsWith("bytedance/seedance-2");
}
