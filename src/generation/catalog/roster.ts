import { imageModel } from "./defaults";
import type { ModelEntry, Surface } from "./types";

const DAY = 24 * 60 * 60 * 1000;

/** OpenRouter output modalities the studio can generate, in the order a mixed model is read. */
const SURFACE_OF_MODALITY: ReadonlyMap<string, Surface> = new Map([
  ["video", "video"],
  ["image", "image"],
  ["audio", "audio"],
  ["speech", "audio"],
]);

/** Without the filter OpenRouter lists only models that also output text. */
export const ROSTER_URL = `https://openrouter.ai/api/v1/models?output_modalities=${[...SURFACE_OF_MODALITY.keys()].join(",")}`;

export type RosterRemote = {
  slug: string;
  name: string;
  surface: Surface | null;
};

export type StoredRoster = {
  fetchedAt: number;
  models: RosterRemote[];
};

export type RosterDecision = {
  models: ModelEntry[];
  next: StoredRoster | null;
  fetched: boolean;
};

const runtimeModels = new Map<string, ModelEntry>();
const runtimeSlugs = new Map<string, string>();

export function installRoster(models: readonly ModelEntry[]): void {
  runtimeModels.clear();
  runtimeSlugs.clear();
  for (const model of models) {
    runtimeModels.set(model.id, model);
    const slug = model.paths?.text;
    if (slug) runtimeSlugs.set(model.id, slug);
  }
}

export function runtimeModel(id: string): ModelEntry | undefined {
  return runtimeModels.get(id);
}

export function runtimeSlug(id: string): string | undefined {
  return runtimeSlugs.get(id);
}

export async function resolveModelRoster(input: {
  now: number;
  stored: StoredRoster | null;
  tuned: readonly ModelEntry[];
  slugOf: (id: string) => string | null;
  force: boolean;
  fetch: () => Promise<RosterRemote[] | null>;
}): Promise<RosterDecision> {
  const fresh = input.stored != null && input.now - input.stored.fetchedAt < DAY;
  if (!input.force && fresh && input.stored) {
    return { models: merge(input.stored.models, input.tuned, input.slugOf), next: null, fetched: false };
  }
  const fetched = await input.fetch();
  if (!fetched) {
    return { models: [...input.tuned], next: null, fetched: false };
  }
  return {
    models: merge(fetched, input.tuned, input.slugOf),
    next: { fetchedAt: input.now, models: fetched },
    fetched: true,
  };
}

/** The OpenRouter models response as roster rows, or null when it holds no model list. */
export function rosterFromPayload(payload: unknown): RosterRemote[] | null {
  const data = (payload as { data?: unknown } | null)?.data;
  return Array.isArray(data) ? data.flatMap(remoteOf) : null;
}

function merge(remote: readonly RosterRemote[], tuned: readonly ModelEntry[], slugOf: (id: string) => string | null): ModelEntry[] {
  const covered = new Set<string>();
  for (const entry of tuned) {
    const slug = slugOf(entry.id);
    if (slug) covered.add(slug);
  }
  const models = [...tuned];
  const seen = new Set(covered);
  for (const item of remote) {
    if (!item.surface || seen.has(item.slug)) continue;
    seen.add(item.slug);
    models.push(defaultEntry({ ...item, surface: item.surface }));
  }
  return models;
}

function defaultEntry(item: RosterRemote & { surface: Surface }): ModelEntry {
  const id = defaultId(item.slug);
  const paths = { text: item.slug };
  if (item.surface === "image") return imageModel(id, item.name, paths);
  if (item.surface === "video") {
    return {
      id,
      surface: "video",
      label: item.name,
      roles: { start: 1, end: 1, reference: 4 },
      settings: {
        aspectRatio: { type: "enum", values: ["16:9", "9:16", "1:1"], default: "16:9" },
        resolution: { type: "enum", values: ["480p", "720p", "1080p"], default: "720p" },
        duration: { type: "range", min: 4, max: 30, default: 5 },
      },
      paths,
    };
  }
  return {
    id,
    surface: "audio",
    label: item.name,
    roles: {},
    settings: { outputFormat: { type: "enum", values: ["mp3"], default: "mp3" } },
    paths,
  };
}

function defaultId(slug: string): string {
  return `or-${slug.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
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
  for (const [modality, surface] of SURFACE_OF_MODALITY) {
    if (modalities.includes(modality)) return surface;
  }
  return null;
}
