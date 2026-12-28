import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { HoursInput, isHoursInputValid } from "~/components/weekly-effort/HoursInput";
import type {
  KippoProject,
  ProjectEffortSeries,
  ProjectMonthlyAssignment,
} from "~/lib/api/generated/models";
import { RowTotalCell } from "./RowTotalCell";
import {
  applyCellDraft,
  buildCellTooltip,
  buildMonthlyMatrix,
  ASSIGNMENT_CELL,
  type CellDraft,
  type CellState,
  MATRIX_CONFIDENCE_RULE,
  MAX_PERCENTAGE_PER_MONTH,
  type MatrixCellCommitArgs,
  type MonthlyAssignmentMatrixProps,
  type MonthlyMatrixRow,
  type MonthlyMatrixUser,
  PROJECT_NAME_MAX_LENGTH,
  type SortConfig,
  type SortKey,
  sortMatrixRows,
  truncateText,
} from "./utils";

export type { MatrixCellCommitArgs } from "./utils";

// 顧客, プロジェクト名, 開始日, 終了日, 合計
const FIXED_HEADER_COL_COUNT = 5;
const urlPrefix = import.meta.env.VITE_URL_PREFIX || "";

/** Per-user column: wide enough for a "100%" chip. */
const USER_COL_CLASS = "min-w-[3.25rem]";

/** The locked columns (顧客 … 合計) stay on the left while the member columns scroll horizontally
 * beneath them (kiconiaworks/kippo#104). `--lock-left-<i>` is each column's left offset, set by
 * useLockedColumnOffsets; the class strings are literal so Tailwind generates them. Locked from
 * the md breakpoint up: on a narrower screen the locked columns alone would cover the member columns. */
const LOCKED_COL_CLASSES = [
  "md:sticky md:left-[var(--lock-left-0,0px)] md:z-[1]",
  "md:sticky md:left-[var(--lock-left-1,0px)] md:z-[1]",
  "md:sticky md:left-[var(--lock-left-2,0px)] md:z-[1]",
  "md:sticky md:left-[var(--lock-left-3,0px)] md:z-[1]",
  "md:sticky md:left-[var(--lock-left-4,0px)] md:z-[1]",
] as const;
/** Right rule of the last locked column (合計), separating it from the member columns. An inset
 * shadow, because `border-collapse` borders stay behind when a sticky cell moves. */
const LOCKED_BOUNDARY = "shadow-[inset_-1px_0_0_0_#e5e7eb]";
/** Locked body cell: opaque so the scrolled member cells pass beneath it; follows the row hover. */
const lockedBodyCell = (index: number) =>
  `${LOCKED_COL_CLASSES[index]} bg-white group-hover:bg-gray-50`;
const lockedHeaderCell = (index: number) => `${LOCKED_COL_CLASSES[index]} bg-white`;

/** Sets `--lock-left-<i>` on the table: the left offset of each locked column, summed from the
 * header cells' widths so the columns keep their natural (content) widths. */
function useLockedColumnOffsets(enabled: boolean) {
  const tableRef = useRef<HTMLTableElement>(null);
  useLayoutEffect(() => {
    const table = tableRef.current;
    if (!enabled || !table) return;
    const lockedCells = Array.from(table.tHead?.rows[0]?.cells ?? []).slice(
      0,
      FIXED_HEADER_COL_COUNT,
    );
    const handleResize = () => {
      let left = 0;
      lockedCells.forEach((cell, index) => {
        table.style.setProperty(`--lock-left-${index}`, `${left}px`);
        left += cell.getBoundingClientRect().width;
      });
    };
    handleResize();
    const observer = new ResizeObserver(handleResize);
    for (const cell of lockedCells) observer.observe(cell);
    return () => observer.disconnect();
  }, [enabled]);
  return tableRef;
}

