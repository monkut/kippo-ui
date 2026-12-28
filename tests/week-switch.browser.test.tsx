import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useWeekEntries, type UseWeekEntriesReturn } from "../app/hooks/useWeekEntries";

// monkut/kippo-ui#199: a reply for a week that was already left must not be shown under another week.

type Deferred = { promise: Promise<unknown>; resolve: (v: unknown) => void; reject: () => void };

// Every request stays open until the test answers it, so replies can arrive in any order.
const requests = vi.hoisted(() => {
  const open = new Map<string, Deferred[]>();
  return {
    open,
    add(key: string) {
      const deferred = {} as Deferred;
      deferred.promise = new Promise((resolve, reject) => {
        deferred.resolve = resolve;
        deferred.reject = () => reject(new Error("failed"));
      });
      open.set(key, [...(open.get(key) ?? []), deferred]);
      return deferred.promise;
    },
  };
});

vi.mock("~/lib/api/pagination", () => ({
  fetchAllProjectSummaries: (params: { open_on_or_after: string }) =>
    requests.add(`projects ${params.open_on_or_after}`),
}));
vi.mock("~/lib/api/generated/weekly-effort/weekly-effort", () => ({
  weeklyEffortExpectedHoursRetrieve: (params: { week_start: string }) =>
    requests.add(`expected ${params.week_start}`),
  weeklyEffortMissingWeeksRetrieve: () =>
    Promise.resolve({ status: 200, data: { missing_weeks: [] } }),
}));
vi.mock("~/lib/api/generated/projects/projects", () => ({
  // the requested window ends on the Sunday of the selected week
  projectsWeeklyeffortList: (params: { week_start_lte: string }) => {
    const monday = new Date(`${params.week_start_lte}T00:00:00Z`);
    monday.setUTCDate(monday.getUTCDate() - 6);
    return requests.add(`entries ${monday.toISOString().slice(0, 10)}`);
  },
  projectsWeeklyeffortCreate: vi.fn(() => Promise.resolve({ status: 201, data: {} })),
  projectsWeeklyeffortPartialUpdate: () => requests.add("update"),
  projectsWeeklyeffortDestroy: vi.fn(() => Promise.resolve({ status: 204, data: {} })),
}));

const WEEK_1 = "2026-06-01";
const WEEK_2 = "2026-06-08";
const WEEK_3 = "2026-06-15";
const HOURS: Record<string, number> = { [WEEK_1]: 11, [WEEK_2]: 22, [WEEK_3]: 33 };

let latest: UseWeekEntriesReturn;
const refreshMonth = vi.fn();

function Harness({ weekStart }: { weekStart: string }) {
  latest = useWeekEntries("me", weekStart, refreshMonth);
  return null;
}

let root: Root;
let container: HTMLDivElement;

const show = (weekStart: string) => act(async () => root.render(<Harness weekStart={weekStart} />));

async function answer(key: string, value: unknown) {
  const deferred = requests.open.get(key)?.shift();
  if (!deferred) throw new Error(`no open request "${key}": ${[...requests.open.keys()]}`);
  await act(async () => deferred.resolve(value));
}

const answerEntries = (week: string) =>
  answer(`entries ${week}`, {
    status: 200,
    data: {
      results: [{ id: 1, project: "pa", project_name: "PA", week_start: week, hours: HOURS[week] }],
    },
  });
const answerExpected = (week: string) =>
  answer(`expected ${week}`, { status: 200, data: { expected_hours: HOURS[week] } });
const answerProjects = (week: string) =>
  answer(`projects ${week}`, [
    { id: "pa", name: "PA", category: "ai-development", closed_datetime: null },
  ]);

const shownHours = () => latest.selectedWeekEntries.map((e) => e.hours);

async function loadFirstWeek() {
  await show(WEEK_1);
  await answerProjects(WEEK_1);
  await answerEntries(WEEK_1);
  await answerExpected(WEEK_1);
  expect(shownHours()).toEqual([11]);
  expect(latest.expectedHours).toBe(11);
}

beforeEach(() => {
  requests.open.clear();
  refreshMonth.mockClear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

test("replies for a week that was left are ignored", async () => {
  await loadFirstWeek();
  await show(WEEK_2);
  await show(WEEK_3);
  await answerEntries(WEEK_3);
  await answerExpected(WEEK_3);
  await answerEntries(WEEK_2);
  await answerExpected(WEEK_2);
  expect(shownHours()).toEqual([33]);
  expect(latest.expectedHours).toBe(33);
});

test("the previous week's hours are gone while the new week loads, and when it fails", async () => {
  await loadFirstWeek();
  await show(WEEK_2);
  expect(shownHours()).toEqual([]);
  expect(latest.expectedHours).toBeNull();
  await act(async () => requests.open.get(`entries ${WEEK_2}`)?.shift()?.reject());
  expect(shownHours()).toEqual([]);
  expect(latest.error).toBe("データの取得に失敗しました");
});

test("a week selected during the first load is loaded", async () => {
  await show(WEEK_1);
  await show(WEEK_2);
  await answerProjects(WEEK_1);
  await answerEntries(WEEK_1);
  await answerExpected(WEEK_1);
  expect(latest.isLoading).toBe(false);
  expect(shownHours()).toEqual([]);
  expect(latest.expectedHours).toBeNull();
  await answerEntries(WEEK_2);
  await answerExpected(WEEK_2);
  expect(shownHours()).toEqual([22]);
  expect(latest.expectedHours).toBe(22);
});

test("a save that ends after the switch does not bring its week back", async () => {
  await loadFirstWeek();
  let saved!: Promise<boolean>;
  await act(async () => {
    saved = latest.updateEntryHours(1, 12, WEEK_1);
  });
  await show(WEEK_2);
  await answerEntries(WEEK_2);
  await answer("update", { status: 200, data: {} });
  await answerEntries(WEEK_1);
  expect(await saved).toBe(true);
  expect(shownHours()).toEqual([22]);
  expect(refreshMonth).toHaveBeenLastCalledWith(WEEK_2);
});
