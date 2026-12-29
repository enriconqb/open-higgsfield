"use server";

import { requireActiveUser } from "@/auth/guard";
import { ActionError, run, type ActionResult } from "@/lib/action-result";

import type { FlowConnection, FlowImageRun } from "./connect-types";
import { checkFlowSession, disconnectFlow, openFlowLogin, readFlowConnection } from "./connection";
import { readFlowImageRun, startFlowImage } from "./generate";

export async function readMyFlowConnection(): Promise<ActionResult<FlowConnection>> {
  return run(async () => readFlowConnection((await requireActiveUser()).id));
}

export async function openMyFlowLogin(): Promise<ActionResult<FlowConnection>> {
  return run(async () => openFlowLogin((await requireActiveUser()).id));
}

export async function checkMyFlowSession(): Promise<ActionResult<FlowConnection>> {
  return run(async () => checkFlowSession((await requireActiveUser()).id));
}

export async function disconnectMyFlow(): Promise<ActionResult<FlowConnection>> {
  return run(async () => disconnectFlow((await requireActiveUser()).id));
}

export async function readMyFlowImage(): Promise<ActionResult<FlowImageRun | null>> {
  return run(async () => readFlowImageRun((await requireActiveUser()).id));
}

export async function startMyFlowImage(data: unknown): Promise<ActionResult<FlowImageRun>> {
  return run(async () => {
    const user = await requireActiveUser();
    const input = data !== null && typeof data === "object" ? (data as Record<string, unknown>) : {};
    const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
    if (!prompt) throw new ActionError("Write a prompt first");
    if (prompt.length > 4000) throw new ActionError("The prompt is longer than 4000 characters");
    const { workspaceFor } = await import("@/teams/access");
    const { teamId } = await workspaceFor(user);
    return startFlowImage({ userId: user.id, teamId, prompt, visible: input.visible === true });
  });
}
