import { readFile } from "fs/promises";
import path from "path";

import type { GenerationPlane, MediaItem, MediaRole } from "./catalog/types";
import { publicMediaUrl } from "./public-media";
import { chooseReferenceUrl, collapseSameFiles, probeHeaders } from "./reference-url";

const UPLOAD_FILE = /\/uploads\/([0-9a-f-]{36})(?:\.([a-z0-9]+))?/i;
const IMAGE_EXT = ["png", "jpg", "jpeg", "webp", "gif"];
const VALID_IMAGE_DATA = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

/** Directory for local uploads. `UPLOAD_DIR` overrides when the process cwd is
    not the app root (for example `/var/www/html/video-gen`). */
export function uploadRoot(): string {
  const override = process.env.UPLOAD_DIR?.trim();
  return override ? path.resolve(override) : path.join(process.cwd(), "uploads");
}

export function uploadFilePath(id: string): string {
  return path.join(uploadRoot(), id);
}

export function uploadTypePath(id: string): string {
  return path.join(uploadRoot(), `${id}.type`);
}

/** Uploads are reference material, not deliverables: a photograph is a few MB,
    so the cap only has to stop a mistaken video-sized file. `UPLOAD_MAX_BYTES`
    raises it for a deployment that sends large clips through the studio. */
export const DEFAULT_UPLOAD_MAX_BYTES = 512 * 1024 * 1024;

export function uploadMaxBytes(): number {
  const raw = process.env.UPLOAD_MAX_BYTES?.trim();
  const parsed = raw ? Number(raw) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0
    ? Math.floor(parsed)
    : DEFAULT_UPLOAD_MAX_BYTES;
}

/** UUID from `/api/uploads/<id>` or `/uploads/<id>.png`, with or without an
    origin and base path such as `http://192.168.1.100/video-gen`. */
export function uploadIdFrom(url: string): string | null {
  if (!url || url.startsWith("data:")) return null;
  return UPLOAD_FILE.exec(url)?.[1] ?? null;
}

function uploadExtFrom(url: string): string | null {
  const ext = UPLOAD_FILE.exec(url)?.[2]?.toLowerCase() ?? "";
  return IMAGE_EXT.includes(ext) ? ext : null;
}

async function readUploadBytes(id: string, ext: string | null): Promise<Buffer> {
  const names = [id];
  if (ext) names.push(`${id}.${ext}`);
  for (const fallback of IMAGE_EXT) {
    const named = `${id}.${fallback}`;
    if (!names.includes(named)) names.push(named);
  }
  let last: unknown;
  for (const name of names) {
    try {
      return await readFile(path.join(uploadRoot(), name));
    } catch (caught) {
      last = caught;
    }
  }
  throw last instanceof Error ? last : new Error("Reference image is missing on the server");
}

