import { execFile, spawn, type ChildProcess } from "node:child_process";
import { access, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import type { FlowConnectInput, FlowConnectSnapshot } from "./connect-types";

const EDGE_BINARY = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const START_URL = "https://flow.google.com/";
const VIEWPORT = { width: 1280, height: 800 };
const PROFILE_DIR = path.join(process.cwd(), "uploads", "flow-connect-profile");
const PID_FILE = path.join(process.cwd(), "uploads", "flow-connect.pid");
const START_TIMEOUT_MS = 25_000;
const CDP_TIMEOUT_MS = 15_000;

type CdpMessage = {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { message?: string };
  sessionId?: string;
};

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

class CdpConnection {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Map<string, Array<(params: Record<string, unknown>, sessionId?: string) => void>>();

  constructor(private readonly socket: WebSocket) {
    socket.addEventListener("message", (event) => {
      void this.onMessage(event.data);
    });
    socket.addEventListener("close", () => {
      this.rejectAll(new Error("CDP connection closed"));
    });
    socket.addEventListener("error", () => {
      this.rejectAll(new Error("CDP connection failed"));
    });
  }

  on(method: string, listener: (params: Record<string, unknown>, sessionId?: string) => void): void {
    const list = this.listeners.get(method) ?? [];
    list.push(listener);
    this.listeners.set(method, list);
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<unknown> {
    if (this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("CDP is not connected"));
    }
    const id = this.nextId++;
    const payload: Record<string, unknown> = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timed out`));
      }, CDP_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      this.socket.send(JSON.stringify(payload));
    });
  }

  close(): void {
    this.rejectAll(new Error("CDP connection closed"));
    if (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING) {
      this.socket.close();
    }
  }

  private async onMessage(data: unknown): Promise<void> {
    const raw = await decodeSocketData(data);
    let message: CdpMessage;
    try {
      message = JSON.parse(raw) as CdpMessage;
    } catch {
      return;
    }
    if (typeof message.id === "number") {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) {
        pending.reject(new Error(message.error.message || "CDP command failed"));
        return;
      }
      pending.resolve(message.result);
      return;
    }
    if (!message.method) return;
    const listeners = this.listeners.get(message.method);
    if (!listeners) return;
    const params = message.params ?? {};
    for (const listener of listeners) listener(params, message.sessionId);
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
}

type Session = {
  child: ChildProcess | null;
  pid: number;
  cdp: CdpConnection;
};

let snapshot: FlowConnectSnapshot = idleSnapshot();
let session: Session | null = null;
let stopping = false;
let chain: Promise<void> = Promise.resolve();

function idleSnapshot(): FlowConnectSnapshot {
  return { phase: "idle", error: null, frameJpegBase64: null, viewport: null };
}

function serial<T>(work: () => Promise<T>): Promise<T> {
  const run = chain.then(work, work);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function setFailed(error: string): FlowConnectSnapshot {
  snapshot = { phase: "failed", error, frameJpegBase64: null, viewport: null };
  return snapshot;
}

function readableError(caught: unknown, fallback: string): string {
  if (caught instanceof Error && caught.message.trim()) return caught.message.trim();
  return fallback;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForDebugPort(timeoutMs: number): Promise<number> {
  const portFile = path.join(PROFILE_DIR, "DevToolsActivePort");
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const text = await readFile(portFile, "utf8");
      const port = Number(text.split(/\r?\n/)[0]);
      if (Number.isInteger(port) && port > 0) return port;
    } catch {
      /* Edge writes this file after the debugger is listening. */
    }
    await sleep(100);
  }
  throw new Error("Edge started but CDP did not open");
}

async function readJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`CDP HTTP ${response.status} from ${url}`);
  return response.json();
}

function openSocket(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error("CDP attach timed out"));
    }, CDP_TIMEOUT_MS);
    socket.addEventListener("open", () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error("CDP attach failed"));
    });
  });
}

async function decodeSocketData(data: unknown): Promise<string> {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString("utf8");
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("utf8");
  }
  if (typeof Blob !== "undefined" && data instanceof Blob) return data.text();
  return String(data);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function isAppPageUrl(url: string): boolean {
  return url.startsWith("https://") || url.startsWith("http://");
}

async function waitForAppPage(port: number, timeoutMs: number): Promise<string> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const listed = await readJson(`http://127.0.0.1:${port}/json/list`);
    if (Array.isArray(listed)) {
      for (const entry of listed) {
        const row = asRecord(entry);
        const url = typeof row?.url === "string" ? row.url : "";
        const wsUrl = typeof row?.webSocketDebuggerUrl === "string" ? row.webSocketDebuggerUrl : "";
        if (row?.type === "page" && isAppPageUrl(url) && wsUrl) return wsUrl;
      }
    }
    await sleep(100);
  }
  throw new Error("CDP found no Google Flow page");
}

function bindScreencast(cdp: CdpConnection): void {
  cdp.on("Page.screencastFrame", (params) => {
    const data = typeof params.data === "string" ? params.data : null;
    const metadata = asRecord(params.metadata);
    const width = typeof metadata?.deviceWidth === "number" ? metadata.deviceWidth : VIEWPORT.width;
    const height = typeof metadata?.deviceHeight === "number" ? metadata.deviceHeight : VIEWPORT.height;
    const frameSession = typeof params.sessionId === "number" ? params.sessionId : null;
    if (data && (snapshot.phase === "starting" || snapshot.phase === "awaiting_login")) {
      snapshot = {
        phase: snapshot.phase,
        error: null,
        frameJpegBase64: data,
        viewport: { width, height },
      };
    }
    if (frameSession !== null) {
      void cdp.send("Page.screencastFrameAck", { sessionId: frameSession }).catch(() => undefined);
    }
  });
  cdp.on("Inspector.targetCrashed", () => {
    if (!stopping) void failAndRelease("The Edge page crashed");
  });
}

async function killPid(pid: number): Promise<void> {
  await new Promise<void>((resolve) => {
    execFile("taskkill", ["/PID", String(pid), "/T", "/F"], () => resolve());
  });
}

async function releaseSession(): Promise<void> {
  const current = session;
  session = null;
  if (!current) {
    try {
      const text = await readFile(PID_FILE, "utf8");
      const pid = Number(text.trim());
      if (Number.isInteger(pid) && pid > 0) await killPid(pid);
    } catch {
      /* No leftover pid file. */
    }
    try {
      await unlink(PID_FILE);
    } catch {
      /* Already gone. */
    }
    return;
  }
  current.cdp.close();
  const pid = current.child?.pid ?? current.pid;
  if (pid) await killPid(pid);
  try {
    await unlink(PID_FILE);
  } catch {
    /* Already gone. */
  }
}

async function failAndRelease(error: string): Promise<FlowConnectSnapshot> {
  stopping = true;
  await releaseSession();
  stopping = false;
  return setFailed(error);
}

async function connectDebugger(child: ChildProcess | null, pid: number): Promise<FlowConnectSnapshot> {
  const port = await waitForDebugPort(START_TIMEOUT_MS);
  const pageWsUrl = await waitForAppPage(port, START_TIMEOUT_MS);
  const socket = await openSocket(pageWsUrl);
  const cdp = new CdpConnection(socket);
  bindScreencast(cdp);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Page.bringToFront");
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: VIEWPORT.width,
    height: VIEWPORT.height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: 55,
    maxWidth: VIEWPORT.width,
    maxHeight: VIEWPORT.height,
    everyNthFrame: 1,
  });
  session = { child, pid, cdp };
  snapshot = {
    phase: "awaiting_login",
    error: null,
    frameJpegBase64: snapshot.frameJpegBase64,
    viewport: snapshot.viewport ?? VIEWPORT,
  };
  await waitForFrame(cdp, 8_000);
  return snapshot;
}

