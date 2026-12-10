"use server";

import { requireActiveUser } from "@/auth/guard";
import { ForbiddenError } from "@/auth/errors";
import { run, type ActionResult } from "@/lib/action-result";

import { syncModelRoster } from "./roster-store";
import type { ModelEntry } from "./catalog/types";

export async function loadModelRoster(): Promise<ActionResult<ModelEntry[]>> {
  return run(() => syncModelRoster(false));
}

export async function refreshModelRoster(): Promise<ActionResult<ModelEntry[]>> {
  return run(async () => {
    const user = await requireActiveUser();
    if (user.role !== "superadmin") throw new ForbiddenError();
    return syncModelRoster(true);
  });
}
