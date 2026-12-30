import { requireActiveUser } from "@/auth/guard";
import { flowCredits } from "@/flow/connection";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The person's Google Flow credits. A route, not an action: a slow read must not hold up Generate. */
export async function GET(): Promise<Response> {
  let userId: number;
  try {
    userId = (await requireActiveUser()).id;
  } catch {
    return new Response(null, { status: 401 });
  }
  return Response.json({ credits: await flowCredits(userId) });
}
