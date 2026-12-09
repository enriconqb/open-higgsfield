export type ImagePriceLine = {
  billable: string;
  unit: string;
  costUsd: number;
  variant?: string;
};

export type OpenRouterQuote =
  | { kind: "video"; skus: Record<string, number>; sizes?: string[] }
  | { kind: "image"; lines: ImagePriceLine[] }
  | {
      kind: "audio";
      /** USD per input character — OpenRouter `pricing.prompt`. */
      prompt: number;
      /** USD per generated audio second — OpenRouter `pricing.completion`. */
      completion: number;
    };

export type EstimateInput = {
  resolution?: string;
  aspectRatio?: string;
  duration?: number;
  audio?: boolean;
  images: number;
  videos: number;
  audios: number;
  /** Seconds of attached reference video. Seedance bills these on top of the output. */
  referenceSeconds?: number;
  batch: number;
  /** Billable TTS script length (`plane.prompt.text.length`). */
  characters?: number;
};

/** USD from a cached OpenRouter price table and the controls the user has set. */
export function estimateUsd(quote: OpenRouterQuote, input: EstimateInput): number | null {
  const total =
    quote.kind === "video"
      ? estimateVideo(quote.skus, quote.sizes, input)
      : quote.kind === "image"
        ? estimateImage(quote.lines, input)
        : estimateAudio(quote, input);
  if (total === null || !Number.isFinite(total) || total <= 0) return null;
  return total;
}

function estimateAudio(
  quote: Extract<OpenRouterQuote, { kind: "audio" }>,
  input: EstimateInput,
): number | null {
  const batch = input.batch > 0 ? input.batch : 1;
  const chars = Math.max(0, input.characters ?? 0);
  const seconds = input.duration && input.duration > 0 ? input.duration : 0;
  let total = 0;
  if (quote.prompt > 0) total += quote.prompt * chars * batch;
  if (quote.completion > 0 && seconds > 0) total += quote.completion * seconds * batch;
  return total > 0 ? total : null;
}

export function formatUsd(amount: number): string {
  return `$${amount.toFixed(amount >= 1 ? 2 : 3)}`;
}

function estimateVideo(skus: Record<string, number>, sizes: string[] | undefined, input: EstimateInput): number | null {
  const duration = input.duration && input.duration > 0 ? input.duration : 0;
  const perSecond = outputPerSecond(skus, input.resolution, input.audio, input.videos > 0);
  const tokens = perSecond === undefined ? tokenUsd(skus, sizes, input, duration) : 0;
  let total = perSecond !== undefined && duration > 0 ? perSecond * duration : tokens;
  total += inputVideoSecondsUsd(skus, input);
  total += imageInputRate(skus) * input.images;
  total +=
    (firstSku(
      skus,
      (key) => /audio/.test(key) && /input|reference/.test(key) && !/second|duration/.test(key),
    ) ?? 0) * input.audios;
  const floor = firstSku(skus, (key) => key.includes("minimum"));
  if (floor !== undefined) total = Math.max(total, floor);
  return total > 0 ? total : null;
}

function estimateImage(lines: ImagePriceLine[], input: EstimateInput): number | null {
  const resolution = (input.resolution ?? "").toLowerCase();
  const output = matchingLine(lines, "output_image", resolution);
  const incoming = matchingLine(lines, "input_image", resolution) ?? matchingLine(lines, "input_reference", resolution);
  let total = 0;
  if (output) total += lineCost(output, resolution) * Math.max(1, input.batch);
  if (incoming) total += lineCost(incoming, resolution) * input.images;
  return total > 0 ? total : null;
}

