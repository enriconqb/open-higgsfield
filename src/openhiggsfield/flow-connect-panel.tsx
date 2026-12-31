"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { getAuthState } from "@/auth/actions";
import { apiUrl, configuredBasePath } from "@/base-path";
import {
  checkMyFlowSession,
  disconnectMyFlow,
  openMyFlowLogin,
  readFlowUsesHelper,
  readMyFlowConnection,
} from "@/flow/actions";
import type { FlowAccount, FlowConnection, FlowConnectionPhase } from "@/flow/connect-types";
import { helperFetch, isPhoneBrowser, loopbackPermission } from "@/flow/helper-client";
import type { Surface } from "@/generation/catalog";
import { unwrap, type ActionResult } from "@/lib/action-result";

const STATUS: Record<FlowConnectionPhase, string> = {
  not_connected: "Not connected.",
  login_window: "Sign in to Google in the browser window, then close that window.",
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
  const [usesHelper, setUsesHelper] = useState(false);
  const [helperReady, setHelperReady] = useState(false);
  const phone = typeof navigator !== "undefined" && isPhoneBrowser();
  const paired = useRef(false);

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
        void readFlowUsesHelper()
          .then(unwrap)
          .then((helper) => {
            if (live) setUsesHelper(helper);
          })
          .catch(() => undefined);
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
      const fromHelper = usesHelper
        ? loopbackPermission()
            .then(async (permission) => {
              if (permission !== "granted" && !paired.current) {
                setHelperReady(false);
                return readMyFlowConnection().then(unwrap);
              }
              await pairHelper();
              const response = await helperFetch("/connection");
              if (!response.ok) throw new Error("Start the Flow helper on this Windows PC.");
              setHelperReady(true);
              return (await response.json()) as FlowConnection;
            })
            .catch((caught) => {
              const message = caught instanceof Error ? caught.message : "";
              if (message.includes("paired to another Vicend account")) {
                setHelperReady(true);
                setActionError(message);
                return readMyFlowConnection().then(unwrap);
              }
              setHelperReady(false);
              return readMyFlowConnection().then(unwrap);
            })
        : readMyFlowConnection().then(unwrap);
      void fromHelper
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
  }, [ready, waiting, usesHelper]);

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

  async function pairHelper(): Promise<void> {
    if (paired.current) {
      const health = await helperFetch("/health");
      if (health.ok) {
        setHelperReady(true);
        return;
      }
      paired.current = false;
    }
    const health = await helperFetch("/health");
    if (!health.ok) throw new Error("Start the Flow helper on this Windows PC.");
    const session = await fetch(apiUrl("/api/studio/flow-helper/session"), { method: "POST" });
    if (!session.ok) throw new Error("Sign in to Vicend first.");
    const body = (await session.json()) as { token?: string; userId?: number };
    if (!body.token || !body.userId) throw new Error("The Flow helper could not be paired.");
    const pair = await helperFetch("/pair", {
      method: "POST",
      body: JSON.stringify({
        token: body.token,
        userId: body.userId,
        site: `${window.location.origin}${configuredBasePath()}`,
      }),
    });
    if (!pair.ok) {
      const failed = (await pair.json().catch(() => ({}))) as { error?: string };
      throw new Error(failed.error || "Start the Flow helper on this Windows PC.");
    }
    paired.current = true;
    setHelperReady(true);
  }

  async function helperAction(path: string): Promise<ActionResult<FlowConnection>> {
    try {
      if (phone) return { ok: false, error: "Connect Google Flow needs a Windows laptop or PC." };
      await pairHelper();
      const response = await helperFetch(path, { method: "POST" });
      const body = (await response.json()) as FlowConnection & { error?: string };
      if (!response.ok) return { ok: false, error: body.error ?? "The Flow helper did not respond." };
      return { ok: true, data: body };
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "The Flow helper did not respond.";
      if (/failed to fetch|networkerror|load failed/i.test(message)) {
        return { ok: false, error: "Start the Flow helper on this Windows PC, then allow loopback access if the browser asks." };
      }
      return { ok: false, error: message };
    }
  }

  async function checkAgain() {
    setReading(true);
    await act(usesHelper ? () => helperAction("/check") : checkMyFlowSession);
    setReading(false);
  }

  async function disconnect() {
    setLeaving(true);
    await act(usesHelper ? () => helperAction("/disconnect") : disconnectMyFlow);
    setLeaving(false);
  }

  async function startLogin() {
    if (usesHelper) await act(() => helperAction("/login"));
    else await act(openMyFlowLogin);
  }

  if (!ready || !connection) {
    return <p className="ohf-keys-copy">{actionError ?? "Loading…"}</p>;
  }

  const error = actionError ?? connection.error;
  const hasSession = phase === "connected" || phase === "failed";

  return (
    <div className="ohf-auth-form ohf-flow-connect">
      <p className="ohf-keys-copy">
        {usesHelper
          ? "Sign in to your own Google account in a browser window on this Windows PC. Vicend never sees your password. Keep the Flow helper open while you generate."
          : "Sign in to your own Google account in a normal browser window on this PC. Vicend never sees your password. The session stays on this PC until you disconnect."}
      </p>
      {usesHelper && phone && (
        <div className="ohf-alert" role="alert">
          <span className="ohf-alert-text">Connect Google Flow needs a Windows laptop or PC.</span>
        </div>
      )}
      {usesHelper && !phone && !helperReady && (
        <p className="ohf-keys-copy">
          Download the helper and open the file. It starts the helper on this PC. Then press Sign in. The browser may ask to allow loopback access.{" "}
          <a href={apiUrl("/api/studio/flow-helper/download")}>Download the helper</a>
        </p>
      )}
      <div className="ohf-flow-connect-bar">
        <p className="ohf-flow-connect-status" role="status">
          {leaving
            ? "Disconnecting. A run already sent to Google Flow finishes first. Waiting runs are not sent."
            : usesHelper && !helperReady
              ? "The Flow helper is not running on this PC."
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
              onClick={() => void startLogin()}
              disabled={busy || waiting || (usesHelper && phone)}
            >
              {phase === "login_window" ? "Browser window open" : "Sign in with browser"}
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
