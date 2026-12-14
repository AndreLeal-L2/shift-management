const MAX_JSON_BYTES = 25 * 1024;

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.statusCode = status;
  }
}

function handleRoute(methods, action) {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    if (req.method === "OPTIONS") {
      res.setHeader("Allow", [...methods, "OPTIONS"].join(", "));
      return res.status(204).end();
    }
    if (!methods.includes(req.method)) {
      res.setHeader("Allow", [...methods, "OPTIONS"].join(", "));
      return res.status(405).json({ error: "Method not allowed" });
    }

    try {
      if (req.method !== "GET") assertSameOrigin(req);
      return await action(req, res);
    } catch (error) {
      const expected = error instanceof ApiError;
      const status = expected ? error.statusCode : error?.code === "42501" ? 403 : 500;
      if (status >= 500) console.error("API error", { status, code: error?.code });
      const message = expected ? error.message : status === 403 ? "Forbidden" : "Internal server error";
      return res.status(status).json({ error: message });
    }
  };
}

function assertSameOrigin(req) {
  const { host, origin } = req.headers;
  if (!origin) return;
  const protocol = process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "development" ? "https" : null;
  try {
    const source = new URL(origin);
    if (
      source.host === host &&
      (protocol ? source.protocol === protocol + ":" : /^https?:$/.test(source.protocol))
    ) {
      return;
    }
  } catch {
    // Invalid Origin headers are rejected below.
  }
  throw new ApiError(403, "Forbidden");
}

async function readJson(req, maxBytes = MAX_JSON_BYTES) {
  const contentType = req.headers["content-type"]?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") throw new ApiError(415, "Content-Type must be application/json");
  if (Number(req.headers["content-length"]) > maxBytes) throw new ApiError(413, "Payload too large");

  let raw = req.body;
  if (raw === undefined) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > maxBytes) throw new ApiError(413, "Payload too large");
      chunks.push(bytes);
    }
    raw = Buffer.concat(chunks).toString("utf8");
  }
  const serialized = typeof raw === "string" ? raw : JSON.stringify(raw);
  if (Buffer.byteLength(serialized) > maxBytes) throw new ApiError(413, "Payload too large");

  let body;
  try {
    body = JSON.parse(serialized);
  } catch {
    throw new ApiError(400, "Invalid JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new ApiError(400, "Expected a JSON object");
  return body;
}

module.exports = { ApiError, handleRoute, readJson };