async function seedFrameFromScreenshot(cdp: CdpConnection): Promise<boolean> {
  const shot = asRecord(await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 55 }));
  const data = typeof shot?.data === "string" ? shot.data : null;
  if (!data) return false;
  snapshot = {
    phase: "awaiting_login",
    error: null,
    frameJpegBase64: data,
    viewport: snapshot.viewport ?? VIEWPORT,
  };
  return true;
}

async function waitForFrame(cdp: CdpConnection, timeoutMs: number): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (snapshot.frameJpegBase64) return;
    await sleep(50);
  }
  if (await seedFrameFromScreenshot(cdp)) return;
  throw new Error("Edge opened but the live frame did not start");
}

async function readPidFile(): Promise<number | null> {
  try {
    const pid = Number((await readFile(PID_FILE, "utf8")).trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

async function startUnlocked(): Promise<FlowConnectSnapshot> {
  if (snapshot.phase === "awaiting_login" && session) return snapshot;

  snapshot = { phase: "starting", error: null, frameJpegBase64: null, viewport: VIEWPORT };

  if (!(await fileExists(EDGE_BINARY))) {
    return failAndRelease(`Microsoft Edge was not found at ${EDGE_BINARY}`);
  }

  await mkdir(PROFILE_DIR, { recursive: true });

  const leftoverPid = await readPidFile();
  if (leftoverPid && (await fileExists(path.join(PROFILE_DIR, "DevToolsActivePort")))) {
    try {
      return await connectDebugger(null, leftoverPid);
    } catch {
      await killPid(leftoverPid);
    }
  } else if (leftoverPid) {
    await killPid(leftoverPid);
  }

  try {
    await unlink(path.join(PROFILE_DIR, "DevToolsActivePort"));
  } catch {
    /* Fresh profile has no debugger port file. */
  }

  let child: ChildProcess;
  try {
    child = spawn(
      EDGE_BINARY,
      [
        "--headless=new",
        "--remote-debugging-port=0",
        "--remote-debugging-address=127.0.0.1",
        "--remote-allow-origins=*",
        `--user-data-dir=${PROFILE_DIR}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-sync",
        `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
        START_URL,
      ],
      { stdio: "ignore", windowsHide: true },
    );
  } catch (caught) {
    return failAndRelease(readableError(caught, "Edge could not start"));
  }

  const startError = await new Promise<string | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), 250);
    child.once("error", (error) => {
      clearTimeout(timer);
      resolve(error.message || "Edge could not start");
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve(`Edge exited before CDP attached (code ${code ?? "unknown"})`);
    });
  });
  if (startError) return failAndRelease(startError);
  if (!child.pid) return failAndRelease("Edge started without a process id");

  await writeFile(PID_FILE, String(child.pid), "utf8");

  child.once("exit", () => {
    if (stopping) return;
    if (session?.pid === child.pid) {
      session = null;
      setFailed("Edge closed");
    }
  });

  try {
    return await connectDebugger(child, child.pid);
  } catch (caught) {
    return failAndRelease(readableError(caught, "CDP could not attach to Edge"));
  }
}

