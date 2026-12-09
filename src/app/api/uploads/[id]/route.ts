import { readFile } from "fs/promises";
import { NextResponse } from "next/server";

import { AuthRequiredError, requireActiveUser } from "@/auth/guard";
import { sniffImageMime, uploadFilePath, uploadTypePath } from "@/generation/local-upload";
import { playableSpeech } from "@/generation/speech-container";
import { mediaTokenMatches } from "@/generation/public-media";

/* Uploaded files carry a UUID name, so the shape is the traversal guard: an id
   with no dot or slash can only ever resolve inside UPLOAD_DIR. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const dynamic = "force-dynamic";

/** The bytes a visitor uploaded, for the studio to render as a reference — and
    for a generation provider to download, which has no studio cookie and so
    arrives with the signature `publicMediaUrl` put in the address. */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params;
  if (!ID.test(id)) return new NextResponse(null, { status: 404 });

  const token = new URL(request.url).searchParams.get("t") ?? "";
  const sessionOk = await studioSession();
  if (!sessionOk && !mediaTokenMatches(id, token)) {
    return new NextResponse(null, { status: 401 });
  }
  if (sessionOk) {
    try {
      const { uploadVisible } = await import("@/teams/uploads");
      const { requireActiveUser } = await import("@/auth/guard");
      const session = await requireActiveUser();
      if (!(await uploadVisible(id, session.id))) return new NextResponse(null, { status: 404 });
    } catch {
      return new NextResponse(null, { status: 404 });
    }
  }

  try {
    const stored = await readFile(uploadFilePath(id));
    const sidecar = await readFile(uploadTypePath(id), "utf8").catch(() => "");
    const image = sniffImageMime(stored);
    const speech = image ? null : playableSpeech(stored, sidecar.trim());
    const bytes = speech?.bytes ?? stored;
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": image ?? speech?.mime ?? (sidecar.trim() || "application/octet-stream"),
        "Content-Length": String(bytes.byteLength),
        /* The name is a UUID and the bytes never change, but the file is one
           account's material — private, and only this browser holds it. */
        "Cache-Control": "private, max-age=31536000",
      },
    });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}

async function studioSession(): Promise<boolean> {
  try {
    await requireActiveUser();
    return true;
  } catch (caught) {
    if (caught instanceof AuthRequiredError) return false;
    throw caught;
  }
}
