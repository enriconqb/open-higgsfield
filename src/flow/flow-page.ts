import type { Locator, Page, Request, Response } from "playwright-core";

import { flowCreditKey, flowModelId, flowRoles } from "@/generation/catalog/flow";
import type { ModelEntry, SettingField } from "@/generation/catalog/types";

import type { FlowAccount, FlowBalance } from "./connect-types";

/* Every Flow selector lives in this file. Flow has no API, so a redesign breaks
   these first. `hl=en` fixes the interface language that the names rely on. */

const ORIGIN = "https://flow.google.com";
const LOAD_TIMEOUT_MS = 30_000;
const STEP_TIMEOUT_MS = 10_000;

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
const radio = (page: Page, name: string) => page.getByRole("radio", { name, exact: true });
const costLink = (page: Page) => page.getByRole("link", { name: /^[\d.,]+ credits?$/ });
const modelButton = (page: Page) => button(page, "Select model family");
/** Where Flow keeps the chosen model, length and count. Vicend shows them as the defaults. */
const PROMPT_SETTINGS = "flow-prompt-box-settings";
const SURFACE_TABS = { image: "Image", video: "Video" } as const;

export async function openFlowHome(page: Page): Promise<void> {
  page.setDefaultTimeout(STEP_TIMEOUT_MS);
  await page.goto(`${ORIGIN}/?hl=en`, { waitUntil: "domcontentloaded", timeout: LOAD_TIMEOUT_MS });
  await page
    .locator('a[href*="accounts.google.com/SignOutOptions"]')
    .first()
    .waitFor({ state: "attached", timeout: LOAD_TIMEOUT_MS });
}

/** Reads credits, then every model with its settings and prices. Never presses Generate. */
export async function readFlowAccount(page: Page): Promise<FlowAccount> {
  const balance = await readFlowBalance(page);
  return {
    ...balance,
    models: (await openLatestProject(page)) ? await readModels(page) : [],
    checkedAt: new Date().toISOString(),
  };
}

