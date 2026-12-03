import { beforeEach, describe, expect, test, vi } from "vitest";

// monthlyCostsSummaryList is mocked so the grouping can be driven directly (kiconiaworks/kippo#91).
const api = vi.hoisted(() => ({
  calls: [] as unknown[],
  response: { status: 200, data: [] as unknown[] } as { status: number; data: unknown[] } | Error,
}));
vi.mock("~/lib/api/generated", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/lib/api/generated")>();
  return {
    ...actual,
    monthlyCostsSummaryList: (params?: unknown) => {
      api.calls.push(params);
      return api.response instanceof Error
        ? Promise.reject(api.response)
        : Promise.resolve(api.response);
    },
  };
});

import { fetchMonthlyCostSummaryByProject } from "~/components/infra-cost-display";

const total = (project: string, month: string, amount: number, currency = "USD") => ({
  project,
  month,
  currency,
  total: amount,
});

describe("fetchMonthlyCostSummaryByProject", () => {
  beforeEach(() => {
    api.calls = [];
    api.response = { status: 200, data: [] };
  });

  test("one unfiltered summary request serves every project", async () => {
    api.response = {
      status: 200,
      data: [
        total("proj-a", "2026-10-01", 10),
        total("proj-a", "2026-11-01", 20),
        total("proj-b", "2026-10-01", 5),
      ],
    };

    const costsByProject = await fetchMonthlyCostSummaryByProject();

    expect(api.calls).toEqual([undefined]);
    expect(Object.keys(costsByProject).sort()).toEqual(["proj-a", "proj-b"]);
    expect(costsByProject["proj-a"].map((row) => row.total)).toEqual([10, 20]);
    expect(costsByProject["proj-b"].map((row) => row.total)).toEqual([5]);
  });

  test("a project without costs has no entry", async () => {
    api.response = { status: 200, data: [total("proj-a", "2026-10-01", 10)] };

    expect((await fetchMonthlyCostSummaryByProject())["proj-z"]).toBeUndefined();
  });

  test("a failed request leaves every project without costs", async () => {
    api.response = new Error("network");
    expect(await fetchMonthlyCostSummaryByProject()).toEqual({});

    api.response = { status: 500, data: [] };
    expect(await fetchMonthlyCostSummaryByProject()).toEqual({});
  });
});
