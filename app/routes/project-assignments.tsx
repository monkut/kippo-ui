import { useCallback, useEffect, useMemo, useState } from "react";
import { Layout } from "~/components/layout";
import {
  CreateProjectModal,
  type MatrixCellCommitArgs,
  MonthPicker,
  MonthlyAssignmentMatrix,
  firstOfMonth,
  MATRIX_CONFIDENCE_RULE,
  MATRIX_MIN_CONFIDENCE,
  unassignedMemberNames,
} from "~/components/project-assignments";
import { useHideUnassignedToggle } from "~/hooks/useHideUnassignedToggle";
import { useMatrixCellCommit } from "~/hooks/useMatrixCellCommit";
import { useMonthSearchParam } from "~/hooks/useMonthSearchParam";
import { useMonthlyAssignments } from "~/hooks/useMonthlyAssignments";
import { useProjectAssignmentMutations } from "~/hooks/useProjectAssignmentMutations";
import type { KippoProjectRequest } from "~/lib/api/generated/models";
import { useAuthGate } from "~/hooks/useAuthGate";

export function meta() {
  return [{ title: "月別プロジェクト割当 - Kippo" }];
}

/** True when the displayed month is the current month or later — gates the
 * matrix's inline cell edit (#22, kiconiaworks/kippo#86). Past months stay
 * read-only with a `過去月のためロック` tooltip. */
export function isEditableMonth(displayedMonth: string, today: Date): boolean {
  return displayedMonth >= firstOfMonth(today);
}

