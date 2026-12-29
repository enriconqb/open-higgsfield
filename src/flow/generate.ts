import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";

import type { Page } from "playwright-core";

import { createApiJob, findApiJob, updateApiJob } from "@/generation/api-jobs";
import { ensureArchivedUrl } from "@/generation/archive-media";
import { mirrorStudioJobToGallery } from "@/generation/gallery";
import { sniffImageMime, uploadIdFrom } from "@/generation/local-upload";

import type { FlowImageRun } from "./connect-types";
import { flowFailureFile, withFlowPage } from "./connection";
import { FlowNotSubmittedError, FlowRefusedError, generateFlowImage, type FlowImage } from "./flow-page";

/** This trial spends nothing: Flow must quote zero credits before Vicend presses Generate. */
const MAX_CREDITS = 0;

type Request = { userId: number; teamId: number | null; prompt: string; visible: boolean };

/* Kept on globalThis so a dev reload does not forget a run in progress. */
const store = globalThis as typeof globalThis & { flowImageRuns?: Map<number, FlowImageRun> };
const runs = (store.flowImageRuns ??= new Map());

export function readFlowImageRun(userId: number): FlowImageRun | null {
  return runs.get(userId) ?? null;
}

/** Starts one image and returns at once. A second call while it runs changes nothing. */
export function startFlowImage(request: Request): FlowImageRun {
  const current = runs.get(request.userId);
  if (current?.phase === "running") return current;
  const running: FlowImageRun = { phase: "running" };
  runs.set(request.userId, running);
  void makeImage(request).then((finished) => runs.set(request.userId, finished));
  return running;
}

async function makeImage(request: Request): Promise<FlowImageRun> {
  const requestId = `flow-${randomUUID()}`;
  let submitted = false;
  try {
    const image = await withFlowPage(request.userId, { visible: request.visible }, async (page) => {
      try {
        return await generateFlowImage(page, {
          prompt: request.prompt,
          maxCredits: MAX_CREDITS,
          beforeSubmit: async (model) => {
            await createApiJob({
              requestId,
              userId: request.userId,
              tokenId: null,
              modelId: `google-flow/${model}`,
              kind: "image",
              status: "submitting",
              idempotencyKey: null,
              prompt: request.prompt,
              teamId: request.teamId,
            });
            submitted = true;
          },
        });
      } catch (caught) {
        await keepEvidence(request.userId, page);
        throw caught;
      }
    });
    if (!image) return { phase: "failed", error: "Google Flow is not connected. Press Check again, then retry." };
    const imageUrl = await saveToGallery(request.userId, requestId, image);
    return { phase: "completed", imageUrl, model: image.model, credits: image.credits };
  } catch (caught) {
    const ended = describeFailure(caught, submitted);
    console.error("[flow] image run ended", ended.phase, caught instanceof Error ? caught.message : caught);
    if (submitted) await updateApiJob(requestId, { status: ended.phase, error: ended.error }).catch(() => undefined);
    return ended;
  }
}

function describeFailure(caught: unknown, submitted: boolean): Extract<FlowImageRun, { error: string }> {
  if (caught instanceof FlowNotSubmittedError) return { phase: "failed", error: caught.message };
  if (caught instanceof FlowRefusedError) {
    const reason = caught.message.includes("UNUSUAL_ACTIVITY")
      ? "Google Flow refused this as unusual activity. Wait a few hours before you try again."
      : `Google Flow refused this prompt (${caught.message}).`;
    return { phase: "failed", error: reason };
  }
  if (!submitted) return { phase: "failed", error: "Vicend could not use the Flow page. Nothing was sent." };
  return {
    phase: "unknown",
    error: "Vicend pressed Generate but did not get the image back. Look in Google Flow before you try again.",
  };
}

async function saveToGallery(userId: number, requestId: string, image: FlowImage): Promise<string> {
  const mime = sniffImageMime(image.bytes);
  if (!mime) throw new Error("Flow downloaded a file that is not an image");
  const url = await ensureArchivedUrl({
    url: `flow:${requestId}`,
    userId,
    requestId,
    index: 0,
    mime,
    fetchBytes: async () => ({ bytes: image.bytes, mime }),
  });
  const id = uploadIdFrom(url);
  if (!id) throw new Error("The Flow image was not stored");
  await updateApiJob(requestId, {
    status: "completed",
    result: { images: [{ index: 0, mime, bytes: image.bytes.byteLength, id }] },
  });
  const job = await findApiJob(requestId);
  if (!job) throw new Error("The Flow job row is missing");
  const settings = { ...(image.aspectRatio ? { aspectRatio: image.aspectRatio } : {}), flowCredits: image.credits };
  await mirrorStudioJobToGallery(userId, { ...job, settings });
  return url;
}

async function keepEvidence(userId: number, page: Page): Promise<void> {
  try {
    await page.screenshot({ path: flowFailureFile(userId, "png") });
    await writeFile(flowFailureFile(userId, "txt"), await page.locator("body").ariaSnapshot(), "utf8");
  } catch {
    /* The browser may already be gone. */
  }
}
