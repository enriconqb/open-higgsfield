/* Model-checks the Connect and studio run design.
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

const ALL = ["OneBrowserPerProfile", "AtMostOneClick", "NoClickAfterDisconnect", "NoClickWhileCooling", "NoClickAbovePrice", "OwnFilesOnly", "OwnImagesOnly", "NoUploadWithoutRights", "CompletedIsInGallery", "DeliveredIsNotFailed"];
function check(name, broken, checked, { jobs = "j1, j2, j3", spec = "Spec", kind = "INVARIANTS" } = {}) {
  writeFileSync(path.join(work, `${name}.cfg`), `CONSTANTS\n  Jobs = {${jobs}}\n  Break = "${broken}"\nSPECIFICATION ${spec}\n${kind} ${checked.join(" ")}\n`);
  const run = spawnSync(process.env.JAVA_BIN ?? "java", ["-cp", jar, "tlc2.TLC", "-deadlock", "-workers", "auto", "-metadir", `states-${name}`, "-config", `${name}.cfg`, "FlowSession.tla"], { cwd: work, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (run.error) throw run.error;
  return { code: run.status, out: run.stdout + run.stderr };
}

let failed = 0;
const report = (ok, text) => { if (!ok) failed += 1; console.log(`${ok ? "PASS" : "FAIL"}  ${text}`); };
const states = ({ out }) => out.match(/^\d+ states generated.*$/m)?.[0] ?? out.slice(-1500);
const good = check("design", "none", ALL);
report(good.code === 0, `design, 3 runs, ${ALL.length} invariants: ${states(good)}`);
const live = { jobs: "j1, j2", spec: "FairSpec", kind: "PROPERTIES" };
const ends = check("liveness", "none", ["EveryRunEnds"], live);
report(ends.code === 0, `every run ends, 2 runs: ${states(ends)}`);
const stuck = check("liveness-broken", "no-recovery", ["EveryRunEnds"], live);
report(/Temporal properties were violated/.test(stuck.out), "without guard no-recovery: EveryRunEnds is violated, as expected");
const fetch = { jobs: "j1, j2", spec: "FetchSpec", kind: "PROPERTIES" };
const paid = check("paid", "none", ["PaidReachesGallery"], fetch);
report(paid.code === 0, `every result Flow named reaches the gallery, 2 runs: ${states(paid)}`);
const unnoted = check("paid-broken", "no-note", ["PaidReachesGallery"], fetch);
report(/Temporal properties were violated/.test(unnoted.out), "without guard no-note: PaidReachesGallery is violated, as expected");
const cases = [
  ["none", "NeverDelivers"],
  ["no-queue", "OneBrowserPerProfile"],
  ["no-lock", "OneBrowserPerProfile"],
  ["refresh-skips-queue", "OneBrowserPerProfile"],
  ["resend-after-crash", "AtMostOneClick"],
  ["ignore-disconnect", "NoClickAfterDisconnect"],
  ["no-cooldown", "NoClickWhileCooling"],
  ["cooldown-in-memory", "NoClickWhileCooling"],
  ["no-price-check", "NoClickAbovePrice"],
  ["any-new-file", "OwnFilesOnly"],
  ["no-attachment-check", "OwnImagesOnly"],
  ["no-rights-check", "NoUploadWithoutRights"],
  ["expiry-keeps-rights", "NoUploadWithoutRights"],
  ["disconnect-forgets-cooldown", "NoClickWhileCooling"],
  ["trust-gallery", "CompletedIsInGallery"],
  ["forget-saved", "DeliveredIsNotFailed"],
  ["check-again-stays-failed", "DeliveredIsNotFailed"],
];
for (const [broken, invariant] of cases) {
  const { out } = check(`${broken}-${invariant}`, broken, [invariant]);
  const caught = out.includes(`Invariant ${invariant} is violated`);
  report(caught, broken === "none" ? "a run can reach the gallery in the model" : `without guard ${broken}: ${invariant} is violated, as expected`);
}
process.exit(failed ? 1 : 0);
