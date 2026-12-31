import { readFile } from "node:fs/promises";
import path from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const file = path.join(process.cwd(), "dist", "flow-helper", "vicend-flow-helper.tgz");
  try {
    const body = await readFile(file);
    return new Response(body, {
      headers: {
        "content-type": "application/gzip",
        "content-disposition": 'attachment; filename="vicend-flow-helper.tgz"',
      },
    });
  } catch {
    return new Response("The Flow helper pack is not built.", { status: 503 });
  }
}
