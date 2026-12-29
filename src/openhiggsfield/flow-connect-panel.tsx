"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

import { getAuthState } from "@/auth/actions";
import {
  checkMyFlowSession,
  disconnectMyFlow,
  openMyFlowLogin,
  readMyFlowConnection,
  readMyFlowImage,
  startMyFlowImage,
} from "@/flow/actions";
import { withBasePath } from "@/base-path";
import type { FlowAccount, FlowConnection, FlowConnectionPhase, FlowImageRun, FlowSurface } from "@/flow/connect-types";
import { unwrap, type ActionResult } from "@/lib/action-result";

const STATUS: Record<FlowConnectionPhase, string> = {
  not_connected: "Not connected.",
  login_window: "Sign in to Google in the Edge window, then close that window.",
  checking: "Reading your Google Flow account…",
  connected: "Connected. Google Flow is signed in.",
  failed: "Google Flow could not be read.",
};

function creditText(credits: number): string {
  return `${credits.toLocaleString("en-US")} ${credits === 1 ? "credit" : "credits"}`;
}

function SurfaceRow({ label, surface }: { label: string; surface: FlowSurface }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>
        {surface.models.join(", ")}
        <span>
          Selected in Flow: {surface.current}. One Generate uses {creditText(surface.currentCredits)}.
        </span>
      </dd>
    </>
  );
}

function AccountSummary({ account }: { account: FlowAccount }) {
  return (
    <dl className="ohf-flow-account">
      <dt>Flow credits</dt>
      <dd>
        {creditText(account.credits)} left{account.plan ? `, ${account.plan} plan` : ""}
        {account.resets && <span>Resets {account.resets}</span>}
      </dd>
      {account.surfaces ? (
        <>
          <SurfaceRow label="Image models" surface={account.surfaces.image} />
          <SurfaceRow label="Video models" surface={account.surfaces.video} />
        </>
      ) : (
        <>
          <dt>Models</dt>
          <dd>Create a project in Google Flow first. Flow shows its models only inside a project.</dd>
        </>
      )}
      <dt>Last read</dt>
      <dd>{new Date(account.checkedAt).toLocaleString()}</dd>
    </dl>
  );
}

function ImageTest({ onRunning }: { onRunning: (running: boolean) => void }) {
  const [prompt, setPrompt] = useState("");
  const [visible, setVisible] = useState(true);
  const [run, setRun] = useState<FlowImageRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const running = run?.phase === "running";

  useEffect(() => {
    onRunning(running);
  }, [onRunning, running]);

  useEffect(() => {
    let live = true;
    const read = () => {
      void readMyFlowImage()
        .then(unwrap)
        .then((next) => {
          if (live) setRun(next);
        })
        .catch((caught) => {
          if (live) setError(caught instanceof Error ? caught.message : "Could not read the image test");
        });
    };
    read();
    const timer = running ? window.setInterval(read, 1500) : undefined;
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [running]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setRun({ phase: "running" });
    try {
      setRun(unwrap(await startMyFlowImage({ prompt, visible })));
    } catch (caught) {
      setRun(null);
      setError(caught instanceof Error ? caught.message : "The image test did not start");
    }
  }

  const problem = error ?? (run?.phase === "failed" || run?.phase === "unknown" ? run.error : null);

  return (
    <form className="ohf-flow-test" onSubmit={(event) => void onSubmit(event)}>
      <label className="ohf-field">
        <div className="ohf-field-label">Test one image</div>
        <input
          className="ohf-input"
          required
          maxLength={4000}
          placeholder="Describe the image"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          disabled={running}
        />
      </label>
      <label className="ohf-flow-test-visible">
        <input
          type="checkbox"
          checked={visible}
          onChange={(event) => setVisible(event.target.checked)}
          disabled={running}
        />
        Show the Edge window while it works
      </label>
      <p className="ohf-keys-copy">
        Uses the image model selected in Google Flow, in your latest Flow project. It stops before sending if Flow asks
        for any credits.
      </p>
      <button type="submit" className="ohf-keys-save" disabled={running}>
        {running ? "Generating in Google Flow…" : "Generate one image"}
      </button>
      {problem && (
        <div className="ohf-alert" role="alert">
          <span className="ohf-alert-text">{problem}</span>
        </div>
      )}
      {run?.phase === "completed" && (
        <figure className="ohf-flow-result">
          <img src={withBasePath(run.imageUrl)} alt="Result from Google Flow" />
          <figcaption>
            Saved to your gallery. {run.model}, {creditText(run.credits)}.
          </figcaption>
        </figure>
      )}
    </form>
  );
}

export function FlowConnectPanel() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [connection, setConnection] = useState<FlowConnection | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);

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

  const phase = connection?.phase;
  const waiting = phase === "login_window" || phase === "checking";

  useEffect(() => {
    if (!ready) return;
    let live = true;
    const read = () => {
      void readMyFlowConnection()
        .then(unwrap)
        .then((next) => {
          if (live) setConnection(next);
        })
        .catch((caught) => {
          if (live) setActionError(caught instanceof Error ? caught.message : "Could not read the connection");
        });
    };
    read();
    if (!waiting) {
      return () => {
        live = false;
      };
    }
    const timer = window.setInterval(read, 1000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [ready, waiting]);

  async function act(action: () => Promise<ActionResult<FlowConnection>>) {
    setBusy(true);
    setActionError(null);
    try {
      setConnection(unwrap(await action()));
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "Google Flow did not respond");
    } finally {
      setBusy(false);
    }
  }

  if (!ready || !connection) {
    return <p className="ohf-keys-copy">{actionError ?? "Loading…"}</p>;
  }

  const error = actionError ?? connection.error;
  const hasSession = phase === "connected" || phase === "failed";

  return (
    <div className="ohf-auth-form ohf-flow-connect">
      <p className="ohf-keys-copy">
        Sign in to your own Google account in a normal Edge window on this PC. Vicend never sees your password. The
        session stays on this PC until you disconnect.
      </p>
      <div className="ohf-flow-connect-bar">
        <p className="ohf-flow-connect-status" role="status">
          {STATUS[connection.phase]}
        </p>
        <div className="ohf-flow-connect-actions">
          {hasSession ? (
            <button
              type="button"
              className="ohf-keys-save"
              onClick={() => void act(checkMyFlowSession)}
              disabled={busy || generating}
            >
              {busy ? "Working…" : "Check again"}
            </button>
          ) : (
            <button
              type="button"
              className="ohf-keys-save"
              onClick={() => void act(openMyFlowLogin)}
              disabled={busy || waiting}
            >
              {phase === "login_window" ? "Edge window open" : "Sign in with Edge"}
            </button>
          )}
          {phase !== "not_connected" && (
            <button
              type="button"
              className="ohf-btn-quiet"
              onClick={() => void act(disconnectMyFlow)}
              disabled={busy || generating || phase === "checking"}
            >
              {phase === "login_window" ? "Cancel" : "Disconnect"}
            </button>
          )}
        </div>
      </div>
      {error && (
        <div className="ohf-alert" role="alert">
          <span className="ohf-alert-text">{error}</span>
        </div>
      )}
      {connection.account && <AccountSummary account={connection.account} />}
      {phase === "connected" && <ImageTest onRunning={setGenerating} />}
      <p className="ohf-auth-foot">
        <Link href="/account">Account</Link>
        {" · "}
        <Link href="/">Back to studio</Link>
      </p>
    </div>
  );
}
