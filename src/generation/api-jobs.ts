import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "fs/promises";

import type { RowDataPacket } from "mysql2/promise";

import { execute, queryOne, queryRows } from "@/db/client";

import { uploadFilePath, uploadRoot, uploadTypePath } from "./local-upload";

export type ApiJobKind = "image" | "video" | "audio";

/** `id` means the bytes live in the uploads directory and are streamed back by
    /api/v1/jobs/<id>/files/<index>; `url` is used when the provider already
    handed out a fetchable https link. */
export type StoredImage = {
  index: number;
  mime: string;
  bytes: number;
  id?: string;
  url?: string;
  /** Provider https link these bytes were copied from, kept for the gallery. */
  sourceUrl?: string;
  /** File extension hint for archived video bytes. */
  ext?: string;
};

export type ApiJobResult = {
  images?: StoredImage[];
  video?: { url: string; sourceUrl?: string };
  audio?: { url: string; sourceUrl?: string };
};

export type ApiJobRow = {
  request_id: string;
  user_id: number;
  token_id: number | null;
  model_id: string;
  prompt: string | null;
  settings: unknown;
  kind: ApiJobKind;
  status: string;
  cost_usd: string | number | null;
  error: string | null;
  result: unknown;
  /** Platform key sealed with SESSION_SECRET while a studio job is in flight.
      NULL on every /api/v1 row, which keeps its own client in charge. */
  sealed_credentials: string | null;
  /** Team workspace this studio job belongs to. Null for personal and token runs. */
  team_id?: number | null;
  /** Consecutive polls that could not reach the platform. */
  attempts: number;
  idempotency_key: string | null;
  created_at: Date;
  updated_at: Date;
};

type JobPacket = ApiJobRow & RowDataPacket;

const SELECT_COLUMNS = `request_id, user_id, token_id, model_id, prompt, settings, kind, status, cost_usd, error,
   result, sealed_credentials, attempts, idempotency_key, team_id, created_at, updated_at`;

/** Statuses the platform never moves off again. */
export const TERMINAL_JOB_STATUSES: readonly string[] = ["completed", "failed", "canceled", "cancelled", "nsfw"];

