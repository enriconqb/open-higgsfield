"use server";

import { requireActiveUser } from "@/auth/guard";
import { run, type ActionResult } from "@/lib/action-result";

import type { FlowConnection } from "./connect-types";
import { fetchLeftResults } from "./generate";
import { checkFlowSession, disconnectFlow, openFlowLogin, readFlowConnection } from "./connection";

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

export async function disconnectMyFlow(): Promise<ActionResult<FlowConnection>> {
  return run(async () => disconnectFlow((await requireActiveUser()).id));
}
