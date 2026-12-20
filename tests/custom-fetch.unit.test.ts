import { afterEach, describe, expect, it, vi } from "vitest";
import { assertSafeApiPath, customFetch } from "~/lib/api/custom-fetch";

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
