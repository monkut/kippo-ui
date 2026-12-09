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
 * month's assigned hours, compared with 予定工数 on the month's last day. Hours already logged in
 * the month consume the assigned hours: they are added only where they exceed them. */
export type BudgetProjection = {
  /** Σ 割当% × 当月稼働可能日数 × the organization's day_workhours. */
  assignedHours: number;
  /** Hours logged before the month. */
  loggedBeforeHours: number;
  /** Hours logged in the month so far (0 for a month that has not started). */
  monthActualHours: number;
  /** `loggedBeforeHours` + the larger of `assignedHours` and `monthActualHours`. */
  projectedHours: number;
  /** 予定工数 at month end. Null: no period or budget, or the month is before the start date. */
  expectedHours: number | null;
  /** (projected − expected) / expected × 100. Null when there is no `expectedHours`. */
  differencePercentage: number | null;
  level: BudgetLevel | null;
  /** The month alone: `assignedHours` against the hours 予定工数 adds in the month. */
  month: MonthStaffing | null;
};

/** The displayed month without the project's earlier progress. */
export type MonthStaffing = {
  /** 予定工数 at month end − 予定工数 at the end of the previous month. */
  plannedHours: number;
  /** (assigned − planned) / planned × 100. */
  differencePercentage: number;
  level: BudgetLevel;
};

/** Null when the month is outside the project period or the plan adds no hours in it. */
function getMonthStaffing(
  assignedHours: number,
  series: ProjectEffortSeries,
  month: string | undefined,
): MonthStaffing | null {
  const index = series.months.findIndex((m) => m.month === month);
  const expectedAtMonthEnd = series.months[index]?.expected_hours;
  if (typeof expectedAtMonthEnd !== "number") return null;
  // No earlier month, or one before the start date: the plan starts in the displayed month.
  const plannedHours = expectedAtMonthEnd - (series.months[index - 1]?.expected_hours ?? 0);
  if (plannedHours <= 0) return null;
  const differencePercentage = ((assignedHours - plannedHours) / plannedHours) * 100;
  return { plannedHours, differencePercentage, level: budgetLevel(differencePercentage) };
}

export function budgetLevel(differencePercentage: number): BudgetLevel {
  if (differencePercentage > BUDGET_TOLERANCE_PERCENTAGE) return "above";
  if (differencePercentage < -BUDGET_TOLERANCE_PERCENTAGE) return "below";
  return "at";
}

/** Null when the row's person-days are unknown or the project's series is not loaded.
 * `month` is the displayed month ("YYYY-MM-01") the series was requested for. */
export function getBudgetProjection(
  rowEffortDays: number | null,
  series: ProjectEffortSeries | undefined,
  month?: string,
): BudgetProjection | null {
  if (typeof rowEffortDays !== "number" || !series) return null;
  const assignedHours = rowEffortDays * series.day_workhours;
  const loggedBeforeHours = series.actual_hours_before_month;
  const loggedToDateHours = series.months.find((m) => m.month === month)?.actual_hours;
  const monthActualHours = Math.max(
    0,
    (loggedToDateHours ?? loggedBeforeHours) - loggedBeforeHours,
  );
  const projectedHours = loggedBeforeHours + Math.max(assignedHours, monthActualHours);
  const hours = {
    assignedHours,
    loggedBeforeHours,
    monthActualHours,
    projectedHours,
    month: getMonthStaffing(assignedHours, series, month),
  };
  const expectedHours = series.expected_hours_at_month_end;
  if (typeof expectedHours !== "number" || expectedHours <= 0) {
    return { ...hours, expectedHours: null, differencePercentage: null, level: null };
  }
  const differencePercentage = ((projectedHours - expectedHours) / expectedHours) * 100;
  return {
    ...hours,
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
