// src/services/api.js
const BASE_URL =
  import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:4000/api/v1';

// Access token kept in memory only. Set on login/signup/refresh.
let accessToken = null;
let refreshPromise = null;

export function setAccessToken(token) {
  accessToken = token;
}

export function getAccessToken() {
  return accessToken;
}

// Carries the backend's { code, message, details } error envelope.
export class ApiError extends Error {
  constructor(message, { status, code, details } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// Low-level request. `retry` guards against infinite refresh loops.
async function request(path, { method = 'GET', body, auth = true, headers } = {}, retry = true) {
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    credentials: 'include', // send/receive the refresh_token cookie
    headers: {
      ...(body && !isFormData ? { 'Content-Type': 'application/json' } : {}),
      ...(auth && accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...headers,
    },
    body: body ? (isFormData ? body : JSON.stringify(body)) : undefined,
  });

  if (res.status === 204) return null;

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    // non-JSON response (e.g. network/proxy error page)
  }

  if (!res.ok) {
    const err = payload?.error ?? {};

    // Access token expired → refresh once, then retry the original request.
    if (res.status === 401 && err.code === 'ACCESS_TOKEN_EXPIRED' && auth && retry) {
      const refreshed = await refreshAccessToken();
      if (refreshed) {
        return request(path, { method, body, auth, headers }, false);
      }
    }

    throw new ApiError(err.message ?? `Request failed (${res.status})`, {
      status: res.status,
      code: err.code,
      details: err.details,
    });
  }

  return payload; // { data, meta? }
}

export function apiFetch(path, options = {}) {
  return request(path, options, true);
}

// Ask the backend for a fresh access token using the refresh-token cookie.
// Deduplicates concurrent calls (e.g. React.StrictMode double-mount) so refresh
// token rotation never revokes an in-flight token prematurely.
export async function refreshAccessToken() {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    try {
      const res = await fetch(`${BASE_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) {
        setAccessToken(null);
        return null;
      }
      const payload = await res.json();
      const token = payload?.data?.accessToken ?? null;
      setAccessToken(token);
      return token;
    } catch {
      setAccessToken(null);
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}
