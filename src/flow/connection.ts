import { execFile, spawn } from "node:child_process";
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import type { Page } from "playwright-core";

import { installFlowModels } from "@/generation/catalog/flow";

import type { FlowAccount, FlowConnection } from "./connect-types";
import { openFlowHome, readFlowAccount } from "./flow-page";

const EDGE_BINARY = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const FLOW_URL = "https://flow.google.com/";
/** Longer than any run. A stuck page must not hold the profile for good. */
const BROWSER_LIMIT_MS = 20 * 60_000;
const PROFILE_ROOT = path.join(process.cwd(), ".flow-profiles");

type Entry = {
  connection: FlowConnection;
  /** Login window being watched. Cleared when Disconnect takes over. */
  loginPid: number | null;
  /** The person asked to disconnect. Runs still waiting must not start. */
  disconnecting: boolean;
  /** One browser per profile, so everything that opens or closes one waits here. */
  chain: Promise<unknown>;
};

/* Kept on globalThis so a dev reload does not forget an open login window. */
const store = globalThis as typeof globalThis & { flowProfiles?: Map<number, Promise<Entry>> };
const entries = (store.flowProfiles ??= new Map());

function userDir(userId: number): string {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user id");
  return path.join(PROFILE_ROOT, String(userId));
}

const profileDir = (userId: number) => path.join(userDir(userId), "profile");
const pidFile = (userId: number) => path.join(userDir(userId), "login.pid");
/** Written only after Flow was read signed in, so a restart can tell. */
const accountFile = (userId: number) => path.join(userDir(userId), "account.json");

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
    chain: Promise.resolve(),
  };
  const pid = Number(await readFile(pidFile(userId), "utf8").catch(() => ""));
  if (pid > 0 && (await ownsProfile(pid, userId))) watchLogin(userId, entry, pid);
  return entry;
}

/** Accounts saved before models were read have none, and need Check again. */
function savedAccount(saved: string): FlowAccount {
  const account = JSON.parse(saved) as FlowAccount;
  return { ...account, models: account.models ?? [] };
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
      await rm(accountFile(userId), { force: true });
      entry.connection = connection("not_connected", "Google is not signed in. Open the Edge window to sign in.");
    }
  } catch (caught) {
    console.error("[flow] account read failed", caught instanceof Error ? caught.message : caught);
    entry.connection = connection("failed", "Vicend could not read Google Flow. Try Check again.", known);
  }
}

/** Null when the profile holds no Google session. Call it only inside `serial`. */
async function openSignedIn<T>(userId: number, work: (page: Page) => Promise<T>): Promise<T | null> {
  const { chromium } = await import("playwright-core");
  const context = await chromium.launchPersistentContext(profileDir(userId), {
    channel: "msedge",
    headless: true,
    chromiumSandbox: true,
  });
  const limit = setTimeout(() => void context.close().catch(() => undefined), BROWSER_LIMIT_MS);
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
    if (!(await exists(EDGE_BINARY))) {
      return (entry.connection = connection("failed", `Microsoft Edge was not found at ${EDGE_BINARY}`));
    }
    await mkdir(profileDir(userId), { recursive: true });
    const child = spawn(
      EDGE_BINARY,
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
    if (!started || !child.pid) return (entry.connection = connection("failed", "Edge could not start"));
    child.unref();
    await writeFile(pidFile(userId), String(child.pid), "utf8");
    watchLogin(userId, entry, child.pid);
    return entry.connection;
  });
}

export async function checkFlowSession(userId: number): Promise<FlowConnection> {
  const entry = await entryFor(userId);
  return serial(entry, async () => {
    if (!entry.loginPid && (await exists(profileDir(userId)))) await checkUnlocked(userId, entry);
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
  return serial(entry, async () => {
    if (entry.disconnecting || entry.connection.phase !== "connected") return null;
    return openSignedIn(userId, (page) => work(page, () => entry.disconnecting));
  });
}

/** A file kept beside the profile. Disconnect deletes it. */
export function flowUserFile(userId: number, name: string): string {
  return path.join(userDir(userId), name);
}

/** Deletes the stored Google session from this PC. A run already sent finishes first; waiting runs do not start. */
export async function disconnectFlow(userId: number): Promise<FlowConnection> {
  const entry = await entryFor(userId);
  entry.disconnecting = true;
  return serial(entry, async () => {
    const pid = entry.loginPid;
    entry.loginPid = null;
    if (pid) {
      await new Promise<void>((resolve) => {
        execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => resolve());
      });
    }
    await rm(userDir(userId), { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    return (entry.connection = connection("not_connected"));
  }).finally(() => {
    entry.disconnecting = false;
  });
}
