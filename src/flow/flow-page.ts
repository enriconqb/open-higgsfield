import type { Locator, Page, Request } from "playwright-core";

import type { FlowAccount, FlowSurface } from "./connect-types";

/* Every Flow selector lives in this file. Flow has no API, so a redesign breaks
   these first. `hl=en` fixes the interface language that the names rely on. */

const ORIGIN = "https://flow.google.com";
const LOAD_TIMEOUT_MS = 30_000;
const STEP_TIMEOUT_MS = 10_000;

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
const costLink = (page: Page) => page.getByRole("link", { name: /^[\d.,]+ credits?$/ });

export async function openFlowHome(page: Page): Promise<void> {
  page.setDefaultTimeout(STEP_TIMEOUT_MS);
  await page.goto(`${ORIGIN}/?hl=en`, { waitUntil: "domcontentloaded", timeout: LOAD_TIMEOUT_MS });
  await page
    .locator('a[href*="accounts.google.com/SignOutOptions"]')
    .first()
    .waitFor({ state: "attached", timeout: LOAD_TIMEOUT_MS });
}

/** Reads the account from the signed-in home page. Never presses Generate. */
export async function readFlowAccount(page: Page): Promise<FlowAccount> {
  await page.locator(".header-user-button").first().click();
  const panel = page.getByRole("dialog", { name: "Account settings" });
  const credits = creditCount(await panel.getByRole("link", { name: /Google Flow credits$/ }).innerText());
  const text = await panel.innerText();
  await panel.getByRole("button", { name: "Close account panel" }).click();
  return {
    credits,
    plan: /^\s*(FREE|PLUS|PRO|ULTRA)\s*$/m.exec(text)?.[1] ?? null,
    resets: /Resets ([^\n]+)/.exec(text)?.[1]?.trim() ?? null,
    surfaces: await readSurfaces(page),
    checkedAt: new Date().toISOString(),
  };
}

async function readSurfaces(page: Page): Promise<FlowAccount["surfaces"]> {
  if (!(await openLatestProject(page))) return null;
  return withComposer(page, async () => {
    await button(page, "Settings trigger").click();
    const image = page.getByRole("radio", { name: "Image", exact: true });
    const video = page.getByRole("radio", { name: "Video", exact: true });
    const imageWasOn = await image.isChecked();
    const surfaces = { image: await readSurface(page, image), video: await readSurface(page, video) };
    if (imageWasOn) await image.click();
    await page.keyboard.press("Escape");
    return surfaces;
  });
}

async function openLatestProject(page: Page): Promise<boolean> {
  await page.getByRole("tab", { name: "Projects" }).click();
  await button(page, "New project").waitFor();
  const project = page.getByRole("link", { name: /^Open project/ }).first();
  const href = await project.getAttribute("href", { timeout: 3_000 }).catch(() => null);
  if (!href) return false;
  await page.goto(`${ORIGIN}${new URL(href, ORIGIN).pathname}?hl=en`, {
    waitUntil: "domcontentloaded",
    timeout: LOAD_TIMEOUT_MS,
  });
  return true;
}

/** Runs `work` on the plain prompt box, then puts the agent and its panel back as the person had them. */
async function withComposer<T>(page: Page, work: () => Promise<T>): Promise<T> {
  const savesFinished = trackSaves(page);
  const agent = button(page, "Flow Agent");
  const closePanel = button(page, "Close").first();
  await agent.or(closePanel).first().waitFor({ timeout: LOAD_TIMEOUT_MS });
  const panelWasOpen = await closePanel.isVisible();
  if (panelWasOpen) await closePanel.click();
  const agentWasOn = (await agent.getAttribute("aria-pressed")) === "true";
  if (agentWasOn) await agent.click();
  return thenRestore(work, async () => {
    if (agentWasOn) await agent.click();
    if (panelWasOpen) await button(page, "Use side panel").click();
    if (agentWasOn || panelWasOpen) await savesFinished();
  });
}

/** Putting a setting back must not hide the result of the work, good or bad. */
async function thenRestore<T>(work: () => Promise<T>, restore: () => Promise<void>): Promise<T> {
  try {
    return await work();
  } finally {
    await restore().catch((caught) => {
      console.error("[flow] settings not restored", caught instanceof Error ? caught.message : caught);
    });
  }
}

/**
 * Flow stores panel and agent choices on its server. Closing the browser sooner loses them,
 * so this returns a wait for its requests to finish and stay quiet.
 */
function trackSaves(page: Page): () => Promise<void> {
  const pending = new Set<Request>();
  let lastChange = Date.now();
  page.on("request", (request) => {
    if (request.method() !== "POST" || !request.url().includes("/batchexecute")) return;
    pending.add(request);
    lastChange = Date.now();
  });
  const finished = (request: Request) => {
    if (pending.delete(request)) lastChange = Date.now();
  };
  page.on("requestfinished", finished);
  page.on("requestfailed", finished);
  return async () => {
    const started = Date.now();
    lastChange = started;
    while ((pending.size > 0 || Date.now() - lastChange < 1_000) && Date.now() - started < STEP_TIMEOUT_MS) {
      await page.waitForTimeout(100);
    }
  };
}

async function readSurface(page: Page, tab: Locator): Promise<FlowSurface> {
  await tab.click();
  const family = button(page, "Select model family");
  await family.click();
  const items = page.getByRole("menuitem");
  await items.first().waitFor();
  const models = await Promise.all((await items.all()).map(plainText));
  await page.keyboard.press("Escape");
  await items.first().waitFor({ state: "hidden" });
  const model = await plainText(family);
  const settings = await plainText(button(page, "Settings trigger"));
  return {
    models,
    current: settings.startsWith(model) ? settings : `${model} · ${settings}`,
    currentCredits: creditCount(await costLink(page).innerText()),
  };
}

