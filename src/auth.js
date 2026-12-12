const OWNER_GITHUB_ID = 190243834;
const OWNER_GITHUB_LOGIN = "shiratama-kotone";
const GITHUB_CALLBACK_PATH = "/auth/github/callback";
const MCP_SCOPE = "mcp:read";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);
}

function pageResponse(html, status = 200, baseHeaders = {}) {
  const headers = new Headers(baseHeaders);
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  return new Response(html, { status, headers });
}

function renderAuthorizationPage(request, details, handle, errorMessage = "") {
  const url = new URL(request.url);
  const action = escapeHtml(url.pathname + url.search);
  const name = escapeHtml(details.clientName);
  const domain = details.clientDomain
    ? `公開元ドメイン: <strong>${escapeHtml(details.clientDomain)}</strong>`
    : "公開元ドメインは確認できていないよ";
  const redirectWarning = details.redirectIsLoopback
    ? `<p class="warning">接続先はこの端末内のアプリ（localhost）だよ。自分で起動したアプリの場合だけ許可してね。</p>`
    : "";
  const scopes = (Array.isArray(details.scope) ? details.scope : []).filter(scope => scope === MCP_SCOPE || scope === "offline_access");
  const scopeText = scopes.length ? scopes.map(escapeHtml).join(", ") : "許可できる権限がないよ";
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Shiratama AI Tools 認証</title><style>body{font-family:system-ui,sans-serif;max-width:560px;margin:40px auto;padding:0 20px;color:#333}main{border:1px solid #ddd;border-radius:14px;padding:24px}button{padding:11px 18px;border:0;border-radius:8px;font:inherit;cursor:pointer;margin:12px 8px 0 0}.approve{background:#ffc1e0}.deny{background:#eee}.error,.warning{color:#a22}.muted{color:#666;font-size:.92rem}</style></head><body><main><h1>Shiratama AI Tools</h1><h2>${name} からの接続</h2><p>${domain}</p><p>認証コードの接続先: <strong>${escapeHtml(details.redirectHost)}</strong></p>${redirectWarning}<p>要求されている権限: <strong>${scopeText}</strong></p><p class="muted">許可するとGitHubのログイン画面に移動するよ。GitHubアカウント「${OWNER_GITHUB_LOGIN}」本人だけが利用できるよ。</p>${errorMessage ? `<p class="error">${escapeHtml(errorMessage)}</p>` : ""}<form method="post" action="${action}"><input type="hidden" name="handle" value="${escapeHtml(handle)}"><input type="hidden" name="scope" value="${MCP_SCOPE}"><button class="approve" name="decision" value="approve">GitHubで認証して接続</button><button class="deny" name="decision" value="deny" formnovalidate>拒否</button></form></main></body></html>`;
}

function randomVerifier() {
  return crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "");
}

function base64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

async function createCodeChallenge(verifier) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

function redirectOAuthError(original, code, description, headers = new Headers()) {
  const redirect = new URL(original.redirectUri);
  redirect.searchParams.set("error", code);
  if (description) redirect.searchParams.set("error_description", description);
  if (original.state) redirect.searchParams.set("state", original.state);
  if (original.issuer) redirect.searchParams.set("iss", original.issuer);
  headers.set("Location", redirect.toString());
  headers.set("Cache-Control", "no-store");
  return new Response(null, { status: 302, headers });
}

async function startGitHubAuthorization(request, env, oauth, handle, form) {
  if (!env.GITHUB_CLIENT_ID) return new Response("GITHUB_CLIENT_ID is not configured", { status: 503 });
  if (form.get("decision") !== "approve") {
    try {
      const denied = await oauth.denyConsent(request, handle);
      const headers = new Headers(denied.headers);
      headers.set("Location", denied.redirectTo);
      headers.set("Cache-Control", "no-store");
      return new Response(null, { status: 302, headers });
    } catch {
      return new Response("This authorization request has expired. Start again from ChatGPT.", { status: 400 });
    }
  }

  let approved;
  try {
    const grantedScopes = form.getAll("scope").map(String).filter(scope => scope === MCP_SCOPE || scope === "offline_access");
    if (!grantedScopes.includes(MCP_SCOPE)) return new Response("Required mcp:read scope was not approved", { status: 400 });
    approved = await oauth.approveConsent(request, handle, { scope: grantedScopes });
  } catch {
    return new Response("This authorization request has expired. Start again from ChatGPT.", { status: 400 });
  }

  const verifier = randomVerifier();
  const { state, headers } = await oauth.beginUpstream(approved.request, {
    data: { verifier },
    headers: approved.headers
  });
  const callback = new URL(GITHUB_CALLBACK_PATH, "https://mcp.shiratama-kotone.jp").toString();
  const github = new URL("https://github.com/login/oauth/authorize");
  github.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
  github.searchParams.set("redirect_uri", callback);
  github.searchParams.set("scope", "read:user");
  github.searchParams.set("state", state);
  github.searchParams.set("code_challenge", await createCodeChallenge(verifier));
  github.searchParams.set("code_challenge_method", "S256");
  github.searchParams.set("allow_signup", "false");
  github.searchParams.set("login", OWNER_GITHUB_LOGIN);
  headers.set("Location", github.toString());
  headers.set("Cache-Control", "no-store");
  return new Response(null, { status: 302, headers });
}

