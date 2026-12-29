import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

import type { Page } from "playwright-core";

import { createApiJob, findApiJob, parseJobResult, TERMINAL_JOB_STATUSES, updateApiJob } from "@/generation/api-jobs";
import type { ApiJobResult, ApiJobRow } from "@/generation/api-jobs";
import { ensureArchivedUrl, uploadPublicPath } from "@/generation/archive-media";
import { flowCreditsFor, parseSettings } from "@/generation/catalog";
import type { GenerationPlane, ModelEntry } from "@/generation/catalog";
import { mirrorStudioJobToGallery, settleGalleryRun } from "@/generation/gallery";
import { sniffImageMime, uploadIdFrom } from "@/generation/local-upload";
import type { GenerationStatus, QueuedGeneration, StatusResult } from "@/generation/platform";
import { ActionError } from "@/lib/action-result";

import { doubtFlowBalance, flowUserFile, keepFlowBalance, readFlowConnection, withFlowPage } from "./connection";
import { FlowNotSubmittedError, FlowRefusedError, generateInFlow, type FlowOrder } from "./flow-page";

const REQUEST_PREFIX = "flow-";
const PROMPT_MAX = 4000;
/** Google lifts an "unusual activity" refusal after 30 minutes to a few hours. More presses extend it. */
const COOLDOWN_MS = 30 * 60_000;
const COOLING = "Google Flow refused a run as unusual activity. Vicend waits 30 minutes before it sends another.";
const LEFT = "Google Flow is not connected. Nothing was sent.";
const UNUSUAL = "UNUSUAL_ACTIVITY";
const LOST = "Vicend restarted during this run. Look in Google Flow before you try again.";

/* Kept on globalThis so a dev reload does not lose track of a run in progress. */
const store = globalThis as typeof globalThis & {
  flowRuns?: { active: Set<string>; coolingUntil: Map<number, number> };
};
const runs = (store.flowRuns ??= { active: new Set(), coolingUntil: new Map() });

/* On disk too, because a restart does not make Google forget. */
async function isCooling(userId: number): Promise<boolean> {
  const until =
    runs.coolingUntil.get(userId) ??
    (Number(await readFile(flowUserFile(userId, "cooling-until"), "utf8").catch(() => "")) || 0);
  return until > Date.now();
}

async function startCooling(userId: number): Promise<void> {
  const until = Date.now() + COOLDOWN_MS;
  runs.coolingUntil.set(userId, until);
  await writeFile(flowUserFile(userId, "cooling-until"), String(until), "utf8").catch(() => undefined);
}

export function isFlowRequest(requestId: string): boolean {
  return requestId.startsWith(REQUEST_PREFIX);
}

/** Queues one press of Generate on the person's own Flow account and returns at once. `shownCredits` is the price on their button. */
export async function submitFlowGeneration(
  userId: number,
  teamId: number | null,
  plane: GenerationPlane,
  shownCredits: number | null,
): Promise<QueuedGeneration> {
  const { phase, account } = await readFlowConnection(userId);
  if (!account || (phase !== "connected" && phase !== "checking")) throw new ActionError("Connect Google Flow first");
  const model = account.models.find((entry) => entry.id === plane.model);
  if (!model) throw new ActionError("Google Flow no longer offers this model. Press Check again on the Google Flow page.");
  const prompt = plane.prompt.text.trim();
  if (!prompt) throw new ActionError("Write a prompt first");
  if (prompt.length > PROMPT_MAX) throw new ActionError(`Google Flow prompts stop at ${PROMPT_MAX} characters`);
  if (await isCooling(userId)) throw new ActionError(COOLING);
  const settings = parseSettings(model, plane.settings);
  const maxCredits = flowCreditsFor(model, settings);
  if (maxCredits === null) throw new ActionError("Google Flow did not show a price for these settings");
  if (shownCredits === null || maxCredits > shownCredits) {
    throw new ActionError(`This now costs ${maxCredits} credits. Reload the studio to see the new price. Nothing was sent.`);
  }

  const requestId = `${REQUEST_PREFIX}${randomUUID()}`;
  await createApiJob({
    requestId,
    userId,
    tokenId: null,
    modelId: model.id,
    kind: model.surface,
    status: "queued",
    idempotencyKey: null,
    prompt,
    settings,
    teamId,
  });
  runs.active.add(requestId);
  void runJob(userId, requestId, { model, settings, prompt, maxCredits })
    .catch((caught) => console.error("[flow] run could not be closed", { requestId, caught }))
    .finally(() => runs.active.delete(requestId));
  return { requestId, status: "queued", statusUrl: "", cancelUrl: "" };
}

export async function flowStatuses(userId: number, requestIds: string[]): Promise<StatusResult[]> {
  /* Also makes the model names known after a restart. */
  await readFlowConnection(userId);
  return Promise.all(
    requestIds.map(async (requestId): Promise<StatusResult> => {
      const active = runs.active.has(requestId);
      let job = await findApiJob(requestId);
      if (!job || job.user_id !== userId) return { requestId, error: "Unknown Google Flow run" };
      /* Nobody follows this row any more, and it may have been sent, so it is never sent again. */
      if (!active && !TERMINAL_JOB_STATUSES.includes(job.status)) {
        const { images, video } = parseJobResult(job.result);
        job = images?.length || video ? await deliver(job) : await fail(job, LOST);
      }
      return { requestId, status: statusOf(job) };
    }),
  );
}

