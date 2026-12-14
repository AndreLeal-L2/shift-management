const { ApiError, handleRoute, readJson } = require("./_http");
const {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  clearSession,
  consumeLoginAttempt,
  currentSession,
  getMemberships,
  publicClient,
  readCookie,
  serviceClient,
  setSession,
} = require("./_security");
const { validateLogin } = require("./_validation");

async function describeSession(user, supabase) {
  const establishments = await getMemberships({ user, supabase });
  return {
    authenticated: establishments.length > 0,
    user: { id: user.id, email: user.email },
    establishments,
  };
}

async function refreshSession(req) {
  const refreshToken = readCookie(req, REFRESH_COOKIE);
  if (!refreshToken) return null;
  const { data, error } = await publicClient().auth.refreshSession({ refresh_token: refreshToken });
  if (error?.status >= 500 || (error && !error.status))
    throw new ApiError(503, "Authentication service is unavailable");
  return error ? null : data.session;
}

async function authorizeSession(res, session) {
  const result = await describeSession(session.user, publicClient(session.access_token));
  if (!result.authenticated) {
    await serviceClient().auth.admin.signOut(session.access_token, "local");
    clearSession(res);
    throw new ApiError(403, "No establishment access");
  }
  setSession(res, session);
  return res.status(200).json(result);
}

module.exports = handleRoute(["GET", "POST", "PUT", "DELETE"], async (req, res) => {
  if (req.method === "GET") {
    const session = await currentSession(req);
    return res
      .status(200)
      .json(session ? await describeSession(session.user, session.supabase) : { authenticated: false });
  }
  if (req.method === "PUT") {
    const session = await refreshSession(req);
    if (session) return authorizeSession(res, session);
    clearSession(res);
    return res.status(401).json({ error: "Authentication required" });
  }
  if (req.method === "DELETE") {
    clearSession(res);
    const token = readCookie(req, ACCESS_COOKIE) || (await refreshSession(req))?.access_token;
    if (token) {
      const { error } = await serviceClient().auth.admin.signOut(token, "local");
      if (error?.status >= 500 || (error && !error.status))
        throw new ApiError(503, "Authentication service is unavailable");
    }
    return res.status(204).end();
  }
  const credentials = validateLogin(await readJson(req));
  const retryAfter = await consumeLoginAttempt(req, credentials.email);
  if (retryAfter > 0) {
    res.setHeader("Retry-After", String(retryAfter));
    throw new ApiError(429, "Too many sign-in attempts");
  }
  const { data, error } = await publicClient().auth.signInWithPassword(credentials);
  if (error?.status === 429) {
    res.setHeader("Retry-After", "60");
    throw new ApiError(429, "Too many sign-in attempts");
  }
  if (error?.status >= 500 || (error && !error.status))
    throw new ApiError(503, "Authentication service is unavailable");
  if (error || !data.session) throw new ApiError(401, "Invalid credentials");
  return authorizeSession(res, data.session);
});
