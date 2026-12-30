import { requireActiveUser } from "@/auth/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A Windows starter. The helper itself is `pnpm flow:helper` from a Vicend install that has Node. */
export async function GET(): Promise<Response> {
  try {
    await requireActiveUser();
  } catch {
    return new Response(null, { status: 401 });
  }
  const body = [
    "@echo off",
    "echo Vicend Flow helper",
    "echo 1. Install Node.js LTS from https://nodejs.org",
    "echo 2. In the Vicend folder on this PC, run: pnpm install",
    "echo 3. Run: pnpm flow:helper",
    "echo 4. Keep that window open, then return to Connect Google Flow.",
    "echo 5. Press Sign in with browser and allow loopback access if Edge asks.",
    "pause",
    "",
  ].join("\r\n");
  return new Response(body, {
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": 'attachment; filename="vicend-flow-helper.cmd"',
    },
  });
}
