import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ProjectEffortSeries } from "~/lib/api/generated/models";
import {
  formatPersonDays,
  formatRowTotalTooltip,
  getProjectEffortSpentDays,
} from "./assignment-math";
import {
  BUDGET_LEVEL_LABELS,
  type BudgetLevel,
  type BudgetProjection,
  formatDifferencePercentage,
  getBudgetProjection,
} from "./budget-status";
import { EffortTrendChart } from "./EffortTrendChart";
import type { MonthlyMatrixRow } from "./matrix-model";

const urlPrefix = import.meta.env.VITE_URL_PREFIX || "";
const POPOVER_GAP = 12;
const VIEWPORT_MARGIN = 8;

/** Shape and colour both differ per level, so the level never depends on colour alone. */
const BUDGET_MARKS: Record<BudgetLevel, { glyph: string; className: string }> = {
  above: { glyph: "▲", className: "text-red-600" },
  at: { glyph: "●", className: "text-emerald-600" },
  below: { glyph: "▼", className: "text-sky-600" },
};

function BudgetMark({ level }: { level: BudgetLevel }) {
  const mark = BUDGET_MARKS[level];
  return (
    <span
      role="img"
      aria-label={BUDGET_LEVEL_LABELS[level]}
      data-budget-level={level}
      className={`text-xs leading-none ${mark.className}`}
    >
      {mark.glyph}
    </span>
  );
}

const formatHours = (hours: number) => `${formatPersonDays(hours)}h`;

/** "2026-12-01" → "2026年12月". */
const formatMonthLabel = (month: string) => {
  const [year, monthNumber] = month.split("-");
  return `${year}年${Number(monthNumber)}月`;
};

function LevelLabel({ level }: { level: BudgetLevel }) {
  return (
    <>
      <BudgetMark level={level} />
      <span className="font-semibold text-gray-900">{BUDGET_LEVEL_LABELS[level]}</span>
    </>
  );
}

const SUMMARY_ROW = "flex flex-wrap items-center gap-x-1.5";
const SUMMARY_SCOPE = "w-7 shrink-0 text-[11px] text-gray-500";

/** 累計: the mark's comparison (earlier progress included). 当月: the month's assignment alone. */
function ProjectionSummary({ projection }: { projection: BudgetProjection }) {
  const { level, expectedHours, differencePercentage, month } = projection;
  return (
    <div className="mt-1 space-y-0.5 text-xs text-gray-700">
      <p className={SUMMARY_ROW} data-summary="cumulative">
        <span className={SUMMARY_SCOPE}>累計</span>
        {level && <LevelLabel level={level} />}
        <span>
          割当後の累計 {formatHours(projection.projectedHours)}（当月割当{" "}
          {formatHours(projection.assignedHours)}
          {projection.monthActualHours > 0 &&
            `、うち当月実績 ${formatHours(projection.monthActualHours)}`}
          ）
        </span>
        {typeof expectedHours === "number" && typeof differencePercentage === "number" ? (
          <span>
            / 月末予定 {formatHours(expectedHours)}（
            {formatDifferencePercentage(differencePercentage)}）
          </span>
        ) : (
          <span>/ 月末予定 —</span>
        )}
      </p>
      {month && (
        <p className={SUMMARY_ROW} data-summary="month">
          <span className={SUMMARY_SCOPE}>当月</span>
          <LevelLabel level={month.level} />
          <span>
            当月割当 {formatHours(projection.assignedHours)} / 当月予定{" "}
            {formatHours(month.plannedHours)}（
            {formatDifferencePercentage(month.differencePercentage)}）
          </span>
        </p>
      )}
    </div>
  );
}

type PopoverProps = {
  id: string;
  anchorRect: DOMRect;
  row: MonthlyMatrixRow;
  series: ProjectEffortSeries | undefined;
  month: string | undefined;
  projection: BudgetProjection | null;
};

