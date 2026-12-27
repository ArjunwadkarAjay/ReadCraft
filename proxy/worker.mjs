// Sarvam proxy for ReadCraft (Cloudflare Worker).
//
// Use it when the browser can't call Sarvam directly (CORS or a network block).
// It forwards each request to api.sarvam.ai and adds the CORS headers the browser needs.
// It only answers requests from origins listed in ALLOWED_ORIGINS, so it isn't an open proxy.
// It stores no keys: the app sends its own api-subscription-key header, which is passed through.

const UPSTREAM = "https://api.sarvam.ai";
const PASS_HEADERS = ["api-subscription-key", "content-type", "accept"];
const METHODS = ["GET", "POST", "OPTIONS"];

export function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": METHODS.join(", "),
    "Access-Control-Allow-Headers": PASS_HEADERS.join(", "),
    "Access-Control-Expose-Headers": "Retry-After, Content-Type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

export function allowedOrigin(origin, env) {
  const list = String(env?.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return origin && list.includes(origin) ? origin : null;
}

export async function handle(request, env = {}, upstreamFetch = fetch) {
  const origin = allowedOrigin(request.headers.get("Origin"), env);
  if (!origin) return new Response("Origin not allowed", { status: 403 });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin) });
  if (!METHODS.includes(request.method) || request.method === "OPTIONS") {
    return new Response("Method not allowed", { status: 405, headers: corsHeaders(origin) });
  }

  const url = new URL(request.url);
  const headers = new Headers();
  for (const name of PASS_HEADERS) if (request.headers.get(name)) headers.set(name, request.headers.get(name));
  const upstream = await upstreamFetch(UPSTREAM + url.pathname + url.search, {
    method: request.method,
    headers,
    body: request.method === "GET" ? undefined : request.body,
  });

  const out = new Headers(upstream.headers);
  for (const [name, value] of Object.entries(corsHeaders(origin))) out.set(name, value);
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

export default {
  fetch: (request, env) => handle(request, env),
};
