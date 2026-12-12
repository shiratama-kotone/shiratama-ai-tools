import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { handleMcp } from "./core.js";
import { defaultHandler } from "./auth.js";

const HOST = "mcp.shiratama-kotone.jp";
const MCP_PATH = "/mcp";
const ALLOWED_ORIGINS = new Set([
  "https://mcp.shiratama-kotone.jp", "https://chatgpt.com",
  "https://chat.openai.com", "https://claude.ai", "https://claude.com",
  "https://gemini.google.com", "http://localhost", "http://127.0.0.1"
]);

const provider = new OAuthProvider({
  apiRoute: MCP_PATH,
  apiHandler: {
    async fetch(request, env, ctx) {
      return handleMcp(request, env, ctx.props, ctx.auth);
    }
  },
  defaultHandler,
  authorizeEndpoint: "/authorize",
  tokenEndpoint: "/oauth/token",
  clientRegistrationEndpoint: "/oauth/register",
  scopesSupported: ["mcp:read", "offline_access"],
  requiredScopes: ["mcp:read"],
  clientIdMetadataDocumentEnabled: true,
  resourceMetadata: {
    resource: "https://mcp.shiratama-kotone.jp/mcp",
    authorization_servers: ["https://mcp.shiratama-kotone.jp"],
    resource_name: "Shiratama AI Tools"
  }
});

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.hostname !== HOST) return new Response("Invalid host", { status: 421 });
    const origin = request.headers.get("Origin");
    if (origin && !ALLOWED_ORIGINS.has(origin)) return new Response("Origin not allowed", { status: 403 });
    const cors = origin ? {
      "Access-Control-Allow-Origin": origin,
      "Vary": "Origin",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Protocol-Version, Authorization"
    } : {};
    if (request.method === "OPTIONS" && url.pathname === MCP_PATH) return new Response(null, { status: 204, headers: cors });
    if (url.pathname === MCP_PATH && request.method === "POST" && env.MCP_RATE_LIMITER) {
      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      const { success } = await env.MCP_RATE_LIMITER.limit({ key: "mcp-edge:" + ip });
      if (!success) {
        const limited = new Response(JSON.stringify({ error: "Rate limit exceeded. Please retry shortly.", retryAfterSeconds: 60 }), {
          status: 429,
          headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Retry-After": "60" }
        });
        if (!origin) return limited;
        const headers = new Headers(limited.headers);
        for (const [name, value] of Object.entries(cors)) headers.set(name, value);
        return new Response(limited.body, { status: limited.status, headers });
      }
    }
    const response = await provider.fetch(request, env, ctx);
    if (!origin) return response;
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(cors)) headers.set(name, value);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
};
