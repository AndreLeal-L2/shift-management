const { createHash } = require("node:crypto");
const { isIP } = require("node:net");
const { createClient } = require("@supabase/supabase-js");
const { ApiError } = require("./_http");
const { validateId } = require("./_validation");

const ACCESS_COOKIE = "__Host-relleno_access";
const REFRESH_COOKIE = "__Host-relleno_refresh";
const LEGACY_COOKIE = "__Host-relleno_session";
const MAX_REFRESH_AGE = 8 * 60 * 60;
const AUTH_OPTIONS = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

function buildClient(key, token) {
  if (!process.env.SUPABASE_URL?.trim() || !key)
    throw new ApiError(503, "Authentication service is unavailable");
  const options = token ? { accessToken: async () => token } : { auth: AUTH_OPTIONS };
  return createClient(process.env.SUPABASE_URL.trim(), key, options);
}

function publicClient(token) {
  const key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim() || process.env.SUPABASE_ANON_KEY?.trim();
  return buildClient(key, token);
}

function serviceClient() {
  const key = process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return buildClient(key);
}

function readCookie(req, name) {
  const prefix = name + "=";
  const cookie = (req.headers.cookie || "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  try {
    return cookie ? decodeURIComponent(cookie.slice(prefix.length)) : "";
  } catch {
    return "";
  }
}

function sessionCookie(name, value, maxAge) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function setSession(res, session) {
  res.setHeader("Set-Cookie", [
    sessionCookie(ACCESS_COOKIE, session.access_token, Math.min(session.expires_in, MAX_REFRESH_AGE)),
    sessionCookie(REFRESH_COOKIE, session.refresh_token, MAX_REFRESH_AGE),
    sessionCookie(LEGACY_COOKIE, "", 0),
  ]);
}

function clearSession(res) {
  res.setHeader(
    "Set-Cookie",
    [ACCESS_COOKIE, REFRESH_COOKIE, LEGACY_COOKIE].map((name) => sessionCookie(name, "", 0)),
  );
}

async function currentSession(req) {
  const token = readCookie(req, ACCESS_COOKIE);
  if (!token) return null;
  const {
    data: { user },
    error,
  } = await publicClient().auth.getUser(token);
  if (error?.status >= 500 || (error && !error.status))
    throw new ApiError(503, "Authentication service is unavailable");
  if (error || !user) return null;
  return { user, supabase: publicClient(token) };
}

async function getMemberships(session) {
  const { data, error } = await session.supabase
    .from("establishment_memberships")
    .select("establishment_id,role,establishments(name)")
    .eq("user_id", session.user.id)
    .order("establishment_id");
  if (error) throw error;
  return data.map((record) => ({
    id: record.establishment_id,
    name: record.establishments.name,
    role: record.role,
  }));
}

async function requireMembership(req, requiredRole) {
  const session = await currentSession(req);
  if (!session) throw new ApiError(401, "Authentication required");
  const requested = req.headers["x-establishment-id"];
  const establishmentId = requested === undefined ? null : validateId(requested);
  const memberships = await getMemberships(session);
  const establishment = memberships.find(
    ({ id, role }) =>
      (!requiredRole || role === requiredRole) && (!establishmentId || id === establishmentId),
  );
  if (!establishment) throw new ApiError(403, "Establishment access denied");
  return { ...session, establishment };
}

function requireManager(req) {
  return requireMembership(req, "manager");
}

async function consumeLoginAttempt(req, email) {
  const forwardedIp =
    process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "development"
      ? req.headers["x-vercel-forwarded-for"]
      : null;
  const peer =
    typeof forwardedIp === "string" && isIP(forwardedIp)
      ? forwardedIp
      : req.socket?.remoteAddress || "unknown";
  const hash = (value) => createHash("sha256").update(value).digest("hex");
  const { data, error } = await serviceClient().rpc("consume_login_attempt", {
    p_account_hash: hash(email),
    p_ip_hash: hash(peer),
  });
  if (error || !Number.isInteger(data)) throw new ApiError(503, "Authentication service is unavailable");
  return data;
}

module.exports = {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  clearSession,
  consumeLoginAttempt,
  currentSession,
  getMemberships,
  publicClient,
  readCookie,
  requireManager,
  requireMembership,
  serviceClient,
  setSession,
};
