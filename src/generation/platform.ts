import { withBasePath } from "@/base-path";

import { toAuthorizationHeader } from "./credentials";
import { openRouterFetch } from "./openrouter-fetch";
import { playableSpeech } from "./speech-container";

const DEFAULT_BASE = "https://openrouter.ai/api/v1";

export class PlatformError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, body: unknown) {
    super(messageFromBody(status, body));
    this.name = "PlatformError";
    this.status = status;
    this.body = body;
  }
}

export type QueuedGeneration = {
  status: string;
  requestId: string;
  statusUrl: string;
  cancelUrl: string;
  /** Image jobs finish inside submit; the studio skips polling when this is set. */
  immediate?: GenerationStatus;
};

export type GenerationStatus = {
  status: string;
  requestId: string;
  /** `sourceUrl` is the provider link the archived copy came from, kept for the
      gallery and for a reference that has to be sent on. */
  images?: Array<{ url: string; sourceUrl?: string }>;
  video?: { url: string; sourceUrl?: string };
  audio?: { url: string; sourceUrl?: string };
  error?: unknown;
  /** USD reported by OpenRouter on a finished job. */
  costUsd?: number;
};

export type StatusResult =
  | { requestId: string; status: GenerationStatus }
  | { requestId: string; error: string };

export type PlatformClientOptions = {
  apiKey: string;
  baseUrl?: string;
  fetch?: typeof fetch;
};

const HIGGSFIELD_MODEL = /^[a-z0-9][a-z0-9._/-]*$/i;

export function createHiggsfieldClient(options: PlatformClientOptions) {
  const baseUrl = (options.baseUrl || "").replace(/\/$/, "");
  const fetchImpl = options.fetch ?? fetch;
  const auth = toAuthorizationHeader(options.apiKey, "higgsfield");

  async function send(method: "GET" | "POST", path: string, body?: Record<string, unknown>) {
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: auth,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const payload = await readJson(response);
    if (!response.ok) throw new PlatformError(response.status, payload);
    return payload;
  }

  return {
    async submit(path: string, input: Record<string, unknown>): Promise<QueuedGeneration> {
      if (!HIGGSFIELD_MODEL.test(path) || path.includes("..")) {
        throw new PlatformError(400, { detail: "Invalid model" });
      }
      return mapHiggsfieldQueued(await send("POST", `/${path}`, input));
    },
    async status(requestId: string): Promise<GenerationStatus> {
      if (!requestId) throw new PlatformError(400, { detail: "Missing request id" });
      return mapHiggsfieldStatus(await send("GET", `/requests/${encodeURIComponent(requestId)}/status`));
    },
  };
}

function mapHiggsfieldQueued(payload: unknown): QueuedGeneration {
  const data = asRecord(payload);
  const requestId = stringField(data, "request_id");
  if (!requestId) throw new PlatformError(502, { detail: "Platform response missing request_id" });
  return {
    status: stringField(data, "status") ?? "queued",
    requestId,
    statusUrl: stringField(data, "status_url") ?? "",
    cancelUrl: stringField(data, "cancel_url") ?? "",
  };
}

function mapHiggsfieldStatus(payload: unknown): GenerationStatus {
  const data = asRecord(payload);
  const images = Array.isArray(data.images)
    ? data.images.flatMap((item) => {
        const url = asRecord(item).url;
        return typeof url === "string" ? [{ url }] : [];
      })
    : undefined;
  const videoUrl = asRecord(data.video).url;
  return {
    status: stringField(data, "status") ?? "unknown",
    requestId: stringField(data, "request_id") ?? "",
    ...(images?.length ? { images } : {}),
    ...(typeof videoUrl === "string" ? { video: { url: videoUrl } } : {}),
    ...(data.error !== undefined ? { error: data.error } : {}),
  };
}

export function openRouterBaseUrl(): string {
  return (process.env.OPENROUTER_API_BASE || DEFAULT_BASE).replace(/\/$/, "");
}

