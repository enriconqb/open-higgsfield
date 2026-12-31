import { requireActiveUser } from "@/auth/guard";
import { helperStarterCmd, publicOrigin } from "@/flow/helper-starter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  try {
    await requireActiveUser();
  } catch {
    return new Response(null, { status: 401 });
  }
  return new Response(helperStarterCmd(publicOrigin(request)), {
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": 'attachment; filename="vicend-flow-helper.cmd"',
    },
  });
}
