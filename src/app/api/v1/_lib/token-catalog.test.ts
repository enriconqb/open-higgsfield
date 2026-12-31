import assert from "node:assert/strict";
import test from "node:test";

import type { FlowConnection } from "@/flow/connect-types";
import { getModel } from "@/generation/catalog";
import { flowModelId, flowRoles } from "@/generation/catalog/flow";
import type { ModelEntry } from "@/generation/catalog/types";

import { mergeTokenModels } from "./token-catalog-merge";

const platform: ModelEntry = {
  id: "flux-2",
  surface: "image",
  label: "Flux 2",
  roles: {},
  settings: {},
};

const flowId = flowModelId("Veo 3.1 Lite");
const flow: ModelEntry = {
  id: flowId,
  surface: "video",
  label: "Veo 3.1 Lite",
  roles: flowRoles(flowId, "video"),
  settings: {},
};

const connected = (models: ModelEntry[], phase: FlowConnection["phase"] = "connected"): FlowConnection => ({
  phase,
  error: null,
  account: {
    credits: 10,
    plan: "PLUS",
    resets: null,
    creditsAt: "2026-12-31T00:00:00.000Z",
    models,
    checkedAt: "2026-12-31T00:00:00.000Z",
  },
});

test("a token catalog keeps platform models and adds connected Flow ids", () => {
  const merged = mergeTokenModels([platform], connected([flow]));
  assert.deepEqual(
    merged.map((model) => model.id),
    ["flux-2", flowId],
  );
  assert.equal(getModel(flowId).id, flowId);
});

test("checking still lists Flow models, and a disconnected or empty account does not", () => {
  assert.equal(mergeTokenModels([platform], connected([flow], "checking")).length, 2);
  assert.deepEqual(
    mergeTokenModels([platform], { phase: "not_connected", error: null, account: null }).map((model) => model.id),
    ["flux-2"],
  );
  assert.deepEqual(
    mergeTokenModels([platform], connected([])).map((model) => model.id),
    ["flux-2"],
  );
});
