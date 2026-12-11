# Shiratama AI Tools

A shared, read-only MCP server for connecting different AI assistants to public Shiratama services.

- MCP endpoint: https://mcp.shiratama-kotone.jp/mcp
- Source: https://github.com/shiratama-kotone/shiratama-ai-tools
- Runtime: one Cloudflare Worker
- Transport: stateless MCP over Streamable HTTP (JSON responses)

## Request protection

- Approximate burst limiter: 40 MCP POST requests per 60 seconds per Cloudflare location.
- Public homepage summary is cached for five minutes before fetching the homepage again.
- The cache reduces repeated origin fetches and HTML parsing. It does **not** reduce incoming Worker request counts: Cloudflare still counts requests handled by the Worker, including cache hits.
- The Workers Free daily request allowance is shared across every Worker in the Cloudflare account.
- The rate limiter is approximate and local to each Cloudflare location. It is not a strict global daily cap.
- Check actual account-wide usage in Cloudflare Dashboard → Workers & Pages → Analytics.

## Current tools

- `service_info`: server and endpoint metadata.
- `homepage_summary`: public homepage title and description, cached for five minutes.
- `usage_guidance`: explains current usage protections.

## Security

The endpoint currently has no OAuth. Only read-only public information tools are exposed. Do not add private-data access, account actions, or write tools until authentication and authorization are implemented.

## Development

```sh
npm test
npm run check
```

The Worker is deployed as a single service. Add tools to `src/index.js` rather than creating one Worker per feature.