/** Reads the credits from the account panel of the Flow home page. */
export async function readFlowBalance(page: Page): Promise<FlowBalance> {
  await page.locator(".header-user-button").first().click();
  const panel = page.getByRole("dialog", { name: "Account settings" });
  const credits = creditCount(await panel.getByRole("link", { name: /Google Flow credits$/ }).innerText());
  const text = await panel.innerText();
  await panel.getByRole("button", { name: "Close account panel" }).click();
  return {
    credits,
    plan: /^\s*(FREE|PLUS|PRO|ULTRA)\s*$/m.exec(text)?.[1] ?? null,
    resets: /Resets ([^\n]+)/.exec(text)?.[1]?.trim() ?? null,
    creditsAt: new Date().toISOString(),
  };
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

/** Shows the plain prompt box. The answer puts the settings, the agent and its panel back as they were. */
async function openComposer(page: Page): Promise<() => Promise<void>> {
  const savesFinished = trackSaves(page);
  const agent = button(page, "Flow Agent");
  const closePanel = button(page, "Close").first();
  await agent.or(closePanel).first().waitFor({ timeout: LOAD_TIMEOUT_MS });
  const panelWasOpen = await closePanel.isVisible();
  if (panelWasOpen) await closePanel.click();
  const agentWasOn = (await agent.getAttribute("aria-pressed")) === "true";
  const chosen = await page.evaluate((key) => localStorage.getItem(key), PROMPT_SETTINGS);
  if (agentWasOn) await agent.click();
  return async () => {
    try {
      await page.evaluate(([key, value]) => (value ? localStorage.setItem(key, value) : localStorage.removeItem(key)), [
        PROMPT_SETTINGS,
        chosen,
      ] as const);
      if (agentWasOn) await agent.click();
      if (panelWasOpen) await button(page, "Use side panel").click();
      if (agentWasOn || panelWasOpen) await savesFinished();
    } catch (caught) {
      /* A setting left changed must not hide how the work itself ended. */
      console.error("[flow] settings not restored", caught instanceof Error ? caught.message : caught);
    }
  };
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

async function readModels(page: Page): Promise<ModelEntry[]> {
  const restore = await openComposer(page);
  try {
    const models: ModelEntry[] = [];
    await button(page, "Settings trigger").click();
    for (const surface of ["image", "video"] as const) {
      await radio(page, SURFACE_TABS[surface]).click();
      await modelButton(page).click();
      const items = page.getByRole("menuitem");
      await items.first().waitFor();
      const labels = await Promise.all((await items.all()).map(plainText));
      await page.keyboard.press("Escape");
      await items.first().waitFor({ state: "hidden" });
      for (const label of labels) {
        await selectModel(page, label);
        models.push(await readModel(page, surface, label));
      }
    }
    await page.keyboard.press("Escape");
    return models;
  } finally {
    await restore();
  }
}

async function selectModel(page: Page, label: string): Promise<void> {
  if ((await plainText(modelButton(page))) === label) return;
  await modelButton(page).click();
  const items = page.getByRole("menuitem");
  await items.first().waitFor();
  for (const item of await items.all()) {
    if ((await plainText(item)) !== label) continue;
    await item.click();
    await items.first().waitFor({ state: "hidden" });
    return;
  }
  throw new Error(`Flow no longer offers ${label}`);
}

async function readModel(page: Page, surface: "image" | "video", label: string): Promise<ModelEntry> {
  const settings: Record<string, SettingField> = {};
  const aspectMenu = button(page, /^Aspect ratio: /);
  if (await aspectMenu.isVisible()) {
    const current = await aspectMenu.innerText();
    await aspectMenu.click();
    const items = page.getByRole("menuitemradio");
    await items.first().waitFor();
    settings.aspectRatio = enumField(
      (await items.allInnerTexts()).map((text) => ratioIn(text)),
      ratioIn(current),
    );
    await page.keyboard.press("Escape");
    await items.first().waitFor({ state: "hidden" });
  }
  for (const group of await page.getByRole("radiogroup").all()) {
    const options = await group.getByRole("radio").all();
    const names = await Promise.all(options.map(plainText));
    const checked = names[(await Promise.all(options.map((option) => option.isChecked()))).indexOf(true)];
    if (checked === undefined) continue;
    const key = settingKey(names);
    if (key) settings[key] = enumField(names, checked);
    /* A video job holds one clip, so the studio sends one request per video. */
    else if (surface === "image" && names[0] === "x1") {
      settings.batchSize = { type: "range", min: 1, max: names.length, default: 1 };
    }
  }
  const length = page.getByRole("slider", { name: "Length" });
  if (await length.isVisible()) {
    const chosen = await shownSeconds(page);
    await length.fill((await length.getAttribute("max")) ?? "");
    const max = await shownSeconds(page);
    await length.fill("0");
    settings.duration = { type: "range", min: await shownSeconds(page), max, default: chosen };
  }
  const id = flowModelId(label);
  return {
    id,
    surface,
    label,
    roles: flowRoles(id, surface),
    settings,
    flowCredits: await readPrices(page, settings),
  };
}

/** What each resolution and length costs for one result. */
async function readPrices(page: Page, settings: Record<string, SettingField>): Promise<Record<string, number>> {
  const prices: Record<string, number> = {};
  await radio(page, "x1").click();
  const resolutions = settings.resolution?.type === "enum" ? settings.resolution.values : [undefined];
  const { duration } = settings;
  const seconds =
    duration?.type === "range"
      ? Array.from({ length: duration.max - duration.min + 1 }, (_, index) => duration.min + index)
      : [undefined];
  for (const resolution of resolutions) {
    if (resolution) await pickRadio(page, resolution);
    for (const value of seconds) {
      if (value !== undefined) await setSeconds(page, value, seconds[0]!);
      prices[flowCreditKey({ resolution, duration: value })] = await shownPrice(page);
    }
  }
  return prices;
}

function settingKey(names: string[]): string | null {
  if (names.every((name) => /^\d+:\d+$/.test(name))) return "aspectRatio";
  if (names.every((name) => /^\d+[kp]$/i.test(name))) return "resolution";
  if (names.includes("Low") && names.includes("High")) return "thinkingLevel";
  return null;
}

function enumField(values: string[], chosen: string): SettingField {
  return { type: "enum", values, default: chosen };
}

function ratioIn(text: string): string {
  const ratio = /\d+:\d+/.exec(text)?.[0];
  if (!ratio) throw new Error(`Flow showed no aspect ratio in "${text}"`);
  return ratio;
}

/** Some options carry an info icon in their accessible name, so match the visible words. */
async function pickRadio(page: Page, value: string): Promise<void> {
  for (const option of await page.getByRole("radio").all()) {
    if ((await plainText(option)) !== value) continue;
    await option.click();
    return;
  }
  throw new Error(`Flow no longer offers ${value}`);
}

const settingsPanel = (page: Page) => page.locator(".cdk-overlay-container");

async function shownSeconds(page: Page): Promise<number> {
  const seconds = /Length\s*(\d+)\s*Sec/.exec(await settingsPanel(page).innerText())?.[1];
  if (!seconds) throw new Error("Flow showed no video length");
  return Number(seconds);
}

/** The slider counts steps from the shortest length, one second each. */
async function setSeconds(page: Page, seconds: number, shortest: number): Promise<void> {
  await page.getByRole("slider", { name: "Length" }).fill(String(seconds - shortest));
  const deadline = Date.now() + STEP_TIMEOUT_MS;
  while ((await shownSeconds(page)) !== seconds) {
    if (Date.now() > deadline) throw new Error(`Flow did not accept a length of ${seconds} seconds`);
    await page.waitForTimeout(50);
  }
}

/** Flow redraws the price a moment after a setting changes, so read it after the next frames. */
async function shownPrice(page: Page): Promise<number> {
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve)))),
  );
  return creditCount(await costLink(page).innerText());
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

