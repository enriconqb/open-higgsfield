import type { RowDataPacket } from "mysql2/promise";

import { execute, queryOne } from "@/db/client";
import { openRouterFetch } from "@/generation/openrouter-fetch";

import { tunedOpenRouterModels } from "./catalog";
import { openRouterSlug } from "./catalog/openrouter-slugs";
import { installRoster, resolveModelRoster, ROSTER_URL, rosterFromPayload, type RosterRemote, type StoredRoster } from "./catalog/roster";
import type { ModelEntry } from "./catalog/types";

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
  if (force && !decision.fetched) throw new Error("OpenRouter did not return its model list. The roster was not changed.");
  installRoster(decision.models);
  if (decision.next) {
    const saved = await writeStored(decision.next);
    if (force && !saved) throw new Error("The refreshed roster could not be saved.");
  }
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

async function writeStored(roster: StoredRoster): Promise<boolean> {
  try {
    await execute(
      `INSERT INTO model_roster (id, fetched_at_ms, models_json) VALUES (1, ?, ?)
       ON DUPLICATE KEY UPDATE fetched_at_ms = VALUES(fetched_at_ms), models_json = VALUES(models_json)`,
      [roster.fetchedAt, JSON.stringify(roster.models)],
    );
    return true;
  } catch (caught) {
    console.error("[model-roster] write failed", caught);
    return false;
  }
}

async function fetchRemote(): Promise<RosterRemote[] | null> {
  try {
    const response = await openRouterFetch(ROSTER_URL);
    if (!response.ok) return null;
    return rosterFromPayload(await response.json());
  } catch (caught) {
    console.error("[model-roster] fetch failed", caught);
    return null;
  }
}
