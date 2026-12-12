const SERVER_NAME = "shiratama-ai-tools";
const SERVER_VERSION = "0.2.0";
const MCP_PATH = "/mcp";
const HOMEPAGE_URL = "https://homepage.shiratama-kotone.jp";
const CACHE_TTL_SECONDS = 300;
const ALLOWED_ORIGINS = new Set([
  "https://mcp.shiratama-kotone.jp", "https://chatgpt.com",
  "https://chat.openai.com", "https://claude.ai", "https://claude.com",
  "https://gemini.google.com", "http://localhost", "http://127.0.0.1"
]);

const tools = [
  { name: "service_info", description: "Get information about this MCP server.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "homepage_summary", description: "Fetch the public homepage title and description.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "usage_guidance", description: "Explain request protections and usage considerations.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "chatwork_room_info", description: "Get a Chatwork room's public metadata and member roles. Requires INFO_API_TOKEN configured as a Worker secret. Only returns data for rooms the configured token can access.", inputSchema: { type: "object", properties: { room_id: { type: "string", description: "Chatwork room ID" } }, required: ["room_id"], additionalProperties: false } },
  { name: "wikipedia_search", description: "Search Japanese Wikipedia and return a short plain-text introduction and article URL.", inputSchema: { type: "object", properties: { query: { type: "string", minLength: 1, maxLength: 120 } }, required: ["query"], additionalProperties: false } },
  { name: "scratch_user_info", description: "Get a public Scratch user profile summary.", inputSchema: { type: "object", properties: { username: { type: "string", minLength: 1, maxLength: 100 } }, required: ["username"], additionalProperties: false } },
  { name: "discord_user_level", description: "Get a member's XP and level from cw-bot's Supabase database. Requires SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and MCP_ALLOWED_GUILD_IDS Worker configuration.", inputSchema: { type: "object", properties: { guild_id: { type: "string" }, user_id: { type: "string" } }, required: ["guild_id", "user_id"], additionalProperties: false } },
  { name: "discord_level_ranking", description: "Get the XP/level ranking for an allowed Discord server from Supabase.", inputSchema: { type: "object", properties: { guild_id: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 50 } }, required: ["guild_id"], additionalProperties: false } },
  { name: "discord_server_status", description: "Get stored Discord message counts and configured status channels from Supabase. Live member/channel totals are not inferred.", inputSchema: { type: "object", properties: { guild_id: { type: "string" } }, required: ["guild_id"], additionalProperties: false } },
  { name: "chunithm_song_info", description: "Search CHUNITHM songs and get chart level, constant, notes, artist, genre and BPM.", inputSchema: { type: "object", properties: { song: { type: "string", minLength: 1, maxLength: 120 }, difficulty: { type: "string", enum: ["BASIC", "ADVANCED", "EXPERT", "MASTER", "ULTIMA"] } }, required: ["song", "difficulty"], additionalProperties: false } },
  { name: "ongeki_song_info", description: "Search ONGEKI songs and get chart level and constant.", inputSchema: { type: "object", properties: { song: { type: "string", minLength: 1, maxLength: 120 }, difficulty: { type: "string", enum: ["BASIC", "ADVANCED", "EXPERT", "MASTER", "LUNATIC"] } }, required: ["song", "difficulty"], additionalProperties: false } },
  { name: "discord_dashboard_overview", description: "Get an overview of stored Discord level and message-count data from Supabase.", inputSchema: { type: "object", properties: { guild_id: { type: "string" } }, required: ["guild_id"], additionalProperties: false } },
  { name: "discord_send_message", description: "DISABLED: sending messages is not enabled on this public MCP endpoint. It will remain disabled until authenticated caller identity and explicit authorization are implemented.", inputSchema: { type: "object", properties: { channel_id: { type: "string" }, content: { type: "string" } }, required: ["channel_id", "content"], additionalProperties: false } },
  { name: "discord_send_dm", description: "DISABLED: sending DMs is not enabled on this public MCP endpoint. It will remain disabled until authenticated caller identity and explicit authorization are implemented.", inputSchema: { type: "object", properties: { user_id: { type: "string" }, content: { type: "string" } }, required: ["user_id", "content"], additionalProperties: false } }
];

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extraHeaders } });
}
function rpcResult(id, result) { return jsonResponse({ jsonrpc: "2.0", id, result }); }
function rpcError(id, code, message) { return jsonResponse({ jsonrpc: "2.0", id, error: { code, message } }, 200); }
function toolText(value, isError = false) {
  return { content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }], ...(isError ? { isError: true } : {}) };
}
function requiredString(value, name, max = 200) {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error(name + " must be a non-empty string (max " + max + " characters)");
  return value.trim();
}
async function fetchJson(url, options = {}) {
  const response = await fetch(url, { signal: AbortSignal.timeout(12000), ...options });
  if (!response.ok) throw new Error("Upstream request failed (HTTP " + response.status + ")");
  return response.json();
}
async function getHomepageSummary() {
  const cache = caches.default;
  const key = new Request("https://mcp.shiratama-kotone.jp/__cache/homepage-summary-v2");
  const cached = await cache.match(key);
  if (cached) return { ...(await cached.json()), cached: true };
  const response = await fetch(HOMEPAGE_URL);
  if (!response.ok) return { ok: false, status: response.status };
  const html = await response.text();
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, " ").trim() ?? null;
  const description = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i)?.[1] ?? null;
  const result = { ok: true, url: HOMEPAGE_URL, title, description, fetchedAt: new Date().toISOString(), cached: false };
  await cache.put(key, new Response(JSON.stringify(result), { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=" + CACHE_TTL_SECONDS } }));
  return result;
}
function normalizeSong(s) {
  return String(s || "").toLowerCase().replace(/[\s\u3000]+/g, "").replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
}
async function getChunithmSong(songName, difficulty) {
  const data = await fetchJson("https://static.chunisupport.net/v1/songs.json");
  const list = Array.isArray(data) ? data : data?.songs;
  if (!Array.isArray(list)) throw new Error("CHUNITHM song data format was unexpected");
  const q = normalizeSong(songName);
  const song = list.find(s => s.id === songName) || list.find(s => normalizeSong(s.title) === q) || list.find(s => normalizeSong(s.title).includes(q) || normalizeSong(s.reading).includes(q));
  if (!song) return { found: false, query: songName };
  const chart = song.charts?.[difficulty];
  if (!chart) return { found: true, title: song.title, difficulty, chartAvailable: false };
  const c = chart.const;
  const level = typeof c === "number" ? (Math.round(c * 10) % 10 >= 5 ? Math.floor(c) + "+" : String(Math.floor(c))) : "不明";
  return { found: true, title: song.title, artist: song.artist || null, genre: song.genre || null, bpm: song.bpm ?? null, difficulty, level, constant: typeof c === "number" ? c.toFixed(1) + (chart.is_const_unknown ? " (unconfirmed)" : "") : null, notes: chart.notes ?? null, notesDesigner: chart.notes_designer ?? null, jacket: song.jacket ? "https://image.chunisupport.net/jackets/chunithm/" + encodeURIComponent(song.jacket) + ".webp" : null };
}
async function getOngekiSong(songName, difficulty) {
  const data = await fetchJson("https://reiwa.f5.si/ongeki_all.json");
  if (!Array.isArray(data)) throw new Error("ONGEKI song data format was unexpected");
  const map = new Map();
  for (const e of data) {
    const id = e?.meta?.id;
    if (id == null || !e.meta) continue;
    const key = String(id);
    const cur = map.get(key);
    if (!cur) map.set(key, { id: key, meta: e.meta, data: { ...(e.data || {}) }, imgs: Object.fromEntries(Object.keys(e.data || {}).map(k => [k, e.meta.img])) });
    else {
      Object.assign(cur.data, e.data || {});
      Object.assign(cur.imgs, Object.fromEntries(Object.keys(e.data || {}).map(k => [k, e.meta.img])));
    }
  }
  const songs = [...map.values()];
  const q = normalizeSong(songName);
  const song = songs.find(s => s.id === songName) || songs.find(s => normalizeSong(s.meta.title) === q) || songs.find(s => normalizeSong(s.meta.title).includes(q));
  if (!song) return { found: false, query: songName };
  const diffKey = { BASIC: "BAS", ADVANCED: "ADV", EXPERT: "EXP", MASTER: "MAS", LUNATIC: "LUN" }[difficulty];
  const chart = song.data?.[diffKey];
  if (!chart) return { found: true, title: song.meta.title, difficulty, chartAvailable: false };
  const unknown = chart.is_const_unknown === 1 || chart.is_const_unknown === true || chart.is_const_unknown === "1";
  const img = song.imgs?.[diffKey] || song.meta.img;
  return { found: true, title: song.meta.title, artist: song.meta.artist || null, genre: song.meta.genre || null, difficulty, level: chart.level ?? null, constant: typeof chart.const === "number" ? chart.const.toFixed(1) + (unknown ? " (unconfirmed)" : "") : null, jacket: img ? "https://reiwa.f5.si/jackets/ongeki/" + encodeURIComponent(img) + ".webp" : null };
}
async function supabaseGet(env, table, query) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Supabase未設定: SUPABASE_URLとSUPABASE_SERVICE_ROLE_KEYをWorkerに設定してね");
  }
  const url = new URL(String(env.SUPABASE_URL).replace(/\/$/, "") + "/rest/v1/" + table);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
  const response = await fetch(url, {
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY,
      Accept: "application/json"
    },
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error("Supabase request failed (HTTP " + response.status + ")");
  return response.json();
}
function allowedGuild(env, value) {
  const guildId = requiredString(value, "guild_id", 22);
  if (!/^\d{15,22}$/.test(guildId)) throw new Error("guild_id must be a valid Discord snowflake");
  const allowlist = String(env.MCP_ALLOWED_GUILD_IDS || "").split(",").map(x => x.trim()).filter(Boolean);
  if (!allowlist.includes(guildId)) throw new Error("このguild_idはMCPからの参照が許可されていないよ");
  return guildId;
}
async function getDiscordUserLevel(env, args) {
  const guildId = allowedGuild(env, args.guild_id);
  const userId = requiredString(args.user_id, "user_id", 22);
  if (!/^\d{15,22}$/.test(userId)) throw new Error("user_id must be a valid Discord snowflake");
  const rows = await supabaseGet(env, "discord_levels", {
    select: "guild_id,user_id,xp,level,updated_at",
    guild_id: "eq." + guildId, user_id: "eq." + userId, limit: 1
  });
  return rows[0] || { guild_id: guildId, user_id: userId, xp: 0, level: 0, notFound: true };
}
async function getDiscordLevelRanking(env, args) {
  const guildId = allowedGuild(env, args.guild_id);
  const limit = Math.min(50, Math.max(1, Number.isInteger(args.limit) ? args.limit : 10));
  return supabaseGet(env, "discord_levels", {
    select: "user_id,xp,level,updated_at", guild_id: "eq." + guildId,
    order: "xp.desc,level.desc", limit
  });
}
async function getDiscordServerStatus(env, args) {
  const guildId = allowedGuild(env, args.guild_id);
  const [counts, settings, channels] = await Promise.all([
    supabaseGet(env, "discord_message_counts", { select: "guild_id,count", guild_id: "eq." + guildId, limit: 1 }),
    supabaseGet(env, "server_status_channels", { select: "guild_id,category_id,total_members_ch,members_ch,bots_ch,channels_ch,roles_ch,total_messages_ch,private_ch,updated_at", guild_id: "eq." + guildId, limit: 1 }),
    supabaseGet(env, "guild_channels", { select: "channel_type,channel_id,updated_at", guild_id: "eq." + guildId, limit: 100 })
  ]);
  return {
    guild_id: guildId,
    observed_message_count: Number(counts[0]?.count || 0),
    status_channel_configuration: settings[0] || null,
    configured_channels: channels,
    note: "Member/bot/channel/role counts are not live values in these tables; this result reports stored configuration only."
  };
}
async function getDiscordDashboardOverview(env, args) {
  const guildId = allowedGuild(env, args.guild_id);
  const [levels, messages, status] = await Promise.all([
    supabaseGet(env, "discord_levels", { select: "user_id,xp,level", guild_id: "eq." + guildId, order: "xp.desc", limit: 1000 }),
    supabaseGet(env, "discord_message_counts", { select: "count", guild_id: "eq." + guildId, limit: 1 }),
    supabaseGet(env, "server_status_channels", { select: "updated_at", guild_id: "eq." + guildId, limit: 1 })
  ]);
  return {
    guild_id: guildId,
    tracked_level_users: levels.length,
    total_xp: levels.reduce((sum, row) => sum + Number(row.xp || 0), 0),
    highest_level: levels.reduce((max, row) => Math.max(max, Number(row.level || 0)), 0),
    top_levels: levels.slice(0, 10),
    observed_message_count: Number(messages[0]?.count || 0),
    status_configuration_updated_at: status[0]?.updated_at || null
  };
}
async function callTool(name, args = {}, env = {}) {
  switch (name) {
    case "service_info": return toolText({ name: SERVER_NAME, version: SERVER_VERSION, endpoint: "https://mcp.shiratama-kotone.jp/mcp", source: "https://github.com/shiratama-kotone/shiratama-ai-tools", authentication: "Public read-only tools; message sending and DMs are disabled." });
    case "homepage_summary": return toolText(await getHomepageSummary());
    case "usage_guidance": return toolText({ burstProtection: "Approximate limit of 40 MCP POST requests per 60 seconds per Cloudflare location.", cacheTtlSeconds: CACHE_TTL_SECONDS, important: ["Rate limiting is approximate and location-local.", "The Cloudflare Workers Free daily request allowance is shared across Workers in the account.", "Cache hits still count as incoming Worker requests."] });
    case "wikipedia_search": {
      const query = requiredString(args.query, "query", 120);
      const sr = await fetchJson("https://ja.wikipedia.org/w/api.php?" + new URLSearchParams({ action: "opensearch", format: "json", search: query, limit: "1", namespace: "0", redirects: "resolve" }), { headers: { "User-Agent": "shiratama-ai-tools/0.2.0 (https://github.com/shiratama-kotone/shiratama-ai-tools)" } });
      if (!sr?.[1]?.length) return toolText({ found: false, query });
      const title = sr[1][0], url = sr[3][0];
      const detail = await fetchJson("https://ja.wikipedia.org/w/api.php?" + new URLSearchParams({ action: "query", format: "json", prop: "extracts", exintro: "1", explaintext: "1", titles: title, redirects: "1" }), { headers: { "User-Agent": "shiratama-ai-tools/0.2.0" } });
      const pages = detail?.query?.pages || {};
      const page = Object.values(pages)[0];
      return toolText({ found: !!page?.extract, title, url, extract: page?.extract ? page.extract.slice(0, 500) : null });
    }
    case "scratch_user_info": {
      const username = requiredString(args.username, "username", 100);
      const user = await fetchJson("https://api.scratch.mit.edu/users/" + encodeURIComponent(username));
      return toolText({ username: user.username, id: user.id, joined: user.history?.joined ?? null, bio: user.profile?.bio || "", status: user.profile?.status || "", profileUrl: "https://scratch.mit.edu/users/" + encodeURIComponent(user.username) + "/" });
    }
    case "chatwork_room_info": {
      const room = requiredString(args.room_id, "room_id", 30);
      if (!/^\d+$/.test(room)) throw new Error("room_id must contain digits only");
      if (!env.INFO_API_TOKEN) throw new Error("INFO_API_TOKEN is not configured as a Cloudflare Worker secret.");
      const headers = { "X-ChatWorkToken": env.INFO_API_TOKEN };
      const [info, members] = await Promise.all([
        fetchJson("https://api.chatwork.com/v2/rooms/" + room, { headers }),
        fetchJson("https://api.chatwork.com/v2/rooms/" + room + "/members", { headers })
      ]);
      return toolText({ id: info.room_id, name: info.name, type: info.type, description: info.description || "", memberCount: members.length, admins: members.filter(m => m.role === "admin").map(m => ({ id: m.account_id, name: m.name })), members: members.map(m => ({ id: m.account_id, name: m.name, role: m.role })), fileCount: info.file_num ?? null, messageCount: info.message_num ?? null });
    }
    case "chunithm_song_info": return toolText(await getChunithmSong(requiredString(args.song, "song", 120), requiredString(args.difficulty, "difficulty", 20).toUpperCase()));
    case "ongeki_song_info": return toolText(await getOngekiSong(requiredString(args.song, "song", 120), requiredString(args.difficulty, "difficulty", 20).toUpperCase()));
    case "discord_user_level": return toolText(await getDiscordUserLevel(env, args));
    case "discord_level_ranking": return toolText(await getDiscordLevelRanking(env, args));
    case "discord_server_status": return toolText(await getDiscordServerStatus(env, args));
    case "discord_dashboard_overview": return toolText(await getDiscordDashboardOverview(env, args));
    case "discord_send_message":
    case "discord_send_dm":
      return toolText({ enabled: false, reason: "送信系ツールは現在の公開MCPでは無効。OAuth等で呼び出し元を認証し、送信権限を確認できるようにしてから有効化するよ。" }, true);
    default: return toolText("Unknown tool: " + name, true);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname !== "mcp.shiratama-kotone.jp") return new Response("Invalid host", { status: 421 });
    const origin = request.headers.get("Origin");
    if (origin && !ALLOWED_ORIGINS.has(origin)) return new Response("Origin not allowed", { status: 403 });
    const cors = origin ? { "Access-Control-Allow-Origin": origin, "Vary": "Origin", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Protocol-Version, Authorization" } : {};
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (url.pathname === "/" && request.method === "GET") return new Response("Shiratama AI Tools MCP server. Connect to /mcp.", { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...cors } });
    if (url.pathname !== MCP_PATH) return new Response("Not found", { status: 404 });
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST, OPTIONS" } });
    if (env.MCP_RATE_LIMITER) {
      const { success } = await env.MCP_RATE_LIMITER.limit({ key: "all-mcp-clients" });
      if (!success) return jsonResponse({ error: "Rate limit exceeded. Please retry shortly.", retryAfterSeconds: 60 }, 429, { "Retry-After": "60", ...cors });
    }
    let message;
    try { message = await request.json(); } catch { return rpcError(null, -32700, "Parse error"); }
    if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") return rpcError(message?.id ?? null, -32600, "Invalid Request");
    if (message.method === "notifications/initialized" || message.method === "notifications/cancelled") return new Response(null, { status: 202, headers: cors });
    if (message.method === "initialize") return rpcResult(message.id, { protocolVersion: "2025-06-18", capabilities: { tools: { listChanged: false } }, serverInfo: { name: SERVER_NAME, version: SERVER_VERSION }, instructions: "Read-only public information tools. Chatwork/Discord private data requires configured credentials. Discord message sending and DMs are disabled." });
    if (message.method === "ping") return rpcResult(message.id, {});
    if (message.method === "tools/list") return rpcResult(message.id, { tools });
    if (message.method === "tools/call") {
      const name = message.params?.name;
      if (typeof name !== "string") return rpcError(message.id, -32602, "Missing tool name");
      if (!tools.some(tool => tool.name === name)) return rpcResult(message.id, toolText("Unknown tool: " + name, true));
      try { return rpcResult(message.id, await callTool(name, message.params?.arguments || {}, env)); }
      catch (error) { return rpcResult(message.id, toolText(error instanceof Error ? error.message : "Tool failed", true)); }
    }
    return rpcError(message.id ?? null, -32601, "Method not found");
  }
};
