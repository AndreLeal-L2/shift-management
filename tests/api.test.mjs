import http from "node:http";
import { once } from "node:events";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import auth from "../api/auth.js";
import employees from "../api/employees.js";
import exportSchedule from "../api/export.js";
import { strFromU8, unzipSync } from "fflate";

const MANAGEMENT_ID = "10000000-0000-4000-8000-000000000001";
const STAFF_ID = "10000000-0000-4000-8000-000000000002";
const EMPLOYEE_ID = "10000000-0000-4000-8000-000000000003";
const USER_ID = "10000000-0000-4000-8000-000000000004";
const TOKEN = "test-user-token";
const useCases = [];
let limiterCalls = 0;
let authCalls = 0;
let authDown = false;
let upstream;
let app;

async function start(handler) {
  const server = http.createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

function reply(res, status, data) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(data));
}

beforeAll(async () => {
  const user = { id: USER_ID, email: "manager@example.invalid", aud: "authenticated", role: "authenticated" };
  upstream = await start((req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/rest/v1/rpc/consume_login_attempt") {
      useCases.push({ path: url.pathname, key: req.headers.apikey });
      limiterCalls += 1;
      return reply(res, 200, limiterCalls > 2 ? 120 : 0);
    }
    if (url.pathname === "/auth/v1/token") {
      authCalls += 1;
      if (authDown)
        return reply(res, 400, {
          error: "invalid_grant",
          msg: "Invalid login credentials",
          error_code: "invalid_credentials",
        });
      return reply(res, 200, {
        user,
        access_token: TOKEN,
        refresh_token: "mock-refresh",
        token_type: "bearer",
        expires_in: 3600,
      });
    }
    if (url.pathname === "/auth/v1/user") return reply(res, 200, user);
    if (url.pathname === "/rest/v1/establishment_memberships") {
      return reply(res, 200, [
        { establishment_id: MANAGEMENT_ID, role: "manager", establishments: { name: "Management" } },
        { establishment_id: STAFF_ID, role: "employee", establishments: { name: "Staff" } },
      ]);
    }
    if (url.pathname === "/rest/v1/employees") {
      useCases.push({
        path: url.pathname,
        authorization: req.headers.authorization,
        site: url.searchParams.get("owner_id"),
      });
      return reply(res, 200, [{ id: EMPLOYEE_ID, name: "=Example person & Co" }]);
    }
    reply(res, 404, {});
  });
  vi.stubEnv("SUPABASE_URL", upstream.url);
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "local-public-key");
  vi.stubEnv("SUPABASE_SECRET_KEY", "local-private-key");

  const handlers = { "/api/auth": auth, "/api/employees": employees, "/api/export": exportSchedule };
  app = await start((req, res) => {
    res.status = (code) => {
      res.statusCode = code;
      return res;
    };
    res.json = (value) => reply(res, res.statusCode, value);
    return handlers[new URL(req.url, "http://localhost").pathname](req, res);
  });
});

beforeEach(() => {
  useCases.length = 0;
  limiterCalls = 0;
  authCalls = 0;
  authDown = false;
});

afterAll(async () => {
  await Promise.all(
    [app, upstream].filter(Boolean).map(({ server }) => new Promise((resolve) => server.close(resolve))),
  );
  vi.unstubAllEnvs();
});

function request(route, options) {
  return fetch(app.url + "/api/" + route, options);
}

function headers(site) {
  return {
    "Content-Type": "application/json",
    Cookie: "__Host-relleno_access=" + TOKEN,
    "X-Establishment-Id": site,
  };
}

describe("HTTP API", () => {
  it("issues secure session cookies and rate-limits before calling Supabase Auth", async () => {
    const login = () =>
      request("auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "manager@example.invalid", password: "example-local-password" }),
      });
    const first = await login();
    expect(first.status).toBe(200);
    expect(
      first.headers.getSetCookie().some((cookie) => /__Host-relleno_access=.*HttpOnly; Secure/.test(cookie)),
    ).toBe(true);
    authDown = true;
    expect((await login()).status).toBe(401);
    const limited = await login();
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("120");
    expect(authCalls).toBe(2);
    expect(useCases.every((call) => call.key === "local-private-key")).toBe(true);
  });

  it("uses the user's JWT and blocks a staff member from management routes", async () => {
    expect((await request("employees")).status).toBe(401);
    expect((await request("employees", { headers: headers(STAFF_ID) })).status).toBe(403);
    expect((await request("employees", { headers: headers(MANAGEMENT_ID) })).status).toBe(200);
    expect(useCases).toEqual([
      { path: "/rest/v1/employees", authorization: "Bearer " + TOKEN, site: "eq." + MANAGEMENT_ID },
    ]);
  });

  it("rejects malformed, oversized and cross-origin writes before touching the table", async () => {
    const authHeaders = headers(MANAGEMENT_ID);
    expect(
      (await request("employees", { method: "POST", headers: authHeaders, body: "{invalid" })).status,
    ).toBe(400);
    expect(
      (
        await request("employees", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ name: "x".repeat(26 * 1024) }),
        })
      ).status,
    ).toBe(413);
    expect(
      (
        await request("employees", {
          method: "POST",
          headers: { ...authHeaders, Origin: "https://other.invalid" },
          body: "{}",
        })
      ).status,
    ).toBe(403);
    expect(useCases).toEqual([]);
  });

  it("writes a genuine workbook with employee names as literal values", async () => {
    const response = await request("export", {
      method: "POST",
      headers: headers(MANAGEMENT_ID),
      body: JSON.stringify({
        weekStart: "2026-12-14",
        rules: {
          openTime: "08:30",
          closeTime: "23:00",
          minRestHours: 11,
          maxShiftHours: 8,
          maxWeeklyHours: 48,
        },
        shifts: [{ employeeId: EMPLOYEE_ID, day: 0, shift: "day", start: "08:30", end: "16:00" }],
      }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("spreadsheetml");
    const parts = unzipSync(new Uint8Array(await response.arrayBuffer()));
    const worksheet = strFromU8(parts["xl/worksheets/sheet1.xml"]);
    expect(worksheet).toContain('t="inlineStr"><is><t xml:space="preserve">=Example person &amp; Co');
    expect(worksheet).not.toContain("<f>");
  });
});