const UPLOAD_TIMEOUT_MS = 60_000;
/** With the render limit this stays inside the browser limit in connection.ts. */
const ATTACH_TIMEOUT_MS = 5 * 60_000;
const RESULT_TIMEOUT_MS = { image: 4 * 60_000, video: 12 * 60_000 };
/** Google image server suffixes for the original file. Without 15, a smaller copy is sent once Google has made one. */
const IMAGE_FILE = "=s0";
const VIDEO_FILE = "=m15";
/* One connection to Google's file server can crawl or hang, so a file comes in parts:
   several at once, and a failed part costs only itself. */
const PART_BYTES = 256 * 1024;
const PARTS_AT_ONCE = 6;
const PART_TIMEOUT_MS = 30_000;
const PART_TRIES = 6;
const COLLECT_TIMEOUT_MS = 5 * 60_000;

/** Flow answered with a reason, so nothing was made. */
export class FlowRefusedError extends Error {}
/** The project no longer has the files, so asking again cannot help. */
export class FlowGoneError extends Error {}
/** Vicend stopped before pressing Generate. The message is for the person. */
export class FlowNotSubmittedError extends Error {}

/** An image to upload. The name must be unique, because Flow lists uploads by it. */
export type FlowAttachment = {
  role: "start" | "end" | "reference";
  name: string;
  mimeType: string;
  buffer: Buffer;
};

export type FlowOrder = {
  model: ModelEntry;
  /** Every setting the model declares, already checked against it. */
  settings: Record<string, unknown>;
  prompt: string;
  /** Frames or references, never both, in the order they should appear. */
  attachments: FlowAttachment[];
  maxCredits: number;
  /** The person asked to disconnect, so no more of their images go out. */
  leaving: () => boolean;
  beforeSubmit: () => Promise<void>;
  /** Flow named what it will make. From here on the files can be fetched without another press. */
  onSent: (sent: FlowSent) => void;
  /** Flow took the request, and with it the credits, and its settings are back as they were. */
  onAccepted: () => void;
};

