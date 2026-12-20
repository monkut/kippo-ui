import { describe, expect, test } from "vitest";
import routes from "../app/routes";
import { clientLoader, hasValidProjectParams } from "../app/routes/project-params-guard";

// Every /projects/:id/* route sits under the guard, so a crafted :id (React Router decodes %2F
// to "/" in params) never reaches the generated `/api/projects/${id}/` URL builders.

const GUARD_FILE = "routes/project-params-guard.ts";
const PROJECT_ID = "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b";

type Entry = { file: string; path?: string; children?: Entry[] };

/** Leaf routes with their ancestor files. */
function leaves(
  entries: Entry[],
  ancestors: string[] = [],
): { path?: string; ancestors: string[] }[] {
  return entries.flatMap((entry) =>
    entry.children
      ? leaves(entry.children, [...ancestors, entry.file])
      : [{ path: entry.path, ancestors }],
  );
}

function loaderStatus(params: Record<string, string>): number | null {
  try {
    clientLoader({ params });
    return null;
  } catch (error) {
    return error instanceof Response ? error.status : -1;
  }
}

describe("project params guard", () => {
  test("every route with a :id param is nested under the guard", () => {
    const withId = leaves(routes as Entry[]).filter((leaf) => leaf.path?.includes(":id"));
    expect(withId.length).toBeGreaterThanOrEqual(5);
    for (const leaf of withId) {
      expect(leaf.ancestors, leaf.path).toContain(GUARD_FILE);
    }
  });

  test("accepts a project UUID, with or without a numeric reqId", () => {
    expect(hasValidProjectParams({ id: PROJECT_ID })).toBe(true);
    expect(hasValidProjectParams({ id: PROJECT_ID.toUpperCase(), reqId: "42" })).toBe(true);
    expect(loaderStatus({ id: PROJECT_ID })).toBeNull();
  });

  test.each([
    ["decoded traversal", { id: "../../api/customers/5/#" }],
    ["protocol-relative", { id: "../..//attacker.example" }],
    ["not a uuid", { id: "p1" }],
    ["uuid with suffix", { id: `${PROJECT_ID}/../x` }],
    ["missing id", {}],
    ["traversal in reqId", { id: PROJECT_ID, reqId: "1/../../x" }],
    ["non-numeric reqId", { id: PROJECT_ID, reqId: "abc" }],
  ])("rejects %s with a 404 before any child route loads", (_name, params) => {
    expect(hasValidProjectParams(params)).toBe(false);
    expect(loaderStatus(params)).toBe(404);
  });
});
