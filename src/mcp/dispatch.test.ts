import assert from "node:assert/strict";
import test from "node:test";

import { handleMcp } from "./dispatch";

test("an unknown MCP tool call without a token is refused", async () => {
  const request = new Request("http://localhost:3000/mcp", { method: "POST" });
  const result = await handleMcp(request, {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "not_a_real_tool" },
  });
  assert.equal(result.http, 200);
  const body = result.body as { result?: { isError?: boolean; content?: { text?: string }[] } };
  assert.equal(body.result?.isError, true);
  assert.match(body.result?.content?.[0]?.text ?? "", /Authorization: Bearer/);
});
