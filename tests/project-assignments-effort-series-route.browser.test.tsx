import { userEvent } from "@vitest/browser/context";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createRoot } from "react-dom/client";
import type {
  KippoProject,
  OrganizationMemberDetail,
  ProjectEffortSeries,
  ProjectMonthlyAssignment,
  ProjectsEffortSeriesListParams,
} from "~/lib/api/generated/models";
import { firstOfMonth } from "~/lib/dates";

// kiconiaworks/kippo#106: the 月別プロジェクト割当 route loads every active project's 稼働推移 series
// in one request for the displayed month, and the matrix draws the 合計 (%) mark and hover graph
// from it. The series is optional data: a failed request leaves the matrix without marks.

const MONTH = firstOfMonth(new Date());

const auth = vi.hoisted(() => ({
  state: { user: { username: "me" } as { username: string } | null, isLoading: false },
}));
const api = vi.hoisted(() => ({
  calls: [] as unknown[],
  fail: false,
}));

vi.mock("react-router", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Link: ({ children }: { children: unknown }) => children,
}));
vi.mock("~/lib/auth-context", () => ({ useAuth: () => auth.state }));
vi.mock("~/lib/api/pagination", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchAllProjects: async () => [
    {
      id: "p1",
      name: "Contract100",
      confidence: 100,
      organization: "org-1",
      customer_name: "Cust",
      start_date: MONTH,
      target_date: null,
      weekly_effort_users: [],
    } as unknown as KippoProject,
  ],
  // 50% × 20 days × 8h = 80h assigned
  fetchAllMonthlyAssignments: async () => [
    {
      id: 1,
      project: "p1",
      user: "u-alice",
      user_username: "alice",
      user_display_name: "Alice",
      month: MONTH,
      percentage: 50,
      is_confirmed: true,
    } as ProjectMonthlyAssignment,
  ],
}));
vi.mock("~/lib/api/generated/organizations/organizations", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  organizationsMembersRetrieve: async () => ({
    status: 200,
    data: {
      members: [
        {
          user_id: "u-alice",
          username: "alice",
          display_name: "Alice",
          is_assignable: true,
          available_work_days: 20,
        } as OrganizationMemberDetail,
      ],
    },
  }),
}));
vi.mock("~/lib/api/generated/projects/projects", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  projectsEffortSeriesList: async (params: ProjectsEffortSeriesListParams) => {
    api.calls.push(params);
    if (api.fail) throw new Error("effort-series unavailable");
    // 20h logged before the month + 80h assigned = 100h vs 60h expected → above
    const series: ProjectEffortSeries = {
      project: "p1",
      day_workhours: 8,
      allocated_effort_hours: 400,
      actual_hours_before_month: 20,
      expected_hours_at_month_end: 60,
      months: [{ month: MONTH, actual_hours: 30, expected_hours: 60 }],
    };
    return { status: 200, data: [series] };
  },
}));

import { MemoryRouter } from "react-router";
import ProjectAssignmentsMonthly from "../app/routes/project-assignments";

async function waitFor<T>(probe: () => T | null | undefined, timeout = 2000): Promise<T | null> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = probe();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 20));
  }
  return null;
}

describe("月別プロジェクト割当 effort series (kippo#106)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    api.calls = [];
    api.fail = false;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    root.unmount();
    container.remove();
  });

  const renderRoute = () =>
    root.render(
      <MemoryRouter initialEntries={["/project-assignments"]}>
        <ProjectAssignmentsMonthly />
      </MemoryRouter>,
    );
  const totalLink = () => container.querySelector<HTMLAnchorElement>('a[href*="/status/"]');
  const mark = () => container.querySelector<HTMLElement>("[data-budget-level]");

  test("one request for the displayed month drives the mark and the hover graph", async () => {
    renderRoute();
    expect((await waitFor(mark))?.dataset.budgetLevel).toBe("above");
    expect(api.calls).toEqual([{ is_active: true, month: MONTH }]);

    await userEvent.hover(totalLink() as HTMLAnchorElement);
    const card = await waitFor(() => document.querySelector('[role="tooltip"]'));
    expect(card?.textContent).toContain("割当後の累計 100h（当月割当 80h、うち当月実績 10h）");
    expect(card?.querySelector('[data-testid="effort-trend-chart"]')).not.toBeNull();
    await userEvent.unhover(totalLink() as HTMLAnchorElement);
  });

  test("a failed series request leaves the matrix usable, without marks", async () => {
    api.fail = true;
    renderRoute();
    expect((await waitFor(totalLink))?.textContent).toBe("50%");
    await waitFor(() => api.calls.length > 0);
    expect(mark()).toBeNull();
    expect(container.textContent).not.toContain("データの取得に失敗しました");
  });
});
