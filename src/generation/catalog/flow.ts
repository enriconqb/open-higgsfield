import type { MediaItem, MediaRole, ModelEntry, Surface } from "./types";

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

/** Attachments per model. Flow's page shows no reference limit; Google names one only for Nano Banana 3. */
export function flowRoles(id: string, surface: Surface): ModelEntry["roles"] {
  if (surface === "image") return { reference: id === flowModelId("Nano Banana 3") ? 14 : 10 };
  return { start: 1, end: 1, reference: id.startsWith(`${FLOW_PREFIX}veo-`) ? 3 : 10 };
}

/** Flow makes a video from frames or from references, never from both. */
export type AttachmentMode = "frames" | "references";

export function hasAttachmentModes(model: ModelEntry): boolean {
  return isFlowModel(model.id) && Boolean(model.roles.start && model.roles.reference);
}

/** The model with only the slots of the chosen mode. */
export function inAttachmentMode(model: ModelEntry, mode: AttachmentMode): ModelEntry {
  if (!hasAttachmentModes(model)) return model;
  const { start, end, reference } = model.roles;
  return { ...model, roles: mode === "frames" ? { start, end } : { reference } };
}

export function attachmentModeOf(items: readonly MediaItem[]): AttachmentMode {
  return items.some((item) => item.role === "reference") ? "references" : "frames";
}

/** The attachments a run would use. Those of the other mode stay in the tray, unsent. */
export function attachedItems(model: ModelEntry, items: MediaItem[]): MediaItem[] {
  return isFlowModel(model.id) ? items.filter((item) => model.roles[item.role]) : items;
}

/** A Flow run sends only what the tray shows, so a mention of a hidden image must not add it. */
export function attachedMentions<Mention extends { url: string }>(
  model: ModelEntry,
  mentions: Mention[],
  items: readonly MediaItem[],
): Mention[] {
  if (!isFlowModel(model.id)) return mentions;
  return mentions.filter((mention) => items.some((item) => item.url === mention.url));
}

/** Why Flow would not take these attachments, or null. */
export function flowAttachmentProblem(model: ModelEntry, items: readonly MediaItem[]): string | null {
  if (!isFlowModel(model.id)) return null;
  const count = (role: MediaRole) => items.filter((item) => item.role === role).length;
  if (count("end") > 0 && count("start") === 0) return "Add a start frame, or remove the end frame";
  if (count("start") > 0 && count("reference") > 0) return "Use frames or references, not both";
  if (count("start") > 1 || count("end") > 1) return "Keep one start frame and one end frame";
  const references = model.roles.reference ?? 0;
  if (count("reference") > references) return `${model.label} takes up to ${references} references`;
  return items.every((item) => model.roles[item.role]) ? null : `${model.label} does not take these attachments`;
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
