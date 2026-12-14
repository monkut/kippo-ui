import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { useWeeklyEffort } from "../app/hooks/useWeeklyEffort";
import {
  weeklyEffortExpectedHoursRetrieve,
  weeklyEffortMissingWeeksRetrieve,
} from "~/lib/api/generated/weekly-effort/weekly-effort";

// Regression tests for the monthly-effort feature (PR #94 code review):
//  - the "今月の割当" panel + auto-calc must follow the SELECTED week's month, and
//  - a slow earlier-month response must NOT overwrite a newer month (last request wins).

// Controllable per-month deferreds, shared by the assignments + month-effort calls.
// vi.hoisted so the factory below can reference it (vi.mock is hoisted above imports).
const ctl = vi.hoisted(() => {
  const registry = new Map<string, { promise: Promise<unknown>; resolve: (v: unknown) => void }>();
  function get(key: string) {
    let entry = registry.get(key);
    if (!entry) {
      let resolve!: (v: unknown) => void;
      const promise = new Promise<unknown>((r) => {
        resolve = r;
      });
      entry = { promise, resolve };
      registry.set(key, entry);
    }
    return entry;
  }
  // A month-effort list call uses week_start_gte = `${month}-01` and week_start_lte at
  // month-end (day >= 28); the two-week window call never spans that far.
  function isMonthEffortCall(params: { week_start_gte?: string; week_start_lte?: string }) {
    const gte = params.week_start_gte ?? "";
    const lteDay = Number((params.week_start_lte ?? "").split("-")[2] ?? "0");
    return gte.endsWith("-01") && lteDay >= 28;
  }
  // entries returned for the two-week window (carry-over template source)
  const windowEntries: unknown[] = [];
  return { registry, get, isMonthEffortCall, windowEntries };
});

const fetchAllMonthlyAssignments = vi.hoisted(() =>
  vi.fn((params: { month: string }) => ctl.get(`A:${params.month.substring(0, 7)}`).promise),
);

// Projects open on or after the requested date (GET /api/projects/summary/, kippo#89).
const fetchAllProjectSummaries = vi.hoisted(() =>
  vi.fn((params: { open_on_or_after?: string }) =>
    Promise.resolve(
      [
        { id: "pa", name: "PA", category: "ai-development", closed_datetime: null },
        // closed 2026-05-20: open during May's weeks, not June's
        {
          id: "pz",
          name: "PZ",
          category: "ai-development",
          closed_datetime: "2026-05-20T10:00:00+09:00",
        },
      ].filter(
        (p) =>
          !p.closed_datetime || (params.open_on_or_after ?? "") <= p.closed_datetime.slice(0, 10),
      ),
    ),
  ),
);

vi.mock("~/lib/api/pagination", () => ({
  fetchAllMonthlyAssignments,
  fetchAllProjectSummaries,
}));
vi.mock("~/lib/api/generated/personal-holidays/personal-holidays", () => ({
  personalHolidaysList: vi.fn(() => Promise.resolve({ data: { results: [] } })),
}));
vi.mock("~/lib/api/generated/public-holidays/public-holidays", () => ({
  publicHolidaysList: vi.fn(() => Promise.resolve({ data: { results: [] } })),
}));
vi.mock("~/lib/api/generated/organization-holidays/organization-holidays", () => ({
  organizationHolidaysList: vi.fn(() => Promise.resolve({ data: { results: [] } })),
}));
vi.mock("~/lib/api/generated/weekly-effort/weekly-effort", () => ({
  weeklyEffortExpectedHoursRetrieve: vi.fn(() =>
    Promise.resolve({ status: 200, data: { expected_hours: 40 } }),
  ),
  weeklyEffortMissingWeeksRetrieve: vi.fn(() =>
    Promise.resolve({ status: 200, data: { missing_weeks: [] } }),
  ),
}));
vi.mock("~/lib/api/generated/projects/projects", () => ({
  projectsWeeklyeffortList: vi.fn(
    (params: { week_start_gte?: string; week_start_lte?: string }) => {
      if (ctl.isMonthEffortCall(params)) {
        return ctl.get(`E:${(params.week_start_gte ?? "").substring(0, 7)}`).promise;
      }
      return Promise.resolve({ data: { results: ctl.windowEntries } });
    },
  ),
  projectsWeeklyeffortCreate: vi.fn(() => Promise.resolve({ data: {} })),
  projectsWeeklyeffortPartialUpdate: vi.fn(() => Promise.resolve({ data: {} })),
  projectsWeeklyeffortDestroy: vi.fn(() => Promise.resolve({ data: {} })),
}));

