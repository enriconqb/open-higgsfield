# Vicend MCP and HTTP API: operating manual

This file is the operating manual for an AI that will call Vicend. Read it, then use the two values the human pastes. Do not guess missing secrets.

## What Vicend is

Vicend is a per-user generation gateway. A signed-in person saves a platform key (OpenRouter or Higgsfield) in the studio. An API token lets a machine client start image, video, or audio generations on that account without a browser login. Jobs are recorded on the token owner's account and in the workspace that was active when the token was created.

Vicend exposes two machine surfaces that share the same token:

- MCP at `/mcp` (JSON-RPC over HTTP POST)
- HTTP API at `/api/v1`

This file does not contain a real token or any other live secret.

## Ask the human for two values

If either value is missing from this chat, stop and ask the human for it. Do not invent a value. Do not reuse a token from another conversation. Do not print a token back into the chat unless the human already pasted that same token into this chat for this task.

1. **MCP URL.** The Vicend MCP endpoint. Production example: `https://vicend.vitech.asia/mcp`. Local example: `http://localhost:3000/mcp`. If the app is mounted under a path prefix, the human's copied URL already includes that prefix. Use the URL they paste, not a guessed host.
2. **API token.** A Vicend token that starts with `vic_`. The human copies it once from the API tokens dialog. It is shown only at creation time.

The HTTP API base is the same origin as the MCP URL, with `/mcp` replaced by `/api/v1`. Production example: `https://vicend.vitech.asia/api/v1`. Local example: `http://localhost:3000/api/v1`.

A remote client (Claude, Cursor, or any host that is not this machine) must reach Vicend on HTTPS port 443. `http://localhost:3000/mcp` works only on the same machine that is running Vicend.

## MCP transport

Send one JSON-RPC object per request.

- Method: `POST`
- URL: the MCP URL the human pasted
- Header `Content-Type: application/json`
- Header `Accept: application/json, text/event-stream`
- Body: a single JSON-RPC 2.0 object, not a batch array

`initialize` and `tools/list` work without a token. Every `tools/call` needs:

```
Authorization: Bearer vic_...
```

Replace `vic_...` with the token the human pasted. Do not send a made-up token.

### Handshake (no token)

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "initialize",
  "params": {
    "protocolVersion": "2025-03-26",
    "capabilities": {},
    "clientInfo": { "name": "ai-client", "version": "1.0.0" }
  }
}
```

Then:

```json
{ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }
```

The server name is `vicend`. Protocol version is `2025-03-26`. `GET` on the MCP URL returns HTTP 405: this endpoint accepts POST JSON-RPC, not a browser page.

### Tool calls (token required)

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "method": "tools/call",
  "params": {
    "name": "vicend_list_models",
    "arguments": {}
  }
}
```

A successful tool result is JSON-RPC `result.content[0].text`, which is a JSON string. Parse that string. A tool failure still returns HTTP 200 with `result.isError` true and the error text in `result.content[0].text`.

## Tools

Use only these names. Extra argument keys are ignored. Missing required keys fail.

### `vicend_whoami`

Optional. No arguments.

Returns username, token label, scopes, and workspace (`personal` or `team`, plus `teamId`).

### `vicend_list_models`

Optional argument: `surface`, one of `image`, `video`, or `audio`.

Returns `platform` and a `models` array of `{ id, surface, label }`. Pass a listed `id` to `vicend_generate`. When Google Flow is connected for the token owner, that list includes `google-flow/...` ids from the Flow account. Use only ids from this list. Do not invent a Flow id.

### `vicend_generate`

Required: `model` (string), `prompt` (string).

Optional: `settings` (object of string, number, or boolean values), `media` (object keyed by role), `idempotencyKey` (string).

`media` roles are `start`, `end`, `reference`, `video`, and `audio`. Each role value must be an array. Each array item is an `https://` URL, a `data:` URL, or `{ "url": "..." }`. A bare string is rejected. A role the model does not accept is an error.

The call returns a job object that includes `requestId` and `status`. Image jobs may already be `completed`. Video jobs are usually still running. A reused `idempotencyKey` returns the first job with `reused` true.

### `vicend_job`

Required: `requestId` (string). Use the `requestId` from `vicend_generate`.

Returns the job: `requestId`, `model`, `kind`, `status`, `costUsd`, `error`, `images`, `video`, `createdAt`, `updatedAt`. The job body does not include an `audio` field.

## Call order

