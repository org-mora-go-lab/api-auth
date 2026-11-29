import { broker } from "./broker.js";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { cookies, seal, unseal } from "./session.js";

const SESSION_TTL = 60 * 60 * 24;
const FLOW_TTL = 600;
const ENDPOINTS = {
  authorize: "https://kauth.kakao.com/oauth/authorize",
  token: "https://kauth.kakao.com/oauth/token",
  user: "https://kapi.kakao.com/v2/user/me",
};

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function config(env) {
  const url = new URL(env.APP_URL);
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/") throw new Error("Invalid APP_URL");
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) throw new Error("APP_URL requires HTTPS");
  if (!env.KAKAO_CLIENT_ID || !env.KAKAO_CLIENT_SECRET || !env.SESSION_SECRET || env.SESSION_SECRET.length < 32) throw new Error("Missing authentication configuration");
  return {
    origin: url.origin,
    secure: url.protocol === "https:",
    secret: env.SESSION_SECRET,
    clientId: env.KAKAO_CLIENT_ID,
    clientSecret: env.KAKAO_CLIENT_SECRET,
    callback: `${url.origin}/api/auth/callback/kakao`,
  };
}

function cookie(cfg, kind, value, ttl) {
  const name = `${cfg.secure ? "__Host-" : ""}api-auth.${kind}`;
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ttl}${cfg.secure ? "; Secure" : ""}`;
}

function readCookie(req, cfg, kind) {
  return cookies(req.headers.cookie)[`${cfg.secure ? "__Host-" : ""}api-auth.${kind}`];
}

function json(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
}

function redirect(res, location) {
  res.writeHead(303, { Location: location });
  res.end();
}

function html() {
  return `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>api-auth · Mora</title><style>
  :root{color-scheme:light;font-family:system-ui,sans-serif;color:#172139;background:#f5f6fa}body{margin:0;min-height:100vh;display:grid;place-items:center}main{width:min(440px,calc(100% - 64px));padding:40px;background:white;border:1px solid #e3e6ee;border-radius:24px;box-shadow:0 20px 70px #1721390a}small{font-weight:700;letter-spacing:.15em;color:#68718a}h1{font-size:36px;letter-spacing:-.06em;margin:18px 0}p{line-height:1.7;color:#68718a}a,button{display:block;box-sizing:border-box;width:100%;padding:16px;border:0;border-radius:12px;font:600 16px system-ui;text-decoration:none;text-align:center;cursor:pointer}a{background:#fee500;color:#191919}button{background:#eef0f5;color:#172139}footer{margin-top:32px;font-size:12px;color:#858da0}#account,#error{padding:16px;background:#f5f6fa;border-radius:12px;margin-bottom:20px;overflow-wrap:anywhere}#error{color:#a83333}[hidden]{display:none!important}</style>
  <main><small>MORA · AUTHENTICATION</small><h1>하나의 로그인,<br>간편한 시작.</h1><p>카카오 계정으로 안전하게 로그인하세요.</p><div id="error" role="alert" hidden></div><div id="account" hidden></div><a id="login" href="/api/auth/kakao">카카오로 로그인</a><form id="logout" method="post" action="/api/auth/logout" hidden><button>로그아웃</button></form><footer>api-auth · Kakao OAuth 2.0</footer></main><script src="/client.js" defer></script></html>`;
}

const CLIENT = `fetch('/api/auth/session').then(r=>r.json()).then(s=>{if(s.user){document.querySelector('#account').textContent=s.user.name+' 님, 로그인되었습니다.';document.querySelector('#account').hidden=false;document.querySelector('#login').hidden=true;document.querySelector('#logout').hidden=false}}).catch(()=>{document.querySelector('#error').textContent='세션을 확인할 수 없습니다. 잠시 후 다시 시도하세요.';document.querySelector('#error').hidden=false});if(new URLSearchParams(location.search).has('error')){document.querySelector('#error').textContent='로그인을 완료하지 못했습니다. 다시 시도해주세요.';document.querySelector('#error').hidden=false}`;

export function createApp({ env = process.env, fetcher = fetch, endpoints = ENDPOINTS } = {}) {
  return async function app(req, res) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    // no-referrer can make native form POSTs send Origin: null in browsers.
    // Retain same-origin metadata for logout CSRF checks without leaking referrers externally.
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    const url = new URL(req.url, "http://internal");
    if (url.pathname.startsWith("/api/broker/")) {
      try {
        return await broker(req, res, url, env, fetcher);
      } catch {
        return json(res, 502, { error: "provider_error" });
      }
    }
    if (req.method === "GET" && url.pathname === "/api/health") {
      let ready = false;
      try { config(env); ready = true; } catch { /* expose readiness only */ }
      return json(res, ready ? 200 : 503, { service: "api-auth", status: ready ? "ok" : "not_configured" });
    }
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(html());
    }
    if (req.method === "GET" && url.pathname === "/client.js") {
      res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
      return res.end(CLIENT);
    }
    const allowed = { "/api/auth/kakao": "GET", "/api/auth/callback/kakao": "GET", "/api/auth/session": "GET", "/api/auth/logout": "POST" };
    if (!allowed[url.pathname]) return json(res, 404, { error: { code: "NOT_FOUND" } });
    if (req.method !== allowed[url.pathname]) {
      res.setHeader("Allow", allowed[url.pathname]);
      return json(res, 405, { error: { code: "METHOD_NOT_ALLOWED" } });
    }
    let cfg;
    try { cfg = config(env); } catch { return json(res, 503, { error: { code: "AUTH_NOT_CONFIGURED" } }); }
    try {
      if (url.pathname === "/api/auth/kakao") {
        const state = randomBytes(32).toString("base64url");
        res.setHeader("Set-Cookie", cookie(cfg, "flow", seal({ state }, cfg.secret, FLOW_TTL), FLOW_TTL));
        const authorize = new URL(endpoints.authorize);
        authorize.search = new URLSearchParams({ client_id: cfg.clientId, redirect_uri: cfg.callback, response_type: "code", state }).toString();
        return redirect(res, authorize.href);
      }
      if (url.pathname === "/api/auth/callback/kakao") {
        const flow = unseal(readCookie(req, cfg, "flow"), cfg.secret);
        res.setHeader("Set-Cookie", cookie(cfg, "flow", "", 0));
        if (!flow || !safeEqual(flow.state, url.searchParams.get("state"))) return json(res, 400, { error: { code: "INVALID_OAUTH_STATE" } });
        if (url.searchParams.has("error")) return redirect(res, `${cfg.origin}/?error=access_denied`);
        const code = url.searchParams.get("code");
        if (!code || code.length > 2048) return json(res, 400, { error: { code: "INVALID_OAUTH_CODE" } });
        const tokenResponse = await fetcher(endpoints.token, {
          method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
          body: new URLSearchParams({ grant_type: "authorization_code", client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: cfg.callback, code, state: flow.state }),
          signal: AbortSignal.timeout(10000),
        });
        if (!tokenResponse.ok) throw new Error("token_exchange_failed");
        const token = await tokenResponse.json();
        if (typeof token.access_token !== "string" || !token.access_token) throw new Error("invalid_token_response");
        const profileResponse = await fetcher(endpoints.user, { headers: { Authorization: `Bearer ${token.access_token}` }, signal: AbortSignal.timeout(10000) });
        if (!profileResponse.ok) throw new Error("profile_request_failed");
        const profile = await profileResponse.json();
        if ((typeof profile.id !== "number" && typeof profile.id !== "string") || !String(profile.id)) throw new Error("invalid_profile");
        const nickname = profile.kakao_account?.profile?.nickname ?? profile.properties?.nickname;
        const user = { id: `kakao:${profile.id}`, provider: "kakao", name: typeof nickname === "string" ? nickname.slice(0, 100) : "카카오 사용자" };
        res.setHeader("Set-Cookie", [cookie(cfg, "flow", "", 0), cookie(cfg, "session", seal({ user }, cfg.secret, SESSION_TTL), SESSION_TTL)]);
        return redirect(res, `${cfg.origin}/`);
      }
      if (url.pathname === "/api/auth/session") {
        const session = unseal(readCookie(req, cfg, "session"), cfg.secret);
        return json(res, 200, { user: session?.user ?? null, expiresAt: session ? new Date(session.exp).toISOString() : null });
      }
      if (url.pathname === "/api/auth/logout") {
        if (req.headers.origin !== cfg.origin) return json(res, 403, { error: { code: "INVALID_ORIGIN" } });
        res.setHeader("Set-Cookie", [cookie(cfg, "session", "", 0), cookie(cfg, "flow", "", 0)]);
        return redirect(res, `${cfg.origin}/`);
      }
    } catch {
      return redirect(res, `${cfg.origin}/?error=oauth_failed`);
    }
  };
}

export default createApp();