function MonthlyAssignmentMatrixImpl({
  projects,
  assignments,
  members,
  effortSeries,
  month,
  hideUnassigned = false,
  editableMonth = false,
  onCellCommit,
  isSaving = false,
}: MonthlyAssignmentMatrixProps) {
  const editor = useCellEditor(onCellCommit);
  const canEdit = editableMonth && !!onCellCommit;

  // Saved rows drive the row order and the cell → row lookup; the draft overlay only changes the
  // displayed totals, so a row never moves under the input while typing.
  const matrix = useMemo(
    () => buildMonthlyMatrix(projects, assignments, members),
    [projects, assignments, members],
  );
  const tableRef = useLockedColumnOffsets(matrix.rows.length > 0);
  const draftMatrix = useMemo(
    () =>
      editor.draft
        ? buildMonthlyMatrix(projects, applyCellDraft(assignments, editor.draft), members)
        : matrix,
    [projects, assignments, members, editor.draft, matrix],
  );

  // (project_id, user_id) → saved ProjectMonthlyAssignment, used to resolve the record behind a
  // cell when its edit is committed (update / delete by id). The matrix builder merges duplicate
  // (project, user) rows into one CellState (no id); duplicates pick the first row
  // deterministically — in practice the backend doesn't emit them.
  const assignmentByCell = useMemo(() => {
    const map = new Map<string, ProjectMonthlyAssignment>();
    for (const a of assignments) {
      const key = `${a.project}::${a.user}`;
      if (!map.has(key)) map.set(key, a);
    }
    return map;
  }, [assignments]);

  // Columns come from the saved rows, so clearing a user's only cell doesn't remove the column (and
  // its open input). #21 F5: when `hideUnassigned` is on, drop member columns whose monthly
  // userTotal is 0 — except the column being edited or saved.
  const draftUserId = editor.draft?.userId;
  const visibleUsers = useMemo(
    () =>
      hideUnassigned
        ? matrix.users.filter(
            (u) => (draftMatrix.userTotals.get(u.user_id) ?? 0) > 0 || u.user_id === draftUserId,
          )
        : matrix.users,
    [matrix.users, draftMatrix.userTotals, hideUnassigned, draftUserId],
  );

  const seriesByProject = useMemo(
    () => new Map((effortSeries ?? []).map((series) => [series.project, series])),
    [effortSeries],
  );

  const [sortConfig, setSortConfig] = useState<SortConfig | null>(null);
  const sortedRows = useMemo(() => {
    const draftRows = new Map(draftMatrix.rows.map((r) => [r.project.id, r]));
    return sortMatrixRows(matrix.rows, sortConfig).map((r) => draftRows.get(r.project.id) ?? r);
  }, [matrix.rows, draftMatrix.rows, sortConfig]);

  // 3-state cycle on click: asc → desc → default (null). Clicking a new column starts at asc.
  const handleSort = useCallback((key: SortKey) => {
    setSortConfig((prev) => {
      if (!prev || prev.key !== key) return { key, dir: "asc" };
      if (prev.dir === "asc") return { key, dir: "desc" };
      return null;
    });
  }, []);

  if (matrix.rows.length === 0) {
    return <EmptyState />;
  }

  return (
    <section className="bg-white shadow rounded-lg p-6">
      {/* Bounded-height scroll container: the column header + ユーザー月合計 rows stay
          pinned (sticky thead) while the project rows scroll beneath them, and the locked
          columns (顧客 … 合計) stay pinned while the member columns scroll horizontally. */}
      <div className={`overflow-auto ${MATRIX_SCROLL_MAX_HEIGHT}`}>
        <table ref={tableRef} className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-white">
            <HeaderRow users={visibleUsers} sortConfig={sortConfig} onSort={handleSort} />
            <UserTotalsRow users={visibleUsers} userTotals={draftMatrix.userTotals} />
          </thead>
          <tbody>
            {sortedRows.map((row) => (
              <ProjectRow
                key={row.project.id}
                row={row}
                series={seriesByProject.get(row.project.id)}
                month={month}
                users={visibleUsers}
                cellMode={{ canEdit, locked: !editableMonth, isSaving: isSaving || editor.isBusy }}
                editor={editor}
                assignmentByCell={assignmentByCell}
              />
            ))}
          </tbody>
        </table>
      </div>
      <Legend />
    </section>
  );
}

/** The cell open for inline editing, with the input's raw text. */
type CellEdit = {
  project: KippoProject;
  user: MonthlyMatrixUser;
  assignment: ProjectMonthlyAssignment | null;
  value: string;
};