1. If the MCP URL or token is missing, ask the human. Do not continue.
2. Optionally call `vicend_whoami` to confirm the account and workspace.
3. Call `vicend_list_models`. Pick a model `id` from that list. Allow a `google-flow/...` id only when that id is on the list. Do not invent a model id.
4. Call `vicend_generate` with that `model` and the human's `prompt`. Keep the returned `requestId`.
5. Call `vicend_job` with that `requestId` until `status` is `completed`, `failed`, `canceled`, or `cancelled`. Wait a few seconds between polls. Do not start a second generate for the same request unless the human asks for a new job.
6. On `completed`, use the URLs in `images` or `video`. Those file URLs still need the same Bearer token. If `kind` is `audio`, tell the human the job finished and that this API job body has no audio URL. The human can check the Vicend gallery. On `failed`, report `error` to the human. On `canceled` or `cancelled`, stop polling.

## HTTP fallback

If MCP is unavailable, use the same token against the HTTP API. Every request below needs:

```
Authorization: Bearer vic_...
```

| Call | Purpose |
| --- | --- |
| `GET /api/v1/me` | Token owner, scopes, and whether a platform key is saved |
| `GET /api/v1/models` | Catalog this token can run, including media roles and settings |
| `POST /api/v1/generate` | Same body fields as `vicend_generate`: required `model` and `prompt`; optional `settings`, `media`, `idempotencyKey` |
| `GET /api/v1/jobs/{requestId}` | Same job body as `vicend_job`. Poll until `completed`, `failed`, `canceled`, or `cancelled` |

HTTP success bodies are JSON. HTTP failures are JSON shaped `{ "detail": "..." }`.

`POST /api/v1/generate` answers `202` with a job body for a new job. A reused `idempotencyKey` answers `200` with `reused` true. Then poll `GET /api/v1/jobs/{requestId}`.

## Limits

- Call `vicend_list_models` or `GET /api/v1/models` first. A `google-flow/...` id is valid only when that list returns it.
- Connect Google Flow stays a studio action. Token generate of a Flow model still needs that connection. On the Ubuntu host it still needs the Windows Flow helper running.
- If Flow is not connected or the helper is down, report the error text and ask the human to fix it in the studio. Do not invent a Flow id and do not retry as a platform model.
- Gallery, teams, Connect Google Flow, and account settings stay in the studio. This token cannot change them.
- Platform generate spends the account platform key (OpenRouter or Higgsfield). If no platform key is saved, platform generate fails until the human saves one in the studio. Flow generate does not need that platform key.
- Jobs land in the workspace that was active when the token was created. A later workspace switch in the studio does not move those jobs.
- Finished API jobs can appear in the owner's Vicend gallery. Checking the gallery is a studio action for the human, not an MCP tool.

## Failures

| What happened | How it shows | What to do |
| --- | --- | --- |
| Missing Bearer | MCP `tools/call` returns `isError` with text `Send the token as: Authorization: Bearer <token>`. HTTP returns 401 with that `detail`. | Ask the human for the token. Retry with `Authorization: Bearer` plus the pasted `vic_...` value. |
| Invalid token | MCP `isError` or HTTP 401 with `Invalid token`. Revoked or expired tokens also fail here (`Token has been revoked`, `Token has expired`). | Stop. Ask the human to paste a current token. Do not invent a replacement. |
| Unknown model | MCP `isError` or HTTP 400. The text may be `Unknown model: ...` or `No OpenRouter model for ...`. | Call `vicend_list_models` or `GET /api/v1/models` and pick an id from that list. Do not invent a `google-flow/...` id. |
| Flow not connected or helper down | MCP `isError` or HTTP 409. The text is `Connect Google Flow first` or `Start the Flow helper on this Windows PC, then generate again.` | Report that sentence to the human. Ask them to connect Google Flow or start the Flow helper in the studio. Then retry only if they ask. |
| Job failed | `vicend_job` or `GET /api/v1/jobs/{requestId}` returns `status` `failed` and an `error` string. | Report `error` to the human. Do not poll forever. Do not retry generate unless the human asks. |

Other useful stops: HTTP 403 means the token is missing the needed scope (`read` or `generate`). HTTP 409 on a platform model means the account has no usable platform key, or the token can no longer unlock it. HTTP 409 on a Flow model can also mean Flow is not connected, the helper is down, image rights are unconfirmed, or Flow is cooling down. Tell the human to fix that in the studio, then retry.