export function createPlatformClient(options: PlatformClientOptions) {
  const baseUrl = (options.baseUrl || openRouterBaseUrl()).replace(/\/$/, "");
  const fetchImpl = options.fetch ?? openRouterFetch;
  const auth = toAuthorizationHeader(options.apiKey, "openrouter");

  async function send(method: "GET" | "POST", path: string, body?: Record<string, unknown>) {
    const url = path.startsWith("http") ? path : `${baseUrl}${path}`;
    console.info("[platform] request", { method, url, body: body ?? null });
    const response = await fetchImpl(url, {
      method,
      headers: {
        Authorization: auth,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

    const payload = await readJson(response);
    console.info("[platform] response", { method, url, status: response.status, body: summarize(payload) });
    if (!response.ok) throw new PlatformError(response.status, payload);
    return payload;
  }

  return {
    async submitVideo(input: Record<string, unknown>): Promise<QueuedGeneration> {
      const queued = mapQueued(await send("POST", "/videos", input));
      return queued;
    },
    async submitImage(input: Record<string, unknown>): Promise<QueuedGeneration> {
      const payload = await send("POST", "/images", input);
      const images = mapImages(payload);
      const requestId = `img-${crypto.randomUUID()}`;
      const costUsd = readCost(asRecord(payload));
      const immediate: GenerationStatus = {
        status: images.length ? "completed" : "failed",
        requestId,
        ...(images.length ? { images } : { error: "Image response had no data" }),
        ...(costUsd !== undefined ? { costUsd } : {}),
      };
      return {
        status: immediate.status,
        requestId,
        statusUrl: "",
        cancelUrl: "",
        immediate,
      };
    },
    async submitSpeech(input: Record<string, unknown>): Promise<QueuedGeneration> {
      const url = `${baseUrl}/audio/speech`;
      console.info("[platform] request", { method: "POST", url, body: input });
      const response = await fetchImpl(url, {
        method: "POST",
        headers: {
          Authorization: auth,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(input),
      });
      if (!response.ok) {
        const payload = await readJson(response);
        console.info("[platform] response", { method: "POST", url, status: response.status, body: summarize(payload) });
        throw new PlatformError(response.status, payload);
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      const requestId =
        response.headers.get("X-Generation-Id")?.trim() ||
        response.headers.get("x-generation-id")?.trim() ||
        `aud-${crypto.randomUUID()}`;
      if (!bytes.byteLength) {
        const immediate: GenerationStatus = {
          status: "failed",
          requestId,
          error: "Speech response had no audio bytes",
        };
        return { status: immediate.status, requestId, statusUrl: "", cancelUrl: "", immediate };
      }
      const contentType = response.headers.get("Content-Type") || speechMime(input.response_format);
      const playable = playableSpeech(bytes, contentType);
      const dataUrl = `data:${playable.mime};base64,${playable.bytes.toString("base64")}`;
      console.info("[platform] response", {
        method: "POST",
        url,
        status: response.status,
        body: { bytes: playable.bytes.byteLength, mime: playable.mime },
      });
      const immediate: GenerationStatus = {
        status: "completed",
        requestId,
        audio: { url: dataUrl },
      };
      return { status: immediate.status, requestId, statusUrl: "", cancelUrl: "", immediate };
    },
    async status(requestId: string): Promise<GenerationStatus> {
      if (!requestId) throw new PlatformError(400, { detail: "Missing request id" });
      return mapStatus(await send("GET", `/videos/${encodeURIComponent(requestId)}`), requestId);
    },
  };
}

function mapQueued(payload: unknown): QueuedGeneration {
  const data = asRecord(payload);
  const requestId = stringField(data, "id") ?? stringField(data, "generation_id");
  if (!requestId) throw new PlatformError(502, { detail: "OpenRouter response missing id" });
  const polling = stringField(data, "polling_url") ?? "";
  return {
    status: normalizeStatus(stringField(data, "status") ?? "pending"),
    requestId,
    statusUrl: polling.startsWith("http") ? polling : polling ? `https://openrouter.ai${polling}` : "",
    cancelUrl: "",
  };
}

function mapStatus(payload: unknown, requestId: string): GenerationStatus {
  const data = asRecord(payload);
  const id = stringField(data, "id") ?? requestId;
  const videoUrl = playableVideoUrl(data, id);
  const error = data.error;
  const costUsd = readCost(data);

  return {
    status: normalizeStatus(stringField(data, "status") ?? "unknown"),
    requestId: id,
    ...(videoUrl ? { video: { url: videoUrl } } : {}),
    ...(error !== undefined ? { error } : {}),
    ...(costUsd !== undefined ? { costUsd } : {}),
  };
}

function readCost(data: Record<string, unknown>): number | undefined {
  const usage = data.usage;
  if (!usage || typeof usage !== "object") return undefined;
  const cost = (usage as { cost?: unknown }).cost;
  const amount = typeof cost === "number" ? cost : typeof cost === "string" ? Number(cost) : Number.NaN;
  return Number.isFinite(amount) && amount > 0 ? amount : undefined;
}

function playableVideoUrl(data: Record<string, unknown>, jobId: string): string | undefined {
  const signed = stringList(data.urls)[0];
  if (signed) return signed;
  const published = firstPublicVideoUrl(data.unsigned_urls);
  if (published) return published;
  if (stringList(data.unsigned_urls).length && jobId) {
    return withBasePath(`/api/media?job=${encodeURIComponent(jobId)}&index=0`);
  }
  return undefined;
}

/** An unsigned URL the provider can fetch without our API key. */
export function firstPublicVideoUrl(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;
  for (const item of value) {
    const url =
      typeof item === "string"
        ? item
        : item !== null && typeof item === "object" && "url" in item
          ? (item as { url?: unknown }).url
          : undefined;
    if (typeof url !== "string" || !/^https?:\/\//.test(url)) continue;
    try {
      if (/(^|\.)openrouter\.ai$/i.test(new URL(url).hostname)) continue;
    } catch {
      continue;
    }
    return url;
  }
  return undefined;
}

export function mapImages(payload: unknown): Array<{ url: string; sourceUrl?: string }> {
  const data = asRecord(payload).data;
  if (!Array.isArray(data)) return [];
  return data.flatMap((item) => {
    const row = asRecord(item);
    const remote = typeof row.url === "string" && /^https:\/\//i.test(row.url) ? row.url : undefined;
    const b64 = row.b64_json;
    if (typeof b64 === "string" && b64) {
      const media = typeof row.media_type === "string" ? row.media_type : "image/png";
      return [{ url: `data:${media};base64,${b64}`, ...(remote ? { sourceUrl: remote } : {}) }];
    }
    if (remote) return [{ url: remote }];
    return [];
  });
}

function normalizeStatus(status: string): string {
  if (status === "cancelled") return "canceled";
  if (status === "expired") return "failed";
  return status;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.length > 0);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringField(value: Record<string, unknown>, key: string): string | undefined {
  const field = value[key];
  return typeof field === "string" ? field : undefined;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function summarize(payload: unknown): unknown {
  const data = asRecord(payload);
  const images = asRecord(payload).data;
  if (Array.isArray(images)) {
    return { ...data, data: images.map(() => ({ b64_json: "[omitted]" })) };
  }
  return payload;
}

function speechMime(format: unknown): string {
  if (format === "pcm") return "audio/pcm";
  if (format === "wav") return "audio/wav";
  return "audio/mpeg";
}

function messageFromBody(status: number, body: unknown): string {
  const record = asRecord(body);
  const detail = record.detail;
  if (typeof detail === "string" && detail) return detail;
  const error = asRecord(record.error);
  if (typeof error.message === "string" && error.message) return error.message;
  if (typeof record.error === "string" && record.error) return record.error;
  const message = record.message;
  if (typeof message === "string" && message) return message;
  return `OpenRouter request failed (${status})`;
}
