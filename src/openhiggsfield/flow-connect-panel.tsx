"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type WheelEvent } from "react";

import { getAuthState } from "@/auth/actions";
import { readFlowConnect, sendFlowConnectInput, startFlowConnect, stopFlowConnect } from "@/flow/actions";
import type { FlowConnectInput, FlowConnectSnapshot } from "@/flow/connect-types";
import { unwrap } from "@/lib/action-result";

const IDLE: FlowConnectSnapshot = {
  phase: "idle",
  error: null,
  frameJpegBase64: null,
  viewport: null,
};

function statusText(snapshot: FlowConnectSnapshot): string {
  if (snapshot.phase === "starting") return "Starting Edge.";
  if (snapshot.phase === "awaiting_login") {
    return snapshot.frameJpegBase64
      ? "Click the frame, then complete Google login."
      : "Waiting for the Google Flow frame.";
  }
  if (snapshot.phase === "failed") return "Connect stopped.";
  return "Press Start to open Google Flow in this page.";
}

function pointOnFrame(
  event: { clientX: number; clientY: number },
  frame: HTMLElement,
  viewport: { width: number; height: number },
): { x: number; y: number } {
  const rect = frame.getBoundingClientRect();
  const x = ((event.clientX - rect.left) / rect.width) * viewport.width;
  const y = ((event.clientY - rect.top) / rect.height) * viewport.height;
  return {
    x: Math.max(0, Math.min(viewport.width, x)),
    y: Math.max(0, Math.min(viewport.height, y)),
  };
}

function mouseButton(button: number): "none" | "left" | "middle" | "right" {
  if (button === 1) return "middle";
  if (button === 2) return "right";
  if (button === 0) return "left";
  return "none";
}

