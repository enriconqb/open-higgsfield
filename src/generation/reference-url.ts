import type { MediaItem } from "./catalog/types";

const UPLOAD_ID = /\/uploads\/([0-9a-f-]{36})/i;

/** The provider link wins only while a probe says it still answers. Otherwise the local archive is sent. */
export function chooseReferenceUrl(localUrl: string, sourceUrl: string | undefined, alive: boolean): string {
  if (alive && typeof sourceUrl === "string" && /^https:\/\//i.test(sourceUrl)) return sourceUrl;
  return localUrl;
}

/** Auth only for this provider. A key must not travel to any other host. */
export function probeHeaders(url: string, apiKey: string | undefined): Record<string, string> | undefined {
  if (!apiKey) return undefined;
  try {
    if (new URL(url).host !== "openrouter.ai") return undefined;
  } catch {
    return undefined;
  }
  return { Authorization: `Bearer ${apiKey}` };
}

export function uploadIdentity(url: string | undefined): string | null {
  if (!url) return null;
  return UPLOAD_ID.exec(url)?.[1]?.toLowerCase() ?? null;
}

function sameAsset(left: MediaItem, right: MediaItem): boolean {
  const leftId = uploadIdentity(left.url);
  const rightId = uploadIdentity(right.url);
  if (leftId && rightId && leftId === rightId) return true;
  if (left.sourceUrl && (left.sourceUrl === right.sourceUrl || left.sourceUrl === right.url)) return true;
  if (right.sourceUrl && right.sourceUrl === left.url) return true;
  return left.url === right.url;
}

function prefer(current: MediaItem, incoming: MediaItem): MediaItem {
  const sourceUrl = current.sourceUrl ?? incoming.sourceUrl;
  const url = /^https:\/\//i.test(incoming.url) && !/^https:\/\//i.test(current.url) ? incoming.url : current.url;
  return { ...current, url, ...(sourceUrl ? { sourceUrl } : {}) };
}

/** One file stays one reference. A tag and a tray row for the same upload do not both ship. */
export function collapseSameFiles(items: MediaItem[]): MediaItem[] {
  const kept: MediaItem[] = [];
  for (const item of items) {
    const index = kept.findIndex((held) => sameAsset(held, item));
    if (index === -1) kept.push(item);
    else kept[index] = prefer(kept[index]!, item);
  }
  return kept;
}
