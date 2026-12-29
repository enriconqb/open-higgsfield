import type { ModelEntry } from "./types";

/* Google Flow models are read from the person's own Flow account, not written
   here. Flow decides which exist, what they accept and what they cost. */

const FLOW_PREFIX = "google-flow/";

const flowModels = new Map<string, ModelEntry>();

export function isFlowModel(id: string): boolean {
  return id.startsWith(FLOW_PREFIX);
}

export function flowModelId(label: string): string {
  return `${FLOW_PREFIX}${label.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-|-$/g, "")}`;
}

/** Makes `getModel` know these models. Entries stay, so old gallery rows keep their label. */
export function installFlowModels(models: readonly ModelEntry[]): void {
  for (const model of models) flowModels.set(model.id, model);
}

export function flowModel(id: string): ModelEntry | undefined {
  return flowModels.get(id);
}

/** Where the price of one result with these settings is kept in `flowCredits`. */
export function flowCreditKey(settings: Record<string, unknown>): string {
  return `${settings.resolution ?? ""}|${settings.duration ?? ""}`;
}

/** Flow credits for one press of Generate, or null when Flow did not show that price. */
export function flowCreditsFor(model: ModelEntry, settings: Record<string, unknown>): number | null {
  const each = model.flowCredits?.[flowCreditKey(settings)];
  return each === undefined ? null : each * (Number(settings.batchSize) || 1);
}
