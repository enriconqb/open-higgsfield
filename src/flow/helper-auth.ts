import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const ROOT = path.join(process.cwd(), ".flow-profiles");
const LIVE_MS = 20_000;

type HelperRecord = {
  tokenHash: string;
  lastSeen: number;
};

function recordFile(userId: number): string {
  return path.join(ROOT, String(userId), "helper.json");
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

async function readRecord(userId: number): Promise<HelperRecord | null> {
  try {
    return JSON.parse(await readFile(recordFile(userId), "utf8")) as HelperRecord;
  } catch {
    return null;
  }
}

export async function mintHelperToken(userId: number): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await mkdir(path.join(ROOT, String(userId)), { recursive: true });
  const record: HelperRecord = { tokenHash: hashToken(token), lastSeen: 0 };
  await writeFile(recordFile(userId), JSON.stringify(record), "utf8");
  return token;
}

export async function helperUserId(token: string | null): Promise<number | null> {
  if (!token) return null;
  const { readdir } = await import("node:fs/promises");
  const ids = await readdir(ROOT).catch(() => [] as string[]);
  const want = hashToken(token);
  for (const id of ids) {
    const userId = Number(id);
    if (!Number.isInteger(userId) || userId <= 0) continue;
    const record = await readRecord(userId);
    if (record?.tokenHash === want) return userId;
  }
  return null;
}

export async function touchHelper(userId: number): Promise<void> {
  const record = await readRecord(userId);
  if (!record) return;
  record.lastSeen = Date.now();
  await writeFile(recordFile(userId), JSON.stringify(record), "utf8");
}

export async function helperIsLive(userId: number): Promise<boolean> {
  const record = await readRecord(userId);
  return Boolean(record && Date.now() - record.lastSeen < LIVE_MS);
}

export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match?.[1] ?? null;
}