function outputPerSecond(
  skus: Record<string, number>,
  resolution: string | undefined,
  audio: boolean | undefined,
  videoInput: boolean,
): number | undefined {
  const res = (resolution ?? "").toLowerCase();
  const entries = Object.entries(skus).filter(([key]) => /second|duration/.test(key) && !/token|megapixel|minimum/.test(key));
  const pool = videoInput && entries.some(([key]) => /continuation|with_video/.test(key))
    ? entries.filter(([key]) => /continuation|with_video/.test(key))
    : entries.filter(([key]) => !/continuation|reference_duration|reference_input/.test(key));
  const audioPool = pool.filter(([key]) => (audio ? /with_audio/.test(key) : /without_audio/.test(key)));
  const ranked = (audioPool.length ? audioPool : pool.filter(([key]) => !/with_audio|without_audio/.test(key))).slice();
  ranked.sort((a, b) => score(b[0], res) - score(a[0], res));
  const wanted = videoTier(res);
  const priced = ranked.flatMap(([key, rate]) => {
    const tier = tierInKey(key);
    return tier ? [{ tier, rate }] : [];
  });
  /* A flat per-second price has no tier in its name. The token table prices each
     resolution from the pixels actually sent, so that one is used instead. */
  if (!wanted) {
    const best = ranked[0];
    return best && score(best[0], res) > 0 ? best[1] : undefined;
  }
  const exact = priced.find((item) => item.tier === wanted);
  if (exact) return exact.rate;
  if (priced.length === 0 || Object.keys(skus).some((key) => key.includes("video_tokens"))) return undefined;
  const wantedSide = SHORT_SIDE[wanted]!;
  const nearest = priced.reduce((best, item) =>
    Math.abs(SHORT_SIDE[item.tier]! - wantedSide) < Math.abs(SHORT_SIDE[best.tier]! - wantedSide) ? item : best,
  );
  return nearest.rate * (wantedSide / SHORT_SIDE[nearest.tier]!) ** 2;
}

const VIDEO_TIERS = ["1080p", "720p", "480p", "4k"] as const;

function videoTier(resolution: string): (typeof VIDEO_TIERS)[number] | null {
  if (!resolution) return null;
  if (resolution.includes("1080")) return "1080p";
  if (resolution.includes("720")) return "720p";
  if (resolution.includes("480")) return "480p";
  if (resolution.includes("4k") || resolution.includes("2160")) return "4k";
  return null;
}

function tierInKey(key: string): (typeof VIDEO_TIERS)[number] | null {
  return videoTier(key.toLowerCase());
}

function score(key: string, resolution: string): number {
  let value = 1;
  if (resolution && key.toLowerCase().includes(resolution)) value += 4;
  if (/_output|duration_seconds/.test(key)) value += 1;
  return value;
}

const FPS = 24;
const SHORT_SIDE: Record<string, number> = { "480p": 480, "720p": 720, "1080p": 1080, "4k": 2160 };

function tokenUsd(
  skus: Record<string, number>,
  sizes: string[] | undefined,
  input: EstimateInput,
  duration: number,
): number {
  const videoInput = input.videos > 0;
  const rate = tokenRate(skus, input.resolution, input.audio, videoInput);
  const frame = frameSize(sizes, input.resolution, input.aspectRatio);
  const reference = videoInput ? Math.max(0, input.referenceSeconds ?? 0) : 0;
  const billed = duration + reference;
  if (rate === undefined || !frame || billed <= 0) return 0;
  /* The encoder writes duration×24 frames plus the closing frame. */
  const frames = billed * FPS + 1;
  return Math.floor((frame.width * frame.height * frames) / 1024) * rate;
}

function tokenRate(
  skus: Record<string, number>,
  resolution: string | undefined,
  audio: boolean | undefined,
  videoInput: boolean,
): number | undefined {
  const entries = Object.entries(skus).filter(([key]) => key.includes("video_tokens"));
  if (!entries.length) return undefined;
  const pool = entries.filter(([key]) =>
    videoInput ? key.includes("with_video_input") : !key.includes("with_video_input"),
  );
  const ranked = (pool.length ? pool : entries).slice();
  const res = (resolution ?? "").toLowerCase();
  ranked.sort((a, b) => tokenScore(b[0], res, audio) - tokenScore(a[0], res, audio));
  const rate = ranked[0]?.[1];
  /* A quote of a few dollars is the per-million figure from the price card. */
  return rate !== undefined && rate >= 0.001 ? rate / 1_000_000 : rate;
}

function tokenScore(key: string, resolution: string, audio: boolean | undefined): number {
  let value = 1;
  if (resolution && key.toLowerCase().includes(resolution)) value += 4;
  if (audio === false && key.includes("without_audio")) value += 2;
  if (audio !== false && key === "video_tokens") value += 2;
  return value;
}