function resolveMonth(
  month: string,
  data: { effort: Array<{ project: string; hours: number }>; assignments?: unknown[] },
) {
  ctl.get(`A:${month}`).resolve(data.assignments ?? []);
  ctl.get(`E:${month}`).resolve({ data: { results: data.effort } });
}

function assignment(project: string, percentage: number) {
  return { id: `${project}-id`, project, project_name: project, user_username: "me", percentage };
}

const USER = "me";

function Harness({ weekStart }: { weekStart: string }) {
  const { monthHoursByProject, monthlyAssignments } = useWeeklyEffort(USER, weekStart);
  return (
    <div data-testid="state">
      {JSON.stringify({
        hours: monthHoursByProject,
        assignments: monthlyAssignments.map((a) => a.project_name),
      })}
    </div>
  );
}

async function waitForState(
  container: HTMLElement,
  predicate: (s: { hours: Record<string, number>; assignments: string[] }) => boolean,
  timeout = 3000,
) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const text = container.querySelector('[data-testid="state"]')?.textContent;
    if (text) {
      const parsed = JSON.parse(text);
      if (predicate(parsed)) return parsed;
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  const text = container.querySelector('[data-testid="state"]')?.textContent;
  throw new Error(`state predicate not met; last state = ${text}`);
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("useWeeklyEffort — target-month monthly data (PR #94)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    ctl.registry.clear();
    fetchAllMonthlyAssignments.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    root.unmount();
    container.remove();
    ctl.registry.clear();
  });

  test("loads the selected week's month, then switches when navigating across months", async () => {
    root.render(<Harness weekStart="2026-05-11" />);
    resolveMonth("2026-05", {
      effort: [{ project: "pa", hours: 4 }],
      assignments: [assignment("pa", 50)],
    });
    await waitForState(container, (s) => s.hours.pa === 4 && s.assignments.includes("pa"));

    // Navigate into June and resolve its (different) data.
    root.render(<Harness weekStart="2026-06-08" />);
    resolveMonth("2026-06", {
      effort: [{ project: "pb", hours: 9 }],
      assignments: [assignment("pb", 30)],
    });
    await waitForState(container, (s) => s.hours.pb === 9 && s.assignments.includes("pb"));

    // May's data must be gone — the panel now reflects June, not the wall-clock month.
    const text = container.querySelector('[data-testid="state"]')?.textContent ?? "";
    expect(text).not.toContain("pa");
  });

  test("a stale earlier-month response does not overwrite a newer month (last request wins)", async () => {
    root.render(<Harness weekStart="2026-05-11" />);
    resolveMonth("2026-05", { effort: [{ project: "pa", hours: 4 }] });
    await waitForState(container, (s) => s.hours.pa === 4);

    // Navigate June (leave pending), let its fetch fire, then navigate July (leave pending).
    root.render(<Harness weekStart="2026-06-08" />);
    await tick();
    root.render(<Harness weekStart="2026-07-06" />);
    await tick();

    // Resolve the NEWER month (July) first, then the OLDER in-flight month (June).
    resolveMonth("2026-07", { effort: [{ project: "pc", hours: 5 }] });
    await waitForState(container, (s) => s.hours.pc === 5);
    resolveMonth("2026-06", { effort: [{ project: "pb", hours: 99 }] });
    await tick();
    await tick();

    // June's late response must be dropped: state stays on July, never flips to pb.
    const text = container.querySelector('[data-testid="state"]')?.textContent ?? "";
    expect(text).toContain("pc");
    expect(text).not.toContain("pb");
  });

  test("requests the user's own assignments for the month, every page (kippo#90)", async () => {
    root.render(<Harness weekStart="2026-05-11" />);
    resolveMonth("2026-05", {
      effort: [],
      assignments: [assignment("pa", 20), assignment("pb", 70)],
    });
    // sorted by percentage, largest first
    await waitForState(container, (s) => s.assignments.join(",") === "pb,pa");
    expect(fetchAllMonthlyAssignments).toHaveBeenCalledWith({
      month: "2026-05-01",
      user_username: "me",
      page_size: 200,
    });
  });
});

function ProjectsHarness({ weekStart }: { weekStart: string }) {
  const { projects, templateEntries } = useWeeklyEffort(USER, weekStart);
  return (
    <>
      <div data-testid="projects">{projects.map((p) => p.id).join(",")}</div>
      <div data-testid="template">{templateEntries.map((e) => e.projectId).join(",")}</div>
    </>
  );
}

