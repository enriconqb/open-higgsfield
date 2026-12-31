import type { FlowConnection } from "@/flow/connect-types";
import { installFlowModels } from "@/generation/catalog";
import type { ModelEntry } from "@/generation/catalog/types";

/** Flow ids stay `google-flow/...`. Empty or disconnected accounts add nothing. */
export function flowModelsFromConnection(connection: FlowConnection): readonly ModelEntry[] {
  const { phase, account } = connection;
  if (!account || (phase !== "connected" && phase !== "checking")) return [];
  if (!account.models.length) return [];
  installFlowModels(account.models);
  return account.models;
}

export function mergeTokenModels(
  platformModels: readonly ModelEntry[],
  connection: FlowConnection,
): ModelEntry[] {
  return [...platformModels, ...flowModelsFromConnection(connection)];
}