function statusOf(job: ApiJobRow): GenerationStatus {
  const { images, video } = parseJobResult(job.result);
  return {
    requestId: job.request_id,
    status: job.status,
    ...(images?.length ? { images: images.map((image) => ({ url: uploadPublicPath(image.id ?? "") })) } : {}),
    ...(video ? { video: { url: video.url.startsWith("/") ? video.url : uploadPublicPath(video.url) } } : {}),
    ...(job.error ? { error: job.error } : {}),
  };
}

async function runJob(userId: number, requestId: string, order: Omit<FlowOrder, "beforeSubmit" | "onAccepted">): Promise<void> {
  let submitted = false;
  try {
    const delivery = await withFlowPage(userId, async (page, leaving) => {
      if (await isCooling(userId)) throw new FlowNotSubmittedError(COOLING);
      let balance: Promise<void> | null = null;
      try {
        return await generateInFlow(page, {
          ...order,
          beforeSubmit: async () => {
            /* Deleting a user deletes their rows. */
            if (!(await findApiJob(requestId))) throw new FlowNotSubmittedError("The run was deleted.");
            await updateApiJob(requestId, { status: "submitting" });
            if (leaving()) throw new FlowNotSubmittedError(LEFT);
            submitted = true;
            await doubtFlowBalance(userId);
          },
          /* While Flow renders, so it costs no time. */
          onAccepted: () => {
            balance = keepFlowBalance(userId, page);
          },
        });
      } catch (caught) {
        await keepEvidence(userId, page);
        throw caught;
      } finally {
        /* The files are here. A slow credit read must not hold them. */
        await Promise.race([balance, new Promise((resolve) => setTimeout(resolve, 5_000))]);
      }
    });
    if (!delivery) throw new FlowNotSubmittedError(LEFT);
    if (delivery.refusal?.includes(UNUSUAL)) await startCooling(userId);
    const result = await storeFiles(userId, requestId, order.model, delivery.files);
    await updateApiJob(requestId, { result });
    const job = await findApiJob(requestId);
    if (!job) throw new Error("The Flow job row is missing");
    await deliver(job);
  } catch (caught) {
    console.error("[flow] run failed", { requestId, submitted, message: caught instanceof Error ? caught.message : caught });
    if (caught instanceof FlowRefusedError && caught.message.includes(UNUSUAL)) await startCooling(userId);
    const job = await findApiJob(requestId);
    if (submitted) await doubtFlowBalance(userId);
    if (job) await fail(job, failureText(caught, submitted));
  }
}

/** Puts the stored files in the gallery. "completed" is written last, and only when they are really there. */
async function deliver(job: ApiJobRow): Promise<ApiJobRow> {
  const { images, video } = parseJobResult(job.result);
  const done: ApiJobRow = { ...job, status: "completed", error: null };
  for (let attempt = 1; ; attempt += 1) {
    await mirrorStudioJobToGallery(job.user_id, done);
    if ((await settleGalleryRun(job.user_id, job.request_id)) >= (video ? 1 : (images?.length ?? 1))) break;
    if (attempt === 3) throw new Error("The gallery did not keep the finished files");
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  await updateApiJob(job.request_id, { status: "completed" });
  return done;
}

async function fail(job: ApiJobRow, error: string): Promise<ApiJobRow> {
  const failed: ApiJobRow = { ...job, status: "failed", error };
  await updateApiJob(job.request_id, { status: "failed", error });
  await mirrorStudioJobToGallery(job.user_id, failed);
  await settleGalleryRun(job.user_id, job.request_id);
  return failed;
}

function failureText(caught: unknown, submitted: boolean): string {
  if (caught instanceof FlowNotSubmittedError) return caught.message;
  if (caught instanceof FlowRefusedError) {
    return caught.message.includes(UNUSUAL) ? COOLING : `Google Flow refused this prompt (${caught.message}).`;
  }
  return submitted
    ? "Vicend pressed Generate but did not get the result back. Look in Google Flow before you try again."
    : "Vicend could not use the Google Flow page. Nothing was sent.";
}

async function storeFiles(
  userId: number,
  requestId: string,
  model: ModelEntry,
  files: Buffer[],
): Promise<ApiJobResult> {
  const video = model.surface === "video";
  const stored = await Promise.all(
    files.map(async (bytes, index) => {
      const mime = video ? "video/mp4" : sniffImageMime(bytes);
      if (!mime) throw new Error("Flow sent a file that is not an image");
      const url = await ensureArchivedUrl({
        url: `flow:${requestId}`,
        userId,
        requestId,
        index,
        mime,
        fetchBytes: async () => ({ bytes, mime }),
      });
      const id = uploadIdFrom(url);
      if (!id) throw new Error("The Flow file was not stored");
      return { index, mime, bytes: bytes.byteLength, id };
    }),
  );
  return video ? { video: { url: uploadPublicPath(stored[0]!.id) } } : { images: stored };
}

async function keepEvidence(userId: number, page: Page): Promise<void> {
  try {
    await page.screenshot({ path: flowUserFile(userId, "last-failure.png") });
    await writeFile(flowUserFile(userId, "last-failure.txt"), await page.locator("body").ariaSnapshot(), "utf8");
  } catch {
    /* The browser may already be gone. */
  }
}