/** Icon fonts put their ligature names in the text, so drop them. */
function plainText(target: Locator): Promise<string> {
  return target.evaluate((element) => {
    const copy = element.cloneNode(true) as Element;
    for (const icon of copy.querySelectorAll('mat-icon, [aria-hidden="true"]')) icon.remove();
    return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
  });
}

function creditCount(text: string): number {
  const digits = /([\d.,]+)/.exec(text)?.[1]?.replace(/[.,]/g, "");
  if (!digits) throw new Error("Flow did not show a credit number");
  return Number(digits);
}

const RESULT_IMAGE = "flow-image-tile img[data-media-id]";
const RESULT_TIMEOUT_MS = 4 * 60_000;

/** Flow answered with a reason, so nothing was made. */
export class FlowRefusedError extends Error {}
/** Vicend stopped before pressing Generate. */
export class FlowNotSubmittedError extends Error {}

export type FlowImage = { bytes: Buffer; model: string; aspectRatio: string | null; credits: number };

/**
 * Makes one image with the model selected in Flow. Presses Generate once and never again:
 * after `beforeSubmit`, any error other than FlowRefusedError means the outcome is unknown.
 */
export async function generateFlowImage(
  page: Page,
  input: { prompt: string; maxCredits: number; beforeSubmit: (model: string) => Promise<void> },
): Promise<FlowImage> {
  if (!(await openLatestProject(page))) {
    throw new FlowNotSubmittedError("Create a project in Google Flow first.");
  }
  const made = await withComposer(page, async () => {
    await button(page, "Settings trigger").click();
    const image = page.getByRole("radio", { name: "Image", exact: true });
    const video = page.getByRole("radio", { name: "Video", exact: true });
    const videoWasOn = await video.isChecked();
    await image.click();
    const counts = page.getByRole("radio", { name: /^x[1-4]$/ });
    const countBefore = await checkedIndex(counts);
    await page.getByRole("radio", { name: "x1", exact: true }).click();
    const model = await plainText(button(page, "Select model family"));
    const aspectRatio = await button(page, /^Aspect ratio: /)
      .innerText({ timeout: 2_000 })
      .then((text) => /\d+:\d+/.exec(text)?.[0] ?? null)
      .catch(() => null);
    const credits = creditCount(await costLink(page).innerText());
    await page.keyboard.press("Escape");

    return thenRestore(
      async () => {
        if (credits > input.maxCredits) {
          throw new FlowNotSubmittedError(
            `Flow asks ${credits} credits for this image. This test only runs at ${input.maxCredits}, so nothing was sent.`,
          );
        }
        await page.getByRole("textbox", { name: "What do you want to create?" }).fill(input.prompt);
        const mediaId = await submitImage(page, () => input.beforeSubmit(model));
        return { mediaId, model, aspectRatio, credits };
      },
      async () => {
        await button(page, "Settings trigger").click();
        await counts.nth(countBefore).click();
        if (videoWasOn) await video.click();
        await page.keyboard.press("Escape");
      },
    );
  });
  return {
    bytes: await downloadOriginal(page, made.mediaId),
    model: made.model,
    aspectRatio: made.aspectRatio,
    credits: made.credits,
  };
}

async function submitImage(page: Page, beforeSubmit: () => Promise<void>): Promise<string> {
  const generate = button(page, "Start generation");
  await generate.and(page.locator(":enabled")).waitFor();
  const mediaIds = () =>
    page.locator(RESULT_IMAGE).evaluateAll((images) => images.map((image) => image.getAttribute("data-media-id") ?? ""));
  const known = await mediaIds();

  const refused = new Promise<never>((_resolve, reject) => {
    page.on("response", (response) => {
      if (response.request().method() !== "POST") return;
      void response.text().then(
        (body) => {
          const code = /PUBLIC_ERROR_[A-Z_]+/.exec(body)?.[0];
          if (code) reject(new FlowRefusedError(code));
        },
        () => undefined,
      );
    });
  });
  refused.catch(() => undefined);

  await beforeSubmit();
  await generate.click();
  const appeared = page
    .waitForFunction(
      ([selector, seen]) =>
        [...document.querySelectorAll<HTMLImageElement>(selector)].find(
          (image) => image.naturalWidth > 0 && !seen.includes(image.dataset.mediaId ?? ""),
        )?.dataset.mediaId,
      [RESULT_IMAGE, known] as const,
      { timeout: RESULT_TIMEOUT_MS },
    )
    .then((handle) => handle.jsonValue());
  appeared.catch(() => undefined);
  const mediaId = await Promise.race([appeared, refused]);
  if (!mediaId) throw new Error("Flow showed an image without an id");
  return mediaId;
}

async function downloadOriginal(page: Page, mediaId: string): Promise<Buffer> {
  await page.locator(`flow-image-tile img[data-media-id="${mediaId}"]`).click();
  await button(page, "Download media").click();
  const downloading = page.waitForEvent("download", { timeout: 60_000 });
  await Promise.all([downloading, page.getByRole("menuitem", { name: /Original size/ }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of await (await downloading).createReadStream()) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

async function checkedIndex(radios: Locator): Promise<number> {
  const all = await radios.all();
  for (const [index, radio] of all.entries()) if (await radio.isChecked()) return index;
  throw new Error("Flow has no output count selected");
}
