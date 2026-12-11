import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const env = { MCP_RATE_LIMITER: { limit: async () => ({ success: true }) } };

async function post(message) {
  const request = new Request("https://mcp.shiratama-kotone.jp/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(message)
  });
  const response = await worker.fetch(request, env);
  return { response, body: response.status === 202 ? null : await response.json() };
}

test("initialize negotiates the MCP protocol", async () => {
  const { response, body } = await post({
    jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } }
  });
  assert.equal(response.status, 200);
  assert.equal(body.result.serverInfo.name, "shiratama-ai-tools");
});

test("tools/list returns the public tools", async () => {
  const { body } = await post({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.deepEqual(body.result.tools.map(tool => tool.name), [
    "service_info", "homepage_summary", "usage_guidance"
  ]);
});

test("service_info can be called", async () => {
  const { body } = await post({
    jsonrpc: "2.0", id: 3, method: "tools/call",
    params: { name: "service_info", arguments: {} }
  });
  const result = JSON.parse(body.result.content[0].text);
  assert.equal(result.endpoint, "https://mcp.shiratama-kotone.jp/mcp");
});

test("unknown paths are not exposed", async () => {
  const response = await worker.fetch(
    new Request("https://mcp.shiratama-kotone.jp/not-mcp"),
    env
  );
  assert.equal(response.status, 404);
});
