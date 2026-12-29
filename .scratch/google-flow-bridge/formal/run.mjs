/* Model-checks the proposed Connect/worker design.
   node .scratch/google-flow-bridge/formal/run.mjs
   Needs Java on PATH or JAVA_BIN, and tla2tools.jar, which
   .cursor/skills/verify-team-credits/run.mjs downloads. */
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const jar = path.join(tmpdir(), "tla-tools", "tla2tools.jar");
const work = path.join(tmpdir(), "flow-session-tlc");
if (!existsSync(jar)) throw new Error(`Missing ${jar}. Run verify-team-credits once.`);
mkdirSync(work, { recursive: true });
copyFileSync(path.join(here, "FlowSession.tla"), path.join(work, "FlowSession.tla"));

const ALL = ["OneBrowserPerProfile", "AtMostOneClick", "NoClickAfterDisconnect", "NoClickWhileCooling", "NoStuckSubmit"];
function check(name, broken, invariants) {
  writeFileSync(path.join(work, `${name}.cfg`), `CONSTANTS\n  Jobs = {j1, j2, j3}\n  Break = "${broken}"\nSPECIFICATION Spec\nINVARIANTS ${invariants.join(" ")}\n`);
  const run = spawnSync(process.env.JAVA_BIN ?? "java", ["-cp", jar, "tlc2.TLC", "-deadlock", "-workers", "auto", "-metadir", `states-${name}`, "-config", `${name}.cfg`, "FlowSession.tla"], { cwd: work, encoding: "utf8" });
  if (run.error) throw run.error;
  return { code: run.status, out: run.stdout + run.stderr };
}

let failed = 0;
const report = (ok, text) => { if (!ok) failed += 1; console.log(`${ok ? "PASS" : "FAIL"}  ${text}`); };
const good = check("design", "none", ALL);
report(good.code === 0, `design: ${good.out.match(/^\d+ states generated.*$/m)?.[0] ?? good.out}`);
const cases = [
  ["none", "NeverCompletes"],
  ["no-pid-file", "OneBrowserPerProfile"],
  ["resend-after-crash", "AtMostOneClick"],
  ["no-lock", "NoClickAfterDisconnect"],
  ["no-cooldown", "NoClickWhileCooling"],
  ["no-recovery", "NoStuckSubmit"],
];
for (const [broken, invariant] of cases) {
  const { out } = check(`${broken}-${invariant}`, broken, [invariant]);
  const caught = out.includes(`Invariant ${invariant} is violated`);
  report(caught, broken === "none" ? "a job can complete in the model" : `without guard ${broken}: ${invariant} is violated, as expected`);
}
process.exit(failed ? 1 : 0);
