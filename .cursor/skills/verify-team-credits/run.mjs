/**
 * Model-check studio team-key hold/settle with TLC.
 *
 *   node .cursor/skills/verify-team-credits/run.mjs
 *
 * Needs Java on PATH. Downloads tla2tools.jar 1.7.4 into the OS temp folder
 * on first run. It checks the model of the current code, then switches on one bug
 * at a time and expects TLC to find a violation. Exit 0 only when the current
 * model passes and every broken variant fails.
 */
import { createWriteStream } from "node:fs";
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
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

/** Each bug the model can switch on, and the invariant that must catch it. */
const BROKEN = {
  "shared-slot": "HeldMatchesOpenHolds",
  "check-before-lock": "AtMostOneSettle",
  "no-floor": "BalanceCoversHolds",
  "no-refund": "NoStrandedHold",
  "charge-without-hold": "OnlyHeldJobsPay",
};

function tlc(config) {
  return new Promise((resolve, reject) => {
    const args = ["-XX:+UseParallelGC", "-cp", "tla2tools.jar", "tlc2.TLC", "-deadlock", "-workers", "auto", "-metadir", `states-${config}`, "-config", config, "TeamCredits.tla"];
    const child = spawn("java", args, { cwd: WORK, shell: false });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", reject);
    child.on("exit", (code) => resolve({ code, output }));
  });
}

await ensureJar();
await mkdir(WORK, { recursive: true });
await copyFile(join(SKILL_DIR, "TeamCredits.tla"), join(WORK, "TeamCredits.tla"));
await copyFile(JAR_PATH, join(WORK, "tla2tools.jar"));
const config = await readFile(join(SKILL_DIR, "TeamCredits.cfg"), "utf8");
await writeFile(join(WORK, "TeamCredits.cfg"), config);

const current = await tlc("TeamCredits.cfg");
if (current.code !== 0) {
  console.log(current.output);
  console.log("FAIL  current code");
  process.exit(1);
}
console.log(`PASS  current code: ${current.output.match(/^\d+ states generated.*$/m)?.[0] ?? "no state count"}`);

let missed = 0;
for (const [bug, invariant] of Object.entries(BROKEN)) {
  /* TLC stops at the first violation, so each variant checks only its own invariant. */
  const only = config.replace('Break = "none"', `Break = "${bug}"`).replace(/INVARIANTS[\s\S]*$/, `INVARIANT ${invariant}\n`);
  await writeFile(join(WORK, `${bug}.cfg`), only);
  const { output } = await tlc(`${bug}.cfg`);
  const caught = output.includes(`Invariant ${invariant} is violated`);
  if (!caught) missed += 1;
  console.log(`${caught ? "PASS" : "FAIL"}  with bug ${bug}: ${caught ? `${invariant} is violated, as expected` : "no violation found"}`);
}
process.exit(missed === 0 ? 0 : 1);
