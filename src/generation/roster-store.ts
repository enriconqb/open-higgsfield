import type { RowDataPacket } from "mysql2/promise";

import { execute, queryOne } from "@/db/client";
import { openRouterFetch } from "@/generation/openrouter-fetch";

import { tunedOpenRouterModels } from "./catalog";
import { openRouterSlug } from "./catalog/openrouter-slugs";
import { installRoster, resolveModelRoster, type RosterRemote, type StoredRoster } from "./catalog/roster";
import type { ModelEntry, Surface } from "./catalog/types";

type RosterRow = RowDataPacket & { fetched_at_ms: number; models_json: string | RosterRemote[] };

export async function syncModelRoster(force = false): Promise<ModelEntry[]> {
  const stored = await readStored();
  const decision = await resolveModelRoster({
    now: Date.now(),
    stored,
    tuned: tunedEntries(),
    slugOf,
    force,
    fetch: fetchRemote,
  });
  if (decision.next) await writeStored(decision.next);
  installRoster(decision.models);
  return decision.models;
}

function tunedEntries(): ModelEntry[] {
  return tunedOpenRouterModels().filter((entry) => slugOf(entry.id) != null);
}

function slugOf(id: string): string | null {
  try {
    return openRouterSlug(id);
  } catch {
    return null;
  }
}

async function readStored(): Promise<StoredRoster | null> {
  try {
    const row = await queryOne<RosterRow>("SELECT fetched_at_ms, models_json FROM model_roster WHERE id = 1");
    if (!row) return null;
    const models = typeof row.models_json === "string" ? (JSON.parse(row.models_json) as RosterRemote[]) : row.models_json;
    if (!Array.isArray(models)) return null;
    return { fetchedAt: Number(row.fetched_at_ms), models };
  } catch (caught) {
    console.error("[model-roster] read failed", caught);
    return null;
  }
}

async function writeStored(roster: StoredRoster): Promise<void> {
  try {
    await execute(
      `INSERT INTO model_roster (id, fetched_at_ms, models_json) VALUES (1, ?, ?)
       ON DUPLICATE KEY UPDATE fetched_at_ms = VALUES(fetched_at_ms), models_json = VALUES(models_json)`,
      [roster.fetchedAt, JSON.stringify(roster.models)],
    );
  } catch (caught) {
    console.error("[model-roster] write failed", caught);
    throw caught;
  }
}

async function fetchRemote(): Promise<RosterRemote[] | null> {
  try {
    const response = await openRouterFetch("https://openrouter.ai/api/v1/models");
    if (!response.ok) return null;
    const body = (await response.json()) as { data?: unknown };
    if (!Array.isArray(body.data)) return null;
    return body.data.flatMap(remoteOf);
  } catch (caught) {
    console.error("[model-roster] fetch failed", caught);
    return null;
  }
}

function remoteOf(value: unknown): RosterRemote[] {
  if (!value || typeof value !== "object") return [];
  const record = value as { id?: unknown; name?: unknown; architecture?: { output_modalities?: unknown } };
  if (typeof record.id !== "string" || !record.id.includes("/")) return [];
  const modalities = record.architecture?.output_modalities;
  const surface = surfaceOf(Array.isArray(modalities) ? modalities : []);
  return [{ slug: record.id, name: typeof record.name === "string" && record.name.trim() ? record.name : record.id, surface }];
}

function surfaceOf(modalities: unknown[]): Surface | null {
  const names = modalities.filter((item): item is string => typeof item === "string");
  if (names.includes("video")) return "video";
  if (names.includes("image")) return "image";
  if (names.includes("audio")) return "audio";
  return null;
}
