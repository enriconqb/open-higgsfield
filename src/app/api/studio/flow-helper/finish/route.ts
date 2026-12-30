import { bearerToken, helperUserId, touchHelper } from "@/flow/helper-auth";
import { finishHelperJob } from "@/flow/generate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const userId = await helperUserId(bearerToken(request));
  if (!userId) return new Response(null, { status: 401 });
  await touchHelper(userId);
  const body = (await request.json()) as {
    requestId: string;
    files?: string[];
    refusal?: string | null;
    error?: string;
    submitted?: boolean;
  };
  if (body.error) {
    await finishHelperJob(userId, body.requestId, { error: body.error, submitted: Boolean(body.submitted) });
  } else {
    await finishHelperJob(userId, body.requestId, {
      files: (body.files ?? []).map((file) => Buffer.from(file, "base64")),
      refusal: body.refusal ?? null,
    });
  }
  return Response.json({ ok: true });
}
