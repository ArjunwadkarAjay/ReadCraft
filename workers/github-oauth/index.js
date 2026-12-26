// ReadCraft GitHub sign-in helper (Cloudflare Worker).
//
// GitHub's token endpoint doesn't allow calls from web pages (no CORS) and needs
// the GitHub App's client secret, so a static site can't finish sign-in alone.
// This worker does only that one step: it forwards a sign-in code (or a refresh
// token) to GitHub with the client secret, and returns GitHub's answer. It
// stores nothing and logs nothing.
//
// Settings (wrangler.toml [vars] / `wrangler secret put`):
//   GITHUB_CLIENT_ID      the GitHub App's client ID
//   GITHUB_CLIENT_SECRET  the GitHub App's client secret (a secret)
//   ALLOWED_ORIGINS       sites that may use it, comma-separated,
//                         e.g. "https://you.github.io,http://localhost:5173"

const TOKEN_URL = "https://github.com/login/oauth/access_token";

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
    const ok = allowed.includes(origin);
    const cors = ok ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400", Vary: "Origin" } : { Vary: "Origin" };
    const reply = (status, data) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...cors } });

    if (!ok) return reply(403, { error: "origin_not_allowed", error_description: `Add ${origin || "this site"} to ALLOWED_ORIGINS.` });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "POST") return reply(405, { error: "method_not_allowed" });
    if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) return reply(500, { error: "not_configured", error_description: "Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET." });

    let body;
    try {
      body = await request.json();
    } catch {
      return reply(400, { error: "bad_request" });
    }
    const params = new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET });
    if (body.grant_type === "refresh_token" && typeof body.refresh_token === "string") {
      params.set("grant_type", "refresh_token");
      params.set("refresh_token", body.refresh_token);
    } else if (typeof body.code === "string") {
      params.set("code", body.code);
      if (typeof body.code_verifier === "string") params.set("code_verifier", body.code_verifier);
      // The redirect must be on an allowed site, so codes can't be sent elsewhere.
      if (typeof body.redirect_uri === "string") {
        if (!allowed.includes(new URL(body.redirect_uri).origin)) return reply(400, { error: "bad_redirect_uri" });
        params.set("redirect_uri", body.redirect_uri);
      }
    } else {
      return reply(400, { error: "bad_request", error_description: "Send { code, code_verifier, redirect_uri } or { grant_type: 'refresh_token', refresh_token }." });
    }

    const res = await fetch(TOKEN_URL, { method: "POST", headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" }, body: params });
    const data = await res.json().catch(() => ({ error: "bad_response" }));
    // Pass back only what the app needs.
    const keep = ["access_token", "expires_in", "refresh_token", "refresh_token_expires_in", "token_type", "scope", "error", "error_description"];
    return reply(res.ok ? 200 : res.status, Object.fromEntries(keep.filter((k) => k in data).map((k) => [k, data[k]])));
  },
};
