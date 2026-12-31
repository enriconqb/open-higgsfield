import { readFile } from "fs/promises";
import { NextResponse } from "next/server";

import { requireApiCredentials, requireApiIdentity } from "@/auth/api-auth";
import { isFlowRequest } from "@/flow/generate";
import { parseJobResult } from "@/generation/api-jobs";
import { toAuthorizationHeader } from "@/generation/credentials";
import { uploadFilePath, uploadIdFrom, uploadTypePath } from "@/generation/local-upload";
import { openRouterBaseUrl } from "@/generation/platform";

import { apiError, jsonError, originOf } from "../../../_lib/http";
import { flowJobNeedsRefresh, refreshFlowJob, refreshJob, requireJob } from "../../../_lib/jobs";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Segment = { params: Promise<{ requestId: string }> };

/** Video bytes for a finished job. OpenRouter usually hands out a signed URL, so
    this only streams when the poll response had unsigned urls only — the token
    authenticated twin of `/api/media`. A finished Flow video is a local upload. */
export async function GET(request: Request, segment: Segment): Promise<Response> {
  try {
    const identity = await requireApiIdentity(request, "read");
    const { requestId } = await segment.params;
    let job = await requireJob(identity.userId, requestId);

    if (isFlowRequest(job.request_id) || flowJobNeedsRefresh(job)) {
      job = await refreshFlowJob(identity.userId, job);
      return streamFlowVideo(job);
    }

    const credentials = await requireApiCredentials(identity);
    const refreshed = await refreshJob(
      { userId: identity.userId, credentials, origin: originOf(request), tokenId: identity.tokenId, teamId: identity.teamId },
      job,
    );
    const url = parseJobResult(refreshed.result).video?.url;
    if (url && /^https:\/\//i.test(url)) return NextResponse.redirect(url, 302);

    if (credentials.provider !== "openrouter") {
      return jsonError(404, "No streamable media for this job");
    }
    const index = Number(new URL(request.url).searchParams.get("index") ?? "0");
    if (!Number.isInteger(index) || index < 0 || index > 9) {
      return jsonError(400, "Invalid index");
    }

    const upstream = await fetch(
      `${openRouterBaseUrl()}/videos/${encodeURIComponent(refreshed.request_id)}/content?index=${index}`,
      { headers: { Authorization: toAuthorizationHeader(credentials.apiKey, "openrouter") } },
    );
    if (!upstream.ok || !upstream.body) {
      return jsonError(upstream.status || 502, "Media unavailable");
    }
    return new NextResponse(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": upstream.headers.get("Content-Type") || "video/mp4",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (caught) {
    return apiError(caught);
  }
}

async function streamFlowVideo(job: { result: unknown }): Promise<Response> {
  const url = parseJobResult(job.result).video?.url;
  const id = url ? (uploadIdFrom(url) ?? (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(url) ? url : null)) : null;
  if (!id) return jsonError(404, "No streamable media for this job");
  try {
    const bytes = await readFile(uploadFilePath(id));
    const mime = (await readFile(uploadTypePath(id), "utf8").catch(() => "")).trim() || "video/mp4";
    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": mime,
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    return jsonError(404, "Video file is gone from the server");
  }
}
