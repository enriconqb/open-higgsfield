import { getModel } from "./catalog";
import { openRouterSlug, seedanceReferences } from "./catalog/openrouter-slugs";
import type { GenerationPlane } from "./catalog/types";

export type MappedRequest = {
  surface: "image" | "video" | "audio";
  body: Record<string, unknown>;
};

export function toPlatform(plane: GenerationPlane): MappedRequest {
  const model = getModel(plane.model);
  const slug = openRouterSlug(model.id);
  if (model.surface === "image") return { surface: "image", body: mapImage(plane, slug) };
  if (model.surface === "audio") return { surface: "audio", body: mapSpeech(plane, slug) };
  return { surface: "video", body: mapVideo(plane, slug, seedanceReferences(model.id)) };
}

function mapSpeech(plane: GenerationPlane, slug: string): Record<string, unknown> {
  const settings = plane.settings;
  const format = settings.outputFormat;
  const speed = settings.speed;
  return {
    model: slug,
    input: plane.prompt.text,
    ...(typeof settings.voice === "string" ? { voice: settings.voice } : {}),
    ...(typeof format === "string" ? { response_format: format } : {}),
    ...(typeof speed === "number" && Number.isFinite(speed) ? { speed } : {}),
  };
}

function urls(plane: GenerationPlane, role: "start" | "end" | "reference" | "video" | "audio") {
  return (plane.media[role] ?? []).map((item) => item.url).filter(Boolean);
}

function mapVideo(plane: GenerationPlane, slug: string, seedance: boolean): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: slug,
    prompt: plane.prompt.text,
    ...commonVideo(plane),
  };
  if (slug.includes("upscale")) {
    const factor = Number(plane.settings.upscaleFactor);
    const clips = urls(plane, "video").map((url) => ({ type: "video_url", video_url: { url } }));
    return {
      model: slug,
      ...(plane.prompt.text ? { prompt: plane.prompt.text } : {}),
      ...(Number.isFinite(factor) && factor > 0 ? { upscale_factor: factor } : {}),
      ...(clips.length ? { input_references: clips } : {}),
    };
  }
  if (slug.includes("video-edit")) {
    const references = [
      ...urls(plane, "video").map((url) => ({ type: "video_url", video_url: { url } })),
      ...imageReferences(urls(plane, "reference")),
    ];
    return { ...body, ...(references.length ? { input_references: references } : {}) };
  }
  const references = seedance
    ? seedanceReferencesOf(plane)
    : slug === "alibaba/happywan"
      ? mixedReferences(plane)
      : imageReferences(urls(plane, "reference"));
  const frames = frameImages(urls(plane, "start")[0], urls(plane, "end")[0]);
  if (slug === "alibaba/happywan" && frames.length && references.length) {
    throw new Error("HappyWan takes a start or end frame, or reference media, not both.");
  }

  if (seedance) {
    if (references.length) body.input_references = references;
    else if (frames.length) body.frame_images = frames;
    return body;
  }

  if (frames.length) body.frame_images = frames;
  else if (references.length) body.input_references = references;
  return body;
}

function seedanceReferencesOf(plane: GenerationPlane) {
  return mixedReferences(plane);
}

function mixedReferences(plane: GenerationPlane) {
  return [
    ...imageReferences(urls(plane, "reference")),
    ...urls(plane, "video").map((url) => ({ type: "video_url", video_url: { url } })),
    ...urls(plane, "audio").map((url) => ({ type: "audio_url", audio_url: { url } })),
  ];
}

const ACCEPTED_IMAGE =
  /^https:\/\/.+$|^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

function imageReferences(images: string[]) {
  return images.map((url) => ({ type: "image_url", image_url: { url: acceptedImageUrl(url) } }));
}

function acceptedImageUrl(url: string): string {
  if (ACCEPTED_IMAGE.test(url)) return url;
  const shown = url.startsWith("data:") ? url.slice(0, Math.min(url.length, url.indexOf(",") + 1 || 80)) : url.slice(0, 80);
  throw new Error(`Reference image URL was not accepted: ${shown}`);
}

function frameImages(start?: string, end?: string) {
  const frames = [];
  if (start) {
    frames.push({
      type: "image_url",
      image_url: { url: acceptedImageUrl(start) },
      frame_type: "first_frame",
    });
  }
  if (end) {
    frames.push({
      type: "image_url",
      image_url: { url: acceptedImageUrl(end) },
      frame_type: "last_frame",
    });
  }
  return frames;
}

function commonVideo(plane: GenerationPlane): Record<string, unknown> {
  const settings = plane.settings;
  const audio = settings.generateAudio ?? settings.sound;
  return {
    ...(typeof settings.aspectRatio === "string" ? { aspect_ratio: settings.aspectRatio } : {}),
    ...(typeof settings.resolution === "string"
      ? { resolution: settings.resolution.toLowerCase() === "4k" ? "4K" : settings.resolution }
      : {}),
    ...(Number.isFinite(Number(settings.duration)) ? { duration: Number(settings.duration) } : {}),
    ...(typeof audio === "boolean" ? { generate_audio: audio } : {}),
    ...(typeof settings.seed === "number" ? { seed: settings.seed } : {}),
  };
}

function mapImage(plane: GenerationPlane, slug: string): Record<string, unknown> {
  const settings = plane.settings;
  const refs = imageReferences(urls(plane, "reference"));
  const batch = Number(settings.batchSize);
  const format = settings.outputFormat;
  return {
    model: slug,
    prompt: plane.prompt.text,
    ...(typeof settings.aspectRatio === "string" ? { aspect_ratio: settings.aspectRatio } : {}),
    ...(typeof settings.resolution === "string" ? { resolution: settings.resolution } : {}),
    ...(typeof settings.quality === "string" ? { quality: settings.quality } : {}),
    ...(typeof settings.effort === "string" ? { effort: settings.effort } : {}),
    ...(Number.isFinite(batch) && batch > 0 ? { n: Math.min(10, batch) } : {}),
    ...(typeof format === "string" && ["png", "jpeg", "webp", "svg"].includes(format)
      ? { output_format: format }
      : {}),
    response_format: "url",
    ...(refs.length ? { input_references: refs } : {}),
  };
}