export async function createApiJob(input: {
  requestId: string;
  userId: number;
  tokenId: number | null;
  modelId: string;
  kind: ApiJobKind;
  status: string;
  idempotencyKey: string | null;
  costUsd?: number | null;
  result?: ApiJobResult | null;
  prompt?: string | null;
  settings?: Record<string, unknown> | null;
  sealedCredentials?: string | null;
  teamId?: number | null;
}): Promise<void> {
  await execute(
    `INSERT INTO api_jobs
       (request_id, user_id, token_id, model_id, prompt, settings, kind, status, cost_usd, result,
        sealed_credentials, idempotency_key, team_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.requestId.slice(0, 128),
      input.userId,
      input.tokenId,
      input.modelId.slice(0, 128),
      input.prompt ? input.prompt.slice(0, 8000) : null,
      input.settings ? JSON.stringify(input.settings) : null,
      input.kind,
      input.status.slice(0, 32),
      input.costUsd ?? null,
      input.result ? JSON.stringify(input.result) : null,
      input.sealedCredentials ?? null,
      input.idempotencyKey ? input.idempotencyKey.slice(0, 128) : null,
      input.teamId ?? null,
    ],
  );
}

export async function findApiJob(requestId: string): Promise<ApiJobRow | null> {
  const row = await queryOne<JobPacket>(`SELECT ${SELECT_COLUMNS} FROM api_jobs WHERE request_id = ? LIMIT 1`, [
    requestId,
  ]);
  return row ? { ...row, settings: parseSettingsColumn(row.settings) } : null;
}

/** MySQL hands JSON back as a string through some drivers and as an object
    through others; callers should only ever see the object form. */
function parseSettingsColumn(value: unknown): Record<string, unknown> | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export async function findApiJobByIdempotency(
  userId: number,
  idempotencyKey: string,
): Promise<ApiJobRow | null> {
  return queryOne<JobPacket>(
    `SELECT ${SELECT_COLUMNS} FROM api_jobs WHERE user_id = ? AND idempotency_key = ? LIMIT 1`,
    [userId, idempotencyKey],
  );
}

export async function updateApiJob(
  requestId: string,
  patch: {
    status?: string;
    costUsd?: number | null;
    error?: string | null;
    result?: ApiJobResult | null;
    /** Pass `null` to retire the sealed key once the job can no longer move. */
    sealedCredentials?: string | null;
  },
): Promise<void> {
  const sets: string[] = [];
  const params: Array<string | number | null> = [];
  if (patch.status !== undefined) {
    sets.push("status = ?");
    params.push(patch.status.slice(0, 32));
  }
  if (patch.costUsd !== undefined) {
    sets.push("cost_usd = ?");
    params.push(patch.costUsd);
  }
  if (patch.error !== undefined) {
    sets.push("error = ?");
    params.push(patch.error);
  }
  if (patch.result !== undefined) {
    sets.push("result = ?");
    params.push(patch.result ? JSON.stringify(patch.result) : null);
  }
  if (patch.sealedCredentials !== undefined) {
    sets.push("sealed_credentials = ?");
    params.push(patch.sealedCredentials);
  }
  if (!sets.length) return;
  params.push(requestId);
  await execute(`UPDATE api_jobs SET ${sets.join(", ")} WHERE request_id = ?`, params);
}

/** One poll that could not reach the platform. Returns the new count so the
    caller can decide whether the job has been given up on. */
export async function bumpApiJobAttempts(requestId: string, error: string | null): Promise<number> {
  await execute(`UPDATE api_jobs SET attempts = attempts + 1, error = ? WHERE request_id = ?`, [
    error,
    requestId,
  ]);
  const row = await queryOne<RowDataPacket & { attempts: number }>(
    `SELECT attempts FROM api_jobs WHERE request_id = ? LIMIT 1`,
    [requestId],
  );
  return Number(row?.attempts ?? 0);
}

/** Jobs a browser is no longer needed for: they carry a sealed key and have not
    reached a terminal state yet. */
export async function listSettleableJobs(input: {
  userId?: number;
  limit?: number;
  maxAgeMs: number;
}): Promise<ApiJobRow[]> {
  const params: Array<number | string> = [];
  const marks = TERMINAL_JOB_STATUSES.map(() => "?").join(", ");
  let sql = `SELECT ${SELECT_COLUMNS} FROM api_jobs
              WHERE sealed_credentials IS NOT NULL
                AND status NOT IN (${marks})
                AND created_at > DATE_SUB(NOW(), INTERVAL ? SECOND)`;
  params.push(...TERMINAL_JOB_STATUSES);
  params.push(Math.max(1, Math.floor(input.maxAgeMs / 1000)));
  if (input.userId !== undefined) {
    sql += ` AND user_id = ?`;
    params.push(input.userId);
  }
  sql += ` ORDER BY created_at ASC LIMIT ?`;
  params.push(Math.max(1, Math.floor(input.limit ?? 10)));
  const rows = await queryRows<JobPacket>(sql, params);
  return rows.map((row) => ({ ...row, settings: parseSettingsColumn(row.settings) }));
}

/** Request ids of this account's jobs that are still moving, so a stale browser
    snapshot cannot delete a row the server is about to finish. */
export async function listActiveJobIds(userId: number): Promise<Set<string>> {
  const marks = TERMINAL_JOB_STATUSES.map(() => "?").join(", ");
  const rows = await queryRows<RowDataPacket & { request_id: string }>(
    `SELECT request_id FROM api_jobs
      WHERE user_id = ? AND sealed_credentials IS NOT NULL AND status NOT IN (${marks})`,
    [userId, ...TERMINAL_JOB_STATUSES],
  );
  return new Set(rows.map((row) => row.request_id));
}

export function parseJobResult(value: unknown): ApiJobResult {
  if (!value) return {};
  if (typeof value === "string") {
    try {
      return parseJobResult(JSON.parse(value) as unknown);
    } catch {
      return {};
    }
  }
  if (typeof value !== "object" || Array.isArray(value)) return {};
  const record = value as { images?: unknown; video?: unknown; audio?: unknown };
  const images = Array.isArray(record.images)
    ? record.images.flatMap((item): StoredImage[] => {
        if (item === null || typeof item !== "object") return [];
        const row = item as Record<string, unknown>;
        if (typeof row.index !== "number") return [];
        return [
          {
            index: row.index,
            mime: typeof row.mime === "string" ? row.mime : "",
            bytes: typeof row.bytes === "number" ? row.bytes : 0,
            ...(typeof row.id === "string" ? { id: row.id } : {}),
            ...(typeof row.url === "string" ? { url: row.url } : {}),
            ...(typeof row.sourceUrl === "string" ? { sourceUrl: row.sourceUrl } : {}),
          },
        ];
      })
    : undefined;
  const videoRow =
    record.video !== null && typeof record.video === "object"
      ? (record.video as { url?: unknown; sourceUrl?: unknown })
      : null;
  const videoUrl = videoRow?.url;
  const videoSource = typeof videoRow?.sourceUrl === "string" ? videoRow.sourceUrl : undefined;
  const audioRow =
    record.audio !== null && typeof record.audio === "object"
      ? (record.audio as { url?: unknown; sourceUrl?: unknown })
      : null;
  const audioUrl = audioRow?.url;
  const audioSource = typeof audioRow?.sourceUrl === "string" ? audioRow.sourceUrl : undefined;
  return {
    ...(images?.length ? { images } : {}),
    ...(typeof videoUrl === "string"
      ? { video: { url: videoUrl, ...(videoSource ? { sourceUrl: videoSource } : {}) } }
      : {}),
    ...(typeof audioUrl === "string"
      ? { audio: { url: audioUrl, ...(audioSource ? { sourceUrl: audioSource } : {}) } }
      : {}),
  };
}

/** OpenRouter returns image bytes inline as data URLs. They are far too large
    for a JSON reply, so they go to the uploads directory and the job keeps the
    file id. A provider that returns plain https links is stored as-is. */
export async function storeJobImages(images: Array<{ url: string }>): Promise<StoredImage[]> {
  const stored: StoredImage[] = [];
  for (const [index, image] of images.entries()) {
    stored.push(await storeJobImage(index, image.url));
  }
  return stored;
}

async function storeJobImage(index: number, url: string): Promise<StoredImage> {
  const data = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(url);
  if (!data) {
    return { index, mime: "", bytes: 0, url };
  }
  const mime = data[1] || "application/octet-stream";
  const payload = data[3] ?? "";
  let bytes: Buffer;
  try {
    bytes = Buffer.from(payload, data[2] ? "base64" : "utf8");
  } catch {
    return { index, mime, bytes: 0, url };
  }
  const id = randomUUID();
  try {
    await mkdir(uploadRoot(), { recursive: true });
    await writeFile(uploadFilePath(id), bytes);
    await writeFile(uploadTypePath(id), mime);
    return { index, mime, bytes: bytes.byteLength, id };
  } catch (caught) {
    console.error("[api] image store failed", caught instanceof Error ? caught.message : caught);
    return { index, mime, bytes: bytes.byteLength, url };
  }
}