/** What the bytes are, not what the uploader claimed they are. */
export function sniffImageMime(bytes: Buffer): "image/png" | "image/jpeg" | "image/webp" | "image/gif" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }
  const head = bytes.length >= 6 ? bytes.toString("ascii", 0, 6) : "";
  if (head === "GIF87a" || head === "GIF89a") return "image/gif";
  if (
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

function imageDataUrl(bytes: Buffer): string {
  const mime = sniffImageMime(bytes);
  if (!mime) throw new Error("Reference image URL was not accepted: file is not a png, jpeg, webp, or gif");
  return `data:${mime};base64,${bytes.toString("base64")}`;
}

async function normalizeItemUrl(url: string, role: MediaRole): Promise<string> {
  if (url.startsWith("https://")) return url;
  if (VALID_IMAGE_DATA.test(url)) return url;
  if (url.startsWith("data:")) {
    if (/^data:(video|audio)\//.test(url)) return url;
    const comma = url.indexOf(",");
    const payload = (comma === -1 ? "" : url.slice(comma + 1)).replace(/\s/g, "");
    return imageDataUrl(Buffer.from(payload, "base64"));
  }
  const id = uploadIdFrom(url);
  if (!id) return url;
  try {
    const bytes = await readUploadBytes(id, uploadExtFrom(url));
    /* This deployment answers on public HTTPS: every role, images included,
       travels to the provider as the signed address of the stored file rather
       than a base64 copy of it. */
    const hosted = publicMediaUrl(id);
    if (hosted) return hosted;
    if (sniffImageMime(bytes)) return imageDataUrl(bytes);
    if (role === "video" || role === "audio") {
      const type = (await readFile(uploadTypePath(id), "utf8")).trim();
      if (type.startsWith("video/") || type.startsWith("audio/")) {
        /* The provider fetches clips itself and refuses a data URL outright
           ("Only HTTPS URLs are allowed"), so name what is missing here instead
           of forwarding a request that cannot succeed. */
        throw new Error(
          "Local video references need a public HTTPS address: set NEXT_PUBLIC_MEDIA_HTTPS=true (see .env.example), or attach the clip from a CDN link",
        );
      }
    }
    return imageDataUrl(bytes);
  } catch (caught) {
    if (caught instanceof Error && /^(Reference image|Local video references)/.test(caught.message)) {
      throw caught;
    }
    throw new Error("Reference image is missing on the server");
  }
}

/** The stored image behind an attachment. Only files kept by Vicend are read. */
export async function storedImage(url: string): Promise<{ bytes: Buffer; mime: string }> {
  const id = uploadIdFrom(url);
  const bytes = id ? await readUploadBytes(id, uploadExtFrom(url)).catch(() => null) : null;
  const mime = bytes && sniffImageMime(bytes);
  if (!mime) throw new Error("Vicend does not have an attached file as an image. Upload it again.");
  return { bytes, mime };
}

const SOURCE_PROBE_MS = 8_000;

/** True when the provider URL still answers. A refused HEAD still tries a short GET. */
export async function providerLinkAlive(url: string, headers?: Record<string, string>): Promise<boolean> {
  const signal = AbortSignal.timeout(SOURCE_PROBE_MS);
  try {
    const head = await fetch(url, { method: "HEAD", redirect: "follow", signal, headers });
    if (head.ok) return true;
  } catch {
    /* The link may still answer a GET. */
  }
  try {
    const get = await fetch(url, { method: "GET", redirect: "follow", signal, headers });
    await get.body?.cancel().catch(() => undefined);
    return get.ok;
  } catch {
    return false;
  }
}

async function referenceUrl(item: MediaItem, apiKey: string | undefined): Promise<string> {
  if (!item.sourceUrl || !/^https:\/\//i.test(item.sourceUrl)) return item.url;
  const alive = await providerLinkAlive(item.sourceUrl, probeHeaders(item.sourceUrl, apiKey));
  const chosen = chooseReferenceUrl(item.url, item.sourceUrl, alive);
  if (chosen !== item.sourceUrl) return chosen;
  /* Seedance trusts a Seedream face only as the original bytes in a data URL.
     The provider file URL is a re-host, and that form is rejected. */
  return (await unmodifiedDataUrl(chosen)) ?? chosen;
}

async function unmodifiedDataUrl(url: string): Promise<string | null> {
  try {
    const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(20_000) });
    if (!response.ok) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    const mime = sniffImageMime(bytes);
    if (!mime) return null;
    return `data:${mime};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}

/** Local files are not reachable by OpenRouter, so the server reads them and
    sends a data URL. A live Seedream link is fetched and sent as those exact
    bytes, not as another copy of the file. */
export async function inlineLocalMedia(plane: GenerationPlane, apiKey?: string): Promise<GenerationPlane> {
  const media: GenerationPlane["media"] = {};
  for (const [role, items] of Object.entries(plane.media) as Array<[MediaRole, GenerationPlane["media"][MediaRole]]>) {
    if (!items) continue;
    media[role] = await Promise.all(
      collapseSameFiles(items).map(async (item) => {
        const chosen = await referenceUrl(item, apiKey);
        return { ...item, url: await normalizeItemUrl(chosen, role) };
      }),
    );
  }
  return { ...plane, media };
}