/** What one press makes: enough to find it again in Flow. */
export type FlowSent = { project: string; media: string[] };

export type FlowDelivery = {
  files: Buffer[];
  /** Why Flow left out some of the results, when it said so. */
  refusal: string | null;
};

/**
 * Presses Generate once and never again, and answers with the files Flow made. After
 * `beforeSubmit`, any error other than FlowRefusedError means the outcome is unknown.
 */
export async function generateInFlow(page: Page, order: FlowOrder): Promise<FlowDelivery> {
  if (!(await openLatestProject(page))) {
    throw new FlowNotSubmittedError("Create a project in Google Flow first.");
  }
  const before = watchMedia(page, projectOf(page));
  const restore = await openComposer(page);
  let restoring: Promise<void> | null = null;
  try {
    /* The agent panel has a box with the same name while it slides away. */
    await page
      .locator("flow-prompt-box")
      .getByRole("textbox", { name: "What do you want to create?" })
      .fill(order.prompt);
    await applySettings(page, order);
    if (order.attachments.length) {
      await page.keyboard.press("Escape");
      await attach(page, order);
      await button(page, "Settings trigger").click();
    }
    if ((await heldImages(page).count()) !== order.attachments.length) {
      throw new FlowNotSubmittedError("Google Flow shows other images in its prompt box. Nothing was sent.");
    }
    /* Read last, so the price has little time to change before the press. */
    const price = await shownPrice(page);
    if (price > order.maxCredits) {
      throw new FlowNotSubmittedError(
        `Google Flow now asks ${price} credits, not ${order.maxCredits}. Nothing was sent. Press Check again on the Google Flow page to update prices.`,
      );
    }
    await page.keyboard.press("Escape");
    const results = await submit(page, order, before);
    /* Rendering takes longer than this, so it costs no time. */
    const settingsBack = restore();
    restoring = settingsBack;
    /* A second tab opened before the settings are back would save the old ones over them. */
    const { urls, refusal } = await results((sent) => {
      order.onSent(sent);
      void settingsBack.then(order.onAccepted);
    });
    return { files: await downloadAll(page, urls, order.model.surface === "video", false), refusal };
  } finally {
    await (restoring ?? restore());
  }
}

/** Fetches the files of an earlier press. Never presses Generate. With `partial`, some of a batch is enough. */
export async function collectInFlow(
  page: Page,
  sent: FlowSent,
  video: boolean,
  partial: boolean,
): Promise<FlowDelivery> {
  const seen = watchMedia(page, sent.project);
  await page.goto(`${ORIGIN}/project/${sent.project}?hl=en`, {
    waitUntil: "domcontentloaded",
    timeout: LOAD_TIMEOUT_MS,
  });
  const started = Date.now();
  for (;;) {
    const media = sent.media.map((id) => seen.get(id));
    const urls = media.flatMap((one) => (one?.url ? [one.url] : []));
    const refusal = media.find((one) => one?.refusal)?.refusal ?? null;
    const waited = Date.now() - started;
    const settled = media.every((one) => one?.url || one?.refusal);
    if (urls.length && (settled || (partial && waited > COLLECT_TIMEOUT_MS))) {
      return { files: await downloadAll(page, urls, video, partial), refusal };
    }
    if (settled && refusal) throw new FlowRefusedError(refusal);
    /* The project's list has loaded and does not name them. */
    if (seen.size > 0 && media.every((one) => !one) && waited > COLLECT_TIMEOUT_MS) {
      throw new FlowGoneError("The Flow project no longer has this result");
    }
    if (waited > COLLECT_TIMEOUT_MS) throw new Error("Flow showed no result in time");
    await page.waitForTimeout(500);
  }
}

const SLOT_BUTTONS = { start: "Start", end: "End", reference: "Add ingredients to the prompt box" };

const heldImages = (page: Page) =>
  page.locator("flow-prompt-box").getByRole("button", { name: /^(Image ingredient|Ingredient)$/ });