async function waitForProjects(container: HTMLElement, expected: string, timeout = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (container.querySelector('[data-testid="projects"]')?.textContent === expected) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  const text = container.querySelector('[data-testid="projects"]')?.textContent;
  throw new Error(`projects never became "${expected}"; last = "${text}"`);
}

describe("useWeeklyEffort — projects open during the selected week (kippo#89)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    ctl.registry.clear();
    ctl.windowEntries.length = 0;
    fetchAllProjectSummaries.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    root.unmount();
    container.remove();
    ctl.registry.clear();
  });

  test("loads the slim list for the selected week, one 200-row page", async () => {
    root.render(<ProjectsHarness weekStart="2026-06-01" />);
    await waitForProjects(container, "pa");
    expect(fetchAllProjectSummaries).toHaveBeenCalledTimes(1);
    expect(fetchAllProjectSummaries).toHaveBeenCalledWith({
      open_on_or_after: "2026-06-01",
      page_size: 200,
    });
  });

  test("an earlier week reloads the list; a later week reuses it", async () => {
    root.render(<ProjectsHarness weekStart="2026-06-01" />);
    await waitForProjects(container, "pa");

    // May 18: PZ closed on May 20, so it was open that week
    root.render(<ProjectsHarness weekStart="2026-05-18" />);
    await waitForProjects(container, "pa,pz");
    expect(fetchAllProjectSummaries).toHaveBeenLastCalledWith({
      open_on_or_after: "2026-05-18",
      page_size: 200,
    });

    // a later week is covered by the list loaded for May 18 (the picker filters per week)
    root.render(<ProjectsHarness weekStart="2026-06-08" />);
    await tick();
    await tick();
    expect(fetchAllProjectSummaries).toHaveBeenCalledTimes(2);
  });

  test("the carry-over template skips a project closed before the loaded list's cutoff", async () => {
    // last week's entries: PA (open) and PX, closed long ago, so not in the list
    ctl.windowEntries.push(
      { id: 1, project: "pa", project_name: "PA", week_start: "2026-05-25", hours: 8 },
      { id: 2, project: "px", project_name: "PX", week_start: "2026-05-25", hours: 4 },
    );
    root.render(<ProjectsHarness weekStart="2026-06-01" />);
    await waitForProjects(container, "pa");
    const start = Date.now();
    while (
      container.querySelector('[data-testid="template"]')?.textContent !== "pa" &&
      Date.now() - start < 3000
    ) {
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(container.querySelector('[data-testid="template"]')?.textContent).toBe("pa");
  });
});

function LoadingHarness({ weekStart }: { weekStart: string }) {
  const { isLoading, missingWeeks, expectedHours } = useWeeklyEffort(USER, weekStart);
  return (
    <div data-testid="loading">{JSON.stringify({ isLoading, missingWeeks, expectedHours })}</div>
  );
}

async function waitForLoading(
  container: HTMLElement,
  predicate: (s: {
    isLoading: boolean;
    missingWeeks: string[];
    expectedHours: number | null;
  }) => boolean,
  timeout = 3000,
) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const text = container.querySelector('[data-testid="loading"]')?.textContent;
    if (text && predicate(JSON.parse(text))) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  const text = container.querySelector('[data-testid="loading"]')?.textContent;
  throw new Error(`loading predicate not met; last state = ${text}`);
}

describe("useWeeklyEffort — first load (kippo#98)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    ctl.registry.clear();
    ctl.windowEntries.length = 0;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    root.unmount();
    container.remove();
    ctl.registry.clear();
  });

  test("the page leaves loading before missing weeks and expected hours answer", async () => {
    let answerMissingWeeks!: (v: unknown) => void;
    let answerExpectedHours!: (v: unknown) => void;
    vi.mocked(weeklyEffortMissingWeeksRetrieve).mockImplementationOnce(
      () => new Promise((r) => (answerMissingWeeks = r)) as never,
    );
    vi.mocked(weeklyEffortExpectedHoursRetrieve).mockImplementationOnce(
      () => new Promise((r) => (answerExpectedHours = r)) as never,
    );

    root.render(<LoadingHarness weekStart="2026-06-01" />);
    await waitForLoading(container, (s) => !s.isLoading);
    await waitForLoading(container, (s) => s.missingWeeks.length === 0 && s.expectedHours === null);

    answerMissingWeeks({ status: 200, data: { missing_weeks: ["2026-05-25"] } });
    answerExpectedHours({ status: 200, data: { expected_hours: 32 } });
    await waitForLoading(
      container,
      (s) => s.missingWeeks.join() === "2026-05-25" && s.expectedHours === 32,
    );
  });
});