type CellEditor = ReturnType<typeof useCellEditor>;

/** Entered text → percentage: null when cleared, undefined when not a number (the edit is dropped). */
function parsePercentage(value: string): number | null | undefined {
  if (value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : undefined;
}

const toDraft = (edit: CellEdit, percentage: number | null): CellDraft => ({
  projectId: edit.project.id,
  userId: edit.user.user_id,
  userDisplayName: edit.user.display_name,
  percentage: percentage ?? 0,
});

/** Inline cell editing (kiconiaworks/kippo#86): one cell at a time. `handleCommit` runs once per
 * edit — Enter and the blur that follows the input's removal both call it, and the ref drops the
 * second. The committed value stays overlaid (`pending`) until the save and refresh finish, so the
 * cell doesn't flash its old value; while it is pending (`isBusy`) no cell can be opened, so a
 * second save can't start before the first one ends. */
function useCellEditor(onCommit?: (args: MatrixCellCommitArgs) => Promise<void>) {
  const [editing, setEditing] = useState<CellEdit | null>(null);
  const [pending, setPending] = useState<CellDraft | null>(null);
  const editingRef = useRef<CellEdit | null>(null);
  const update = useCallback((next: CellEdit | null) => {
    editingRef.current = next;
    setEditing(next);
  }, []);

  const pendingRef = useRef(false);
  const handleStart = useCallback(
    (
      project: KippoProject,
      user: MonthlyMatrixUser,
      assignment: ProjectMonthlyAssignment | null,
      percentage: number | null,
    ) => {
      if (pendingRef.current) return;
      update({ project, user, assignment, value: percentage === null ? "" : String(percentage) });
    },
    [update],
  );
  const handleChange = useCallback(
    (value: string) => {
      if (editingRef.current) update({ ...editingRef.current, value });
    },
    [update],
  );
  const handleCancel = useCallback(() => update(null), [update]);
  const handleCommit = useCallback(() => {
    const current = editingRef.current;
    if (!current) return;
    update(null);
    const percentage = parsePercentage(current.value);
    if (percentage === undefined || !onCommit) return;
    pendingRef.current = true;
    setPending(toDraft(current, percentage));
    onCommit({
      project: current.project,
      user: current.user,
      assignment: current.assignment,
      percentage,
    }).finally(() => {
      pendingRef.current = false;
      setPending(null);
    });
  }, [onCommit, update]);

  const draft = useMemo<CellDraft | null>(
    () => (editing ? toDraft(editing, parsePercentage(editing.value) ?? null) : pending),
    [editing, pending],
  );

  return {
    editing,
    draft,
    isBusy: pending !== null,
    handleStart,
    handleChange,
    handleCancel,
    handleCommit,
  };
}

function EmptyState() {
  return (
    <section className="bg-white shadow rounded-lg p-6">
      <p className="text-sm text-gray-500">アクティブなプロジェクトはありません。</p>
    </section>
  );
}

function HeaderRow({
  users,
  sortConfig,
  onSort,
}: {
  users: MonthlyMatrixUser[];
  sortConfig: SortConfig | null;
  onSort: (key: SortKey) => void;
}) {
  return (
    <tr className="border-b border-gray-200 text-left text-xs uppercase tracking-wider text-gray-500 align-bottom">
      <SortableHeader
        label="顧客"
        sortKey="customer_name"
        sortConfig={sortConfig}
        onSort={onSort}
        className={`py-2 pr-4 whitespace-nowrap min-w-[6rem] ${lockedHeaderCell(0)}`}
      />
      <SortableHeader
        label="プロジェクト名"
        sortKey="name"
        sortConfig={sortConfig}
        onSort={onSort}
        className={`py-2 pr-4 whitespace-nowrap ${lockedHeaderCell(1)}`}
        titleHint={MATRIX_CONFIDENCE_RULE}
      />
      <SortableHeader
        label="開始日"
        sortKey="start_date"
        sortConfig={sortConfig}
        onSort={onSort}
        className={`py-2 px-3 min-w-[6rem] ${lockedHeaderCell(2)}`}
      />
      <SortableHeader
        label="終了日"
        sortKey="target_date"
        sortConfig={sortConfig}
        onSort={onSort}
        className={`py-2 px-3 min-w-[6rem] ${lockedHeaderCell(3)}`}
      />
      <SortableHeader
        label="合計 (%)"
        sortKey="rowTotal"
        sortConfig={sortConfig}
        onSort={onSort}
        className={`py-2 px-3 min-w-[5rem] text-center whitespace-nowrap ${lockedHeaderCell(4)} ${LOCKED_BOUNDARY}`}
        titleHint="表示月の割当 (%) の合計。▲ 予定超過 / ● 予定どおり / ▼ 予定未満: 前月までの実績 + 当月割当を月末の予定工数と比較 (±5%)。当月の実績は割当の消化分として扱い、加算しません。値にカーソルを合わせると、当月のみの比較 (当月割当 vs 当月予定) と月別の稼働推移グラフを表示します。"
      />
      {users.map((user) => (
        <th
          key={user.user_id}
          className={`py-2 px-1 text-center align-bottom h-32 normal-case tracking-normal ${USER_COL_CLASS}`}
        >
          <span
            className="[writing-mode:sideways-lr] inline-block text-xs font-medium text-gray-800 whitespace-nowrap"
            title={
              typeof user.available_work_days === "number"
                ? `${user.display_name} — 当月稼働可能 ${user.available_work_days}人日`
                : user.display_name
            }
          >
            {user.display_name}
          </span>
        </th>
      ))}
    </tr>
  );
}

function SortableHeader({
  label,
  sortKey,
  sortConfig,
  onSort,
  className,
  titleHint,
}: {
  label: string;
  sortKey: SortKey;
  sortConfig: SortConfig | null;
  onSort: (key: SortKey) => void;
  className: string;
  titleHint?: string;
}) {
  const isActive = sortConfig?.key === sortKey;
  const arrow = isActive ? (sortConfig.dir === "asc" ? "▲" : "▼") : "";
  const ariaSort = !isActive ? "none" : sortConfig.dir === "asc" ? "ascending" : "descending";
  const buttonTitle = titleHint
    ? `${titleHint}\n(クリックでソート: 昇順 → 降順 → 既定)`
    : "クリックでソート: 昇順 → 降順 → 既定";
  return (
    <th className={className} aria-sort={ariaSort}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex items-center gap-1 uppercase tracking-wider text-xs font-medium cursor-pointer hover:text-gray-900 ${
          isActive ? "text-gray-900" : "text-gray-500"
        }`}
        title={buttonTitle}
      >
        <span>{label}</span>
        <span className="text-[10px] w-3 inline-block text-center">{arrow}</span>
      </button>
    </th>
  );
}

/** How cells of the displayed month behave: editable inline, locked (past month), or read-only. */
type CellMode = { canEdit: boolean; locked: boolean; isSaving: boolean };

function ProjectRow({
  row,
  series,
  month,
  users,
  cellMode,
  editor,
  assignmentByCell,
}: {
  row: MonthlyMatrixRow;
  series: ProjectEffortSeries | undefined;
  month: string | undefined;
  users: MonthlyMatrixUser[];
  cellMode: CellMode;
  editor: CellEditor;
  assignmentByCell: Map<string, ProjectMonthlyAssignment>;
}) {
  return (
    <tr className="group border-b border-gray-100 last:border-0 align-top hover:bg-gray-50">
      <td className={`py-2 pr-4 whitespace-nowrap ${lockedBodyCell(0)}`}>
        <CopyProjectIdCustomer
          projectId={row.project.id}
          customerName={row.project.customer_name}
        />
      </td>
      <td className={`py-2 pr-4 whitespace-nowrap ${lockedBodyCell(1)}`}>
        <ProjectNameLink projectId={row.project.id} name={row.project.name} />
        <a
          href={`${urlPrefix}/admin/projects/activekippoproject/${row.project.id}/change/`}
          title="管理画面で編集"
          className="ml-2 text-xs text-gray-500 hover:text-indigo-600 hover:underline"
        >
          (details)
        </a>
      </td>
      <td className={`py-2 px-3 text-gray-600 tabular-nums ${lockedBodyCell(2)}`}>
        {row.project.start_date ?? "—"}
      </td>
      <td className={`py-2 px-3 text-gray-600 tabular-nums ${lockedBodyCell(3)}`}>
        {row.project.target_date ?? "—"}
      </td>
      <td
        className={`py-2 px-3 text-center font-medium text-gray-700 whitespace-nowrap tabular-nums ${lockedBodyCell(4)} ${LOCKED_BOUNDARY}`}
      >
        {row.cells.size > 0 ? <RowTotalCell row={row} series={series} month={month} /> : "—"}
      </td>
      {users.map((user) => (
        <td key={user.user_id} className={`py-2 px-1 text-center ${USER_COL_CLASS}`}>
          <PercentageCell
            cell={row.cells.get(user.user_id)}
            user={user}
            project={row.project}
            cellMode={cellMode}
            editor={editor}
            assignment={assignmentByCell.get(`${row.project.id}::${user.user_id}`) ?? null}
          />
        </td>
      ))}
    </tr>
  );
}

/** The 顧客 value: hovering shows the project ID, clicking copies it. */
function CopyProjectIdCustomer({
  projectId,
  customerName,
}: {
  projectId: string;
  customerName: string | null | undefined;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(projectId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API unavailable — silently no-op; the ID is still shown in the title.
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={
        copied
          ? "プロジェクトIDをコピーしました"
          : `プロジェクトID: ${projectId}\n(クリックでコピー)`
      }
      className="text-left text-gray-700 hover:text-indigo-600 cursor-pointer"
    >
      {customerName || "（顧客なし）"}
      {copied && <span className="ml-1 text-xs text-green-600">✓</span>}
    </button>
  );
}

const PROJECT_NAME_HINT = "クリックして参加者・割当を確認";

/** Project name cut to PROJECT_NAME_MAX_LENGTH characters; the title carries the full name when cut. */
function ProjectNameLink({ projectId, name }: { projectId: string; name: string }) {
  const shortName = truncateText(name, PROJECT_NAME_MAX_LENGTH);
  return (
    <Link
      to={`/projects/${projectId}/assignments`}
      title={shortName === name ? PROJECT_NAME_HINT : `${name}\n${PROJECT_NAME_HINT}`}
      className="text-sm font-medium text-indigo-600 hover:text-indigo-500"
    >
      {shortName}
    </Link>
  );
}

const PAST_MONTH_LOCKED_TITLE = "過去月のためロック";
const EMPTY_CELL_ADD_TITLE = "クリックして割当を追加";
const EDIT_HINT = "クリックして編集（Enter で保存 / Esc で取消 / 空欄または 0 で削除）";
const CELL_BOX =
  "inline-flex items-center justify-center min-w-[2.75rem] px-1.5 py-0.5 rounded text-sm";

function PercentageCell({
  cell,
  user,
  project,
  cellMode,
  editor,
  assignment,
}: {
  cell: CellState | undefined;
  user: MonthlyMatrixUser;
  project: KippoProject;
  cellMode: CellMode;
  editor: CellEditor;
  assignment: ProjectMonthlyAssignment | null;
}) {
  const { editing } = editor;
  if (editing && editing.project.id === project.id && editing.user.user_id === user.user_id) {
    return (
      <CellInput
        value={editing.value}
        label={`${user.display_name} の割当 (%)`}
        onChange={editor.handleChange}
        onCommit={editor.handleCommit}
        onCancel={editor.handleCancel}
      />
    );
  }

  const handleClick = () => editor.handleStart(project, user, assignment, cell?.percentage ?? null);

  if (!cell) {
    if (!cellMode.canEdit) {
      return (
        <span
          className="text-gray-300"
          title={cellMode.locked ? PAST_MONTH_LOCKED_TITLE : undefined}
        >
          —
        </span>
      );
    }
    return (
      <button
        type="button"
        onClick={handleClick}
        disabled={cellMode.isSaving}
        className={`${CELL_BOX} text-gray-300 hover:bg-indigo-50 hover:text-indigo-600 cursor-pointer disabled:cursor-wait`}
        title={EMPTY_CELL_ADD_TITLE}
        aria-label={`${user.display_name}: ${EMPTY_CELL_ADD_TITLE}`}
      >
        —
      </button>
    );
  }

  const style = ASSIGNMENT_CELL;
  const baseTooltip = buildCellTooltip(
    user.display_name,
    style.title,
    cell.percentage,
    user.available_work_days,
  );
  const sharedClass = `${CELL_BOX} font-medium tabular-nums ${style.className}`;

  if (!cellMode.canEdit) {
    return (
      <span className={sharedClass} title={`${baseTooltip}\n${PAST_MONTH_LOCKED_TITLE}`}>
        {cell.percentage}%
      </span>
    );
  }

  // Hover layered on per-variant — matches AssignmentsTable's clickable cell.
  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={cellMode.isSaving}
      className={`${sharedClass} hover:bg-indigo-200 cursor-pointer disabled:cursor-wait`}
      title={`${baseTooltip}\n${EDIT_HINT}`}
    >
      {cell.percentage}%
    </button>
  );
}

/** The % input of the cell being edited: Enter or leaving the field saves, Escape cancels. Enter
 * that closes a Japanese IME composition only confirms the text. */
function CellInput({
  value,
  label,
  onChange,
  onCommit,
  onCancel,
}: {
  value: string;
  label: string;
  onChange: (value: string) => void;
  onCommit: () => void;
  onCancel: () => void;
}) {
  return (
    <HoursInput
      autoFocus
      value={value}
      onValueChange={onChange}
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          if (isHoursInputValid(e.currentTarget)) onCommit();
        } else if (e.key === "Escape") {
          e.preventDefault();
          onCancel();
        }
      }}
      onBlur={(e) => {
        if (e.currentTarget.validity.valid) onCommit();
      }}
      aria-label={label}
      maxLength={3}
      className="w-14 rounded border border-indigo-400 bg-white px-1 py-0.5 text-sm text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-500"
    />
  );
}

/** Max height of the scrollable matrix body; leaves room for the layout header,
 * notice banner, month picker and toolbar above the card. */
const MATRIX_SCROLL_MAX_HEIGHT = "max-h-[calc(100vh-18rem)]";

/** Bottom rule of the sticky ユーザー月合計 row. Drawn as an inset shadow per cell
 * because `border-collapse` table borders stay behind when a sticky <thead> scrolls. */
const TOTALS_ROW_CELL_BORDER = "shadow-[inset_0_-2px_0_0_#d1d5db]";
/** The ユーザー月合計 label cell spans the locked columns: bottom rule plus the locked boundary. */
const TOTALS_ROW_LOCKED_CELL_BORDER = "shadow-[inset_-1px_0_0_0_#e5e7eb,inset_0_-2px_0_0_#d1d5db]";

function UserTotalsRow({
  users,
  userTotals,
}: {
  users: MonthlyMatrixUser[];
  userTotals: Map<string, number>;
}) {
  return (
    <tr className="bg-gray-50 text-xs">
      <td
        colSpan={FIXED_HEADER_COL_COUNT}
        className={`py-2 pr-4 text-gray-500 font-medium bg-gray-50 ${LOCKED_COL_CLASSES[0]} ${TOTALS_ROW_LOCKED_CELL_BORDER}`}
      >
        ユーザー月合計
      </td>
      {users.map((user) => {
        const total = userTotals.get(user.user_id) ?? 0;
        const overAllocated = total > MAX_PERCENTAGE_PER_MONTH;
        return (
          <td
            key={user.user_id}
            className={`py-2 px-1 text-center font-medium tabular-nums whitespace-nowrap ${TOTALS_ROW_CELL_BORDER} ${USER_COL_CLASS} ${overAllocated ? "text-red-700" : "text-gray-700"}`}
            title={overAllocated ? `${total}% — 100%を超えています` : undefined}
          >
            {total}%{overAllocated ? " ⚠" : ""}
          </td>
        );
      })}
    </tr>
  );
}

function Legend() {
  return (
    <div className="mt-4 flex flex-wrap gap-4 text-xs text-gray-600">
      <span className="inline-flex items-center gap-1.5">
        <span className="text-red-700 font-medium">⚠ 100%超</span>
        ユーザーの月合計が100%を超えると警告表示
      </span>
    </div>
  );
}

export const MonthlyAssignmentMatrix = memo(MonthlyAssignmentMatrixImpl);
