import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";

import type { ModelEntry } from "@/generation/catalog/types";

import { flowUserFile } from "./connection";

export type HelperJobAttachment = {
  role: "start" | "end" | "reference";
  name: string;
  mimeType: string;
  base64: string;
};

export type HelperJob = {
  requestId: string;
  userId: number;
  model: ModelEntry;
  settings: Record<string, unknown>;
  prompt: string;
  maxCredits: number;
  attachments: HelperJobAttachment[];
  claimed: boolean;
};

const jobFile = (userId: number, requestId: string) => flowUserFile(userId, `job-${requestId}.json`);

export async function writeHelperJob(job: HelperJob): Promise<void> {
  await mkdir(flowUserFile(job.userId, "."), { recursive: true });
  await writeFile(jobFile(job.userId, job.requestId), JSON.stringify(job), "utf8");
}

export async function readHelperJob(userId: number, requestId: string): Promise<HelperJob | null> {
  try {
    return JSON.parse(await readFile(jobFile(userId, requestId), "utf8")) as HelperJob;
  } catch {
    return null;
  }
}

export async function claimHelperJob(userId: number): Promise<HelperJob | null> {
  const names = await readdir(flowUserFile(userId, ".")).catch(() => [] as string[]);
  for (const name of names) {
    const requestId = /^job-(flow-[\w-]+)\.json$/.exec(name)?.[1];
    if (!requestId) continue;
    const job = await readHelperJob(userId, requestId);
    if (!job || job.claimed) continue;
    job.claimed = true;
    await writeHelperJob(job);
    return job;
  }
  return null;
}

export async function dropHelperJob(userId: number, requestId: string): Promise<void> {
  await rm(jobFile(userId, requestId), { force: true }).catch(() => undefined);
}