/** Hover card of the 合計 (%) value: the month-by-month 稼働推移 graph and the person-day lines.
 * Rendered in a portal (the matrix scroll container would clip it), beside the cell and inside
 * the viewport. */
function RowTotalPopover({ id, anchorRect, row, series, month, projection }: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const popover = ref.current;
    if (!popover) return;
    const { width, height } = popover.getBoundingClientRect();
    const right = anchorRect.right + POPOVER_GAP;
    const left =
      right + width <= window.innerWidth - VIEWPORT_MARGIN
        ? right
        : Math.max(VIEWPORT_MARGIN, anchorRect.left - POPOVER_GAP - width);
    const centered = anchorRect.top + anchorRect.height / 2 - height / 2;
    const top = Math.max(
      VIEWPORT_MARGIN,
      Math.min(centered, window.innerHeight - height - VIEWPORT_MARGIN),
    );
    setPosition({ left, top });
  }, [anchorRect]);

  const personDayLines = formatRowTotalTooltip(
    row.rowEffortDays,
    row.project.allocated_staff_days,
    getProjectEffortSpentDays(row.project),
  );
  return createPortal(
    <div
      ref={ref}
      id={id}
      role="tooltip"
      className="pointer-events-none fixed z-50 w-[474px] max-w-[calc(100vw-16px)] rounded-lg border border-gray-200 bg-white p-4 text-left shadow-lg"
      style={{
        left: position?.left ?? 0,
        top: position?.top ?? 0,
        visibility: position ? "visible" : "hidden",
      }}
    >
      <div className="flex items-baseline justify-between gap-3">
        <p className="truncate text-sm font-semibold text-gray-900">{row.project.name}</p>
        {month && (
          <p className="whitespace-nowrap text-xs text-gray-500">
            {formatMonthLabel(month)} 稼働推移（実績 vs 予定）
          </p>
        )}
      </div>
      {projection && <ProjectionSummary projection={projection} />}
      {series && month && (
        <div className="mt-2">
          <EffortTrendChart series={series} month={month} projection={projection} />
        </div>
      )}
      <p className="mt-2 whitespace-pre-line text-[11px] leading-4 text-gray-500">
        {personDayLines}
        {"\n"}クリックでプロジェクトステータスを開く
      </p>
    </div>,
    document.body,
  );
}

type Props = {
  row: MonthlyMatrixRow;
  /** The project's 稼働推移 series; undefined while loading or when unavailable. */
  series: ProjectEffortSeries | undefined;
  /** The displayed month ("YYYY-MM-01"). */
  month: string | undefined;
};

/** The 合計 (%) value of a project row: Σ 割当%, a mark for at / above / below the month's plan
 * (kiconiaworks/kippo#106), and on hover / focus the 稼働推移 graph. */
export function RowTotalCell({ row, series, month }: Props) {
  const popoverId = useId();
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const projection = getBudgetProjection(row.rowEffortDays, series, month);
  const handleOpen = (event: React.SyntheticEvent<HTMLElement>) =>
    setAnchorRect(event.currentTarget.getBoundingClientRect());
  const handleClose = () => setAnchorRect(null);

  return (
    <div
      className="inline-flex items-center gap-1"
      onMouseEnter={handleOpen}
      onMouseLeave={handleClose}
      onFocus={handleOpen}
      onBlur={handleClose}
    >
      <a
        href={`${urlPrefix}/projects/project/${row.project.id}/status/`}
        aria-describedby={anchorRect ? popoverId : undefined}
        className="text-indigo-600 hover:text-indigo-500 hover:underline"
      >
        {row.rowTotal}%
      </a>
      {projection?.level && <BudgetMark level={projection.level} />}
      {anchorRect && (
        <RowTotalPopover
          id={popoverId}
          anchorRect={anchorRect}
          row={row}
          series={series}
          month={month}
          projection={projection}
        />
      )}
    </div>
  );
}
