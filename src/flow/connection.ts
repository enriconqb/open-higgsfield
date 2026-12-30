import { execFile, spawn } from "node:child_process";
import { access, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import type { Page } from "playwright-core";

import { flowRoles, installFlowModels } from "@/generation/catalog/flow";

import { findFlowBrowser } from "./browser-path";
import type { FlowAccount, FlowBalance, FlowConnection } from "./connect-types";
import { openFlowHome, readFlowAccount, readFlowBalance } from "./flow-page";
import { flowBrowserOnServer } from "./host";

const FLOW_URL = "https://flow.google.com/";
/** Longer than any run. A stuck page must not hold the profile for good. */
const BROWSER_LIMIT_MS = 20 * 60_000;
/** Credits also change outside Vicend, so an older number is read again. */
const CREDITS_FRESH_MS = 5 * 60_000;
const REFRESH_LIMIT_MS = 20_000;
const REFRESH_PAUSE_MS = 60_000;
const PROFILE_ROOT = process.env.FLOW_PROFILE_ROOT?.trim() || path.join(process.cwd(), ".flow-profiles");

type Entry = {
  connection: FlowConnection;
  /** Login window being watched. Cleared when Disconnect takes over. */
  loginPid: number | null;
  /** The person asked to disconnect. Runs still waiting must not start. */
  disconnecting: boolean;
  /** Runs waiting or working. Each one reads the credits itself. */
  runs: number;
  /** Closes the browser of a credit refresh, so a run never waits for it. */
  stopRefresh: (() => void) | null;
  /** After a failed refresh, the time from which another may start. */
  refreshAfter: number;
  /** One browser per profile, so everything that opens or closes one waits here. */
  chain: Promise<unknown>;
};

/* Kept on globalThis so a dev reload does not forget an open login window. */
const store = globalThis as typeof globalThis & { flowEntries?: Map<number, Promise<Entry>> };
const entries = (store.flowEntries ??= new Map());

function userDir(userId: number): string {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user id");
  return path.join(PROFILE_ROOT, String(userId));
}

const profileDir = (userId: number) => path.join(userDir(userId), "profile");
const pidFile = (userId: number) => path.join(userDir(userId), "login.pid");
/** Written only after Flow was read signed in, so a restart can tell. */
const accountFile = (userId: number) => path.join(userDir(userId), "account.json");

/** The person's answer to Google's question about rights to uploaded images, for this account only. */
const imageRightsFile = (userId: number) => path.join(userDir(userId), "image-rights");

export async function hasImageRights(userId: number): Promise<boolean> {
  return exists(imageRightsFile(userId));
}

/** False when no account is connected, or it is being disconnected. */
export async function agreeToImageRights(userId: number): Promise<boolean> {
  const { connection: now, disconnecting } = await entryFor(userId);
  if (disconnecting || (now.phase !== "connected" && now.phase !== "checking")) return false;
  await writeFile(imageRightsFile(userId), new Date().toISOString(), "utf8");
  return true;
}

function connection(
  phase: FlowConnection["phase"],
  error: string | null = null,
  account: FlowAccount | null = null,
): FlowConnection {
  return { phase, error, account };
}

async function exists(file: string): Promise<boolean> {
  return access(file).then(
    () => true,
    () => false,
  );
}

function entryFor(userId: number): Promise<Entry> {
  let entry = entries.get(userId);
  if (!entry) {
    entry = recover(userId);
    entries.set(userId, entry);
    entry.catch(() => entries.delete(userId));
  }
  return entry;
}

/** The login window outlives the server, so a restart picks it up again. */
async function recover(userId: number): Promise<Entry> {
  const saved = await readFile(accountFile(userId), "utf8").catch(() => null);
  const account = saved ? savedAccount(saved) : null;
  if (account) installFlowModels(account.models);
  const entry: Entry = {
    connection: account ? connection("connected", null, account) : connection("not_connected"),
    loginPid: null,
    disconnecting: false,
    runs: 0,
    stopRefresh: null,
    refreshAfter: 0,
    chain: Promise.resolve(),
  };
  const pid = Number(await readFile(pidFile(userId), "utf8").catch(() => ""));
  if (pid > 0 && (await ownsProfile(pid, userId))) watchLogin(userId, entry, pid);
  return entry;
}

/** Accounts saved by older versions miss some fields. Without models they need Check again. */
function savedAccount(saved: string): FlowAccount | null {
  let account: FlowAccount;
  try {
    account = JSON.parse(saved) as FlowAccount;
  } catch {
    /* The server stopped while writing it. */
    return null;
  }
  const models = (account.models ?? []).map((model) => ({ ...model, roles: flowRoles(model.id, model.surface) }));
  return { ...account, models, creditsAt: account.creditsAt ?? account.checkedAt };
}

function serial<T>(entry: Entry, work: () => Promise<T>): Promise<T> {
  const next = entry.chain.then(work, work);
  entry.chain = next.catch(() => undefined);
  return next;
}

/** Windows reuses process ids, so the command line must name this profile. */
async function ownsProfile(pid: number, userId: number): Promise<boolean> {
  const commandLine = await new Promise<string>((resolve) => {
    execFile(
      "powershell",
      ["-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`],
      { windowsHide: true },
      (error, stdout) => resolve(error ? "" : stdout),
    );
  });
  return commandLine.includes(`--user-data-dir=${profileDir(userId)}`);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function watchLogin(userId: number, entry: Entry, pid: number): void {
  entry.loginPid = pid;
  entry.connection = connection("login_window");
  const timer = setInterval(() => {
    if (entry.loginPid !== pid) {
      clearInterval(timer);
      return;
    }
    if (isAlive(pid)) return;
    clearInterval(timer);
    void serial(entry, async () => {
      if (entry.loginPid !== pid) return;
      entry.loginPid = null;
      await rm(pidFile(userId), { force: true });
      await checkUnlocked(userId, entry);
    });
  }, 500);
  timer.unref();
}

async function checkUnlocked(userId: number, entry: Entry): Promise<void> {
  const known = entry.connection.account;
  entry.connection = connection("checking", null, known);
  try {
    const account = await openSignedIn(userId, readFlowAccount);
    if (account) {
      await writeFile(accountFile(userId), JSON.stringify(account), "utf8");
      installFlowModels(account.models);
      entry.connection = connection("connected", null, account);
    } else {
      await signedOut(userId, entry);
    }
  } catch (caught) {
    console.error("[flow] account read failed", caught instanceof Error ? caught.message : caught);
    entry.connection = connection("failed", "Vicend could not read Google Flow. Try Check again.", known);
  }
}

async function signedOut(userId: number, entry: Entry): Promise<void> {
  await rm(accountFile(userId), { force: true });
  /* The next sign-in may be another account. */
  await rm(imageRightsFile(userId), { force: true });
  entry.connection = connection("not_connected", "Google is not signed in. Open the Edge window to sign in.");
}

async function saveBalance(userId: number, entry: Entry, balance: FlowBalance): Promise<void> {
  const known = entry.connection.account;
  if (!known) return;
  const account = { ...known, ...balance };
  entry.connection = { ...entry.connection, account };
  await writeFile(accountFile(userId), JSON.stringify(account), "utf8");
}

/** Null when the profile holds no Google session. Call it only inside `serial`. */
async function openSignedIn<T>(
  userId: number,
  work: (page: Page) => Promise<T>,
  /** Gets a way to close the browser early, as soon as it is open. */
  onOpen?: (stop: () => void) => void,
): Promise<T | null> {
  const executablePath = await findFlowBrowser();
  if (!executablePath) throw new Error("Microsoft Edge or Google Chrome was not found on this PC");
  const { chromium } = await import("playwright-core");
  const context = await chromium.launchPersistentContext(profileDir(userId), {
    executablePath,
    headless: true,
    chromiumSandbox: true,
  });
  const stop = () => void context.close().catch(() => undefined);
  const limit = setTimeout(stop, BROWSER_LIMIT_MS);
  onOpen?.(stop);
  try {
    const cookies = await context.cookies("https://accounts.google.com/");
    if (!cookies.some((cookie) => cookie.name === "SID")) return null;
    const page = context.pages()[0] ?? (await context.newPage());
    await openFlowHome(page);
    return await work(page);
  } finally {
    clearTimeout(limit);
    await context.close();
  }
}

export async function readFlowConnection(userId: number): Promise<FlowConnection> {
  return (await entryFor(userId)).connection;
}

/**
 * Google refuses sign-in in a browser that software controls, so this window is
 * plain Edge with no debugger. Playwright opens the profile only after it closes.
 */
export async function openFlowLogin(userId: number): Promise<FlowConnection> {
  const entry = await entryFor(userId);
  return serial(entry, async () => {
    if (entry.loginPid) return entry.connection;
    if (!flowBrowserOnServer()) {
      return (entry.connection = connection(
        "failed",
        "Connect Google Flow from a Windows PC with the Flow helper running.",
      ));
    }
    const browser = await findFlowBrowser();
    if (!browser) {
      return (entry.connection = connection("failed", "Microsoft Edge or Google Chrome was not found on this PC"));
    }
    await mkdir(profileDir(userId), { recursive: true });
    const child = spawn(
      browser,
      [
        `--user-data-dir=${profileDir(userId)}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-sync",
        "--disable-extensions",
        "--new-window",
        FLOW_URL,
      ],
      { stdio: "ignore", detached: true },
    );
    const started = await new Promise<boolean>((resolve) => {
      child.once("spawn", () => resolve(true));
      child.once("error", () => resolve(false));
    });
    if (!started || !child.pid) return (entry.connection = connection("failed", "The browser could not start"));
    child.unref();
    await writeFile(pidFile(userId), String(child.pid), "utf8");
    watchLogin(userId, entry, child.pid);
    return entry.connection;
  });
}

export async function checkFlowSession(userId: number): Promise<FlowConnection> {
  const entry = await entryFor(userId);
  if (!flowBrowserOnServer()) return entry.connection;
  return serial(entry, async () => {
    if (!entry.loginPid && (await exists(profileDir(userId)))) await checkUnlocked(userId, entry);
    return entry.connection;
  });
}

/** Helper mode: the Windows PC already read Flow. The server only stores that result. */
export async function saveHelperConnection(userId: number, next: FlowConnection): Promise<FlowConnection> {
  const entry = await entryFor(userId);
  return serial(entry, async () => {
    if (next.account) {
      await mkdir(userDir(userId), { recursive: true });
      await writeFile(accountFile(userId), JSON.stringify(next.account), "utf8");
      installFlowModels(next.account.models);
    } else if (next.phase === "not_connected") {
      await rm(accountFile(userId), { force: true });
    }
    entry.connection = next;
    return entry.connection;
  });
}

/**
 * Runs `work` on the signed-in Flow home page, after anything else using this profile.
 * Null when not connected. `leaving` turns true once the person asks to disconnect.
 */
export async function withFlowPage<T>(
  userId: number,
  work: (page: Page, leaving: () => boolean) => Promise<T>,
): Promise<T | null> {
  const entry = await entryFor(userId);
  entry.runs += 1;
  entry.stopRefresh?.();
  return serial(entry, async () => {
    if (entry.disconnecting || entry.connection.phase !== "connected") return null;
    return openSignedIn(userId, (page) => work(page, () => entry.disconnecting));
  }).finally(() => {
    entry.runs -= 1;
  });
}

/** Reads the credits in a second tab of a run's browser. The run goes on whatever happens here. */
export async function keepFlowBalance(userId: number, run: Page): Promise<void> {
  try {
    const page = await run.context().newPage();
    await openFlowHome(page);
    await saveBalance(userId, await entryFor(userId), await readFlowBalance(page));
    await page.close();
  } catch (caught) {
    console.error("[flow] credits not read", caught instanceof Error ? caught.message : caught);
  }
}

/** The known number may be wrong from here on: a run was sent, or failed and may be refunded. */
export async function doubtFlowBalance(userId: number): Promise<void> {
  const { account } = (await entryFor(userId)).connection;
  if (account) account.creditsAt = new Date(0).toISOString();
}

/** Credits left, read again when the known number is old. Null when not connected. */
export async function flowCredits(userId: number): Promise<number | null> {
  const entry = await entryFor(userId);
  const old = () => {
    const { phase, account } = entry.connection;
    if (!account || phase !== "connected" || entry.disconnecting) return false;
    if (entry.runs > 0 || Date.now() < entry.refreshAfter) return false;
    return !(Date.now() - Date.parse(account.creditsAt) < CREDITS_FRESH_MS);
  };
  if (old() && flowBrowserOnServer()) {
    await serial(entry, async () => {
      /* Another tab or a run may have read them while this waited. */
      if (!old()) return;
      let limit: ReturnType<typeof setTimeout> | undefined;
      try {
        const balance = await openSignedIn(userId, readFlowBalance, (stop) => {
          entry.stopRefresh = stop;
          limit = setTimeout(stop, REFRESH_LIMIT_MS);
          /* A run may have arrived while the browser started. */
          if (entry.runs > 0) stop();
        });
        if (balance) await saveBalance(userId, entry, balance);
        else await signedOut(userId, entry);
      } catch (caught) {
        if (entry.runs > 0) return;
        entry.refreshAfter = Date.now() + REFRESH_PAUSE_MS;
        console.error("[flow] credits not read", caught instanceof Error ? caught.message : caught);
      } finally {
        clearTimeout(limit);
        entry.stopRefresh = null;
      }
    });
  }
  const { phase, account } = entry.connection;
  return account && (phase === "connected" || phase === "checking") ? account.credits : null;
}

/** A file kept beside the profile. Disconnect deletes it, except the `sent-` notes and the cooldown. */
export function flowUserFile(userId: number, name: string): string {
  return path.join(userDir(userId), name);
}

/** Deletes the stored Google session from this PC. A run already sent finishes first; waiting runs do not start. */
export async function disconnectFlow(userId: number, forget = false): Promise<FlowConnection> {
  const entry = await entryFor(userId);
  entry.disconnecting = true;
  return serial(entry, async () => {
    const pid = entry.loginPid;
    entry.loginPid = null;
    if (pid && flowBrowserOnServer()) {
      await new Promise<void>((resolve) => {
        execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => resolve());
      });
    }
    /* Notes of paid results stay, so signing in again can still fetch them. The cooldown stays, because Google does not forget it. */
    const names = forget ? ["."] : await readdir(userDir(userId)).catch(() => [] as string[]);
    for (const name of names) {
      if (name.startsWith("sent-") || name === "cooling-until") continue;
      await rm(path.join(userDir(userId), name), { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    }
    return (entry.connection = connection("not_connected"));
  }).finally(() => {
    entry.disconnecting = false;
  });
}
