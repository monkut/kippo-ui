import { describe, expect, test } from "vitest";
import {
  apiCalls,
  callsTo,
  checksOrFailure,
  evaluateRoute,
  everyCallHas,
  exactlyOne,
  evaluateSchema,
  isSafeRequest,
  manifestName,
  median,
  type NetworkRow,
  noCallTo,
  parameterlessGetPaths,
  parseEnvFile,
  releaseAssetName,
  type RouteObservation,
  routeLabel,
  slideshowProblems,
  specOperations,
} from "../scripts/smoke/lib";

const BASE = "https://example.test/prod";
const row = (overrides: Partial<NetworkRow> = {}): NetworkRow => ({
  method: "GET",
  url: `${BASE}/api/projects/`,
  status: 200,
  ms: 100,
  bytes: 10,
  ...overrides,
});
const observation = (overrides: Partial<RouteObservation> = {}): RouteObservation => ({
  finalUrl: `${BASE}/ui/projects`,
  text: "プロジェクト一覧 ".repeat(10),
  network: [row()],
  consoleErrors: [],
  pageErrors: [],
  blockedWrites: [],
  ...overrides,
});
const expectation = { mustContain: ["プロジェクト一覧"], maxApiRequests: 30 };
const problemsOf = (overrides: Partial<RouteObservation>) =>
  evaluateRoute(observation(overrides), expectation).problems;

describe("smoke: isSafeRequest", () => {
  test("reads are safe, writes are not", () => {
    expect(isSafeRequest("GET", `${BASE}/api/projects/`)).toBe(true);
    expect(isSafeRequest("POST", `${BASE}/api/projects/`)).toBe(false);
    expect(isSafeRequest("DELETE", `${BASE}/api/projects/1/`)).toBe(false);
    expect(isSafeRequest("POST", "https://listener.test/sessions/current/focus")).toBe(false);
  });

  test("the SPA's JWT refresh is allowed; signing in is not", () => {
    expect(isSafeRequest("POST", `${BASE}/api/token/refresh/`)).toBe(true);
    expect(isSafeRequest("POST", `${BASE}/api/token/`)).toBe(false);
  });
});

describe("smoke: evaluateRoute problems", () => {
  test("a healthy mount has none", () => {
    expect(evaluateRoute(observation(), expectation)).toEqual({ problems: [], warnings: [] });
  });

  test("login redirect, loading text, error text, empty page, missing text", () => {
    expect(problemsOf({ finalUrl: `${BASE}/ui/login` })).toContain("redirected to login");
    expect(problemsOf({ text: `プロジェクト一覧 ${"読み込み中".repeat(10)}` })[0]).toMatch("still");
    expect(
      problemsOf({ text: `プロジェクト一覧 ${"x".repeat(40)} 読み込みに失敗しました` })[0],
    ).toMatch("error message shown");
    expect(problemsOf({ text: "プロジェクト一覧" })[0]).toMatch("near-empty page");
    expect(problemsOf({ text: "x".repeat(50) })[0]).toMatch("missing text: プロジェクト一覧");
  });

  test("4xx / 5xx responses and network failures fail the route", () => {
    expect(problemsOf({ network: [row({ status: 500 })] })[0]).toMatch("1 failed request(s)");
    expect(problemsOf({ network: [row({ status: 404 })] })[0]).toMatch("→ 404");
    expect(
      problemsOf({ network: [row({ status: null, failure: "net::ERR_CONNECTION_RESET" })] })[0],
    ).toMatch("ERR_CONNECTION_RESET");
  });

  test("the from-session 403 and cancelled requests are expected", () => {
    const fromSession = row({ url: `${BASE}/api/token/from-session/`, status: 403 });
    const cancelled = row({ status: null, failure: "net::ERR_ABORTED" });
    expect(problemsOf({ network: [fromSession, cancelled] })).toEqual([]);
    // Only that exact response is allowed: another status, or another 403, still fails.
    expect(problemsOf({ network: [{ ...fromSession, status: 500 }] })).toHaveLength(1);
    expect(problemsOf({ network: [row({ status: 403 })] })).toHaveLength(1);
  });

  test("a blocked write, a script console error and an uncaught error fail the route", () => {
    expect(problemsOf({ blockedWrites: ["POST https://listener.test/focus"] })[0]).toMatch(
      "1 write request(s) blocked",
    );
    expect(problemsOf({ pageErrors: ["Minified React error #310"] })[0]).toMatch("#310");
    expect(problemsOf({ consoleErrors: ["TypeError: x is undefined"] })[0]).toMatch("TypeError");
    // The browser's own line for a failed response is judged by the network rule instead.
    expect(
      problemsOf({ consoleErrors: ["Failed to load resource: the server responded with 403"] }),
    ).toEqual([]);
  });
});

