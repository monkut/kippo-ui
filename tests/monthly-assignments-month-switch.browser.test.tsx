import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ProjectMonthlyAssignment } from "~/lib/api/generated/models";

// A save in December that ends after the user moved to January refreshed December's rows into the
// January matrix; the next edit there changed the December row.

const api = vi.hoisted(() => ({ gates: [] as { month: string; answer: () => void }[] }));

vi.mock("~/lib/api/pagination", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchAllProjects: async () => [],
  fetchAllMonthlyAssignments: ({ month }: { month: string }) =>
    new Promise<ProjectMonthlyAssignment[]>((resolve) => {
      const id = month === "2026-12-01" ? 101 : 201;
      const row = { id, month, user_username: "alice" } as ProjectMonthlyAssignment;
      api.gates.push({ month, answer: () => resolve([row]) });
    }),
}));
vi.mock("~/lib/api/generated/projects/projects", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  projectsEffortSeriesList: async () => ({ status: 200, data: [] }),
}));

import { useMonthlyAssignments } from "~/hooks/useMonthlyAssignments";

let root: Root;
beforeEach(() => {
  api.gates = [];
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(() => root.unmount()));

let state: ReturnType<typeof useMonthlyAssignments>;
function Harness({ month }: { month: string }) {
  state = useMonthlyAssignments(month);
  return null;
}
const show = (month: string) => act(async () => root.render(<Harness month={month} />));
const answerAll = (month: string) =>
  act(async () => {
    for (const gate of api.gates.filter((g) => g.month === month)) gate.answer();
  });
const shownIds = () => state.assignments.map((a) => a.id);

test.each(["before", "after"])(
  "a refresh of the previous month, started %s the switch, does not replace the shown month",
  async (started) => {
    await show("2026-12-01");
    await answerAll("2026-12-01");
    expect(shownIds()).toEqual([101]);

    const refreshDecember = state.refresh;
    if (started === "before") await act(async () => void refreshDecember());
    await show("2027-01-01");
    if (started === "after") await act(async () => void refreshDecember());
    await answerAll("2027-01-01");
    await answerAll("2026-12-01");
    expect(shownIds()).toEqual([201]);
  },
);
