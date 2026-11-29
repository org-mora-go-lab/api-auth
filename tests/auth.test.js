import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createApp } from "../src/app.js";
import { seal, unseal } from "../src/session.js";

const env = { APP_URL: "https://auth.example.com", KAKAO_CLIENT_ID: "test-client", KAKAO_CLIENT_SECRET: "test-client-secret", SESSION_SECRET: "test-session-secret-at-least-32-characters" };
let server, origin, calls = [], failure = false;
before(async () => {
  server = createServer(createApp({ env, fetcher: async (url, options) => {
    calls.push({ url, options });
    if (failure) return new Response("{}", { status: 500 });
    return Response.json(url.includes("token") ? { access_token: "private-kakao-token" } : { id: 123, kakao_account: { profile: { nickname: "테스트" } } });
  } }));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise(resolve => server.close(resolve)));
const request = (path, options) => fetch(origin + path, { redirect: "manual", ...options });
const cookieHeader = response => response.headers.getSetCookie().map(c => c.split(";")[0]).join("; ");
async function begin() {
  const response = await request("/api/auth/kakao");
  return { state: new URL(response.headers.get("location")).searchParams.get("state"), cookie: cookieHeader(response), response };
}

test("encrypted sessions reject tampering, expiration and a different key", () => {
  const value = seal({ user: { id: "123" } }, env.SESSION_SECRET, 10, 1000);
  assert.equal(unseal(value, env.SESSION_SECRET, 1001).user.id, "123");
  assert.equal(unseal(value, env.SESSION_SECRET, 11000), null);
  assert.equal(unseal(value, "different-session-secret-at-least-32-chars"), null);
  assert.equal(unseal("bad" + value.slice(3), env.SESSION_SECRET), null);
});
test("login generates unique state and secure short-lived host cookie", async () => {
  const a = await begin(), b = await begin();
  assert.notEqual(a.state, b.state);
  const location = new URL(a.response.headers.get("location"));
  assert.equal(location.origin, "https://kauth.kakao.com");
  assert.equal(location.searchParams.get("redirect_uri"), env.APP_URL + "/api/auth/callback/kakao");
  assert.match(a.response.headers.get("set-cookie"), /__Host-api-auth.flow=.*HttpOnly; SameSite=Lax; Max-Age=600; Secure/);
});
test("callback rejects missing, mismatched, expired and tampered state before calling Kakao", async () => {
  const a = await begin();
  const count = calls.length;
  for (const cookie of ["", a.cookie, "__Host-api-auth.flow=bad", `__Host-api-auth.flow=${seal({ state: "wrong" }, env.SESSION_SECRET, -1)}`]) {
    const r = await request("/api/auth/callback/kakao?code=abc&state=wrong", { headers: { cookie } });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).error.code, "INVALID_OAUTH_STATE");
  }
  assert.equal(calls.length, count);
  const unicode = await request(`/api/auth/callback/kakao?code=abc&state=${encodeURIComponent("가".repeat(a.state.length))}`, { headers: { cookie: a.cookie } });
  assert.equal(unicode.status, 400);
});
test("login exchanges code, creates private session, exposes only user and logout clears it", async () => {
  const a = await begin();
  const r = await request(`/api/auth/callback/kakao?code=abc&state=${a.state}`, { headers: { cookie: a.cookie } });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get("location"), env.APP_URL + "/");
  assert.equal(calls.at(-2).options.body.get("client_secret"), env.KAKAO_CLIENT_SECRET);
  assert.equal(calls.at(-2).options.body.get("state"), a.state);
  assert.equal(calls.at(-1).options.headers.Authorization, "Bearer private-kakao-token");
  const cookie = cookieHeader(r);
  assert.ok(!cookie.includes("private-kakao-token"));
  const session = await request("/api/auth/session", { headers: { cookie } });
  const data = await session.json();
  assert.deepEqual(data.user, { id: "kakao:123", provider: "kakao", name: "테스트" });
  assert.ok(!JSON.stringify(data).includes("private-kakao-token"));
  const logout = await request("/api/auth/logout", { method: "POST", headers: { origin: env.APP_URL, cookie } });
  assert.equal(logout.status, 303);
  assert.ok(logout.headers.getSetCookie().every(c => c.includes("Max-Age=0")));
  const loggedOut = await request("/api/auth/session", { headers: { cookie: cookieHeader(logout) } });
  assert.equal((await loggedOut.json()).user, null);
});
test("logout rejects cross-origin and GET requests", async () => {
  assert.equal((await request("/api/auth/logout", { method: "POST", headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await request("/api/auth/logout", { method: "POST" })).status, 403);
  assert.equal((await request("/api/auth/logout")).status, 405);
});
test("provider errors clear flow and do not create a session", async () => {
  const a = await begin();
  const denied = await request(`/api/auth/callback/kakao?error=access_denied&state=${a.state}`, { headers: { cookie: a.cookie } });
  assert.equal(denied.headers.get("location"), env.APP_URL + "/?error=access_denied");
  failure = true;
  try {
    const b = await begin();
    const failed = await request(`/api/auth/callback/kakao?code=abc&state=${b.state}`, { headers: { cookie: b.cookie } });
    assert.equal(failed.headers.get("location"), env.APP_URL + "/?error=oauth_failed");
    assert.ok(!failed.headers.get("set-cookie").includes("api-auth.session="));
  } finally { failure = false; }
});
test("anonymous session, health, landing page and unknown routes", async () => {
  assert.equal((await (await request("/api/auth/session")).json()).user, null);
  assert.equal((await request("/api/health")).status, 200);
  const home = await request("/");
  assert.match(await home.text(), /카카오로 로그인/);
  assert.match(home.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.equal(home.headers.get("referrer-policy"), "same-origin");
  assert.equal((await request("/client.js")).status, 200);
  assert.equal((await request("/missing")).status, 404);
});
test("unconfigured service fails closed", async () => {
  const local = createServer(createApp({ env: {} }));
  await new Promise(resolve => local.listen(0, "127.0.0.1", resolve));
  try {
    const base = `http://127.0.0.1:${local.address().port}`;
    assert.equal((await fetch(base + "/api/health")).status, 503);
    assert.equal((await fetch(base + "/api/auth/kakao")).status, 503);
  } finally { await new Promise(resolve => local.close(resolve)); }
});

test("broker preserves the existing Kakao app identity and confines grants to the registered service", async () => {
  const brokerEnv = { ...env, BOARD_KAKAO_ID: "original-board-app", BOARD_KAKAO_SECRET: "upstream-secret", BOARD_BROKER_SECRET: "broker-secret" };
  const callback = "https://web-board-alpha.vercel.app/api/auth/oauth/kakao/callback";
  const local = createServer(createApp({ env: brokerEnv, fetcher: async (url, options) => {
    if (url.endsWith("/oauth/token")) {
      assert.equal(options.body.get("client_id"), "original-board-app");
      assert.equal(options.body.get("redirect_uri"), env.APP_URL + "/api/broker/web-board/callback");
      return Response.json({ access_token: "upstream-token" });
    }
    assert.equal(options.headers.Authorization, "Bearer upstream-token");
    return Response.json({ id: 123 });
  } }));
  await new Promise(resolve => local.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${local.address().port}/api/broker/web-board`;
  const get = (path, params) => fetch(base + path + "?" + new URLSearchParams(params), { redirect: "manual" });
  try {
    const params = { client_id: "web-board", redirect_uri: callback, state: "app-state" };
    assert.equal((await get("/authorize", { ...params, redirect_uri: "https://example.net" })).status, 400);
    const start = await get("/authorize", params);
    const upstream = new URL(start.headers.get("location"));
    assert.equal(upstream.searchParams.get("client_id"), "original-board-app");
    const finish = await get("/callback", { state: upstream.searchParams.get("state"), code: "upstream-code" });
    const target = new URL(finish.headers.get("location"));
    assert.equal(target.searchParams.get("state"), "app-state");
    const exchange = secret => fetch(base + "/token", {
      method: "POST",
      body: new URLSearchParams({ grant_type: "authorization_code", client_id: "web-board", client_secret: secret, redirect_uri: callback, code: target.searchParams.get("code") }),
    });
    assert.equal((await exchange("wrong")).status, 401);
    const token = await (await exchange("broker-secret")).json();
    assert.ok(token.access_token);
    assert.notEqual(token.access_token, "upstream-token");
    const info = await fetch(base + "/userinfo", { headers: { Authorization: `Bearer ${token.access_token}` } });
    assert.deepEqual(await info.json(), { id: 123 });
  } finally {
    await new Promise(resolve => local.close(resolve));
  }
});
