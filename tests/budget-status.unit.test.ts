import { describe, expect, test } from "vitest";
import {
  budgetLevel,
  formatDifferencePercentage,
  getBudgetProjection,
} from "../app/components/project-assignments/budget-status";
import { niceScale } from "../app/components/project-assignments/EffortTrendChart";
import type { ProjectEffortSeries } from "../app/lib/api/generated/models";

// kiconiaworks/kippo#106: hours logged before the month + the month's assigned hours, compared
// with 予定工数 at month end. Within ±5% is at budget. Hours logged in the month consume the
// assigned hours.

function makeSeries(over: Partial<ProjectEffortSeries> = {}): ProjectEffortSeries {
  return {
    project: "p-1",
    day_workhours: 8,
    allocated_effort_hours: 900,
    actual_hours_before_month: 400,
    expected_hours_at_month_end: 600,
    months: [],
    ...over,
  };
}

describe("getBudgetProjection", () => {
  test("assigned hours are person-days × day_workhours, added to the hours logged before the month", () => {
    // 30 person-days × 8h = 240h; 400h + 240h = 640h vs 600h expected → +6.67%
    const projection = getBudgetProjection(30, makeSeries());
    expect(projection?.assignedHours).toBe(240);
    expect(projection?.projectedHours).toBe(640);
    expect(projection?.expectedHours).toBe(600);
    expect(projection?.differencePercentage).toBeCloseTo(6.67, 2);
    expect(projection?.level).toBe("above");
  });

  test("hours logged in the month consume the assigned hours instead of adding to them", () => {
    const months = (actual_hours: number | null) => [
      { month: "2026-11-01", actual_hours: 400, expected_hours: 450 },
      { month: "2026-12-01", actual_hours, expected_hours: 600 },
    ];
    // 30h of the 240h assigned are logged: still 640h
    const partly = getBudgetProjection(30, makeSeries({ months: months(430) }), "2026-12-01");
    expect(partly?.monthActualHours).toBe(30);
    expect(partly?.projectedHours).toBe(640);
    // 300h logged against 240h assigned: the logged hours stand
    const over = getBudgetProjection(30, makeSeries({ months: months(700) }), "2026-12-01");
    expect(over?.monthActualHours).toBe(300);
    expect(over?.projectedHours).toBe(700);
    // a month that has not started has no logged hours
    const future = getBudgetProjection(30, makeSeries({ months: months(null) }), "2026-12-01");
    expect(future?.monthActualHours).toBe(0);
    expect(future?.projectedHours).toBe(640);
  });

  test("the month alone: assigned hours against the hours 予定工数 adds in the month", () => {
    const months = [
      { month: "2026-11-01", actual_hours: 400, expected_hours: 450 },
      { month: "2026-12-01", actual_hours: null, expected_hours: 600 },
    ];
    // 150h planned in December. 240h assigned → +60%
    const over = getBudgetProjection(30, makeSeries({ months }), "2026-12-01");
    expect(over?.month).toEqual({ plannedHours: 150, differencePercentage: 60, level: "above" });
    // Behind plan overall (400h + 150h = 550h vs 600h → below) but December itself is on plan
    const onPlan = getBudgetProjection(18.75, makeSeries({ months }), "2026-12-01");
    expect(onPlan?.level).toBe("below");
    expect(onPlan?.month?.level).toBe("at");
    // The start month has no earlier 予定工数: the plan starts in it
    const first = getBudgetProjection(10, makeSeries({ months: months.slice(1) }), "2026-12-01");
    expect(first?.month?.plannedHours).toBe(600);
    // Before the start date, or after it without 予定工数 in the previous month
    const before = { month: "2026-10-01", actual_hours: 0, expected_hours: null };
    const started = getBudgetProjection(
      10,
      makeSeries({ months: [before, months[0]] }),
      "2026-11-01",
    );
    expect(started?.month?.plannedHours).toBe(450);
  });

  test("no month comparison outside the project period or when the plan adds no hours", () => {
    const outside = [{ month: "2026-12-01", actual_hours: 400, expected_hours: null }];
    expect(
      getBudgetProjection(10, makeSeries({ months: outside }), "2026-12-01")?.month,
    ).toBeNull();
    const flat = [
      { month: "2026-11-01", actual_hours: 400, expected_hours: 600 },
      { month: "2026-12-01", actual_hours: 400, expected_hours: 600 },
    ];
    expect(getBudgetProjection(10, makeSeries({ months: flat }), "2026-12-01")?.month).toBeNull();
    expect(getBudgetProjection(10, makeSeries(), "2026-12-01")?.month).toBeNull(); // month not listed
  });

  test.each([
    [25, "at"], // 600h: exactly on plan
    [28.75, "at"], // 630h: +5%, inside the band
    [28.8, "above"], // 630.4h
    [21.25, "at"], // 570h: -5%, inside the band
    [21.2, "below"], // 569.6h
    [0, "below"], // 400h
  ] as const)("%s person-days → %s", (rowEffortDays, level) => {
    expect(getBudgetProjection(rowEffortDays, makeSeries())?.level).toBe(level);
  });

  test("no level without 予定工数 at month end, but the projection is still known", () => {
    for (const expected of [null, 0]) {
      const projection = getBudgetProjection(
        10,
        makeSeries({ expected_hours_at_month_end: expected }),
      );
      expect(projection?.projectedHours).toBe(480);
      expect(projection?.expectedHours).toBeNull();
      expect(projection?.differencePercentage).toBeNull();
      expect(projection?.level).toBeNull();
    }
  });

  test("null when the person-days are unknown or the series is not loaded", () => {
    expect(getBudgetProjection(null, makeSeries())).toBeNull();
    expect(getBudgetProjection(10, undefined)).toBeNull();
  });
});

describe("budgetLevel / formatDifferencePercentage", () => {
  test("the ±5% band is inclusive", () => {
    expect(budgetLevel(5)).toBe("at");
    expect(budgetLevel(-5)).toBe("at");
    expect(budgetLevel(5.01)).toBe("above");
    expect(budgetLevel(-5.01)).toBe("below");
  });

  test("signed, at most one decimal place", () => {
    expect(formatDifferencePercentage(6.666)).toBe("+6.7%");
    expect(formatDifferencePercentage(-12)).toBe("-12%");
    expect(formatDifferencePercentage(0.04)).toBe("±0%");
  });
});

describe("niceScale", () => {
  test.each([
    [900, { step: 500, max: 1000 }],
    [640, { step: 200, max: 800 }],
    [72, { step: 20, max: 80 }],
    [0, { step: 2, max: 8 }], // empty chart
  ])("%s → %o", (maxValue, expected) => {
    expect(niceScale(maxValue)).toEqual(expected);
  });
});
