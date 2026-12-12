# Shiratama AI Tools

A shared MCP server for connecting different AI assistants to public Shiratama services and selected cw-bot read-only features.

- MCP endpoint: https://mcp.shiratama-kotone.jp/mcp
- Source: https://github.com/shiratama-kotone/shiratama-ai-tools
- Runtime: one Cloudflare Worker
- Transport: stateless MCP over Streamable HTTP (JSON responses)

## Tools

### Existing
- `service_info`: server and endpoint metadata.
- `homepage_summary`: public homepage title and description, cached for five minutes.
- `usage_guidance`: explains current usage protections.

### Migrated public-data tools
- `wikipedia_search`: Japanese Wikipedia search and short introduction.
- `scratch_user_info`: public Scratch profile summary.
- `chunithm_song_info`: CHUNITHM chart level, constant, notes, artist, genre and BPM.
- `ongeki_song_info`: ONGEKI chart level and constant.

These tools query the upstream public APIs directly. They do not require cw-bot to be running.

### Supabase-backed Discord tools
- `chatwork_room_info`: room metadata and member roles. Requires the `INFO_API_TOKEN` Worker secret.
- `discord_user_level`: a member's XP and level.
- `discord_level_ranking`: XP/level ranking (up to 50 records).
- `discord_server_status`: stored message count and status-channel configuration.
- `discord_dashboard_overview`: stored level totals, top levels and message count.

These tools read cw-bot's existing Supabase tables directly. They require `SUPABASE_URL` (Worker variable), `SUPABASE_SERVICE_ROLE_KEY` (Worker secret), and `MCP_ALLOWED_GUILD_IDS` (comma-separated guild ID allowlist). The service-role key must never be committed or exposed to clients. Only the configured guild IDs can be queried. Live Discord member/channel totals are not available from these database tables and are not fabricated.

### Disabled write tools
- `discord_send_message`
- `discord_send_dm`

Both are deliberately disabled. This MCP endpoint is currently public and has no authenticated caller identity, so enabling message or DM sending would let arbitrary callers send content through the bot. They must remain disabled until OAuth (or equivalent caller authentication), per-caller authorization, and explicit send confirmation are implemented.

## Configuration

Cloudflare Worker secrets/variables required for private integrations:

- `INFO_API_TOKEN` (secret): Chatwork room information access.
- `SUPABASE_URL` (variable): cw-bot Supabase project URL.
- `SUPABASE_SERVICE_ROLE_KEY` (secret): server-side Supabase service-role key. Keep private.
- `MCP_ALLOWED_GUILD_IDS` (variable): comma-separated Discord guild IDs allowed for read access.

Never commit secret values to GitHub or place them in tool arguments.

## Request protection

- Approximate burst limiter: 40 MCP POST requests per 60 seconds per Cloudflare location.
- Public homepage summary is cached for five minutes.
- The cache reduces repeated origin fetches and HTML parsing. It does **not** reduce incoming Worker request counts: Cloudflare still counts requests handled by the Worker, including cache hits.
- The Workers Free daily request allowance is shared across every Worker in the Cloudflare account.
- The rate limiter is approximate and local to each Cloudflare location. It is not a strict global daily cap.
- Check actual account-wide usage in Cloudflare Dashboard → Workers & Pages → Analytics.

## Development

```sh
npm run check
npm test
```

The Worker is deployed as a single service. Add tools to `src/index.js` rather than creating one Worker per feature.