async function handleAuthorization(request, env) {
  const oauth = env.OAUTH_PROVIDER;
  if (!oauth) return new Response("OAuth provider is unavailable", { status: 503 });
  if (request.method !== "GET" && request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, POST" } });

  if (request.method === "GET") {
    try {
      const authRequest = await oauth.parseAuthRequest(request);
      const details = await oauth.describeConsent(authRequest);
      const consent = await oauth.beginConsent(authRequest);
      return pageResponse(renderAuthorizationPage(request, details, consent.handle), 200, consent.headers);
    } catch (error) {
      if (error?.redirectUri) {
        const redirect = new URL(error.redirectUri);
        redirect.searchParams.set("error", error.code || "invalid_request");
        if (error.description) redirect.searchParams.set("error_description", error.description);
        if (error.state) redirect.searchParams.set("state", error.state);
        if (error.issuer) redirect.searchParams.set("iss", error.issuer);
        return Response.redirect(redirect.toString(), 302);
      }
      return new Response("Invalid OAuth authorization request", { status: 400 });
    }
  }

  const form = await request.formData();
  const handle = String(form.get("handle") || "");
  if (!handle) return new Response("Missing consent handle", { status: 400 });
  return startGitHubAuthorization(request, env, oauth, handle, form);
}

async function githubCallback(request, env) {
  const oauth = env.OAUTH_PROVIDER;
  if (!oauth || !env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
    return new Response("GitHub OAuth is not configured", { status: 503 });
  }

  let resumed;
  try {
    resumed = await oauth.finishUpstream(request);
  } catch {
    return new Response("This GitHub authorization has expired or is invalid. Start again from ChatGPT.", { status: 400 });
  }
  const { request: original, data, headers } = resumed;
  const url = new URL(request.url);
  const githubError = url.searchParams.get("error");
  if (githubError) return redirectOAuthError(original, "access_denied", "GitHub sign-in was cancelled", headers);

  const code = url.searchParams.get("code");
  if (!code || !data?.verifier) return redirectOAuthError(original, "server_error", "GitHub did not return an authorization code", headers);

  let tokenData;
  try {
    const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: new URLSearchParams({
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: new URL(GITHUB_CALLBACK_PATH, url.origin).toString(),
        code_verifier: data.verifier
      }).toString()
    });
    tokenData = await tokenResponse.json();
    if (!tokenResponse.ok || !tokenData.access_token || tokenData.error) {
      return redirectOAuthError(original, "access_denied", "GitHub token exchange failed", headers);
    }
  } catch {
    return redirectOAuthError(original, "temporarily_unavailable", "Could not contact GitHub", headers);
  }

  let githubUser;
  try {
    const userResponse = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "Shiratama-AI-Tools-MCP"
      }
    });
    if (!userResponse.ok) return redirectOAuthError(original, "access_denied", "Could not verify the GitHub account", headers);
    githubUser = await userResponse.json();
  } catch {
    return redirectOAuthError(original, "temporarily_unavailable", "Could not verify the GitHub account", headers);
  }

  if (Number(githubUser.id) !== OWNER_GITHUB_ID || githubUser.login !== OWNER_GITHUB_LOGIN) {
    return redirectOAuthError(original, "access_denied", "This GitHub account is not authorized for this private MCP server", headers);
  }

  try {
    const completed = await oauth.completeAuthorization({
      request: original,
      userId: "owner",
      metadata: { githubLogin: OWNER_GITHUB_LOGIN },
      scope: original.scope,
      props: { userId: "owner", githubId: OWNER_GITHUB_ID, githubLogin: OWNER_GITHUB_LOGIN }
    });
    headers.set("Location", completed.redirectTo);
    headers.set("Cache-Control", "no-store");
    return new Response(null, { status: 302, headers });
  } catch {
    return redirectOAuthError(original, "server_error", "Could not complete MCP authorization", headers);
  }
}

export const defaultHandler = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/" && request.method === "GET") {
      return new Response("Shiratama AI Tools MCP server. Connect to /mcp using GitHub OAuth.", {
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }
      });
    }
    if (url.pathname === "/authorize") return handleAuthorization(request, env);
    if (url.pathname === GITHUB_CALLBACK_PATH && request.method === "GET") return githubCallback(request, env);
    return new Response("Not found", { status: 404 });
  }
};
