import { cp, mkdir, realpath, rm } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import * as esbuild from "esbuild";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const pack = path.join(root, "dist", "flow-helper", "pack");
const archive = path.join(root, "dist", "flow-helper", "vicend-flow-helper.tgz");

await rm(path.join(root, "dist", "flow-helper"), { recursive: true, force: true });
await mkdir(path.join(pack, "node_modules"), { recursive: true });

await esbuild.build({
  absWorkingDir: root,
  entryPoints: ["src/flow/helper-main.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: path.join(pack, "helper.mjs"),
  external: ["playwright-core"],
  alias: { "@": path.join(root, "src") },
  banner: {
    js: "import { createRequire as __vicendCreateRequire } from 'node:module'; const require = __vicendCreateRequire(import.meta.url);",
  },
});

const playwright = await realpath(path.join(root, "node_modules", "playwright-core"));
await cp(playwright, path.join(pack, "node_modules", "playwright-core"), {
  recursive: true,
  dereference: true,
});

const packed = spawnSync("tar", ["-czf", archive, "-C", pack, "."], { stdio: "inherit" });
if (packed.status !== 0) {
  throw new Error("Could not pack the Flow helper.");
}
