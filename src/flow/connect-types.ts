export type FlowConnectionPhase = "not_connected" | "login_window" | "checking" | "connected" | "failed";

export type FlowSurface = {
  models: string[];
  /** The settings Flow has selected now, as Flow words them. */
  current: string;
  /** What Flow says one Generate costs with those settings. */
  currentCredits: number;
};

export type FlowAccount = {
  credits: number;
  plan: string | null;
  resets: string | null;
  /** Null when the account has no Flow project yet, because Flow shows models only inside one. */
  surfaces: { image: FlowSurface; video: FlowSurface } | null;
  checkedAt: string;
};

export type FlowImageRun =
  | { phase: "running" }
  | { phase: "completed"; imageUrl: string; model: string; credits: number }
  /** `unknown`: Generate was pressed, but Vicend did not see how it ended. */
  | { phase: "failed" | "unknown"; error: string };

export type FlowConnection = {
  phase: FlowConnectionPhase;
  error: string | null;
  account: FlowAccount | null;
};
