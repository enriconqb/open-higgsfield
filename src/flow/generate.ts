import { randomUUID } from "node:crypto";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";

import type { Page } from "playwright-core";

import { createApiJob, findApiJob, findApiJobByIdempotency, parseJobResult, TERMINAL_JOB_STATUSES, updateApiJob } from "@/generation/api-jobs";
import type { ApiJobResult, ApiJobRow } from "@/generation/api-jobs";
import { ensureArchivedUrl, uploadPublicPath } from "@/generation/archive-media";
import { flowAttachmentProblem, flowCreditsFor, parseSettings } from "@/generation/catalog";
import type { GenerationPlane, MediaItem } from "@/generation/catalog";
import { mirrorStudioJobToGallery, settleGalleryRun } from "@/generation/gallery";
import { sniffImageMime, storedImage, uploadIdFrom } from "@/generation/local-upload";
import type { GenerationStatus, QueuedGeneration, StatusResult } from "@/generation/platform";
import { ActionError } from "@/lib/action-result";

import { doubtFlowBalance, flowUserFile, hasImageRights, keepFlowBalance, readFlowConnection, withFlowPage } from "./connection";
import { helperIsLive } from "./helper-auth";
import { dropHelperJob, readHelperJob, writeHelperJob } from "./helper-jobs";
import { flowBrowserOnServer } from "./host";
import {
  collectInFlow,
  FlowGoneError,
  FlowNotSubmittedError,
  FlowRefusedError,
  generateInFlow,
  type FlowAttachment,
  type FlowDelivery,
  type FlowOrder,
  type FlowSent,
} from "./flow-page";

const REQUEST_PREFIX = "flow-";
const PROMPT_MAX = 4000;
/** The most Playwright hands to a file chooser from memory. */
const IMAGE_MAX_BYTES = 50 * 1024 * 1024;
/** Google lifts an "unusual activity" refusal after 30 minutes to a few hours. More presses extend it. */
const COOLDOWN_MS = 30 * 60_000;
const COOLING = "Google Flow refused a run as unusual activity. Vicend waits 30 minutes before it sends another.";
const LEFT = "Google Flow is not connected. Nothing was sent.";
const NO_RIGHTS = "Confirm your rights to the attached images first. Nothing was sent.";
const UNUSUAL = "UNUSUAL_ACTIVITY";
const UNFETCHED =
  "Google Flow took this run, but Vicend could not download the result. Press Check again on the Google Flow page to fetch it. That costs no credits.";
/** Pauses before each new try to fetch a result, each in a fresh browser. */
const COLLECT_PAUSES_MS = [0, 20_000, 60_000];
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

/** The list Flow gets, start frame first. The slot decides the role, not what the item says about itself. */
function attachmentsIn(plane: GenerationPlane): MediaItem[] {
  return (["start", "end", "reference", "video", "audio"] as const).flatMap((role) =>
    (plane.media[role] ?? []).map((item) => ({ ...item, role })),
  );
}