describe("smoke: evaluateRoute warnings", () => {
  test("too many API requests and duplicate requests warn without failing", () => {
    const costs = Array.from({ length: 31 }, (_, index) =>
      row({ url: `${BASE}/api/monthly-costs/?project=${index}` }),
    );
    const fanOut = evaluateRoute(observation({ network: costs }), expectation);
    expect(fanOut.problems).toEqual([]);
    expect(fanOut.warnings).toEqual(["31 API requests (budget 30)"]);

    const twice = evaluateRoute(observation({ network: [row(), row()] }), expectation);
    expect(twice.warnings[0]).toMatch("1 duplicate request(s)");
  });

  test("static assets do not count as API requests", () => {
    const assets = Array.from({ length: 40 }, (_, index) =>
      row({ url: `${BASE}/static/ui/assets/chunk-${index}.js` }),
    );
    expect(evaluateRoute(observation({ network: assets }), expectation).warnings).toEqual([]);
  });
});

describe("smoke: file and name helpers", () => {
  test("parseEnvFile reads KEY=VALUE, export prefixes and quotes; skips comments", () => {
    const env = parseEnvFile("# comment\nA=1\nexport B=\"two words\"\nC='x=y'\n\nnot a line\n");
    expect(env).toEqual({ A: "1", B: "two words", C: "x=y" });
  });

  test("specOperations reads paths and methods under `paths:` only", () => {
    const yaml = [
      "openapi: 3.0.3",
      "paths:",
      "  /api/projects/:",
      "    get:",
      "      operationId: projects_list",
      "    post:",
      "      operationId: projects_create",
      "  /api/projects/{id}/:",
      "    get:",
      "      operationId: projects_retrieve",
      "  /api/token/:",
      "    post:",
      "      operationId: token_create",
      "components:",
      "  schemas:",
      "    get:",
      "      type: object",
    ].join("\n");
    const operations = specOperations(yaml);
    expect(operations).toEqual({
      "/api/projects/": ["get", "post"],
      "/api/projects/{id}/": ["get"],
      "/api/token/": ["post"],
    });
    expect(parameterlessGetPaths(operations)).toEqual(["/api/projects/"]);
  });

  test("manifestName finds the manifest in a shell or a tarball listing", () => {
    expect(manifestName('<link href="/prod/static/ui/assets/manifest-6aeda147.js">')).toBe(
      "manifest-6aeda147.js",
    );
    expect(manifestName("./assets/root-CremaH2E.js\n./assets/manifest-0ddcbeed.js\n")).toBe(
      "manifest-0ddcbeed.js",
    );
    expect(manifestName("<html></html>")).toBeNull();
  });

  test("releaseAssetName follows the stage prefix, as kippo's update_ui does", () => {
    expect(releaseAssetName("https://example.test/prod")).toBe("kippo-ui-build-prod.tar.gz");
    expect(releaseAssetName("https://example.test/stg/")).toBe("kippo-ui-build-stg.tar.gz");
    expect(releaseAssetName("https://example.test")).toBe("kippo-ui-build.tar.gz");
  });

  test("routeLabel is file-name safe and hides ids", () => {
    expect(routeLabel("")).toBe("index");
    expect(routeLabel("weekly-effort/yearly")).toBe("weekly-effort_yearly");
    expect(routeLabel("projects/ec6d6d7b-2d4d-4c3b-8a81-191d76c620f1/edit")).toBe(
      "projects_ID_edit",
    );
  });

  test("median", () => {
    expect(median([])).toBe(0);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
  });
});

describe("smoke: evaluateSchema", () => {
  test("every spec path deployed passes; extra deployed paths are noted", () => {
    expect(evaluateSchema(["/api/a/"], ["/api/a/"])).toEqual({ status: "pass", detail: "1 paths" });
    const { status, detail } = evaluateSchema(["/api/a/"], ["/api/a/", "/api/b/"]);
    expect(status).toBe("pass");
    expect(detail).toContain("1 deployed path(s) the UI spec does not have yet");
  });

  test("a spec path that is not deployed fails", () => {
    const { status, detail } = evaluateSchema(["/api/a/", "/api/b/"], ["/api/a/"]);
    expect(status).toBe("fail");
    expect(detail).toContain("1 not deployed: /api/b/");
  });

  test("a spec or a deployed schema without paths fails", () => {
    expect(evaluateSchema([], ["/api/a/"]).status).toBe("fail");
    expect(evaluateSchema(["/api/a/"], []).status).toBe("fail");
  });
});

