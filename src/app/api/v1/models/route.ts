import { requireApiIdentity } from "@/auth/api-auth";

import { apiError, jsonOk } from "../_lib/http";
import { readTokenCatalog } from "../_lib/token-catalog";

export const dynamic = "force-dynamic";

/** The same catalog the studio shows, already filtered to the key this token
    spends: a higgsfield account and an OpenRouter account do not see the same
    models, and submitting the wrong id is a 400. Connected Google Flow models
    for that token owner are listed with their `google-flow/...` ids. */
export async function GET(request: Request): Promise<Response> {
  try {
    const identity = await requireApiIdentity(request, "read");
    const catalog = await readTokenCatalog(identity.userId);
    return jsonOk({
      platform: catalog.platform,
      hasPlatformKey: catalog.hasPlatformKey,
      models: catalog.models.map((model) => ({
        id: model.id,
        surface: model.surface,
        label: model.label,
        status: catalog.marks[model.id] ?? null,
        media: Object.entries(model.roles).map(([role, max]) => ({ role, max })),
        settings: model.settings,
      })),
    });
  } catch (caught) {
    return apiError(caught);
  }
}