async function dispatchInput(input: FlowConnectInput): Promise<void> {
  if (!session || snapshot.phase !== "awaiting_login") {
    throw new Error("Start Connect Google Flow before sending input");
  }
  const { cdp } = session;
  if (input.kind === "mouse") {
    await cdp.send("Input.dispatchMouseEvent", {
      type: input.type,
      x: input.x,
      y: input.y,
      button: input.button,
      clickCount: input.clickCount,
    });
    return;
  }
  if (input.kind === "wheel") {
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x: input.x,
      y: input.y,
      deltaX: input.deltaX,
      deltaY: input.deltaY,
    });
    return;
  }
  if (input.kind === "text") {
    await cdp.send("Input.insertText", { text: input.text });
    return;
  }
  await cdp.send("Input.dispatchKeyEvent", {
    type: input.type,
    key: input.key,
    code: input.code,
    text: input.text,
    unmodifiedText: input.text,
    windowsVirtualKeyCode: input.windowsVirtualKeyCode,
    nativeVirtualKeyCode: input.windowsVirtualKeyCode,
  });
}

export function readLocalEdge(): FlowConnectSnapshot {
  return snapshot;
}

export function startLocalEdge(): Promise<FlowConnectSnapshot> {
  return serial(startUnlocked);
}

export function sendLocalEdgeInput(input: FlowConnectInput): Promise<FlowConnectSnapshot> {
  return serial(async () => {
    await dispatchInput(input);
    return snapshot;
  });
}

export function stopLocalEdge(): Promise<FlowConnectSnapshot> {
  return serial(async () => {
    stopping = true;
    if (session) {
      try {
        await session.cdp.send("Page.stopScreencast");
      } catch {
        /* The process may already be gone. */
      }
    }
    await releaseSession();
    stopping = false;
    snapshot = idleSnapshot();
    return snapshot;
  });
}
