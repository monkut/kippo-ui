import { userEvent } from "@vitest/browser/context";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import React from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { MonthlyAssignmentMatrix } from "../app/components/project-assignments/MonthlyAssignmentMatrix";
import "../app/app.css";
import type {
  KippoProject,
  OrganizationMemberDetail,
  ProjectEffortSeries,
  ProjectMonthlyAssignment,
} from "../app/lib/api/generated/models";

// kiconiaworks/kippo#106: the 合計 (%) value carries an at / above / below mark, and its hover
// shows the month-by-month 稼働推移 graph. The displayed month's bar is the plan (hours logged
// before the month + the month's assigned hours); the hours logged to date fill it, not stack on it.

const MONTH = "2026-12-01";

const project = {
  id: "p-1",
  name: "Project 1",
  start_date: "2026-09-01",
  target_date: "2027-02-28",
  allocated_staff_days: 112.5,
} as unknown as KippoProject;

const member = (user_id: string, display_name: string) =>
  ({
    user_id,
    username: user_id,
    display_name,
    available_work_days: 20,
  }) as OrganizationMemberDetail;

const assignment = (id: number, user: string, percentage: number) =>
  ({
    id,
    project: "p-1",
    user,
    user_username: user,
    user_display_name: user,
    month: MONTH,
    percentage,
    is_confirmed: true,
  }) as ProjectMonthlyAssignment;

// 400h logged before December; 予定工数 600h at the end of December; 900h budget.
const series: ProjectEffortSeries = {
  project: "p-1",
  day_workhours: 8,
  allocated_effort_hours: 900,
  actual_hours_before_month: 400,
  expected_hours_at_month_end: 600,
  months: [
    { month: "2026-09-01", actual_hours: 100, expected_hours: 150 },
    { month: "2026-10-01", actual_hours: 260, expected_hours: 300 },
    { month: "2026-11-01", actual_hours: 400, expected_hours: 450 },
    { month: "2026-12-01", actual_hours: 430, expected_hours: 600 }, // 30h logged so far: inside the plan bar
    { month: "2027-01-01", actual_hours: null, expected_hours: 760 },
    { month: "2027-02-01", actual_hours: null, expected_hours: 900 },
    { month: "2027-03-01", actual_hours: null, expected_hours: null }, // after the end date: no values
  ],
};

async function waitFor<T>(probe: () => T | null | undefined, timeout = 2000): Promise<T | null> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = probe();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 25));
  }
  return null;
}

const popover = () => document.querySelector<HTMLElement>('[role="tooltip"]');