describe("smoke: slideshowProblems", () => {
  test("slides that advance through API projects are fine", () => {
    expect(slideshowProblems(["A", "B"], ["A", "B", "C"])).toEqual([]);
  });

  test("a single active project is a single slide", () => {
    expect(slideshowProblems(["A"], ["A"])).toEqual([]);
  });

  test("a slideshow stuck on the first of several projects fails", () => {
    expect(slideshowProblems(["A"], ["A", "B"])).toEqual([
      "slideshow did not advance on ArrowRight",
    ]);
  });

  test("a slide the API did not return fails", () => {
    expect(slideshowProblems(["A", "X"], ["A", "B"])).toEqual([
      "1 slide(s) not in the API list: X",
    ]);
  });
});

describe("smoke: checksOrFailure", () => {
  test("returns the checks of a run that finishes", async () => {
    const checks = [{ name: "a", status: "pass" as const }];
    expect(await checksOrFailure("group", async () => checks)).toBe(checks);
  });

  test("a run that throws becomes one failed check", async () => {
    const failing = () => Promise.reject(new Error("browser did not start\nstack"));
    expect(await checksOrFailure("UI checks", failing)).toEqual([
      { name: "UI checks", status: "fail", detail: "did not finish: browser did not start" },
    ]);
  });
});

describe("smoke: request rules", () => {
  const calls = (...paths: string[]) =>
    apiCalls(paths.map((path) => row({ url: `${BASE}${path}` })));

  test("apiCalls drops the stage prefix, keeps the query and skips non-API requests", () => {
    const [call, ...rest] = apiCalls([
      row({ url: `${BASE}/api/projects/summary/?page_size=200&open_on_or_after=2026-11-30` }),
      row({ url: `${BASE}/static/ui/assets/app.js` }),
    ]);
    expect(rest).toEqual([]);
    expect(call.path).toBe("/api/projects/summary/");
    expect(call.params.get("open_on_or_after")).toBe("2026-11-30");
  });

  test("callsTo matches the path exactly and every listed parameter", () => {
    const seen = calls("/api/projects/?is_active=true&page_size=200", "/api/projects/summary/");
    expect(callsTo(seen, "/api/projects/")).toHaveLength(1);
    expect(callsTo(seen, "/api/projects/", { is_active: "true", page_size: true })).toHaveLength(1);
    expect(callsTo(seen, "/api/projects/", { page_size: "50" })).toHaveLength(0);
  });

  test("exactlyOne fails on zero, two, or one call without the parameters", () => {
    const rule = exactlyOne("/api/projects/", { page_size: "200" });
    expect(rule(calls("/api/projects/?page_size=200"))).toBe(true);
    expect(rule(calls())).toBe(false);
    expect(
      rule(calls("/api/projects/?page_size=200&page=1", "/api/projects/?page_size=200&page=2")),
    ).toBe(false);
    expect(rule(calls("/api/projects/?page=1"))).toBe(false);
  });

  test("everyCallHas needs at least one call, and all of them filtered", () => {
    const rule = everyCallHas("/api/monthly-assignments/", { user_username: true });
    expect(rule(calls("/api/monthly-assignments/?user_username=me&page=1"))).toBe(true);
    expect(rule(calls())).toBe(false);
    expect(
      rule(
        calls(
          "/api/monthly-assignments/?user_username=me",
          "/api/monthly-assignments/?month=2026-11-01",
        ),
      ),
    ).toBe(false);
  });

  test("noCallTo matches a path string exactly, or a pattern", () => {
    expect(noCallTo("/api/monthly-costs/")(calls("/api/monthly-costs/summary/"))).toBe(true);
    expect(noCallTo("/api/monthly-costs/")(calls("/api/monthly-costs/?page=2"))).toBe(false);
    const detail = noCallTo(/^\/api\/projects\/[0-9a-f-]{36}\/$/);
    expect(detail(calls("/api/projects/summary/"))).toBe(true);
    expect(detail(calls("/api/projects/34a67091-4312-4e06-99a1-bc704ccd5a09/"))).toBe(false);
  });

  test("a rule that does not hold fails the route and names its expectation", () => {
    const requestRules = [
      {
        expect: "no /api/token/from-session/ (kippo#88)",
        holds: noCallTo("/api/token/from-session/"),
      },
      { expect: "one /api/projects/", holds: exactlyOne("/api/projects/") },
    ];
    const network = [row(), row({ url: `${BASE}/api/token/from-session/`, status: 403 })];
    const result = evaluateRoute(observation({ network }), { ...expectation, requestRules });
    expect(result.problems).toEqual(["request rule: no /api/token/from-session/ (kippo#88)"]);
    expect(evaluateRoute(observation(), { ...expectation, requestRules }).problems).toEqual([]);
  });
});