export function FlowConnectPanel() {
  const router = useRouter();
  const frameRef = useRef<HTMLDivElement>(null);
  const snapshotRef = useRef<FlowConnectSnapshot>(IDLE);
  const lastMoveAt = useRef(0);
  const inputChain = useRef(Promise.resolve());
  const [ready, setReady] = useState(false);
  const [snapshot, setSnapshot] = useState<FlowConnectSnapshot>(IDLE);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const applySnapshot = useCallback((next: FlowConnectSnapshot) => {
    snapshotRef.current = next;
    setSnapshot(next);
  }, []);

  useEffect(() => {
    let live = true;
    void getAuthState()
      .then(unwrap)
      .then((state) => {
        if (!live) return;
        if (!state.user) {
          router.replace("/login");
          return;
        }
        if (state.user.status !== "active") {
          router.replace("/");
          return;
        }
        setReady(true);
      })
      .catch(() => {
        if (live) router.replace("/login");
      });
    return () => {
      live = false;
    };
  }, [router]);

  useEffect(() => {
    if (!ready) return;
    let live = true;
    const tick = () => {
      void readFlowConnect()
        .then(unwrap)
        .then((next) => {
          if (live) applySnapshot(next);
        })
        .catch((caught) => {
          if (!live) return;
          setActionError(caught instanceof Error ? caught.message : "Could not read Connect Google Flow");
        });
    };
    tick();
    const timer = window.setInterval(tick, 250);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [applySnapshot, ready]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const onWheel = (event: globalThis.WheelEvent) => {
      event.preventDefault();
    };
    frame.addEventListener("wheel", onWheel, { passive: false });
    return () => frame.removeEventListener("wheel", onWheel);
  }, [ready]);

  function sendInput(input: FlowConnectInput) {
    inputChain.current = inputChain.current
      .then(async () => {
        applySnapshot(unwrap(await sendFlowConnectInput(input)));
      })
      .catch((caught) => {
        setActionError(caught instanceof Error ? caught.message : "Could not send input to Edge");
      });
  }

  async function onStart() {
    setBusy(true);
    setActionError(null);
    try {
      applySnapshot(unwrap(await startFlowConnect()));
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "Could not start Connect Google Flow");
    } finally {
      setBusy(false);
    }
  }

  async function onStop() {
    setBusy(true);
    setActionError(null);
    try {
      applySnapshot(unwrap(await stopFlowConnect()));
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "Could not stop Connect Google Flow");
    } finally {
      setBusy(false);
    }
  }

  function viewportOrNull() {
    return snapshotRef.current.viewport;
  }

  function onFrameMouse(event: MouseEvent<HTMLDivElement>, type: "mousePressed" | "mouseReleased" | "mouseMoved") {
    const viewport = viewportOrNull();
    const frame = frameRef.current;
    if (!viewport || !frame || snapshotRef.current.phase !== "awaiting_login") return;
    if (type !== "mouseMoved") event.preventDefault();
    if (type === "mouseMoved") {
      const now = Date.now();
      if (now - lastMoveAt.current < 40) return;
      lastMoveAt.current = now;
    }
    frame.focus();
    const point = pointOnFrame(event, frame, viewport);
    sendInput({
      kind: "mouse",
      type,
      x: point.x,
      y: point.y,
      button: type === "mouseMoved" ? "none" : mouseButton(event.button),
      clickCount: type === "mouseMoved" ? 0 : event.detail || 1,
    });
  }

  function onFrameWheel(event: WheelEvent<HTMLDivElement>) {
    const viewport = viewportOrNull();
    const frame = frameRef.current;
    if (!viewport || !frame || snapshotRef.current.phase !== "awaiting_login") return;
    event.preventDefault();
    const point = pointOnFrame(event, frame, viewport);
    sendInput({
      kind: "wheel",
      x: point.x,
      y: point.y,
      deltaX: event.deltaX,
      deltaY: event.deltaY,
    });
  }

  function onFrameKey(event: KeyboardEvent<HTMLDivElement>, type: "keyDown" | "keyUp") {
    if (snapshotRef.current.phase !== "awaiting_login") return;
    if (event.key === "Tab") return;
    event.preventDefault();
    if (type === "keyDown" && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      sendInput({ kind: "text", text: event.key });
      return;
    }
    sendInput({
      kind: "key",
      type,
      key: event.key,
      code: event.code,
      text: event.key.length === 1 ? event.key : "",
      windowsVirtualKeyCode: event.keyCode,
    });
  }

  if (!ready) return <p className="ohf-keys-copy">Loading…</p>;

  const error = snapshot.error ?? actionError;
  const viewport = snapshot.viewport ?? { width: 1280, height: 800 };
  const live = snapshot.phase === "awaiting_login";
  const running = snapshot.phase === "starting" || live;

  return (
    <div className="ohf-auth-form ohf-flow-connect">
      <p className="ohf-keys-copy">
        Sign in to Google here. Vicend login stays username and password. This trial uses one Edge profile on this PC.
      </p>
      <div className="ohf-flow-connect-bar">
        <p className="ohf-flow-connect-status" role="status">
          {statusText(snapshot)}
        </p>
        <div className="ohf-flow-connect-actions">
          <button type="button" className="ohf-keys-save" onClick={() => void onStart()} disabled={busy || running}>
            {snapshot.phase === "starting" ? "Starting…" : "Start"}
          </button>
          <button type="button" className="ohf-btn-quiet" onClick={() => void onStop()} disabled={busy || snapshot.phase === "idle"}>
            Stop
          </button>
        </div>
      </div>
      {error && (
        <div className="ohf-alert" role="alert">
          <span className="ohf-alert-text">{error}</span>
        </div>
      )}
      <div
        ref={frameRef}
        className="ohf-flow-connect-frame"
        tabIndex={live ? 0 : -1}
        role="application"
        aria-label="Google Flow login frame"
        aria-disabled={!live}
        onMouseDown={(event) => onFrameMouse(event, "mousePressed")}
        onMouseUp={(event) => onFrameMouse(event, "mouseReleased")}
        onMouseMove={(event) => onFrameMouse(event, "mouseMoved")}
        onWheel={onFrameWheel}
        onKeyDown={(event) => onFrameKey(event, "keyDown")}
        onKeyUp={(event) => onFrameKey(event, "keyUp")}
        onPaste={(event) => {
          if (!live) return;
          const text = event.clipboardData.getData("text");
          if (!text) return;
          event.preventDefault();
          sendInput({ kind: "text", text: text.slice(0, 200) });
        }}
        onContextMenu={(event) => event.preventDefault()}
      >
        {snapshot.frameJpegBase64 ? (
          <img
            src={`data:image/jpeg;base64,${snapshot.frameJpegBase64}`}
            alt="Live Google Flow page"
            width={viewport.width}
            height={viewport.height}
          />
        ) : (
          <p className="ohf-flow-connect-empty">
            {snapshot.phase === "starting" ? "Edge is opening Google Flow." : "The live frame appears here after Start."}
          </p>
        )}
      </div>
      <p className="ohf-auth-foot">
        <Link href="/account">Account</Link>
        {" · "}
        <Link href="/">Back to studio</Link>
      </p>
    </div>
  );
}
