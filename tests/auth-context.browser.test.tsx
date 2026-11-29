import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";

// AuthProvider hands the signed-in user's profile timezone (`effective_timezone_name` from
// GET /api/auth/me/) to lib/dates, so instants are displayed where the user works.

const api = vi.hoisted(() => ({
  me: { status: 200, data: {} as Record<string, unknown> },
  meFails: false,
  // auth/me answers 401 until the access token is refreshed
  accessTokenExpired: false,
  refreshedToken: null as string | null,
}));

vi.mock("~/lib/api/custom-fetch", () => ({
  getRefreshedToken: () => {
    if (api.refreshedToken) api.accessTokenExpired = false;
    return Promise.resolve(api.refreshedToken);
  },
}));

vi.mock("~/lib/api/generated/auth/auth", () => ({
  authMeRetrieve: () => {
    if (api.meFails) return Promise.reject(new Error("offline"));
    if (api.accessTokenExpired) return Promise.resolve({ status: 401, data: {} });
    return Promise.resolve(api.me);
  },
  tokenFromSessionRetrieve: () => Promise.resolve({ status: 403, data: {} }),
  tokenCreate: () => Promise.resolve({ status: 200, data: { access: "a", refresh: "r" } }),
}));

import { AuthProvider, useAuth } from "../app/lib/auth-context";
import { formatDisplayDateTime, setDisplayTimeZone } from "../app/lib/dates";

// 2026-11-28 03:00 UTC = 12:00 in Tokyo = 11/27 19:00 in Los Angeles
const INSTANT = "2026-11-28T03:00:00Z";
const IN_TOKYO = "2026/11/28 12:00";
const IN_LOS_ANGELES = "2026/11/27 19:00";

const flush = () => new Promise((resolve) => setTimeout(resolve, 50));

let auth: ReturnType<typeof useAuth>;
function Probe() {
  auth = useAuth();
  // What a gated route renders: nothing until the auth check settles.
  return <output>{auth.isLoading ? "loading" : formatDisplayDateTime(INSTANT)}</output>;
}

describe("AuthProvider: profile timezone for date display", () => {
  let container: HTMLDivElement;
  let root: Root;

  const mount = async () => {
    root.render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await flush();
  };

  beforeEach(() => {
    localStorage.clear();
    setDisplayTimeZone(undefined);
    api.meFails = false;
    api.accessTokenExpired = false;
    api.refreshedToken = null;
    api.me = { status: 200, data: { username: "member" } };
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    root.unmount();
    container.remove();
    setDisplayTimeZone(undefined);
  });

  test("the first render after the auth check uses the profile timezone", async () => {
    api.me.data.effective_timezone_name = "America/Los_Angeles";
    await mount();
    expect(container.textContent).toBe(IN_LOS_ANGELES);
  });

  test("a profile without a timezone, or one that cannot be read, is shown in JST", async () => {
    await mount();
    expect(container.textContent).toBe(IN_TOKYO);

    root.unmount();
    root = createRoot(container);
    api.meFails = true;
    await mount();
    expect(container.textContent).toBe(IN_TOKYO);
  });

  test("a reload with an expired access token refreshes it and uses the profile timezone", async () => {
    localStorage.setItem("authToken", "expired");
    localStorage.setItem("username", "member");
    api.accessTokenExpired = true;
    api.refreshedToken = "refreshed";
    api.me.data.effective_timezone_name = "America/Los_Angeles";
    await mount();
    expect(auth.user).toEqual({ username: "member", token: "refreshed" });
    expect(container.textContent).toBe(IN_LOS_ANGELES);
  });

  test("a reload with an expired access token that cannot be refreshed keeps the stored token and JST", async () => {
    localStorage.setItem("authToken", "expired");
    localStorage.setItem("username", "member");
    api.accessTokenExpired = true;
    api.me.data.effective_timezone_name = "America/Los_Angeles";
    await mount();
    expect(auth.user).toEqual({ username: "member", token: "expired" });
    expect(container.textContent).toBe(IN_TOKYO);
  });

  test("a password login reads the profile timezone; logout returns to JST", async () => {
    api.meFails = true;
    await mount();
    expect(auth.user).toBeNull();

    api.meFails = false;
    api.me.data.effective_timezone_name = "America/Los_Angeles";
    await auth.login("member", "password");
    await flush();
    expect(auth.user?.username).toBe("member");
    expect(container.textContent).toBe(IN_LOS_ANGELES);

    auth.logout();
    await flush();
    expect(formatDisplayDateTime(INSTANT)).toBe(IN_TOKYO);
  });
});