export default function ProjectAssignmentsMonthly() {
  const { user, authLoading } = useAuthGate();
  const [month, setMonth] = useMonthSearchParam();
  const [hideUnassigned, setHideUnassigned] = useHideUnassignedToggle();
  const {
    isLoading,
    error,
    projects,
    hiddenLowConfidenceCount,
    assignments,
    members,
    effortSeries,
    refresh,
  } = useMonthlyAssignments(month);
  const [mutationError, setMutationError] = useState("");
  const handleCloseError = useCallback(() => setMutationError(""), []);
  const mutations = useProjectAssignmentMutations(refresh, setMutationError);
  const [cellNotice, setCellNotice] = useState<string | null>(null);
  const commitCell = useMatrixCellCommit(month, mutations, setCellNotice);
  const [createOpen, setCreateOpen] = useState(false);
  const [createdProjectName, setCreatedProjectName] = useState<string | null>(null);

  // `editableMonth` recomputes on every month change — and on first render — so
  // a stale "today" can't leak through if the user leaves the tab open across
  // midnight. The dependency on `month` makes that intent explicit.
  const editableMonth = useMemo(() => isEditableMonth(month, new Date()), [month]);

  // Members the "未割当メンバーを非表示" toggle hides (monthly total 0) — shown in its tooltip.
  const hiddenMemberNames = useMemo(
    () => unassignedMemberNames(projects, assignments, members),
    [projects, assignments, members],
  );

  // Inline cell edit (kiconiaworks/kippo#86): a new edit clears the previous notice / error.
  const handleCellCommit = useCallback(
    async (args: MatrixCellCommitArgs) => {
      setCellNotice(null);
      setMutationError("");
      await commitCell(args);
    },
    [commitCell],
  );

  const handleCreateProject = async (payload: KippoProjectRequest) => {
    const ok = await mutations.createProject(payload);
    if (ok) setCreatedProjectName(payload.name);
    return ok;
  };

  // Drop a stale "created" / cell confirmation when the displayed month changes.
  useEffect(() => {
    setCreatedProjectName(null);
    setCellNotice(null);
  }, [month]);

  if (authLoading) {
    return (
      <Layout title="月別プロジェクト割当">
        <LoadingPanel />
      </Layout>
    );
  }
  if (!user) return null;

  return (
    <Layout title="月別プロジェクト割当">
      <div className="space-y-6 w-full max-w-[90vw] mx-auto">
        <div className="rounded-md bg-blue-50 border border-blue-200 px-4 py-2 text-sm text-blue-800">
          注意: 当月の期間内 (start_date ≤ 月末 かつ target_date が空または ≥ 月初)
          のアクティブプロジェクトのうち、{MATRIX_CONFIDENCE_RULE}
        </div>
        <MonthPicker month={month} onChange={setMonth} />
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-4 flex-wrap">
            <HideUnassignedToggle
              checked={hideUnassigned}
              onChange={setHideUnassigned}
              hiddenMemberNames={hiddenMemberNames}
            />
            {!isLoading && (
              <span className="text-sm text-gray-600">
                プロジェクト数:{" "}
                <span className="font-semibold text-gray-900">{projects.length}</span>
                {hiddenLowConfidenceCount > 0 && (
                  <span className="ml-2 text-gray-500" title={MATRIX_CONFIDENCE_RULE}>
                    (非表示 {hiddenLowConfidenceCount}件: 確度 &lt; {MATRIX_MIN_CONFIDENCE}%)
                  </span>
                )}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              disabled={mutations.isSaving}
              className="px-3 py-1.5 text-sm font-medium text-indigo-700 bg-white border border-indigo-300 rounded-md hover:bg-indigo-50 disabled:opacity-50 disabled:cursor-not-allowed"
              title="必須項目のみで新しいプロジェクトを作成"
            >
              ＋ 新規プロジェクト作成
            </button>
          </div>
        </div>
        {createdProjectName && (
          <div className="rounded-md bg-green-50 border border-green-200 px-4 py-2 text-sm text-green-800">
            プロジェクト「{createdProjectName}
            」を作成しました。開始日を設定し、確度を {MATRIX_MIN_CONFIDENCE}% 以上
            (口頭受注・契約(稼働中)) にすると当月のマトリクスに表示されます。
          </div>
        )}
        {cellNotice && (
          <div className="rounded-md bg-green-50 border border-green-200 px-4 py-2 text-sm text-green-800">
            {cellNotice}
          </div>
        )}
        {error && <div className="rounded-md bg-red-50 p-4 text-sm text-red-800">{error}</div>}
        {mutationError && <DismissibleError message={mutationError} onClose={handleCloseError} />}
        {isLoading ? (
          <LoadingPanel />
        ) : (
          <MonthlyAssignmentMatrix
            projects={projects}
            assignments={assignments}
            members={members}
            effortSeries={effortSeries}
            month={month}
            hideUnassigned={hideUnassigned}
            editableMonth={editableMonth}
            onCellCommit={handleCellCommit}
            isSaving={mutations.isSaving}
          />
        )}
      </div>
      <CreateProjectModal
        open={createOpen}
        isSaving={mutations.isSaving}
        onClose={() => setCreateOpen(false)}
        onSubmit={handleCreateProject}
      />
    </Layout>
  );
}

function HideUnassignedToggle({
  checked,
  onChange,
  hiddenMemberNames,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  hiddenMemberNames: string[];
}) {
  const count = hiddenMemberNames.length;
  const title =
    count > 0
      ? `非表示対象の未割当メンバー (${count}名):\n${hiddenMemberNames.join("\n")}`
      : "未割当メンバーはいません";
  return (
    <div className="flex items-center gap-2 text-sm text-gray-700" title={title}>
      <input
        id="hide-unassigned-members"
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
      />
      <label htmlFor="hide-unassigned-members" className="cursor-pointer select-none">
        未割当メンバーを非表示{count > 0 ? ` (${count})` : ""}
      </label>
    </div>
  );
}

/** How long a save error stays up before it closes itself. */
const MUTATION_ERROR_DISMISS_MS = 10_000;

/** A save error: closes itself after MUTATION_ERROR_DISMISS_MS, or on ✕. */
function DismissibleError({ message, onClose }: { message: string; onClose: () => void }) {
  useEffect(() => {
    const timer = window.setTimeout(onClose, MUTATION_ERROR_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [message, onClose]);
  return (
    <div
      role="alert"
      className="flex items-start justify-between gap-4 rounded-md bg-red-50 p-4 text-sm text-red-800"
    >
      <span className="whitespace-pre-line">{message}</span>
      <button
        type="button"
        onClick={onClose}
        aria-label="エラーを閉じる"
        title="閉じる"
        className="shrink-0 text-red-600 hover:text-red-900"
      >
        ✕
      </button>
    </div>
  );
}

function LoadingPanel() {
  return <div className="flex justify-center items-center h-64 text-gray-500">読み込み中...</div>;
}
