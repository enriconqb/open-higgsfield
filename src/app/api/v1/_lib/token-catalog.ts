import { getApiKeyRow } from "@/auth/users";
import { readFlowConnection } from "@/flow/connection";
import { modelsFor } from "@/generation/catalog";
import type { ModelEntry } from "@/generation/catalog/types";
import { syncModelRoster } from "@/generation/roster-store";
import { readModelMarks } from "@/models/actions";
import { sortModelsByMark, type ModelMark } from "@/models/marks";

import { mergeTokenModels } from "./token-catalog-merge";

export type TokenCatalog = {
  platform: "higgsfield" | "openrouter";
  hasPlatformKey: boolean;
  marks: Partial<Record<string, ModelMark>>;
  models: ModelEntry[];
};

export { flowModelsFromConnection, mergeTokenModels } from "./token-catalog-merge";

/** One catalog for `GET /api/v1/models` and MCP `vicend_list_models`. */
export async function readTokenCatalog(userId: number): Promise<TokenCatalog> {
  const keyRow = await getApiKeyRow(userId);
  const platform = keyRow?.provider === "higgsfield" ? "higgsfield" : "openrouter";
  const marks: Partial<Record<string, ModelMark>> = await readModelMarks().catch(() => ({}));
  const listed = platform === "higgsfield" ? modelsFor("higgsfield") : await syncModelRoster(false);
  const connection = await readFlowConnection(userId);
  const models = sortModelsByMark(mergeTokenModels(listed, connection), marks);
  return { platform, hasPlatformKey: keyRow !== null, marks, models };
}
