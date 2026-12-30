import type { RowDataPacket } from "mysql2/promise";

import { requireActiveUser } from "@/auth/guard";
import { execute, queryOne } from "@/db/client";
import type { GenerationPlane } from "@/generation/catalog/types";
import { estimateUsd, type OpenRouterQuote } from "@/generation/estimate";

import type { TeamHold } from "@/teams/spend";

import { creditsFromUsd } from "./credits";

export type UsageKind = "image" | "video" | "audio";
export type UsageStatus = "pending" | "success" | "failed";

export function usageSpec(settings: Record<string, unknown>): string {
  const parts: string[] = [];
  if (typeof settings.resolution === "string" && settings.resolution) parts.push(settings.resolution);
  if (typeof settings.duration === "number" && settings.duration > 0) parts.push(`${settings.duration}s`);
  if (typeof settings.aspectRatio === "string" && settings.aspectRatio) parts.push(settings.aspectRatio);
  if (typeof settings.voice === "string" && settings.voice) parts.push(settings.voice);
  if (typeof settings.outputFormat === "string" && settings.outputFormat) parts.push(settings.outputFormat);
  if (typeof settings.speed === "number" && Number.isFinite(settings.speed)) parts.push(`${settings.speed}x`);
  return parts.join(" · ").slice(0, 128);
}

export function estimatePlaneUsd(quote: OpenRouterQuote | null, plane: GenerationPlane): number | null {
  if (!quote) return null;
  const media = plane.media;
  const images = (media.start?.length ?? 0) + (media.end?.length ?? 0) + (media.reference?.length ?? 0);
  const batch = typeof plane.settings.batch === "number" ? plane.settings.batch : 1;
  return estimateUsd(quote, {
    resolution: typeof plane.settings.resolution === "string" ? plane.settings.resolution : undefined,
    aspectRatio: typeof plane.settings.aspectRatio === "string" ? plane.settings.aspectRatio : undefined,
    duration: typeof plane.settings.duration === "number" ? plane.settings.duration : undefined,
    audio: plane.settings.generateAudio === true || plane.settings.sound === true,
    images,
    videos: media.video?.length ?? 0,
    audios: media.audio?.length ?? 0,
    batch: batch > 0 ? batch : 1,
    characters: plane.prompt.text.length,
  });
}

export async function recordUsage(input: {
  requestId: string;
  modelId: string;
  kind: UsageKind;
  spec: string;
  costUsd: number | null;
  status: UsageStatus;
  /** Owner of the charge. Defaults to the signed-in session; /api/v1 passes the
      token owner because there is no cookie on those requests. */
  userId?: number;
  /** Which API token started the job, when one did. Browser sessions pass nothing. */
  tokenId?: number | null;
  /** Workspace of that token. A browser session still resolves its own workspace. */
  teamId?: number | null;
  /** Team balance held for this submit, if any. It also decides the team. */
  teamHold?: TeamHold | null;
}): Promise<void> {
  const userId = input.userId ?? (await requireActiveUser()).id;
  const credits = creditsFromUsd(input.costUsd);
  let teamId: number | null = input.teamHold?.teamId ?? input.teamId ?? null;
  if (teamId == null) {
    try {
      const { readSession } = await import("@/auth/session");
      const { workspaceFor } = await import("@/teams/access");
      const session = await readSession();
      if (session && session.id === userId) teamId = (await workspaceFor(session)).teamId;
    } catch {
      teamId = null;
    }
  }
  const { bindTeamHold, finishTeamSpend } = await import("@/teams/spend");
  if (input.teamHold) await bindTeamHold(input.teamHold, input.requestId.slice(0, 128));
  await execute(
    `INSERT INTO usage_events (user_id, team_id, token_id, request_id, model_id, kind, spec, cost_usd, credits, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       status = IF(VALUES(status) = 'pending', status, VALUES(status)),
       cost_usd = COALESCE(VALUES(cost_usd), cost_usd),
       credits = IF(VALUES(cost_usd) IS NULL, credits, VALUES(credits)),
       token_id = COALESCE(VALUES(token_id), token_id)`,
    [
      userId,
      teamId,
      input.tokenId ?? null,
      input.requestId.slice(0, 128),
      input.modelId.slice(0, 128),
      input.kind,
      input.spec.slice(0, 128),
      input.costUsd,
      credits,
      input.status,
    ],
  );
  if (input.status !== "pending") {
    await finishTeamSpend({
      userId,
      requestId: input.requestId.slice(0, 128),
      usd: input.costUsd ?? 0,
      ok: input.status === "success",
      teamId,
    });
  }
}

export function usageStatusFromPlatform(status: string): UsageStatus | null {
  if (status === "completed") return "success";
  if (["failed", "canceled", "cancelled", "nsfw"].includes(status)) return "failed";
  return null;
}

export async function settleUsage(input: {
  requestId: string;
  status: UsageStatus;
  costUsd?: number;
  userId?: number;
}): Promise<void> {
  const userId = input.userId ?? (await requireActiveUser()).id;
  const existing = await queryOne<RowDataPacket & { cost_usd: string | null; team_id: number | null }>(
    `SELECT cost_usd, team_id FROM usage_events WHERE request_id = ? AND user_id = ?`,
    [input.requestId, userId],
  );
  if (!existing) return;
  const costUsd =
    input.costUsd != null && input.costUsd > 0
      ? input.costUsd
      : existing.cost_usd != null
        ? Number(existing.cost_usd)
        : null;
  await execute(
    `UPDATE usage_events
     SET status = ?, cost_usd = ?, credits = ?
     WHERE request_id = ? AND user_id = ?`,
    [input.status, costUsd, creditsFromUsd(costUsd), input.requestId, userId],
  );
  if (input.status === "success" || input.status === "failed") {
    const { finishTeamSpend } = await import("@/teams/spend");
    await finishTeamSpend({
      userId,
      requestId: input.requestId,
      usd: costUsd ?? 0,
      ok: input.status === "success",
      teamId: existing.team_id === null ? null : Number(existing.team_id),
    });
  }
}
