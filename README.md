# Shiratama AI Tools

A private, single-owner MCP server for connecting the owner's ChatGPT account to selected Shiratama services and cw-bot data.

- MCP endpoint: https://mcp.shiratama-kotone.jp/mcp
- Source: https://github.com/shiratama-kotone/shiratama-ai-tools
- Runtime: one Cloudflare Worker
- Transport: stateless MCP over Streamable HTTP (JSON responses)
- Authentication: OAuth 2.1 authorization-code flow with PKCE, backed by Cloudflare's Workers OAuth Provider.

## Tools

### Existing
- `service_info`: server and endpoint metadata.
- `homepage_summary`: public homepage title and description, cached for five minutes.
- `usage_guidance`: explains current usage protections.

### Public-data lookups (available only after owner OAuth login)
- `wikipedia_search`: Japanese Wikipedia search and short introduction.
- `scratch_user_info`: public Scratch profile summary.
- `chunithm_song_info`: CHUNITHM chart level, constant, notes, artist, genre and BPM.
- `ongeki_song_info`: ONGEKI chart level and constant.

These tools query upstream public APIs directly. They do not require cw-bot to be running.

### Private cw-bot data (available only after owner OAuth login)
- `chatwork_room_info`: room metadata and member roles. Requires the `INFO_API_TOKEN` Worker secret.
- `discord_user_level`: a member's XP and level.
- `discord_level_ranking`: XP/level ranking (up to 50 records).
- `discord_server_status`: stored message count and status-channel configuration.
- `discord_dashboard_overview`: stored level totals, top levels and message count.

Discord tools read cw-bot's existing Supabase tables. They require `SUPABASE_URL` (Worker variable), `SUPABASE_SERVICE_ROLE_KEY` (Worker secret), and `MCP_ALLOWED_GUILD_IDS` (comma-separated guild ID allowlist). The service-role key must never be committed or exposed to clients. Live Discord member/channel totals are not fabricated from tables that do not contain them.

### Disabled write tools
- `discord_send_message`
- `discord_send_dm`

Both remain disabled. OAuth authenticates the owner, but message/DM sending still needs separate explicit confirmation and action-level safeguards before it is enabled.

## Authentication and configuration

The Worker uses one OAuth provider in the same Worker. It does not create a second Worker. OAuth state, clients, grants, access tokens and refresh tokens are stored in a dedicated Cloudflare KV namespace bound as `OAUTH_KV`.

The `/authorize` page shows the requesting MCP client, its domain, redirect host and requested MCP scope. After consent, the browser signs in through GitHub OAuth with PKCE. The callback checks both the immutable GitHub user ID and login against the single allowed owner before issuing an MCP token. The temporary GitHub access token is used only to verify `/user` and is never stored in KV or passed to MCP tools. The GitHub OAuth app requests only the `read:user` scope; it does not request repository access. MCP refresh-token support is granted only when the connecting MCP client requests `offline_access`.

Required GitHub OAuth app settings (set directly in Cloudflare Dashboard → Workers & Pages → shiratama-ai-tools → Settings → Variables and Secrets):

- `GITHUB_CLIENT_ID` (variable): the OAuth app's client ID.
- `GITHUB_CLIENT_SECRET` (secret): the OAuth app's client secret. Keep private.
- GitHub OAuth callback URL: `https://mcp.shiratama-kotone.jp/auth/github/callback`.

Other optional private integration settings:

- `INFO_API_TOKEN` (secret): Chatwork room information access.
- `SUPABASE_URL` (variable): cw-bot Supabase project URL.
- `SUPABASE_SERVICE_ROLE_KEY` (secret): server-side Supabase service-role key. Keep private.
- `MCP_ALLOWED_GUILD_IDS` (variable): comma-separated Discord guild IDs allowed for read access.

Never commit secret values to GitHub or place them in tool arguments. The Worker fails closed if the GitHub OAuth client credentials are not configured.

## Request protection

- OAuth 2.1 authorization-code flow with PKCE S256.
- Owner identity is fixed to one account; API requests must carry an OAuth token with `mcp:read` scope.
- MCP POST requests are rate-limited by client IP at the edge and again for the authenticated owner.
- GitHub sign-in uses state-bound OAuth with PKCE S256; only the owner account ID is accepted.
- Public homepage summary is cached for five minutes. Cache hits still count as incoming Worker requests.
- The Workers Free daily request allowance is shared across every Worker in the Cloudflare account.
- The rate limiter is approximate and local to each Cloudflare location. It is not a strict global daily cap.
- Check actual account-wide usage in Cloudflare Dashboard → Workers & Pages → Analytics.

## Development

```sh
npm install
npm run check
npm test
npm run build
```

`src/index.js` wires OAuth and CORS. Add or update MCP tools in `src/core.js`; authorization UI is in `src/auth.js`. The build bundles the OAuth provider into `dist/worker.js` while leaving Cloudflare's `cloudflare:workers` runtime module external.
