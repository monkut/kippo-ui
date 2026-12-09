import type { ProjectEffortSeries } from "~/lib/api/generated/models";
import { formatPersonDays } from "./assignment-math";
import type { BudgetProjection } from "./budget-status";

/** Validated as a set (CVD separation, lightness, chroma); the amber bar carries a value label. */
export const EFFORT_CHART_COLORS = {
  actual: "#6366f1", // indigo-500
  assigned: "#f59e0b", // amber-500
  expected: "#ef4444", // red-500, the 予定工数 line colour of the project status page
  budget: "#9ca3af", // gray-400
} as const;

const WIDTH = 440;
const HEIGHT = 210;
const MARGIN = { top: 18, right: 12, bottom: 30, left: 44 };
const PLOT_WIDTH = WIDTH - MARGIN.left - MARGIN.right;
const PLOT_HEIGHT = HEIGHT - MARGIN.top - MARGIN.bottom;
const BASELINE_Y = MARGIN.top + PLOT_HEIGHT;
const MAX_BAR_WIDTH = 24;
const BAR_GAP = 2;
const BAR_RADIUS = 3;
/** Width of the logged-hours bar drawn inside the displayed month's plan bar. */
const INNER_BAR_RATIO = 0.5;
/** Below this plan-bar width the inner bar has no surface ring: the ring would hide the plan. */
const MIN_RINGED_BAR_WIDTH = 8;
const MIN_MONTH_LABEL_SPACING = 30;
const Y_TICK_COUNT = 4;
const EMPTY_Y_MAX = 8;
const GRID_COLOR = "#e5e7eb"; // gray-200
const AXIS_TEXT_COLOR = "#6b7280"; // gray-500
const TEXT_COLOR = "#111827"; // gray-900

const formatHours = (hours: number) => `${formatPersonDays(hours)}h`;

/** Round tick step (1 / 2 / 5 × 10ⁿ) and the axis maximum for `maxValue`. */
export function niceScale(maxValue: number): { step: number; max: number } {
  const target = maxValue > 0 ? maxValue : EMPTY_Y_MAX;
  const roughStep = target / Y_TICK_COUNT;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const normalized = roughStep / magnitude;
  const step = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude;
  return { step, max: Math.ceil(target / step) * step };
}

/** Column with a rounded data end and a square baseline. */
function columnPath(x: number, y: number, width: number, height: number, rounded = true): string {
  const r = rounded ? Math.min(BAR_RADIUS, width / 2, height) : 0;
  return `M${x},${y + height}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + height}Z`;
}

type Props = {
  series: ProjectEffortSeries;
  /** The displayed month ("YYYY-MM-01"): its bar is the plan, filled by the hours logged to date. */
  month: string;
  projection: BudgetProjection | null;
};

/** Month-by-month 稼働推移 (実績 vs 予定) of one project for the 合計 (%) hover (kiconiaworks/kippo#106).
 * Cumulative hours per month. The displayed month shows its plan (hours logged before it plus the
 * month's assigned hours, highlighted) with the hours logged to date drawn inside it. */
