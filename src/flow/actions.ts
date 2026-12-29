"use server";

import { requireActiveUser } from "@/auth/guard";
import { run, type ActionResult } from "@/lib/action-result";

import type { FlowConnection } from "./connect-types";
import { checkFlowSession, disconnectFlow, openFlowLogin, readFlowConnection } from "./connection";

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
