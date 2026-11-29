import { timingSafeEqual } from "node:crypto";
import { seal, unseal } from "./session.js";

const clients = {
  "web-board": ["BOARD", "https://web-board-alpha.vercel.app/api/auth/oauth/kakao/callback"],
  "web-english": ["ENGLISH", "https://web-english-pi.vercel.app/api/auth/callback/kakao"],
};

function matches(a, b) {
  const left = Buffer.from(a || "");
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

async function form(req) {
  if (!req.headers["content-type"]?.startsWith("application/x-www-form-urlencoded")) return null;
  if (typeof req.body === "string") {
    return Buffer.byteLength(req.body) <= 8192 ? new URLSearchParams(req.body) : null;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) return null;
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString());
}

export async function broker(req, res, url, env, fetcher) {
  const [, , , client, action] = url.pathname.split("/");
  const reply = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const redirect = location => { res.writeHead(302, { Location: location }); res.end(); };
  if (!Object.hasOwn(clients, client)) return reply(404, { error: "not_found" });
  const [prefix, redirectUri] = clients[client];
  const id = env[`${prefix}_KAKAO_ID`];
  const secret = env[`${prefix}_KAKAO_SECRET`];
  const clientSecret = env[`${prefix}_BROKER_SECRET`];
  if (!id || !secret || !clientSecret || !env.APP_URL || !env.SESSION_SECRET) {
    return reply(503, { error: "not_configured" });
  }
  const callback = new URL(`/api/broker/${client}/callback`, env.APP_URL).href;
  const query = url.searchParams;
  const state = query.get("state");
  if (action === "authorize" && req.method === "GET") {
    if (query.get("client_id") !== client || query.get("redirect_uri") !== redirectUri || !state || state.length > 512) {
      return reply(400, { error: "invalid_request" });
    }
    const upstream = new URL("https://kauth.kakao.com/oauth/authorize");
    upstream.search = new URLSearchParams({
      client_id: id, redirect_uri: callback, response_type: "code",
      state: seal({ kind: "broker-state", client, state }, env.SESSION_SECRET, 600),
      ...(client === "web-english" ? { scope: "profile_nickname,profile_image" } : {}),
    });
    return redirect(upstream.href);
  }
  if (action === "callback" && req.method === "GET") {
    const flow = unseal(state, env.SESSION_SECRET);
    if (flow?.kind !== "broker-state" || flow.client !== client) return reply(400, { error: "invalid_state" });
    const target = new URL(redirectUri);
    target.searchParams.set("state", flow.state);
    const code = query.get("code");
    if (!code || query.has("error")) target.searchParams.set("error", "access_denied");
    else target.searchParams.set("code", seal({ kind: "broker-code", client, code }, env.SESSION_SECRET, 60));
    return redirect(target.href);
  }
  if (action === "token" && req.method === "POST") {
    const body = await form(req);
    if (!body || body.get("grant_type") !== "authorization_code") return reply(400, { error: "invalid_request" });
    const basic = req.headers.authorization?.startsWith("Basic ")
      ? Buffer.from(req.headers.authorization.slice(6), "base64").toString()
      : null;
    const authenticated = basic ? matches(basic, `${client}:${clientSecret}`)
      : body?.get("client_id") === client && matches(body.get("client_secret"), clientSecret);
    if (!authenticated) return reply(401, { error: "invalid_client" });
    const grant = unseal(body?.get("code"), env.SESSION_SECRET);
    if (grant?.kind !== "broker-code" || grant.client !== client || body.get("redirect_uri") !== redirectUri) {
      return reply(400, { error: "invalid_grant" });
    }
    const token = await fetcher("https://kauth.kakao.com/oauth/token", {
      method: "POST",
      body: new URLSearchParams({ grant_type: "authorization_code", client_id: id, client_secret: secret, redirect_uri: callback, code: grant.code }),
      signal: AbortSignal.timeout(8000),
    });
    if (!token.ok) return reply(400, { error: "invalid_grant" });
    // The applications receive a short-lived broker token, never a Kakao token.
    const { access_token: upstreamToken } = await token.json();
    if (!upstreamToken) return reply(502, { error: "provider_error" });
    return reply(200, { token_type: "Bearer", expires_in: 60, access_token: seal({ kind: "broker-access", client, upstreamToken }, env.SESSION_SECRET, 60) });
  }
  if (action === "userinfo" && req.method === "GET") {
    const access = unseal(req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1], env.SESSION_SECRET);
    if (access?.kind !== "broker-access" || access.client !== client) return reply(401, { error: "invalid_token" });
    const info = await fetcher("https://kapi.kakao.com/v2/user/me", {
      headers: { Authorization: `Bearer ${access.upstreamToken}` }, signal: AbortSignal.timeout(8000),
    });
    if (!info.ok) return reply(502, { error: "provider_error" });
    return reply(200, await info.json());
  }
  return reply(404, { error: "not_found" });
}
