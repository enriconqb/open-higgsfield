import type { ModelEntry } from "@/generation/catalog/types";

export type FlowConnectionPhase = "not_connected" | "login_window" | "checking" | "connected" | "failed";

export type FlowAccount = {
  credits: number;
  plan: string | null;
  resets: string | null;
  /** Every image and video model Flow offers this account. Empty when it has no Flow project yet. */
  models: ModelEntry[];
  checkedAt: string;
};

export type FlowConnection = {
  phase: FlowConnectionPhase;
  error: string | null;
  account: FlowAccount | null;
};
