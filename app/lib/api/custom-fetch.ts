// Orvalの標準の機能ではBaseURLを動的に変更できないため、fetchのラッパーを作成
// 参考: https://github.com/orval-labs/orval/blob/master/samples/next-app-with-fetch/custom-fetch.ts

// Flag to prevent multiple simultaneous refresh attempts
let isRefreshing = false;
let refreshPromise: Promise<string | null> | null = null;

// URL prefix for deployments with a stage prefix (e.g., /prod)
const urlPrefix = import.meta.env.VITE_URL_PREFIX || "";

// NOTE: Supports cases where `content-type` is other than `json`
const getBody = <T>(c: Response | Request): Promise<T> => {
  const contentType = c.headers.get("content-type");

  if (contentType && contentType.includes("application/json")) {
    return c.json();
  }

  if (contentType && contentType.includes("application/pdf")) {
    return c.blob() as Promise<T>;
  }

  return c.text() as Promise<T>;
};

// A request path must stay a plain `/api/...` path: a route param such as `../..//evil.example`
// (React Router decodes `%2F`) would otherwise resolve to another API path, or to a
// protocol-relative `//host` URL that sends the bearer token to another origin.
const DOT_SEGMENTS = new Set([".", "..", "%2e", "%2e%2e", ".%2e", "%2e."]);

export const assertSafeApiPath = (contextUrl: string): void => {
  const path = contextUrl.split(/[?#]/, 1)[0];
  const hasDotSegment = path.split("/").some((segment) => DOT_SEGMENTS.has(segment.toLowerCase()));
  if (!path.startsWith("/api/") || path.includes("//") || path.includes("\\") || hasDotSegment) {
    throw new Error(`Refusing unsafe API path: ${contextUrl}`);
  }
};

// NOTE: Update just base url
const getUrl = (contextUrl: string): string => {
  assertSafeApiPath(contextUrl);
  // Use relative URLs when served from same origin (no VITE_BASE_URL set)
  // This avoids CORS issues when UI is served from Django
  const baseUrl = import.meta.env.VITE_BASE_URL;

  if (!baseUrl) {
    // No base URL - use relative path (same origin)
    // Include URL prefix for deployments with stage prefix (e.g., /prod)
    const url = new URL(contextUrl, "http://placeholder");
    return `${urlPrefix}${url.pathname}${url.search}`;
  }

  // Base URL specified - use absolute URL (for development with separate servers)
  const cleanBaseUrl = baseUrl.replace(/\/$/, ""); // Remove trailing slash
  const url = new URL(contextUrl, cleanBaseUrl);
  const requestUrl = new URL(`${cleanBaseUrl}${url.pathname}${url.search}`);

  return requestUrl.toString();
};

// NOTE: Add headers
const getHeaders = (headers?: HeadersInit, token?: string): HeadersInit => {
  const authToken =
    token || (typeof window !== "undefined" ? localStorage.getItem("authToken") : null);
  const defaultHeaders: HeadersInit = authToken ? { Authorization: `Bearer ${authToken}` } : {};

  return {
    ...defaultHeaders,
    ...headers,
  };
};

// Endpoints used by the auth-context bootstrap. A 401 here is expected for
// anonymous visitors — let the caller decide what to do, do not hard-redirect.
const AUTH_BOOTSTRAP_PATHS = ["/api/auth/me/", "/api/token/"] as const;
const isAuthBootstrapUrl = (url: string): boolean =>
  AUTH_BOOTSTRAP_PATHS.some((p) => url.includes(p));

// Redirect to login page
const redirectToLogin = () => {
  if (typeof window !== "undefined") {
    // Clear auth data
    localStorage.removeItem("authToken");
    localStorage.removeItem("refreshToken");
    localStorage.removeItem("username");
    // Set flag to show message on login page
    localStorage.setItem("authExpired", "true");
    // Redirect to SPA login (honor stage prefix and SPA basename)
    window.location.href = `${urlPrefix}/ui/login`;
  }
};

// Attempt to refresh the token
const refreshToken = async (): Promise<string | null> => {
  const refreshTokenValue =
    typeof window !== "undefined" ? localStorage.getItem("refreshToken") : null;

  if (!refreshTokenValue) {
    return null;
  }

  try {
    // Use relative URL when no base URL specified (same origin)
    // Include URL prefix for deployments with stage prefix (e.g., /prod)
    const baseUrl = import.meta.env.VITE_BASE_URL;
    const refreshUrl = baseUrl
      ? `${baseUrl.replace(/\/$/, "")}/api/token/refresh/`
      : `${urlPrefix}/api/token/refresh/`;
    const response = await fetch(refreshUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh: refreshTokenValue }),
      credentials: "include",
    });

    if (response.ok) {
      const data = await response.json();
      const newAccessToken = data.access;

      if (newAccessToken && typeof window !== "undefined") {
        localStorage.setItem("authToken", newAccessToken);
        // kippo rotates refresh tokens and blacklists the used one: keep the new one for the next refresh
        if (data.refresh) {
          localStorage.setItem("refreshToken", data.refresh);
        }
        return newAccessToken;
      }
    }

    // Refresh failed
    return null;
  } catch {
    return null;
  }
};

// Get or wait for refreshed token. Null when there is no refresh token or the refresh is refused.
export const getRefreshedToken = async (): Promise<string | null> => {
  if (isRefreshing && refreshPromise) {
    // Wait for the existing refresh attempt
    return refreshPromise;
  }

  isRefreshing = true;
  refreshPromise = refreshToken();

  try {
    const result = await refreshPromise;
    return result;
  } finally {
    isRefreshing = false;
    refreshPromise = null;
  }
};

export const customFetch = async <T>(url: string, options: RequestInit): Promise<T> => {
  const requestUrl = getUrl(url);
  const requestHeaders = getHeaders(options.headers);

  const requestInit: RequestInit = {
    ...options,
    headers: requestHeaders,
    credentials: "include", // Include cookies for Django session auth
  };

  const response = await fetch(requestUrl, requestInit);

  // Only 401 means that the sign-in is missing or over. A 403 is an answer to a signed-in user who may
  // not do this (e.g. deleting an effort entry): signing in again would not help, so the caller gets it.
  if (response.status === 401) {
    // Auth-bootstrap endpoints (/api/auth/me/, /api/token/*) must return their
    // 401 to the caller — auth-context relies on this to fall back gracefully
    // for users with an expired/missing session. Hard-redirecting here would
    // bounce a Django-logged-in user out of the SPA before they ever load it.
    if (isAuthBootstrapUrl(url)) {
      const data = await getBody<T>(response);
      return { status: response.status, data, headers: response.headers } as T;
    }

    const newToken = await getRefreshedToken();

    if (newToken) {
      // Retry the request with the new token
      const retryHeaders = getHeaders(options.headers, newToken);
      const retryInit: RequestInit = {
        ...options,
        headers: retryHeaders,
        credentials: "include", // Include cookies for session auth
      };

      const retryResponse = await fetch(requestUrl, retryInit);
      const retryData = await getBody<T>(retryResponse);

      // If still unauthorized after refresh, redirect to login
      if (retryResponse.status === 401) {
        redirectToLogin();
      }

      return { status: retryResponse.status, data: retryData, headers: retryResponse.headers } as T;
    }

    // Refresh failed - redirect to login
    redirectToLogin();
  }

  const data = await getBody<T>(response);

  return { status: response.status, data, headers: response.headers } as T;
};
