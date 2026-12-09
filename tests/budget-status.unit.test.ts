import { describe, expect, test } from "vitest";
import {
  budgetLevel,
  formatDifferencePercentage,
  getBudgetProjection,
} from "../app/components/project-assignments/budget-status";
import { niceScale } from "../app/components/project-assignments/EffortTrendChart";
import type { ProjectEffortSeries } from "../app/lib/api/generated/models";

// kiconiaworks/kippo#106: hours logged before the month + the month's assigned hours, compared
// with 予定工数 at month end. Within ±5% is at budget.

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
