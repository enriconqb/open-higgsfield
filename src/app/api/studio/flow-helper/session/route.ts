import { requireActiveUser } from "@/auth/guard";
import { mintHelperToken } from "@/flow/helper-auth";
import { flowBrowserOnServer } from "@/flow/host";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return Response.json({ helper: !flowBrowserOnServer() });
}

export async function POST(): Promise<Response> {
  let userId: number;
  try {
    userId = (await requireActiveUser()).id;
  } catch {
    return new Response(null, { status: 401 });
  }
  if (flowBrowserOnServer()) return Response.json({ helper: false });
  return Response.json({ helper: true, token: await mintHelperToken(userId), userId });
}
