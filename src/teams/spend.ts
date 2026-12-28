import { randomUUID } from "node:crypto";

import { readSession } from "@/auth/session";
import { getApiKeyRow } from "@/auth/users";
import { execute } from "@/db/client";
import type { GenerationPlane } from "@/generation/catalog/types";
import { estimatePlaneUsd } from "@/usage/record";
import { workspaceFor } from "./access";
import { hasHold, holdCredits, noteOwnKeyUsage, settleHold } from "./credits";
import { membership } from "./store";

/** One held estimate. It travels with its own submit, so two submits from one
    user never see each other's hold. */
export type TeamHold = { teamId: number; requestId: string };

/** Blocks a team-key generation when global or member balance cannot cover the estimate. */
export async function reserveTeamSpend(userId: number, plane: GenerationPlane): Promise<TeamHold | null> {
  const session = await readSession();
  if (!session || session.id !== userId) return null;
  const own = await getApiKeyRow(userId);
  if (own) return null;
  const workspace = await workspaceFor(session);
  if (!workspace.teamId || !workspace.billingMode) return null;
  const usd = roughUsd(plane);
  if (usd <= 0) return null;
  const hold: TeamHold = { teamId: workspace.teamId, requestId: `reserve:${randomUUID()}` };
  await holdCredits({ ...hold, userId, usd, mode: workspace.billingMode });
  return hold;
}

/** Moves the hold onto the platform's request id, which is what a settle looks up. */
export async function bindTeamHold(hold: TeamHold, requestId: string): Promise<void> {
  await execute(
    `UPDATE team_credit_ledger SET request_id = ? WHERE team_id = ? AND request_id = ? AND kind = 'hold'`,
    [requestId, hold.teamId, hold.requestId],
  );
}

/** Frees the hold of a submit that never reached the platform. A hold already
    bound to a platform request is left for its settle. */
export async function releaseTeamHold(userId: number, hold: TeamHold): Promise<void> {
  await settleHold({ ...hold, userId, usd: 0, ok: false });
}

export async function finishTeamSpend(input: {
  userId: number;
  requestId: string;
  usd: number;
  ok: boolean;
  teamId: number | null;
}): Promise<void> {
  const { teamId, userId, requestId, usd, ok } = input;
  if (!teamId) return;
  /* Every job on the team key has a hold, so the hold decides who pays. The
     user's current key and membership may have changed since the submit. */
  if (await hasHold(teamId, requestId)) {
    await settleHold({ teamId, userId, requestId, usd, ok });
  } else if (ok && (await membership(teamId, userId))) {
    await noteOwnKeyUsage(teamId, userId, requestId, usd);
  }
}

function roughUsd(plane: GenerationPlane): number {
  const batch = typeof plane.settings.batch === "number" ? plane.settings.batch : 1;
  return estimatePlaneUsd(null, plane) ?? Math.max(0.01, 0.01 * (batch > 0 ? batch : 1));
}