/** Pixels Seedance actually encodes. The fast model's advertised list says 480×640 and 854×480. */
const SEEDANCE_FRAME: Record<string, { width: number; height: number }> = {
  "480p 21:9": { width: 992, height: 432 },
  "480p 16:9": { width: 864, height: 496 },
  "480p 4:3": { width: 752, height: 560 },
  "480p 1:1": { width: 640, height: 640 },
  "480p 3:4": { width: 560, height: 752 },
  "480p 9:16": { width: 496, height: 864 },
  "720p 21:9": { width: 1470, height: 630 },
  "720p 16:9": { width: 1280, height: 720 },
  "720p 4:3": { width: 1112, height: 834 },
  "720p 1:1": { width: 960, height: 960 },
  "720p 3:4": { width: 834, height: 1112 },
  "720p 9:16": { width: 720, height: 1280 },
};

const SEEDANCE_MARK = new Set(["854x480", "480x640", "864x496", "560x752", "496x864", "752x560"]);

function frameSize(
  sizes: string[] | undefined,
  resolution: string | undefined,
  aspectRatio: string | undefined,
): { width: number; height: number } | null {
  const official = SEEDANCE_FRAME[`${(resolution ?? "").toLowerCase()} ${aspectRatio ?? ""}`];
  if (official && (sizes ?? []).some((size) => SEEDANCE_MARK.has(size))) return official;
  const tier = SHORT_SIDE[(resolution ?? "720p").toLowerCase()];
  if (!tier) return null;
  const parsed = (sizes ?? []).flatMap((size) => {
    const match = /^(\d+)x(\d+)$/.exec(size);
    if (!match) return [];
    return [{ width: Number(match[1]), height: Number(match[2]) }];
  });
  const bucket = parsed.filter((size) => nearestTier(Math.min(size.width, size.height)) === tier);
  const ratio = aspectNumber(aspectRatio) ?? 16 / 9;
  const list = bucket.length ? bucket : [fallbackFrame(tier, ratio)];
  return list.reduce((best, item) =>
    Math.abs(item.width / item.height - ratio) < Math.abs(best.width / best.height - ratio) ? item : best,
  );
}

function nearestTier(short: number): number {
  return [480, 720, 1080, 2160].reduce((best, item) =>
    Math.abs(item - short) < Math.abs(best - short) ? item : best,
  );
}

function fallbackFrame(short: number, ratio: number): { width: number; height: number } {
  const landscape = ratio >= 1;
  const long = Math.round((short * Math.max(ratio, 1 / ratio)) / 2) * 2;
  return landscape ? { width: long, height: short } : { width: short, height: long };
}

function aspectNumber(value: string | undefined): number | null {
  const match = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(value ?? "");
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!width || !height) return null;
  return width / height;
}

function inputVideoSecondsUsd(skus: Record<string, number>, input: EstimateInput): number {
  const seconds = input.videos > 0 ? Math.max(0, input.referenceSeconds ?? 0) : 0;
  if (seconds <= 0) return 0;
  const entries = Object.entries(skus).filter(([key]) => key.startsWith("input_video_seconds"));
  if (!entries.length) return 0;
  const tier = videoTier((input.resolution ?? "").toLowerCase());
  const exact = tier ? entries.find(([key]) => key.includes(tier)) : undefined;
  return (exact?.[1] ?? entries[0][1]) * seconds;
}

function imageInputRate(skus: Record<string, number>): number {
  return (
    firstSku(skus, (key) => /per_image_input|reference_images|reference_input_images/.test(key)) ?? 0
  );
}

function firstSku(skus: Record<string, number>, test: (key: string) => boolean): number | undefined {
  const found = Object.entries(skus).find(([key]) => test(key));
  return found ? found[1] : undefined;
}

function matchingLine(lines: ImagePriceLine[], billable: string, resolution: string): ImagePriceLine | undefined {
  const group = lines.filter((line) => line.billable === billable);
  return (
    group.find((line) => line.variant && resolution.includes(line.variant.toLowerCase())) ??
    group.find((line) => !line.variant)
  );
}

function lineCost(line: ImagePriceLine, resolution: string): number {
  if (line.unit === "image") return line.costUsd;
  if (line.unit === "megapixel") return line.costUsd * megapixels(resolution);
  return 0;
}

function megapixels(resolution: string): number {
  if (resolution.includes("4k")) return 8;
  if (resolution.includes("2k")) return 4;
  if (resolution.includes("1080")) return 2;
  return 1;
}

/** `cents_*` SKUs are cents; every other video SKU on this API is USD. */
export function skuUsd(key: string, raw: string): number | null {
  const value = Number(raw);
  if (!Number.isFinite(value)) return null;
  return key.includes("cents") ? value / 100 : value;
}
