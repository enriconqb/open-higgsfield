"use server";

import { requireActiveUser } from "@/auth/guard";
import { ActionError, run, type ActionResult } from "@/lib/action-result";

import type { FlowConnection } from "./connect-types";
import { fetchLeftResults } from "./generate";
import { agreeToImageRights, hasImageRights, checkFlowSession, disconnectFlow, openFlowLogin, readFlowConnection } from "./connection";
import { flowBrowserOnServer } from "./host";

export async function readFlowUsesHelper(): Promise<ActionResult<boolean>> {
  return run(async () => {
    await requireActiveUser();
    return !flowBrowserOnServer();
  });
}

export async function readMyFlowConnection(): Promise<ActionResult<FlowConnection>> {
  return run(async () => readFlowConnection((await requireActiveUser()).id));
}

export async function openMyFlowLogin(): Promise<ActionResult<FlowConnection>> {
  return run(async () => openFlowLogin((await requireActiveUser()).id));
}

export async function checkMyFlowSession(): Promise<ActionResult<FlowConnection>> {
  return run(async () => {
    const { id } = await requireActiveUser();
    const connection = await checkFlowSession(id);
    if (connection.phase === "connected") await fetchLeftResults(id);
    return connection;
  });
}

/** Whether this person confirmed Google's image rights question for the connected account. */
export async function readFlowImageRights(): Promise<ActionResult<boolean>> {
  return run(async () => hasImageRights((await requireActiveUser()).id));
}

export async function agreeFlowImageRights(): Promise<ActionResult<void>> {
  return run(async () => {
    if (!(await agreeToImageRights((await requireActiveUser()).id))) throw new ActionError("Connect Google Flow first");
  });
}

export async function disconnectMyFlow(): Promise<ActionResult<FlowConnection>> {
  return run(async () => disconnectFlow((await requireActiveUser()).id));
}
