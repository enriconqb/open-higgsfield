import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";

import { checkFlowSession, disconnectFlow, openFlowLogin, readFlowConnection } from "./connection";
import { FLOW_HELPER_PORT } from "./host";
import { withFlowPage } from "./connection";
import { generateInFlow, type FlowAttachment } from "./flow-page";
import type { HelperJob } from "./helper-jobs";

process.env.FLOW_PROFILE_ROOT ??= path.join(os.homedir(), ".vicend-flow");

const originHeader = "x-vicend-origin";
let pairedOrigin = "";
let token = "";
let userId = 0;
let site = "";
let pumping = false;

function cors(origin: string | undefined): Record<string, string> {
  const allow = origin && (!pairedOrigin || origin === pairedOrigin) ? origin : pairedOrigin;
  return {
    "Access-Control-Allow-Origin": allow || "null",
    "Access-Control-Allow-Headers": "content-type, authorization, x-vicend-origin",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Private-Network": "true",
  };
}

async function readBody(request: import("node:http").IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

async function server(pathname: string, init?: RequestInit): Promise<Response> {
  return fetch(`${site}${pathname}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init?.headers ?? {}) },
  });
}

async function pumpJobs(): Promise<void> {
  if (!token || !userId) return;
  await server("/api/studio/flow-helper/heartbeat", { method: "POST" }).catch(() => undefined);
  const claimed = await server("/api/studio/flow-helper/claim", { method: "POST" }).catch(() => null);
  if (!claimed?.ok) return;
  const job = (await claimed.json()) as HelperJob | null;
  if (!job) return;
  let submitted = false;
  try {
    const attachments: FlowAttachment[] = job.attachments.map((item) => ({
      role: item.role,
      name: item.name,
      mimeType: item.mimeType,
      buffer: Buffer.from(item.base64, "base64"),
    }));
    const delivery = await withFlowPage(userId, (page) =>
      generateInFlow(page, {
        model: job.model,
        settings: job.settings,
        prompt: job.prompt,
        attachments,
        maxCredits: job.maxCredits,
        leaving: () => false,
        beforeSubmit: async () => {
          submitted = true;
        },
        onSent: () => undefined,
        onAccepted: () => undefined,
      }),
    );
    if (!delivery) throw new Error("Google Flow is not connected. Nothing was sent.");
    await server("/api/studio/flow-helper/finish", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        requestId: job.requestId,
        refusal: delivery.refusal,
        files: delivery.files.map((file) => file.toString("base64")),
      }),
    });
  } catch (caught) {
    await server("/api/studio/flow-helper/finish", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        requestId: job.requestId,
        error: caught instanceof Error ? caught.message : String(caught),
        submitted,
      }),
    }).catch(() => undefined);
  }
}

createServer(async (request, response) => {
  const origin = request.headers.origin;
  const headers = { ...cors(origin), "content-type": "application/json" };
  const send = (status: number, body: unknown) => {
    response.writeHead(status, headers);
    response.end(JSON.stringify(body));
  };
  if (request.method === "OPTIONS") {
    response.writeHead(204, cors(origin));
    response.end();
    return;
  }
  const url = new URL(request.url ?? "/", `http://127.0.0.1:${FLOW_HELPER_PORT}`);
  try {
    if (url.pathname === "/health") return send(200, { ok: true, paired: Boolean(token) });
    if (url.pathname === "/pair" && request.method === "POST") {
      const body = JSON.parse(await readBody(request)) as { token?: string; site?: string; userId?: number };
      if (!body.token || !body.site || !body.userId) return send(400, { error: "Pairing needs a token, site, and user." });
      if (userId && body.userId !== userId) {
        return send(409, { error: "The Flow helper is paired to another Vicend account on this PC." });
      }
      const nextSite = body.site.replace(/\/+$/, "");
      const beat = await fetch(`${nextSite}/api/studio/flow-helper/heartbeat`, {
        method: "POST",
        headers: { authorization: `Bearer ${body.token}` },
      });
      if (!beat.ok) return send(401, { error: "Pair the Flow helper from the Connect page first." });
      const claimed = (await beat.json()) as { userId?: number };
      if (claimed.userId !== body.userId) {
        return send(409, { error: "The Flow helper is paired to another Vicend account on this PC." });
      }
      token = body.token;
      site = nextSite;
      userId = claimed.userId;
      pairedOrigin = origin ?? request.headers[originHeader]?.toString() ?? "";
      return send(200, { ok: true });
    }
    if (!token) return send(401, { error: "Pair the Flow helper from the Connect page first." });
    if (url.pathname === "/login" && request.method === "POST") {
      const connection = await openFlowLogin(userId);
      return send(200, connection);
    }
    if (url.pathname === "/connection") {
      return send(200, await readFlowConnection(userId));
    }
    if (url.pathname === "/check" && request.method === "POST") {
      const connection = await checkFlowSession(userId);
      await server("/api/studio/flow-helper/connection", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(connection),
      });
      return send(200, connection);
    }
    if (url.pathname === "/disconnect" && request.method === "POST") {
      const connection = await disconnectFlow(userId, true);
      await server("/api/studio/flow-helper/connection", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(connection),
      });
      return send(200, connection);
    }
    send(404, { error: "Unknown helper path" });
  } catch (caught) {
    send(500, { error: caught instanceof Error ? caught.message : String(caught) });
  }
}).listen(FLOW_HELPER_PORT, "127.0.0.1", () => {
  console.log(`Vicend Flow helper on http://127.0.0.1:${FLOW_HELPER_PORT}`);
});

setInterval(() => {
  void (async () => {
    if (!token) return;
    const connection = await readFlowConnection(userId);
    await server("/api/studio/flow-helper/connection", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(connection),
    }).catch(() => undefined);
    if (pumping) {
      await server("/api/studio/flow-helper/heartbeat", { method: "POST" }).catch(() => undefined);
      return;
    }
    pumping = true;
    try {
      await pumpJobs();
    } finally {
      pumping = false;
    }
  })();
}, 1500);