/** Uploads each image and puts it in its slot. Nothing is sent when one of them does not get there. */
async function attach(page: Page, { attachments, leaving }: FlowOrder): Promise<void> {
  const box = page.locator("flow-prompt-box");
  const held = heldImages(page);
  const agree = button(page, "I agree");
  const deadline = Date.now() + ATTACH_TIMEOUT_MS;
  try {
    if ((await held.count()) > 0) throw new Error("The prompt box already holds attachments");
    for (const [index, { role, ...file }] of attachments.entries()) {
      if (leaving()) throw new FlowNotSubmittedError("Google Flow is being disconnected. Nothing was sent.");
      if (Date.now() > deadline) throw new Error("The uploads took too long");
      await box.getByRole("button", { name: SLOT_BUTTONS[role], exact: true }).click();
      const chooser = page.waitForEvent("filechooser");
      await button(page, "Upload media").click();
      await (await chooser).setFiles(file);
      const uploaded = page.getByRole("option").filter({ hasText: file.name });
      await agree.or(uploaded).first().waitFor({ timeout: UPLOAD_TIMEOUT_MS });
      /* Google's question about image rights. The person answered it in Vicend. */
      if (await agree.isVisible()) await agree.click();
      await uploaded.waitFor({ timeout: UPLOAD_TIMEOUT_MS });
      await uploaded.locator("mat-spinner").waitFor({ state: "detached", timeout: UPLOAD_TIMEOUT_MS });
      await uploaded.click();
      await page.getByRole("img", { name: `Preview of ${file.name}`, exact: true }).waitFor();
      const add = button(page, "Add to prompt");
      await add.click();
      await add.waitFor({ state: "hidden" });
      await held.nth(index).waitFor();
    }
  } catch (caught) {
    console.error("[flow] image not attached", caught instanceof Error ? caught.message : caught);
    /* An open picker covers the controls that put the settings back. */
    await page.keyboard.press("Escape").catch(() => undefined);
    if (caught instanceof FlowNotSubmittedError) throw caught;
    throw new FlowNotSubmittedError("Google Flow did not take an attached image. Nothing was sent.");
  }
}

async function applySettings(page: Page, { model, settings, attachments }: FlowOrder): Promise<void> {
  await button(page, "Settings trigger").click();
  await radio(page, model.surface === "video" ? SURFACE_TABS.video : SURFACE_TABS.image).click();
  if (model.surface === "video") {
    const frames = attachments.some((one) => one.role !== "reference");
    await radio(page, frames ? "Frames" : "Ingredients").click();
  }
  await selectModel(page, model.label);
  const ratio = String(settings.aspectRatio);
  const aspectMenu = button(page, /^Aspect ratio: /);
  if (await aspectMenu.isVisible()) {
    await aspectMenu.click();
    const item = page.getByRole("menuitemradio", { name: new RegExp(`^${ratio}\\b`) });
    await item.click();
    await item.waitFor({ state: "hidden" });
  } else {
    await pickRadio(page, ratio);
  }
  if (settings.resolution !== undefined) await pickRadio(page, String(settings.resolution));
  if (settings.thinkingLevel !== undefined) await pickRadio(page, String(settings.thinkingLevel));
  const { duration } = model.settings;
  if (duration?.type === "range") await setSeconds(page, Number(settings.duration), duration.min);
  await pickRadio(page, `x${Number(settings.batchSize) || 1}`);
}

/** Presses Generate. The answer waits for the files of this press and gives their addresses. */
async function submit(
  page: Page,
  order: FlowOrder,
  before: ReadonlyMap<string, PressMedia>,
): Promise<(accepted: (sent: FlowSent) => void) => Promise<{ urls: string[]; refusal: string | null }>> {
  const generate = button(page, "Start generation");
  await generate.and(page.locator(":enabled")).waitFor();
  await order.beforeSubmit();
  const press = followPress(page, order.prompt, new Set(before.keys()));
  await generate.click();
  const deadline = Date.now() + RESULT_TIMEOUT_MS[order.model.surface === "video" ? "video" : "image"];
  return async (accepted) => {
    let told = false;
    for (;;) {
      const media = press.media();
      if (media.length && !told) {
        told = true;
        accepted(press.sent());
      }
      const urls = media.flatMap((one) => (one.url ? [one.url] : []));
      const refusal = press.refusal() ?? media.find((one) => one.refusal)?.refusal ?? null;
      const settled = media.length > 0 && media.every((one) => one.url || one.refusal);
      const late = Date.now() > deadline;
      if (urls.length && settled) return { urls, refusal };
      if (refusal && (settled || media.length === 0)) throw new FlowRefusedError(refusal);
      if (late) throw new Error("Flow showed no result in time");
      await page.waitForTimeout(500);
    }
  };
}

