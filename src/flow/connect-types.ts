export type FlowConnectPhase = "idle" | "starting" | "awaiting_login" | "failed";

export type FlowConnectSnapshot = {
  phase: FlowConnectPhase;
  error: string | null;
  frameJpegBase64: string | null;
  viewport: { width: number; height: number } | null;
};

export type FlowConnectInput =
  | {
      kind: "mouse";
      type: "mousePressed" | "mouseReleased" | "mouseMoved";
      x: number;
      y: number;
      button: "none" | "left" | "middle" | "right";
      clickCount: number;
    }
  | {
      kind: "wheel";
      x: number;
      y: number;
      deltaX: number;
      deltaY: number;
    }
  | {
      kind: "key";
      type: "keyDown" | "keyUp";
      key: string;
      code: string;
      text: string;
      windowsVirtualKeyCode: number;
    }
  | {
      kind: "text";
      text: string;
    };
