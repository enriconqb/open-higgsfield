"use server";

import { requireActiveUser } from "@/auth/guard";
import { run, type ActionResult } from "@/lib/action-result";

import type { FlowConnectInput, FlowConnectSnapshot } from "./connect-types";
import { readLocalEdge, sendLocalEdgeInput, startLocalEdge, stopLocalEdge } from "./local-edge";

export async function startFlowConnect(): Promise<ActionResult<FlowConnectSnapshot>> {
  return run(async () => {
    await requireActiveUser();
    return startLocalEdge();
  });
}

export async function readFlowConnect(): Promise<ActionResult<FlowConnectSnapshot>> {
  return run(async () => {
    await requireActiveUser();
    return readLocalEdge();
  });
}

export async function sendFlowConnectInput(data: unknown): Promise<ActionResult<FlowConnectSnapshot>> {
  return run(async () => {
    await requireActiveUser();
    return sendLocalEdgeInput(parseInput(data));
  });
}

export async function stopFlowConnect(): Promise<ActionResult<FlowConnectSnapshot>> {
  return run(async () => {
    await requireActiveUser();
    return stopLocalEdge();
  });
}

function parseInput(data: unknown): FlowConnectInput {
  if (data === null || typeof data !== "object") throw new Error("Connect input is missing");
  const row = data as Record<string, unknown>;
  if (row.kind === "mouse") {
    const type = row.type;
    const button = row.button;
    if (type !== "mousePressed" && type !== "mouseReleased" && type !== "mouseMoved") {
      throw new Error("Connect mouse input is invalid");
    }
    if (button !== "none" && button !== "left" && button !== "middle" && button !== "right") {
      throw new Error("Connect mouse input is invalid");
    }
    return {
      kind: "mouse",
      type,
      x: requireNumber(row.x, "x"),
      y: requireNumber(row.y, "y"),
      button,
      clickCount: requireNumber(row.clickCount, "clickCount"),
    };
  }
  if (row.kind === "wheel") {
    return {
      kind: "wheel",
      x: requireNumber(row.x, "x"),
      y: requireNumber(row.y, "y"),
      deltaX: requireNumber(row.deltaX, "deltaX"),
      deltaY: requireNumber(row.deltaY, "deltaY"),
    };
  }
  if (row.kind === "key") {
    if (row.type !== "keyDown" && row.type !== "keyUp") throw new Error("Connect key input is invalid");
    if (typeof row.key !== "string" || typeof row.code !== "string" || typeof row.text !== "string") {
      throw new Error("Connect key input is invalid");
    }
    return {
      kind: "key",
      type: row.type,
      key: row.key,
      code: row.code,
      text: row.text,
      windowsVirtualKeyCode: requireNumber(row.windowsVirtualKeyCode, "windowsVirtualKeyCode"),
    };
  }
  if (row.kind === "text") {
    if (typeof row.text !== "string" || row.text.length === 0) throw new Error("Connect text input is invalid");
    if (row.text.length > 200) throw new Error("Connect text input is too long");
    return { kind: "text", text: row.text };
  }
  throw new Error("Connect input is invalid");
}

function requireNumber(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`Connect input ${name} is invalid`);
  return value;
}