type PressMedia = { url: string | null; refusal: string | null };

/**
 * Follows one press through the answers Flow gives its own page. The answer to the
 * request that carries the prompt names the media it will make, so an older file, or
 * one from another run in the same project, is never taken for this one.
 */
const projectOf = (page: Page) => /\/project\/([^/?]+)/.exec(page.url())?.[1] ?? "";

function followPress(
  page: Page,
  prompt: string,
  /** Media the project already had, such as the uploaded images. They are never a result. */
  known: ReadonlySet<string>,
): { media: () => PressMedia[]; sent: () => FlowSent; refusal: () => string | null } {
  const project = projectOf(page);
  const ids = new Set<string>();
  let refusal: string | null = null;
  /* Requests sent before the press cannot be its own, even when they answer later. */
  const sent = new WeakSet<Request>();
  page.on("request", (request) => sent.add(request));
  const seen = watchMedia(page, project, (request, body, found) => {
    if (!sent.has(request) || !carriesPrompt(request, prompt)) return;
    for (const id of found.keys()) if (!known.has(id)) ids.add(id);
    if (found.size === 0) refusal ??= refusalIn(body);
  });
  return {
    media: () => [...ids].map((id) => seen.get(id)!),
    sent: () => ({ project, media: [...ids] }),
    refusal: () => refusal,
  };
}

/** Keeps the newest state of every media item Flow tells its page about. */
function watchMedia(
  page: Page,
  project: string,
  onAnswer?: (request: Request, body: string, found: Map<string, PressMedia>) => void,
): Map<string, PressMedia> {
  const seen = new Map<string, PressMedia>();
  const read = async (response: Response) => {
    const request = response.request();
    if (request.method() !== "POST" || !request.url().includes("/batchexecute")) return;
    const body = await response.text();
    const found = mediaIn(body, project);
    for (const [id, media] of found) {
      if (!seen.get(id)?.url) seen.set(id, media);
    }
    onAnswer?.(request, body, found);
  };
  page.on("response", (response) => void read(response).catch(() => undefined));
  return seen;
}

const refusalIn = (text: string) => /PUBLIC_ERROR_[A-Z_]+/.exec(text)?.[0] ?? null;

function carriesPrompt(request: Request, prompt: string): boolean {
  const plain = (text: string) => text.replace(/\s+/g, " ").trim();
  const wanted = plain(prompt);
  let carries = false;
  visit(new URLSearchParams(request.postData() ?? "").get("f.req") ?? "", (value) => {
    if (typeof value === "string" && plain(value) === wanted) carries = true;
  });
  return carries;
}

/** Flow lists media as [media id, project id, workflow id, …, details]. details[8] is [state], details[10] the file. */
function mediaIn(body: string, project: string): Map<string, PressMedia> {
  const READY = 3;
  const found = new Map<string, PressMedia>();
  for (const line of body.split("\n")) {
    visit(line, (value) => {
      if (!Array.isArray(value) || typeof value[0] !== "string" || !project || value[1] !== project) return;
      const details: unknown = value[5];
      if (!Array.isArray(details)) return;
      const file: unknown = details[10];
      const ready = Array.isArray(details[8]) && details[8][0] === READY && typeof file === "string";
      found.set(value[0], {
        url: ready ? file.replace(/=[^/=]*$/, "") : null,
        refusal: refusalIn(JSON.stringify(value)),
      });
    });
  }
  return found;
}

