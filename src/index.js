const SERVER_NAME = "shiratama-ai-tools";
const SERVER_VERSION = "0.1.0";
const MCP_PATH = "/mcp";
const HOMEPAGE_URL = "https://homepage.shiratama-kotone.jp";
const CACHE_TTL_SECONDS = 300;
const ALLOWED_ORIGINS = new Set([
  "https://mcp.shiratama-kotone.jp",
  "https://chatgpt.com",
  "https://chat.openai.com",
  "https://claude.ai",
  "https://claude.com",
  "https://gemini.google.com",
  "http://localhost",
  "http://127.0.0.1"
]);

const tools = [
  {
    name: "service_info",
    description: "Get information about the Shiratama AI Tools MCP server and its endpoint.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }
  },
  {
    name: "homepage_summary",
    description: "Fetch the public homepage title and meta description. Results are cached for five minutes to reduce repeated origin fetches.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }
  },
  {
    name: "usage_guidance",
    description: "Explain this server's request protections and Cloudflare Workers usage considerations.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }
  }
];

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders
    }
  });
}

function rpcResult(id, result) {
  return jsonResponse({ jsonrpc: "2.0", id, result });
}

function rpcError(id, code, message) {
  return jsonResponse({ jsonrpc: "2.0", id, error: { code, message } }, 200);
}

function toolText(value, isError = false) {
  return {
    content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
    ...(isError ? { isError: true } : {})
  };
}

async function getHomepageSummary() {
  const cache = caches.default;
  const cacheKey = new Request("https://mcp.shiratama-kotone.jp/__cache/homepage-summary-v1");
  const cached = await cache.match(cacheKey);
  if (cached) return { ...(await cached.json()), cached: true };

  const response = await fetch(HOMEPAGE_URL, {
    headers: { "User-Agent": "shiratama-ai-tools/0.1.0 (+https://github.com/shiratama-kotone/shiratama-ai-tools)" }
  });
  if (!response.ok) return { ok: false, status: response.status, error: "Homepage request failed" };

  const html = await response.text();
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, " ").trim() ?? null;
  const description = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i)?.[1] ?? null;
  const result = {
    ok: true,
    url: HOMEPAGE_URL,
    title,
    description,
    fetchedAt: new Date().toISOString(),
    cached: false
  };

  await cache.put(cacheKey, new Response(JSON.stringify(result), {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=" + CACHE_TTL_SECONDS
    }
  }));
  return result;
}

async function callTool(name) {
  switch (name) {
    case "service_info":
      return toolText({
        name: SERVER_NAME,
        version: SERVER_VERSION,
        endpoint: "https://mcp.shiratama-kotone.jp/mcp",
        source: "https://github.com/shiratama-kotone/shiratama-ai-tools",
        authentication: "Unauthenticated; currently limited to read-only public information."
      });
    case "homepage_summary":
      return toolText(await getHomepageSummary());
    case "usage_guidance":
      return toolText({
        burstProtection: "Approximate limit of 40 MCP POST requests per 60 seconds per Cloudflare location.",
        cacheTtlSeconds: CACHE_TTL_SECONDS,
        important: [
          "The rate limiter is approximate and local to each Cloudflare location, not a strict global daily cap.",
          "Cloudflare Workers Free daily request allowance is shared by all Workers in the account.",
          "A cache hit inside a Worker still counts as an incoming Worker request. Caching reduces repeated origin fetches and processing, not the daily incoming Worker request count.",
          "Check Workers & Pages analytics in the Cloudflare dashboard for actual account usage."
        ]
      });
    default:
      return toolText("Unknown tool: " + name, true);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname !== "mcp.shiratama-kotone.jp") {
      return new Response("Invalid host", { status: 421 });
    }

    const origin = request.headers.get("Origin");
    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      return new Response("Origin not allowed", { status: 403 });
    }

    const corsHeaders = origin ? {
      "Access-Control-Allow-Origin": origin,
      "Vary": "Origin",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Protocol-Version"
    } : {};

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (url.pathname === "/" && request.method === "GET") {
      return new Response("Shiratama AI Tools MCP server. Connect to /mcp.", {
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...corsHeaders }
      });
    }

    if (url.pathname !== MCP_PATH) return new Response("Not found", { status: 404 });
    if (request.method !== "POST") {
      return new Response("Method not allowed", { status: 405, headers: { Allow: "POST, OPTIONS" } });
    }

    if (env.MCP_RATE_LIMITER) {
      const { success } = await env.MCP_RATE_LIMITER.limit({ key: "all-mcp-clients" });
      if (!success) {
        return jsonResponse({
          error: "Rate limit exceeded. Please retry shortly.",
          retryAfterSeconds: 60
        }, 429, { "Retry-After": "60", ...corsHeaders });
      }
    }

    let message;
    try {
      message = await request.json();
    } catch {
      return rpcError(null, -32700, "Parse error");
    }

    if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
      return rpcError(message?.id ?? null, -32600, "Invalid Request");
    }

    if (message.method === "notifications/initialized" || message.method === "notifications/cancelled") {
      return new Response(null, { status: 202, headers: corsHeaders });
    }

    if (message.method === "initialize") {
      return rpcResult(message.id, {
        protocolVersion: "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        instructions: "Read-only public information tools. No private data or write operations are available."
      });
    }

    if (message.method === "ping") return rpcResult(message.id, {});

    if (message.method === "tools/list") {
      return rpcResult(message.id, { tools });
    }

    if (message.method === "tools/call") {
      const name = message.params?.name;
      if (typeof name !== "string") return rpcError(message.id, -32602, "Missing tool name");
      if (!tools.some(tool => tool.name === name)) {
        return rpcResult(message.id, toolText("Unknown tool: " + name, true));
      }
      try {
        return rpcResult(message.id, await callTool(name));
      } catch (error) {
        return rpcResult(message.id, toolText(error instanceof Error ? error.message : "Tool failed", true));
      }
    }

    return rpcError(message.id ?? null, -32601, "Method not found");
  }
};
