"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { getAuthState } from "@/auth/actions";
import {
  checkMyFlowSession,
  disconnectMyFlow,
  openMyFlowLogin,
  readMyFlowConnection,
} from "@/flow/actions";
import type { FlowAccount, FlowConnection, FlowConnectionPhase } from "@/flow/connect-types";
import type { Surface } from "@/generation/catalog";
import { unwrap, type ActionResult } from "@/lib/action-result";

const STATUS: Record<FlowConnectionPhase, string> = {
  not_connected: "Not connected.",
  login_window: "Sign in to Google in the Edge window, then close that window.",
  checking: "Reading your credits, models and settings from Google Flow. This takes about 20 to 30 seconds. A run in progress finishes first.",
  connected: "Connected. Google Flow is signed in.",
  failed: "Google Flow could not be read.",
};

function creditText(credits: number): string {
  return `${credits.toLocaleString("en-US")} ${credits === 1 ? "credit" : "credits"}`;
}

function modelNames(account: FlowAccount, surface: Surface): string {
  const names = account.models.filter((model) => model.surface === surface).map((model) => model.label);
  return names.join(", ") || "None";
}

function AccountSummary({ account }: { account: FlowAccount }) {
  return (
    <dl className="ohf-flow-account">
      <dt>Flow credits</dt>
      <dd>
        {creditText(account.credits)} left{account.plan ? `, ${account.plan} plan` : ""}
        {account.resets && <span>Resets {account.resets}</span>}
      </dd>
      {account.models.length > 0 ? (
        <>
          <dt>Image models</dt>
          <dd>{modelNames(account, "image")}</dd>
          <dt>Video models</dt>
          <dd>{modelNames(account, "video")}</dd>
        </>
      ) : (
        <>
          <dt>Models</dt>
          <dd>
            None read yet. Google Flow shows its models only inside a project. Create one there, then choose Check again.
          </dd>
        </>
      )}
      <dt>Last read</dt>
      <dd>{new Date(account.checkedAt).toLocaleString()}</dd>
    </dl>
  );
}

export function FlowConnectPanel() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [connection, setConnection] = useState<FlowConnection | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [leaving, setLeaving] = useState(false);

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

  async function checkAgain() {
    setReading(true);
    await act(checkMyFlowSession);
    setReading(false);
  }

  async function disconnect() {
    setLeaving(true);
    await act(disconnectMyFlow);
    setLeaving(false);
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
          {leaving
            ? "Disconnecting. A run already sent to Google Flow finishes first. Waiting runs are not sent."
            : STATUS[reading ? "checking" : connection.phase]}
        </p>
        <div className="ohf-flow-connect-actions">
          {phase === "connected" && (
            <Link href="/" className="ohf-keys-save ohf-flow-open">
              Open the studio
            </Link>
          )}
          {hasSession ? (
            <button
              type="button"
              className="ohf-btn-quiet"
              onClick={() => void checkAgain()}
              disabled={busy}
            >
              {reading ? "Reading…" : "Check again"}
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
              onClick={() => void disconnect()}
              disabled={busy || phase === "checking"}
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
      {hasSession && (
        <p className="ohf-keys-copy">
          Check again reads your models and their settings from Google Flow again. Use it when Flow adds or changes a
          model.
        </p>
      )}
      <p className="ohf-auth-foot">
        <Link href="/account">Account</Link>
        {" · "}
        <Link href="/">Back to studio</Link>
      </p>
    </div>
  );
}
