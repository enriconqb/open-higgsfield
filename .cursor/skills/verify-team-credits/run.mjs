/**
 * Model-check studio team-key hold/settle with TLC.
 *
 *   node .cursor/skills/verify-team-credits/run.mjs
 *
 * Needs Java on PATH. Downloads tla2tools.jar 1.7.4 into the OS temp folder
 * on first run. Exit 0 only when every invariant in TeamCredits.cfg holds.
 */
import { createWriteStream } from "node:fs";
import { copyFile, mkdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const SKILL_DIR = dirname(fileURLToPath(import.meta.url));
const JAR_URL = "https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar";
const JAR_PATH = join(tmpdir(), "tla-tools", "tla2tools.jar");
const WORK = join(tmpdir(), "team-credits-tlc");

async function ensureJar() {
  try {
    const info = await stat(JAR_PATH);
    if (info.size > 1_000_000) return;
  } catch {
    /* first run */
  }
  await mkdir(dirname(JAR_PATH), { recursive: true });
  const response = await fetch(JAR_URL);
  if (!response.ok || !response.body) {
    throw new Error(`Could not download tla2tools.jar (${response.status})`);
  }
  await pipeline(response.body, createWriteStream(JAR_PATH));
}

function run(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: "inherit", shell: false });
    child.on("error", reject);
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

await ensureJar();
await mkdir(WORK, { recursive: true });
await copyFile(join(SKILL_DIR, "TeamCredits.tla"), join(WORK, "TeamCredits.tla"));
await copyFile(join(SKILL_DIR, "TeamCredits.cfg"), join(WORK, "TeamCredits.cfg"));
await copyFile(JAR_PATH, join(WORK, "tla2tools.jar"));

const code = await run(
  "java",
  ["-XX:+UseParallelGC", "-cp", "tla2tools.jar", "tlc2.TLC", "-deadlock", "-workers", "1", "TeamCredits.tla", "-config", "TeamCredits.cfg"],
  WORK,
);
process.exit(code);