async function readAttachments(items: MediaItem[]): Promise<FlowAttachment[]> {
  /* Flow lists uploads by file name, so a name of its own finds the right one again. */
  const mark = randomUUID().slice(0, 8);
  return Promise.all(
    items.map(async ({ role, url }, index) => {
      const { bytes, mime } = await storedImage(url);
      if (bytes.byteLength > IMAGE_MAX_BYTES) throw new Error("Google Flow images stop at 50 MB here. Use a smaller file.");
      return { role: role as FlowAttachment["role"], name: `vicend-${mark}-${index + 1}.${mime.slice("image/".length)}`, mimeType: mime, buffer: bytes };
    }),
  ).catch((caught) => {
    throw new ActionError(messageOf(caught));
  });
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
  owner: { tokenId?: number | null; idempotencyKey?: string | null } = {},
): Promise<QueuedGeneration> {
  const { phase, account } = await readFlowConnection(userId);
  if (!account || (phase !== "connected" && phase !== "checking")) throw new ActionError("Connect Google Flow first");
  const model = account.models.find((entry) => entry.id === plane.model);
  if (!model) throw new ActionError("Google Flow no longer offers this model. Press Check again on the Google Flow page.");
  const prompt = plane.prompt.text.trim();
  if (!prompt) throw new ActionError("Write a prompt first");
  if (prompt.length > PROMPT_MAX) throw new ActionError(`Google Flow prompts stop at ${PROMPT_MAX} characters`);
  if (await isCooling(userId)) throw new ActionError(COOLING);
  const items = attachmentsIn(plane);
  const problem = flowAttachmentProblem(model, items);
  if (problem) throw new ActionError(problem);
  const attachments = await readAttachments(items);
  if (attachments.length && !(await hasImageRights(userId))) {
    throw new ActionError(NO_RIGHTS);
  }
  const settings = parseSettings(model, plane.settings);
  const maxCredits = flowCreditsFor(model, settings);
  if (maxCredits === null) throw new ActionError("Google Flow did not show a price for these settings");
  if (shownCredits === null || maxCredits > shownCredits) {
    throw new ActionError(`This now costs ${maxCredits} credits. Reload the studio to see the new price. Nothing was sent.`);
  }
  if (!flowBrowserOnServer() && !(await helperIsLive(userId))) {
    throw new ActionError("Start the Flow helper on this Windows PC, then generate again.");
  }

  const tokenId = owner.tokenId ?? null;
  const idempotencyKey = owner.idempotencyKey ?? null;
  const requestId = `${REQUEST_PREFIX}${randomUUID()}`;
  try {
    await createApiJob({
      requestId,
      userId,
      tokenId,
      modelId: model.id,
      kind: model.surface,
      status: "queued",
      idempotencyKey,
      prompt,
      settings,
      teamId,
    });
  } catch (caught) {
    const code = (caught as { code?: string }).code;
    if (idempotencyKey && code === "ER_DUP_ENTRY") {
      const existing = await findApiJobByIdempotency(userId, idempotencyKey);
      if (existing) return { requestId: existing.request_id, status: existing.status, statusUrl: "", cancelUrl: "" };
    }
    throw caught;
  }
  if (!flowBrowserOnServer()) {
    await writeHelperJob({
      requestId,
      userId,
      model,
      settings,
      prompt,
      maxCredits,
      attachments: attachments.map((item) => ({
        role: item.role,
        name: item.name,
        mimeType: item.mimeType,
        base64: item.buffer.toString("base64"),
      })),
      claimed: false,
    });
    return { requestId, status: "queued", statusUrl: "", cancelUrl: "" };
  }
  runs.active.add(requestId);
  void runJob(userId, requestId, { model, settings, prompt, maxCredits, attachments })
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
        if (images?.length || video) job = await deliver(job);
        else if (await readSent(userId, requestId)) followSent(job);
        else if (!flowBrowserOnServer() && (await readHelperJob(userId, requestId))) {
          /* The helper still holds this run. */
        } else job = await fail(job, LOST);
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

async function runJob(userId: number, requestId: string, order: Omit<FlowOrder, "leaving" | "beforeSubmit" | "onSent" | "onAccepted">): Promise<void> {
  let submitted = false;
  try {
    const press = () => withFlowPage(userId, async (page, leaving) => {
      if (await isCooling(userId)) throw new FlowNotSubmittedError(COOLING);
      /* Another account may have been connected while this run waited. */
      if (order.attachments.length && !(await hasImageRights(userId))) throw new FlowNotSubmittedError(NO_RIGHTS);
      let balance: Promise<void> | null = null;
      let keeping: Promise<void> | null = null;
      try {
        return await generateInFlow(page, {
          ...order,
          leaving,
          beforeSubmit: async () => {
            /* Deleting a user deletes their rows. */
            if (!(await findApiJob(requestId))) throw new FlowNotSubmittedError("The run was deleted.");
            await updateApiJob(requestId, { status: "submitting" });
            if (leaving()) throw new FlowNotSubmittedError(LEFT);
            submitted = true;
            await doubtFlowBalance(userId);
          },
          onSent: (sent) => {
            keeping = writeFile(sentFile(userId, requestId), JSON.stringify(sent), "utf8").catch((caught) =>
              console.error(`[flow] ${requestId} could not be noted: ${messageOf(caught)}`),
            );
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
        await keeping;
        /* The files are here. A slow credit read must not hold them. */
        await Promise.race([balance, new Promise((resolve) => setTimeout(resolve, 5_000))]);
      }
    });
    const delivery = await press().catch(async (caught) => {
      const lost = submitted && !(caught instanceof FlowRefusedError);
      if (!lost || !(await readSent(userId, requestId))) throw caught;
      console.error(`[flow] ${requestId} was made but not fetched: ${messageOf(caught)}`);
      return collect(userId, requestId, order.model.surface === "video", COLLECT_PAUSES_MS);
    });
    if (!delivery) throw new FlowNotSubmittedError(LEFT);
    if (delivery.refusal?.includes(UNUSUAL)) await startCooling(userId);
    await finish(userId, requestId, delivery);
  } catch (caught) {
    console.error(`[flow] ${requestId} failed, submitted ${submitted}: ${messageOf(caught)}`);
    if (caught instanceof FlowRefusedError && caught.message.includes(UNUSUAL)) await startCooling(userId);
    const job = await findApiJob(requestId);
    if (submitted) await doubtFlowBalance(userId);
    if (job) await closeFailed(job, caught, submitted);
  }
}

const messageOf = (caught: unknown) => (caught instanceof Error ? caught.message : String(caught));

/** Kept beside the profile, because only this Google session can fetch the files. */
const sentFile = (userId: number, requestId: string) => flowUserFile(userId, `sent-${requestId}.json`);

async function readSent(userId: number, requestId: string): Promise<FlowSent | null> {
  try {
    return JSON.parse(await readFile(sentFile(userId, requestId), "utf8")) as FlowSent;
  } catch {
    return null;
  }
}

const dropNote = (userId: number, requestId: string) =>
  rm(sentFile(userId, requestId), { force: true }).catch(() => undefined);

/** Fetches what an earlier press made. Never presses Generate. */
async function collect(
  userId: number,
  requestId: string,
  video: boolean,
  pauses: readonly number[],
): Promise<FlowDelivery> {
  const sent = await readSent(userId, requestId);
  if (!sent) throw new FlowGoneError("Nothing is known about this run in Flow");
  let last: unknown;
  for (const [index, pause] of pauses.entries()) {
    const partial = index === pauses.length - 1;
    await new Promise((resolve) => setTimeout(resolve, pause));
    try {
      const delivery = await withFlowPage(userId, (page) => collectInFlow(page, sent, video, partial));
      if (delivery) return delivery;
      throw new Error("Google Flow is not connected");
    } catch (caught) {
      if (caught instanceof FlowGoneError || caught instanceof FlowRefusedError) throw caught;
      console.error(`[flow] ${requestId} not fetched yet: ${messageOf(caught)}`);
      last = caught;
    }
  }
  throw last;
}

/** Helper finished a run on the person's PC. The files land in the same gallery path. */
export async function finishHelperJob(
  userId: number,
  requestId: string,
  delivery: { files: Buffer[]; refusal: string | null } | { error: string; submitted: boolean },
): Promise<void> {
  const job = await findApiJob(requestId);
  if (!job || job.user_id !== userId) throw new ActionError("Unknown Google Flow run");
  try {
    if ("error" in delivery) {
      await fail(job, delivery.error);
      return;
    }
    if (delivery.refusal?.includes(UNUSUAL)) await startCooling(userId);
    await finish(userId, requestId, delivery);
  } finally {
    await dropHelperJob(userId, requestId);
  }
}

async function finish(userId: number, requestId: string, delivery: FlowDelivery): Promise<void> {
  const found = await findApiJob(requestId);
  if (!found) throw new Error("The Flow job row is missing");
  const result = await storeFiles(userId, requestId, found.kind === "video", delivery.files);
  await updateApiJob(requestId, { result });
  const job = await findApiJob(requestId);
  if (!job) throw new Error("The Flow job row is missing");
  await deliver(job);
}

/** Goes on with a run that was already sent, after a restart or a failed download. */
function followSent(job: ApiJobRow, pauses: readonly number[] = COLLECT_PAUSES_MS): void {
  const { request_id: requestId, user_id: userId } = job;
  if (runs.active.has(requestId)) return;
  runs.active.add(requestId);
  void collect(userId, requestId, job.kind === "video", pauses)
    .then(async (delivery) => {
      if (delivery.refusal?.includes(UNUSUAL)) await startCooling(userId);
      await finish(userId, requestId, delivery);
    })
    .catch(async (caught) => {
      if (caught instanceof FlowRefusedError && caught.message.includes(UNUSUAL)) await startCooling(userId);
      console.error(`[flow] ${requestId} could not be fetched: ${messageOf(caught)}`);
      await closeFailed(job, caught, true);
    })
    .catch((caught) => console.error(`[flow] ${requestId} could not be closed: ${messageOf(caught)}`))
    .finally(() => runs.active.delete(requestId));
}

/** Fetches every result that an earlier run left in Flow. Returns at once. */
export async function fetchLeftResults(userId: number): Promise<void> {
  const names = await readdir(flowUserFile(userId, ".")).catch(() => [] as string[]);
  for (const name of names) {
    const requestId = /^sent-(flow-[\w-]+)\.json$/.exec(name)?.[1];
    if (!requestId) continue;
    try {
      const job = await findApiJob(requestId);
      if (runs.active.has(requestId)) continue;
      if (job?.user_id !== userId || job.status === "completed") {
        await dropNote(userId, requestId);
        continue;
      }
      /* Open again, so a restart in the middle picks it up. */
      await updateApiJob(requestId, { status: "submitting", error: null });
      followSent(job, [0, 20_000]);
    } catch (caught) {
      console.error(`[flow] ${requestId} not looked up: ${messageOf(caught)}`);
    }
  }
}

async function closeFailed(job: ApiJobRow, caught: unknown, submitted: boolean): Promise<void> {
  /* Another path may have delivered it meanwhile. */
  if ((await findApiJob(job.request_id))?.status === "completed") return;
  if (caught instanceof FlowRefusedError) await dropNote(job.user_id, job.request_id);
  const waiting = !(caught instanceof FlowGoneError) && (await readSent(job.user_id, job.request_id)) !== null;
  await fail(job, waiting ? UNFETCHED : failureText(caught, submitted));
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
  await updateApiJob(job.request_id, { status: "completed", error: null });
  await dropNote(job.user_id, job.request_id);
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
  video: boolean,
  files: Buffer[],
): Promise<ApiJobResult> {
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