/** Walks JSON that holds more JSON inside its strings, as Flow's requests and answers do. */
function visit(value: unknown, look: (value: unknown) => void): void {
  look(value);
  if (Array.isArray(value)) {
    for (const item of value) visit(item, look);
  } else if (typeof value === "string" && /^\s*\[/.test(value)) {
    let inner: unknown;
    try {
      inner = JSON.parse(value);
    } catch {
      return;
    }
    visit(inner, look);
  }
}

/** Every file, or with `partial` the ones that arrived. Throws when that leaves none. */
async function downloadAll(page: Page, urls: string[], video: boolean, partial: boolean): Promise<Buffer[]> {
  const saved = await Promise.allSettled(urls.map((url) => download(page, url, video)));
  const files = saved.flatMap((one) => (one.status === "fulfilled" ? [one.value] : []));
  const failed = saved.find((one) => one.status === "rejected");
  if (failed && (!partial || files.length === 0)) throw failed.reason;
  return files;
}

/** Flow's own Download button hangs in this browser, so ask for the original by address. */
async function download(page: Page, url: string, video: boolean): Promise<Buffer> {
  const address = `${url}${video ? VIDEO_FILE : IMAGE_FILE}`;
  const kind = video ? "video/" : "image/";
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await downloadOnce(page, address, kind);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "";
      const again =
        message.startsWith("Flow sent the wrong part of the file") ||
        /^Flow sent \d+ of \d+ bytes$/.test(message) ||
        message === "Flow stopped sending the file in parts";
      if (!again || attempt === PART_TRIES) throw caught;
      await page.waitForTimeout(1_000 * attempt);
    }
  }
}

async function downloadOnce(page: Page, address: string, kind: string): Promise<Buffer> {
  const first = await downloadPart(page, address, kind, 0);
  const total = first.total;
  if (first.bytes.byteLength === total) return first.bytes;
  const parts = [first.bytes];
  let next = 1;
  const count = Math.ceil(total / PART_BYTES);
  const worker = async () => {
    while (next < count) {
      const index = next;
      next += 1;
      const part = await downloadPart(page, address, kind, index);
      if (part.total !== total) throw new Error(`Flow sent the wrong part of the file (bytes ${index})`);
      parts[index] = part.bytes;
    }
  };
  await Promise.all(Array.from({ length: PARTS_AT_ONCE }, worker));
  const file = Buffer.concat(parts);
  if (file.byteLength !== total) throw new Error(`Flow sent ${file.byteLength} of ${total} bytes`);
  return file;
}

async function downloadPart(
  page: Page,
  address: string,
  kind: string,
  index: number,
): Promise<{ bytes: Buffer; total: number }> {
  const start = index * PART_BYTES;
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await page.request.get(address, {
        headers: { Range: `bytes=${start}-${start + PART_BYTES - 1}` },
        timeout: PART_TIMEOUT_MS,
      });
      const { "content-type": type = "", "content-range": range = "" } = response.headers();
      if (!response.ok() || !type.startsWith(kind)) {
        throw new Error(`Flow answered ${response.status()} ${type} for the finished file`);
      }
      const bytes = await response.body();
      if (bytes.byteLength === 0) throw new Error("Flow sent an empty file");
      /* Without a range the answer is the whole file. */
      if (response.status() !== 206) {
        if (index > 0) throw new Error("Flow stopped sending the file in parts");
        return { bytes, total: bytes.byteLength };
      }
      const [, from, to, size] = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range) ?? [];
      const total = Number(size);
      const expectedTo = Math.min(start + PART_BYTES, total) - 1;
      if (Number(from) !== start || Number(to) !== expectedTo || bytes.byteLength !== Number(to) - start + 1) {
        throw new Error(`Flow sent the wrong part of the file (${range})`);
      }
      return { bytes, total };
    } catch (caught) {
      if (attempt === PART_TRIES) throw caught;
      await page.waitForTimeout(1_000 * attempt);
    }
  }
}
