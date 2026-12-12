import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const env = { MCP_RATE_LIMITER: { limit: async () => ({ success: true }) } };

async function post(message, headers = {}) {
  const request = new Request("https://mcp.shiratama-kotone.jp/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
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

test("tools/list includes selected cw-bot tools", async () => {
  const { body } = await post({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  const names = body.result.tools.map(tool => tool.name);
  for (const name of [
    "chatwork_room_info", "wikipedia_search", "scratch_user_info",
    "discord_user_level", "discord_level_ranking", "discord_server_status", "chunithm_song_info",
    "ongeki_song_info", "discord_dashboard_overview",
    "discord_send_message", "discord_send_dm"
  ]) assert.ok(names.includes(name), name);
});

test("service_info can be called", async () => {
  const { body } = await post({
    jsonrpc: "2.0", id: 3, method: "tools/call",
    params: { name: "service_info", arguments: {} }
  });
  const result = JSON.parse(body.result.content[0].text);
  assert.equal(result.endpoint, "https://mcp.shiratama-kotone.jp/mcp");
});

test("write tools remain disabled on the public endpoint", async () => {
  const { body } = await post({
    jsonrpc: "2.0", id: 4, method: "tools/call",
    params: { name: "discord_send_dm", arguments: { user_id: "123456789012345678", content: "test" } }
  });
  assert.equal(body.result.isError, true);
  assert.match(body.result.content[0].text, /無効/);
});

test("unknown paths are not exposed", async () => {
  const response = await worker.fetch(
    new Request("https://mcp.shiratama-kotone.jp/not-mcp"),
    env
  );
  assert.equal(response.status, 404);
});

test("Discord database tools require an explicit guild allowlist", async () => {
  const { body } = await post({
    jsonrpc: "2.0", id: 5, method: "tools/call",
    params: { name: "discord_user_level", arguments: { guild_id: "1357745161907470336", user_id: "123456789012345678" } }
  });
  assert.equal(body.result.isError, true);
  assert.match(body.result.content[0].text, /許可されていない/);
});
