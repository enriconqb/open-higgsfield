import { bearerToken, helperUserId, touchHelper } from "@/flow/helper-auth";
import { saveHelperConnection } from "@/flow/connection";
import type { FlowConnection } from "@/flow/connect-types";
import { installFlowModels } from "@/generation/catalog/flow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const userId = await helperUserId(bearerToken(request));
  if (!userId) return new Response(null, { status: 401 });
  await touchHelper(userId);
  const body = (await request.json()) as FlowConnection;
  if (body.account) installFlowModels(body.account.models);
  return Response.json(await saveHelperConnection(userId, body));
}
