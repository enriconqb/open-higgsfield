import { bearerToken, helperUserId, touchHelper } from "@/flow/helper-auth";
import { claimHelperJob } from "@/flow/helper-jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const userId = await helperUserId(bearerToken(request));
  if (!userId) return new Response(null, { status: 401 });
  await touchHelper(userId);
  return Response.json(await claimHelperJob(userId));
}
