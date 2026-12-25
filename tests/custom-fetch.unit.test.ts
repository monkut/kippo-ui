import { afterEach, describe, expect, it, vi } from "vitest";
import { assertSafeApiPath, customFetch, getRefreshedToken } from "~/lib/api/custom-fetch";

describe("assertSafeApiPath", () => {
  it.each([
    "/api/projects/",
    "/api/projects/0b6f0a4e-1d1c-4c55-9a8e-8f4b2f0f3c1a/",
    "/api/projects/weeklyeffort/?week_start_gte=2026-12-01&user_username=a..b",
    "/api/requirements/business-requirements/12/comments/",
  ])("accepts %s", (path) => {
    expect(() => assertSafeApiPath(path)).not.toThrow();
  });

  it.each([
    // route param `../..//evil.example` (React Router decodes %2F) inserted into a generated path
    "/api/projects/../..//evil.example/",
    "/api/projects/../token/",
    "/api/projects/./x/",
    "/api/projects/%2e%2e/token/",
    "/api/projects/.%2E/token/",
    "//evil.example/api/",
    "/api//evil.example/",
    "/api/projects/\\evil.example/",
    "https://evil.example/api/projects/",
    "/admin/",
  ])("rejects %s", (path) => {
    expect(() => assertSafeApiPath(path)).toThrow(/unsafe API path/);
  });
});

describe("customFetch", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not send a request for an unsafe path", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      customFetch("/api/projects/../..//evil.example/", { method: "GET" }),
    ).rejects.toThrow(/unsafe API path/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("getRefreshedToken", () => {
  const stubStorage = (initial: Record<string, string>) => {
    const store = new Map(Object.entries(initial));
    vi.stubGlobal("window", {});
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    });
    return store;
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("refreshes twice in a row against a server that rotates and blacklists refresh tokens", async () => {
    const store = stubStorage({ authToken: "access-0", refreshToken: "refresh-0" });
    let count = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const { refresh } = JSON.parse(init.body as string);
        if (refresh !== `refresh-${count}`) {
          return Response.json({ code: "token_not_valid" }, { status: 401 });
        }
        count += 1;
        return Response.json({ access: `access-${count}`, refresh: `refresh-${count}` });
      }),
    );

    expect(await getRefreshedToken()).toBe("access-1");
    expect(store.get("refreshToken")).toBe("refresh-1");
    expect(await getRefreshedToken()).toBe("access-2");
    expect(store.get("authToken")).toBe("access-2");
    expect(store.get("refreshToken")).toBe("refresh-2");
  });

  it("keeps the stored refresh token when the response has none", async () => {
    const store = stubStorage({ refreshToken: "refresh-0" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ access: "access-1" })),
    );

    expect(await getRefreshedToken()).toBe("access-1");
    expect(store.get("refreshToken")).toBe("refresh-0");
  });
});