export function EffortTrendChart({ series, month, projection }: Props) {
  const months = series.months;
  const budgetHours = series.allocated_effort_hours;
  const { step, max } = niceScale(
    Math.max(
      0,
      budgetHours ?? 0,
      projection?.projectedHours ?? 0,
      projection?.expectedHours ?? 0,
      ...months.map((m) => Math.max(m.actual_hours ?? 0, m.expected_hours ?? 0)),
    ),
  );
  const yOf = (hours: number) => BASELINE_Y - (hours / max) * PLOT_HEIGHT;
  const band = PLOT_WIDTH / Math.max(months.length, 1);
  const barWidth = Math.max(1, Math.min(MAX_BAR_WIDTH, band - BAR_GAP));
  const centerOf = (index: number) => MARGIN.left + band * (index + 0.5);
  const displayedIndex = months.findIndex((m) => m.month === month);

  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);
  const labelEvery = Math.max(1, Math.ceil(MIN_MONTH_LABEL_SPACING / band));
  const labelAnchor = Math.max(displayedIndex, 0);
  const labelledIndexes = months
    .map((_, index) => index)
    .filter((index) => (index - labelAnchor) % labelEvery === 0);
  const expectedPoints = months.flatMap((m, index) =>
    typeof m.expected_hours === "number" ? [{ x: centerOf(index), y: yOf(m.expected_hours) }] : [],
  );
  const displayedExpected = displayedIndex >= 0 ? months[displayedIndex].expected_hours : null;

  let lastYearLabelled = "";
  return (
    <div>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="h-auto w-full"
        role="img"
        aria-label="稼働推移（実績 vs 予定）月別"
        data-testid="effort-trend-chart"
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={MARGIN.left}
              x2={WIDTH - MARGIN.right}
              y1={yOf(tick)}
              y2={yOf(tick)}
              stroke={GRID_COLOR}
              strokeWidth={1}
            />
            <text
              x={MARGIN.left - 6}
              y={yOf(tick) + 3}
              textAnchor="end"
              fontSize={10}
              fill={AXIS_TEXT_COLOR}
            >
              {formatHours(tick)}
            </text>
          </g>
        ))}

        {typeof budgetHours === "number" && budgetHours > 0 && (
          <g data-series="budget">
            <line
              x1={MARGIN.left}
              x2={WIDTH - MARGIN.right}
              y1={yOf(budgetHours)}
              y2={yOf(budgetHours)}
              stroke={EFFORT_CHART_COLORS.budget}
              strokeWidth={1.5}
              strokeDasharray="5 4"
            />
            <text x={MARGIN.left + 4} y={yOf(budgetHours) - 4} fontSize={10} fill={AXIS_TEXT_COLOR}>
              予算工数 {formatHours(budgetHours)}
            </text>
          </g>
        )}

        {months.map((m, index) => {
          const x = centerOf(index) - barWidth / 2;
          if (index === displayedIndex && projection) {
            // The plan (hours logged before + assigned) is the full-width bar; the hours logged to
            // date fill it from the baseline, so logged hours read as consuming the plan.
            const plannedTop = yOf(projection.loggedBeforeHours + projection.assignedHours);
            const actualTop = yOf(projection.loggedBeforeHours + projection.monthActualHours);
            const innerWidth = Math.max(2, Math.round(barWidth * INNER_BAR_RATIO));
            return (
              <g key={m.month} data-series="assigned">
                <path
                  data-part="planned"
                  d={columnPath(x, plannedTop, barWidth, Math.max(1, BASELINE_Y - plannedTop))}
                  fill={EFFORT_CHART_COLORS.assigned}
                />
                {actualTop < BASELINE_Y && (
                  <path
                    data-part="actual"
                    d={columnPath(
                      centerOf(index) - innerWidth / 2,
                      actualTop,
                      innerWidth,
                      BASELINE_Y - actualTop,
                    )}
                    fill={EFFORT_CHART_COLORS.actual}
                    stroke="#ffffff"
                    strokeWidth={barWidth >= MIN_RINGED_BAR_WIDTH ? 1 : 0}
                  />
                )}
              </g>
            );
          }
          if (typeof m.actual_hours !== "number" || m.actual_hours <= 0) return null;
          const top = yOf(m.actual_hours);
          return (
            <path
              key={m.month}
              data-series="actual"
              d={columnPath(x, top, barWidth, BASELINE_Y - top)}
              fill={EFFORT_CHART_COLORS.actual}
            />
          );
        })}

        <line
          x1={MARGIN.left}
          x2={WIDTH - MARGIN.right}
          y1={BASELINE_Y}
          y2={BASELINE_Y}
          stroke="#9ca3af"
          strokeWidth={1}
        />

        {expectedPoints.length > 0 && (
          <g data-series="expected">
            <polyline
              points={expectedPoints.map((p) => `${p.x},${p.y}`).join(" ")}
              fill="none"
              stroke={EFFORT_CHART_COLORS.expected}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {expectedPoints.map((p) => (
              <circle
                key={p.x}
                cx={p.x}
                cy={p.y}
                r={p.x === centerOf(displayedIndex) ? 4.5 : 3}
                fill={EFFORT_CHART_COLORS.expected}
                stroke="#ffffff"
                strokeWidth={1.5}
              />
            ))}
          </g>
        )}

        {/* Drawn after the 予定工数 line, with a surface halo, so the line never crosses the value. */}
        {displayedIndex >= 0 && projection && (
          <text
            data-series="assigned-label"
            x={Math.min(
              Math.max(centerOf(displayedIndex), MARGIN.left + 18),
              WIDTH - MARGIN.right - 18,
            )}
            y={Math.min(yOf(projection.projectedHours), yOf(displayedExpected ?? 0)) - 8}
            textAnchor="middle"
            fontSize={11}
            fontWeight={600}
            fill={TEXT_COLOR}
            stroke="#ffffff"
            strokeWidth={3}
            paintOrder="stroke"
          >
            {formatHours(projection.projectedHours)}
          </text>
        )}

        {labelledIndexes.map((index) => {
          const [year, monthNumber] = months[index].month.split("-");
          const isDisplayed = index === displayedIndex;
          const showYear = year !== lastYearLabelled;
          lastYearLabelled = year;
          return (
            <g key={months[index].month}>
              <text
                x={centerOf(index)}
                y={BASELINE_Y + 13}
                textAnchor="middle"
                fontSize={10}
                fontWeight={isDisplayed ? 700 : 400}
                fill={isDisplayed ? TEXT_COLOR : AXIS_TEXT_COLOR}
              >
                {Number(monthNumber)}月
              </text>
              {showYear && (
                <text
                  x={centerOf(index)}
                  y={BASELINE_Y + 25}
                  textAnchor="middle"
                  fontSize={9}
                  fill={AXIS_TEXT_COLOR}
                >
                  {year}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-gray-600">
        <LegendItem label="実績（累計）">
          <span
            className="h-2.5 w-2.5 rounded-sm"
            style={{ background: EFFORT_CHART_COLORS.actual }}
          />
        </LegendItem>
        {projection && (
          <LegendItem label="表示月: 割当後の累計">
            <span
              className="h-2.5 w-2.5 rounded-sm"
              style={{ background: EFFORT_CHART_COLORS.assigned }}
            />
          </LegendItem>
        )}
        {expectedPoints.length > 0 && (
          <LegendItem label="予定工数">
            <span className="h-0.5 w-4" style={{ background: EFFORT_CHART_COLORS.expected }} />
          </LegendItem>
        )}
        {typeof budgetHours === "number" && budgetHours > 0 && (
          <LegendItem label="予算工数">
            <span
              className="w-4 border-t-2 border-dashed"
              style={{ borderColor: EFFORT_CHART_COLORS.budget }}
            />
          </LegendItem>
        )}
      </ul>
    </div>
  );
}

function LegendItem({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-1.5">
      {children}
      {label}
    </li>
  );
}