describe("MonthlyAssignmentMatrix — 合計 (%) budget mark and hover graph (kippo#106)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    root.unmount();
    container.remove();
  });

  function render(assignments: ProjectMonthlyAssignment[], effortSeries?: ProjectEffortSeries[]) {
    root.render(
      <MemoryRouter>
        <MonthlyAssignmentMatrix
          projects={[project]}
          assignments={assignments}
          members={[member("u-1", "Alice"), member("u-2", "Bob")]}
          effortSeries={effortSeries}
          month={MONTH}
        />
      </MemoryRouter>,
    );
    return waitFor(() => container.querySelector<HTMLAnchorElement>('a[href*="/status/"]'));
  }

  const mark = () => container.querySelector<HTMLElement>("[data-budget-level]");

  test.each([
    // 150% × 20 days × 8h = 240h → 640h vs 600h (+6.7%)
    [[assignment(1, "u-1", 50), assignment(2, "u-2", 100)], "above", "予定超過"],
    // 125% → 200h → 600h (±0%)
    [[assignment(1, "u-1", 25), assignment(2, "u-2", 100)], "at", "予定どおり"],
    // 50% → 80h → 480h (-20%)
    [[assignment(1, "u-1", 50)], "below", "予定未満"],
  ] as const)("the mark follows the projection (%#)", async (assignments, level, label) => {
    await render([...assignments], [series]);
    expect(mark()?.dataset.budgetLevel).toBe(level);
    expect(mark()?.getAttribute("aria-label")).toBe(label);
  });

  test("no mark without a series or without 予定工数 at month end", async () => {
    await render([assignment(1, "u-1", 50)]);
    expect(mark()).toBeNull();
    await render([assignment(1, "u-1", 50)], [{ ...series, expected_hours_at_month_end: null }]);
    expect(mark()).toBeNull();
  });

  test("hover shows the month-by-month graph with the displayed month replaced by the projection", async () => {
    const link = await render([assignment(1, "u-1", 50), assignment(2, "u-2", 100)], [series]);
    expect(popover()).toBeNull();
    expect(link?.getAttribute("title")).toBeNull(); // no native tooltip over the graph

    await userEvent.hover(link as HTMLAnchorElement);
    const card = await waitFor(() =>
      popover()?.style.visibility === "visible" ? popover() : null,
    );
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain("2026年12月 稼働推移（実績 vs 予定）");
    expect(card?.textContent).toContain("予定超過");
    expect(card?.textContent).toContain("割当後の累計 640h（当月割当 240h、うち当月実績 30h）");
    expect(card?.textContent).toContain("月末予定 600h（+6.7%）");
    // the month alone: 240h assigned against the 150h the plan adds in December
    const monthRow = card?.querySelector('[data-summary="month"]');
    expect(monthRow?.textContent).toContain("当月割当 240h / 当月予定 150h（+60%）");
    expect(monthRow?.querySelector("[data-budget-level]")?.getAttribute("data-budget-level")).toBe(
      "above",
    );

    const chart = card?.querySelector('[data-testid="effort-trend-chart"]');
    const labels = Array.from(chart?.querySelectorAll("text") ?? []).map((t) => t.textContent);
    // every month of the series is on the x-axis, including a future month without values
    for (const label of ["9月", "10月", "11月", "12月", "1月", "2月", "3月", "2026", "2027"]) {
      expect(labels).toContain(label);
    }
    // September - November actual bars; December's actual (430h) is replaced by the projection
    expect(chart?.querySelectorAll('path[data-series="actual"]')).toHaveLength(3);
    const assigned = chart?.querySelector('[data-series="assigned"]');
    // A meter: the plan track spans 0 → 640h; the logged hours fill it at the same width up to
    // 430h, in the 実績 colour, and the track is a lighter step of that colour.
    const planned = assigned?.querySelector('[data-part="planned"]')?.getBoundingClientRect();
    const logged = assigned?.querySelector('[data-part="actual"]')?.getBoundingClientRect();
    if (!planned || !logged) throw new Error("displayed month bars missing");
    expect(logged.left).toBeCloseTo(planned.left, 1);
    expect(logged.right).toBeCloseTo(planned.right, 1);
    expect(logged.top).toBeGreaterThan(planned.top);
    expect(logged.height / planned.height).toBeCloseTo(430 / 640, 1);
    const fillOf = (selector: string) => chart?.querySelector(selector)?.getAttribute("fill");
    expect(fillOf('[data-part="actual"]')).toBe(fillOf('path[data-series="actual"]'));
    expect(fillOf('[data-part="planned"]')).not.toBe(fillOf('[data-part="actual"]'));
    expect(chart?.parentElement?.textContent).toContain("表示月の割当（未消化分）");
    expect(chart?.querySelector('[data-series="assigned-label"]')?.textContent).toBe("640h");
    expect(chart?.querySelector('[data-series="expected"] polyline')).not.toBeNull();
    expect(chart?.querySelector('[data-series="budget"]')?.textContent).toContain("予算工数 900h");

    // inside the viewport, beside the value
    const rect = (card as HTMLElement).getBoundingClientRect();
    expect(rect.left).toBeGreaterThanOrEqual(0);
    expect(rect.right).toBeLessThanOrEqual(window.innerWidth);
    expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight);

    await userEvent.unhover(link as HTMLAnchorElement);
    expect(await waitFor(() => popover() === null)).toBe(true);
  });

  test("without a series the hover still shows the person-day lines and the click hint", async () => {
    const link = await render([assignment(1, "u-1", 50)]);
    await userEvent.hover(link as HTMLAnchorElement);
    const card = await waitFor(() => popover());
    expect(card?.textContent).toContain("人日: 10人日");
    expect(card?.textContent).toContain("予算比: 10/112.5 9%");
    expect(card?.textContent).toContain("プロジェクトステータスを開く");
    expect(card?.querySelector('[data-testid="effort-trend-chart"]')).toBeNull();
  });
});
