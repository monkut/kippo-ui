import type { ProjectEffortSeries } from "~/lib/api/generated/models";

/** Within ±5% of 予定工数 at month end counts as at budget (kiconiaworks/kippo#106). */
export const BUDGET_TOLERANCE_PERCENTAGE = 5;

export type BudgetLevel = "at" | "above" | "below";

export const BUDGET_LEVEL_LABELS: Record<BudgetLevel, string> = {
  at: "予定どおり",
  above: "予定超過",
  below: "予定未満",
};

/** A project row's month against its plan: hours logged before the displayed month plus the
 * month's assigned hours, compared with 予定工数 on the month's last day. */
export type BudgetProjection = {
  /** Σ 割当% × 当月稼働可能日数 × the organization's day_workhours. */
  assignedHours: number;
  /** Hours logged before the month + `assignedHours`. */
  projectedHours: number;
  /** 予定工数 at month end. Null: no period or budget, or the month is before the start date. */
  expectedHours: number | null;
  /** (projected − expected) / expected × 100. Null when there is no `expectedHours`. */
  differencePercentage: number | null;
  level: BudgetLevel | null;
};

export function budgetLevel(differencePercentage: number): BudgetLevel {
  if (differencePercentage > BUDGET_TOLERANCE_PERCENTAGE) return "above";
  if (differencePercentage < -BUDGET_TOLERANCE_PERCENTAGE) return "below";
  return "at";
}

/** Null when the row's person-days are unknown or the project's series is not loaded. */
export function getBudgetProjection(
  rowEffortDays: number | null,
  series: ProjectEffortSeries | undefined,
): BudgetProjection | null {
  if (typeof rowEffortDays !== "number" || !series) return null;
  const assignedHours = rowEffortDays * series.day_workhours;
  const projectedHours = series.actual_hours_before_month + assignedHours;
  const expectedHours = series.expected_hours_at_month_end;
  if (typeof expectedHours !== "number" || expectedHours <= 0) {
    return {
      assignedHours,
      projectedHours,
      expectedHours: null,
      differencePercentage: null,
      level: null,
    };
  }
  const differencePercentage = ((projectedHours - expectedHours) / expectedHours) * 100;
  return {
    assignedHours,
    projectedHours,
    expectedHours,
    differencePercentage,
    level: budgetLevel(differencePercentage),
  };
}

/** "+6.7%" / "-12%" / "±0%": the difference from 予定工数, at most one decimal place. */
export function formatDifferencePercentage(differencePercentage: number): string {
  const rounded = Math.round(differencePercentage * 10) / 10;
  if (rounded === 0) return "±0%";
  return `${rounded > 0 ? "+" : ""}${rounded}%`;
}
