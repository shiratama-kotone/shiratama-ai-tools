import test from "node:test";
import assert from "node:assert/strict";
import { handleMcp, tools } from "../src/core.js";
import { defaultHandler } from "../src/auth.js";

const env = { MCP_RATE_LIMITER: { limit: async () => ({ success: true }) } };
const ownerProps = { userId: "owner" };
const readAuth = { scope: ["mcp:read"] };

async function post(message, options = {}) {
  const request = new Request("https://mcp.shiratama-kotone.jp/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    body: JSON.stringify(message)
  });
  const response = await handleMcp(request, options.env || env, Object.hasOwn(options, "props") ? options.props : ownerProps, Object.hasOwn(options, "auth") ? options.auth : readAuth);
  return { response, body: response.status === 202 ? null : response.headers.get("content-type")?.includes("application/json") ? await response.json() : await response.text() };
}

function oauthMock(overrides = {}) {
  const calls = { begin: 0, approve: 0, deny: 0, upstream: 0, finish: 0, complete: 0 };
  const helpers = {
    parseAuthRequest: async () => ({ clientId: "test-client", scope: ["mcp:read"], redirectUri: "https://chatgpt.com/callback", state: "client-state", issuer: "https://mcp.shiratama-kotone.jp" }),
    describeConsent: async () => ({ clientName: "ChatGPT", clientDomain: "chatgpt.com", redirectHost: "chatgpt.com", redirectIsLoopback: false, scope: ["mcp:read"] }),
    beginConsent: async () => { calls.begin++; return { handle: "consent-handle", headers: new Headers({ "Set-Cookie": "oauth-consent=test; Secure; HttpOnly; SameSite=Lax" }) }; },
    approveConsent: async (_request, handle, options) => { calls.approve++; assert.equal(handle, "consent-handle"); assert.ok(options.scope.includes("mcp:read")); return { request: { clientId: "test-client", scope: options.scope, redirectUri: "https://chatgpt.com/callback", state: "client-state", issuer: "https://mcp.shiratama-kotone.jp" }, headers: new Headers() }; },
    denyConsent: async (_request, handle) => { calls.deny++; assert.equal(handle, "consent-handle"); return { redirectTo: "https://chatgpt.com/callback?error=access_denied", headers: new Headers() }; },
    beginUpstream: async (_request, options) => { calls.upstream++; assert.ok(options.data.verifier.length >= 43); return { state: "github-state", headers: options.headers }; },
    finishUpstream: async () => { calls.finish++; return { request: { clientId: "test-client", scope: ["mcp:read"], redirectUri: "https://chatgpt.com/callback", state: "client-state", issuer: "https://mcp.shiratama-kotone.jp" }, data: { verifier: "test-verifier" }, headers: new Headers() }; },
    completeAuthorization: async options => { calls.complete++; assert.equal(options.userId, "owner"); assert.deepEqual(options.props, { userId: "owner", githubId: 190243834, githubLogin: "shiratama-kotone" }); return { redirectTo: "https://chatgpt.com/callback?code=example" }; },
    ...overrides
  };
  return { helpers, calls };
}

function authorizeRequest(method = "GET", form = null) {
  return new Request("https://mcp.shiratama-kotone.jp/authorize?client_id=test-client", {
    method,
    ...(form ? { body: form } : {})
  });
}

function callbackRequest(query = "code=github-code&state=github-state") {
  return new Request(`https://mcp.shiratama-kotone.jp/auth/github/callback?${query}`);
}

const githubEnv = { ...env, GITHUB_CLIENT_ID: "test-client-id", GITHUB_CLIENT_SECRET: "test-client-secret" };

test("initialize negotiates the MCP protocol for the owner", async () => {
  const { response, body } = await post({
    jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } }
  });
  assert.equal(response.status, 200);
  assert.equal(body.result.serverInfo.name, "shiratama-ai-tools");
  assert.match(body.result.instructions, /OAuth-protected/);
});

test("tools/list includes selected cw-bot tools", async () => {
  const { body } = await post({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  const names = body.result.tools.map(tool => tool.name);
  for (const name of [
    "chatwork_room_info", "wikipedia_search", "scratch_user_info",
    "discord_user_level", "discord_level_ranking", "discord_server_status", "chunithm_song_info",
    "ongeki_song_info", "discord_dashboard_overview", "discord_send_message", "discord_send_dm"
  ]) assert.ok(names.includes(name), name);
  assert.equal(names.length, tools.length);
});

test("service_info can be called", async () => {
  const { body } = await post({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "service_info", arguments: {} } });
  const result = JSON.parse(body.result.content[0].text);
  assert.equal(result.endpoint, "https://mcp.shiratama-kotone.jp/mcp");
  assert.match(result.authentication, /OAuth/);
});

test("write tools remain disabled", async () => {
  const { body } = await post({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "discord_send_dm", arguments: { user_id: "123456789012345678", content: "test" } } });
  assert.equal(body.result.isError, true);
  assert.match(body.result.content[0].text, /無効/);
});

test("unknown paths are not exposed", async () => {
  const response = await handleMcp(new Request("https://mcp.shiratama-kotone.jp/not-mcp"), env, ownerProps, readAuth);
  assert.equal(response.status, 404);
});

test("requests without the owner identity are rejected", async () => {
  const { response } = await post({ jsonrpc: "2.0", id: 6, method: "tools/list" }, { props: null });
  assert.equal(response.status, 403);
});

