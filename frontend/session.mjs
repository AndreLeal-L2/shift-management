const API = "/api";
let pendingRefresh;
export const demoMode =
  document.documentElement.dataset.demo === "on" || new URLSearchParams(location.search).get("demo") === "1";
const demo = demoMode ? import("./demo.mjs") : null;

async function request(endpoint, options = {}, establishmentId) {
  if (demo) return (await demo).demoFetch(endpoint, options, establishmentId);
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");
  if (options.body) headers.set("Content-Type", "application/json");
  if (establishmentId) headers.set("X-Establishment-Id", establishmentId);
  return fetch(API + endpoint, { ...options, headers, credentials: "same-origin" });
}

function refresh() {
  pendingRefresh ??= request("/auth", { method: "PUT" }).finally(() => {
    pendingRefresh = undefined;
  });
  return pendingRefresh;
}

export async function fetchSession() {
  const response = await request("/auth");
  if (!response.ok) return null;
  const session = await response.json();
  if (session.authenticated) return session;
  const renewed = await refresh();
  return renewed.ok ? renewed.json() : null;
}

export async function apiFetch(endpoint, options, establishmentId) {
  const response = await request(endpoint, options, establishmentId);
  if (endpoint === "/auth" || response.status !== 401) return response;
  const renewed = await refresh();
  if (renewed.ok) return request(endpoint, options, establishmentId);
  if (renewed.status === 401 || renewed.status === 403)
    window.dispatchEvent(new Event("relleno-session-expired"));
  return renewed;
}