test("requests without the read scope are rejected", async () => {
  const { response } = await post({ jsonrpc: "2.0", id: 7, method: "tools/list" }, { auth: { scope: [] } });
  assert.equal(response.status, 403);
});

test("Discord database tools require an explicit guild allowlist", async () => {
  const { body } = await post({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "discord_user_level", arguments: { guild_id: "1357745161907470336", user_id: "123456789012345678" } } });
  assert.equal(body.result.isError, true);
  assert.match(body.result.content[0].text, /許可されていない/);
});

test("authorization page identifies the MCP client before GitHub sign-in", async () => {
  const { helpers, calls } = oauthMock();
  const response = await defaultHandler.fetch(authorizeRequest(), { ...githubEnv, OAUTH_PROVIDER: helpers });
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /ChatGPT/);
  assert.match(html, /chatgpt\.com/);
  assert.match(html, /shiratama-kotone/);
  assert.match(html, /GitHubで認証/);
  assert.doesNotMatch(html, /password/);
  assert.equal(calls.begin, 1);
});

test("approval starts a GitHub OAuth flow with PKCE and owner login hint", async () => {
  const { helpers, calls } = oauthMock();
  const form = new FormData();
  form.set("handle", "consent-handle");
  form.set("decision", "approve");
  form.set("scope", "mcp:read");
  const response = await defaultHandler.fetch(authorizeRequest("POST", form), { ...githubEnv, OAUTH_PROVIDER: helpers });
  const redirect = new URL(response.headers.get("Location"));
  assert.equal(response.status, 302);
  assert.equal(redirect.origin, "https://github.com");
  assert.equal(redirect.pathname, "/login/oauth/authorize");
  assert.equal(redirect.searchParams.get("client_id"), "test-client-id");
  assert.equal(redirect.searchParams.get("login"), "shiratama-kotone");
  assert.equal(redirect.searchParams.get("allow_signup"), "false");
  assert.equal(redirect.searchParams.get("code_challenge_method"), "S256");
  assert.match(redirect.searchParams.get("code_challenge"), /^[A-Za-z0-9_-]{43}$/);
  assert.equal(redirect.searchParams.get("state"), "github-state");
  assert.equal(calls.approve, 1);
  assert.equal(calls.upstream, 1);
});

test("authorization can be denied without GitHub sign-in", async () => {
  const { helpers, calls } = oauthMock();
  const form = new FormData();
  form.set("handle", "consent-handle");
  form.set("decision", "deny");
  const response = await defaultHandler.fetch(authorizeRequest("POST", form), { ...githubEnv, OAUTH_PROVIDER: helpers });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("Location"), "https://chatgpt.com/callback?error=access_denied");
  assert.equal(calls.deny, 1);
  assert.equal(calls.approve, 0);
});

test("callback exchanges GitHub code and grants MCP only to the registered owner", async () => {
  const { helpers, calls } = oauthMock();
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url: String(url), init });
    if (String(url) === "https://github.com/login/oauth/access_token") {
      const body = new URLSearchParams(init.body);
      assert.equal(body.get("code"), "github-code");
      assert.equal(body.get("code_verifier"), "test-verifier");
      assert.equal(body.get("client_secret"), "test-client-secret");
      return Response.json({ access_token: "temporary-github-token", token_type: "bearer", scope: "read:user" });
    }
    if (String(url) === "https://api.github.com/user") {
      assert.equal(init.headers.Authorization, "Bearer temporary-github-token");
      return Response.json({ id: 190243834, login: "shiratama-kotone" });
    }
    throw new Error("Unexpected URL");
  };
  try {
    const response = await defaultHandler.fetch(callbackRequest(), { ...githubEnv, OAUTH_PROVIDER: helpers });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("Location"), "https://chatgpt.com/callback?code=example");
    assert.equal(calls.finish, 1);
    assert.equal(calls.complete, 1);
    assert.equal(requests.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("callback rejects a different GitHub account", async () => {
  const { helpers, calls } = oauthMock();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    if (String(url) === "https://github.com/login/oauth/access_token") return Response.json({ access_token: "temporary-token" });
    if (String(url) === "https://api.github.com/user") return Response.json({ id: 123456, login: "someone-else" });
    throw new Error("Unexpected URL");
  };
  try {
    const response = await defaultHandler.fetch(callbackRequest(), { ...githubEnv, OAUTH_PROVIDER: helpers });
    const redirect = new URL(response.headers.get("Location"));
    assert.equal(response.status, 302);
    assert.equal(redirect.searchParams.get("error"), "access_denied");
    assert.equal(redirect.searchParams.get("state"), "client-state");
    assert.equal(redirect.searchParams.get("iss"), "https://mcp.shiratama-kotone.jp");
    assert.equal(calls.complete, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("callback handles a cancelled GitHub login", async () => {
  const { helpers, calls } = oauthMock();
  const response = await defaultHandler.fetch(callbackRequest("error=access_denied&state=github-state"), { ...githubEnv, OAUTH_PROVIDER: helpers });
  const redirect = new URL(response.headers.get("Location"));
  assert.equal(response.status, 302);
  assert.equal(redirect.searchParams.get("error"), "access_denied");
  assert.equal(calls.finish, 1);
  assert.equal(calls.complete, 0);
});

test("GitHub callback fails closed when secrets are missing", async () => {
  const { helpers } = oauthMock();
  const response = await defaultHandler.fetch(callbackRequest(), { ...env, OAUTH_PROVIDER: helpers });
  assert.equal(response.status, 503);
});
