import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { useAuthGate } from "~/hooks/useAuthGate";
import { Layout } from "~/components/layout";
import { WeekCalendar } from "~/components/weekly-effort/WeekCalendar";
import { MissingWeeksPanel } from "~/components/weekly-effort/MissingWeeksPanel";
import { MonthlyAssignmentsPanel } from "~/components/weekly-effort/MonthlyAssignmentsPanel";
import { ExistingEntriesList } from "~/components/weekly-effort/ExistingEntriesList";
import { WeeklyEffortForm } from "~/components/weekly-effort/WeeklyEffortForm";
import { HolidayModal } from "~/components/weekly-effort/HolidayModal";
import { RequestUnlockModal } from "~/components/weekly-effort/RequestUnlockModal";
import { createEmptyEntry, getPreviousWeekStartDate } from "~/components/weekly-effort/utils";
import { CALENDAR_HOLIDAY_CLASSES, formatPersonalHolidaySpan } from "~/lib/holidays";
import { readStoredUsername } from "~/lib/auth-context";
import type { FormEntry } from "~/components/weekly-effort/types";
import { useWeeklyEffort } from "~/hooks/useWeeklyEffort";
import { PageError, PageLoading } from "~/components/page-state";
import { NoOrganizationNotice } from "~/components/no-organization-notice";

export function meta() {
  return [{ title: "週間稼働量 - Kippo" }];
}

export default function WeeklyEffort() {
  const { user, authLoading } = useAuthGate();
  // Read once at mount. While auth/me is answering, the page data loads for the user stored
  // with an unexpired token, which is the user auth/me returns (kippo#98).
  const [storedUsername] = useState(readStoredUsername);
  const dataUsername = user?.username ?? (authLoading ? (storedUsername ?? undefined) : undefined);

  const [weekStart, setWeekStart] = useState(getPreviousWeekStartDate());
  const [entries, setEntries] = useState<FormEntry[]>([]);
  const [holidayModalOpen, setHolidayModalOpen] = useState(false);
  const [unlockModalOpen, setUnlockModalOpen] = useState(false);

  const {
    isLoading,
    isSubmitting,
    error,
    projects,
    selectedWeekEntries,
    monthlyAssignments,
    targetMonth,
    monthHoursByProject,
    monthEffortProjects,
    expectedHours,
    missingWeeks,
    weekPersonalHolidays,
    weekPublicHolidays,
    monthPersonalHolidays,
    monthPublicHolidays,
    isLoadingMonthHolidays,
    templateEntries,
    createEntries,
    updateEntryHours,
    deleteEntry,
    refreshAfterHolidayChange,
  } = useWeeklyEffort(dataUsername, weekStart);

  // Sync template entries from hook into local form state whenever week / data changes
  useEffect(() => {
    setEntries(templateEntries);
  }, [templateEntries]);

  const handleAddEntry = useCallback((filterType: "project" | "anon-project") => {
    setEntries((prev) => [
      ...prev,
      {
        id: Date.now(),
        projectId: "",
        projectName: "",
        hours: 0,
        filterType,
      },
    ]);
  }, []);

  const handleSubmit = useCallback(async () => {
    const ok = await createEntries(entries, weekStart);
    if (ok) {
      setEntries([createEmptyEntry()]);
    }
  }, [createEntries, entries, weekStart]);

  const handleUpdateHours = useCallback(
    (entryId: number, hours: number) => updateEntryHours(entryId, hours, weekStart),
    [updateEntryHours, weekStart],
  );

  const handleDelete = useCallback(
    (entryId: number) => deleteEntry(entryId, weekStart),
    [deleteEntry, weekStart],
  );

  const handleHolidayChanged = useCallback(() => {
    refreshAfterHolidayChange(weekStart);
  }, [refreshAfterHolidayChange, weekStart]);

  // Must run before the early returns below — hooks cannot be conditional (React #310).
  const savedWeekProjectIds = useMemo(
    () => selectedWeekEntries.map((e) => e.project),
    [selectedWeekEntries],
  );

  // Projects the user has effort on elsewhere in the target month but not in the
  // displayed week — surfaced in 登録済みの入力 with a "-" effort so the list reflects
  // the full monthly cumulative set of projects.
  const monthOnlyProjects = useMemo(() => {
    const weekProjectIds = new Set(selectedWeekEntries.map((e) => e.project));
    return monthEffortProjects.filter((p) => !weekProjectIds.has(p.project));
  }, [monthEffortProjects, selectedWeekEntries]);

  // Organization of the closed week's entries — the unlock request is org-scoped. is_closed is per
  // (org, user, week), so resolving from any closed entry's project gives the right org.
  const closedWeekOrganizationId = useMemo(() => {
    const closed = selectedWeekEntries.find((e) => e.is_closed);
    if (!closed) return "";
    return projects.find((p) => p.id === closed.project)?.organization ?? "";
  }, [selectedWeekEntries, projects]);

  // Customer name per project id, used to annotate the project name in 登録済みの入力.
  const customerNamesByProject = useMemo(
    () =>
      projects.reduce<Record<string, string | null>>((acc, p) => {
        acc[p.id] = p.customer_name;
        return acc;
      }, {}),
    [projects],
  );

  if (authLoading) {
    return (
      <Layout title="KIPPO プロジェクト週間稼働量">
        <div className="flex justify-center items-center h-64">読み込み中...</div>
      </Layout>
    );
  }

  if (!user) {
    return null;
  }

  const hasExistingEntries = selectedWeekEntries.length > 0;

  return (
    <Layout title="KIPPO プロジェクト週間稼働量">
      <div className="space-y-6 max-w-4xl mx-auto">
        <div className="flex justify-end">
          <Link
            to="/weekly-effort/yearly"
            className="text-sm font-medium text-indigo-600 hover:text-indigo-500"
          >
            年間稼働実績を見る
          </Link>
        </div>

        {error && <PageError message={error} />}
        <NoOrganizationNotice enabled={!isLoading && projects.length === 0} />

        {isLoading ? (
          <PageLoading />
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <section className="bg-white shadow rounded-lg p-6">
                <h2 className="text-lg font-medium text-gray-900 mb-4">期待稼働時間</h2>
                <div className="text-3xl font-bold text-indigo-600">
                  {expectedHours === null ? "---" : `${expectedHours} 時間`}
                </div>
                <p className="text-sm text-gray-500 mt-1">週開始日: {weekStart}</p>

                {!isLoadingMonthHolidays &&
                  (weekPublicHolidays.length > 0 || weekPersonalHolidays.length > 0) && (
                    <div className="mt-4 pt-3 border-t border-gray-100">
                      <div className="text-xs font-medium text-gray-500 mb-2">週の休日</div>
                      <div className="flex flex-wrap gap-1.5">
                        {weekPublicHolidays.map((h) => (
                          <span
                            key={h.key}
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${CALENDAR_HOLIDAY_CLASSES[h.kind].chip}`}
                            title={h.name}
                          >
                            {h.day.substring(5)} {h.name}
                          </span>
                        ))}
                        {weekPersonalHolidays.map((h) => (
                          <span
                            key={`per-${h.id}`}
                            className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-purple-100 text-purple-800"
                          >
                            {formatPersonalHolidaySpan(h)} {h.is_half ? "半休" : "全休"}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
              </section>

              <section className="bg-white shadow rounded-lg p-6">
                <h2 className="text-lg font-medium text-gray-900 mb-4">カレンダー</h2>
                <WeekCalendar
                  weekStart={weekStart}
                  onWeekSelect={setWeekStart}
                  personalHolidays={monthPersonalHolidays}
                  publicHolidays={monthPublicHolidays}
                />
                <div className="mt-3 flex gap-4 text-xs">
                  <div className="flex items-center gap-1">
                    <span className={`w-3 h-3 rounded ${CALENDAR_HOLIDAY_CLASSES.public.legend}`} />
                    <span className="text-gray-600">祝日</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <span
                      className={`w-3 h-3 rounded ${CALENDAR_HOLIDAY_CLASSES.organization.legend}`}
                    />
                    <span className="text-gray-600">会社休日</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="w-3 h-3 rounded bg-purple-100 border border-purple-300" />
                    <span className="text-gray-600">個人休日</span>
                  </div>
                </div>
              </section>
            </div>

            <MissingWeeksPanel missingWeeks={missingWeeks} onWeekSelect={setWeekStart} />
            <MonthlyAssignmentsPanel
              monthlyAssignments={monthlyAssignments}
              monthHoursByProject={monthHoursByProject}
              customerNamesByProject={customerNamesByProject}
              targetMonth={targetMonth}
            />

            {hasExistingEntries && (
              <ExistingEntriesList
                selectedWeekEntries={selectedWeekEntries}
                monthOnlyProjects={monthOnlyProjects}
                customerNamesByProject={customerNamesByProject}
                monthHoursByProject={monthHoursByProject}
                weekStart={weekStart}
                isSubmitting={isSubmitting}
                onUpdateHours={handleUpdateHours}
                onDelete={handleDelete}
                onAddEntry={handleAddEntry}
                onHolidayCreated={handleHolidayChanged}
                onRequestUnlock={() => setUnlockModalOpen(true)}
              >
                <WeeklyEffortForm
                  variant="inline"
                  entries={entries}
                  onEntriesChange={setEntries}
                  projects={projects}
                  weekStart={weekStart}
                  monthHoursByProject={monthHoursByProject}
                  savedWeekProjectIds={savedWeekProjectIds}
                  expectedHours={expectedHours}
                  isSubmitting={isSubmitting}
                  onSubmit={handleSubmit}
                  onAddEntry={handleAddEntry}
                />
              </ExistingEntriesList>
            )}

            {!hasExistingEntries && (
              <WeeklyEffortForm
                variant="full"
                entries={entries}
                onEntriesChange={setEntries}
                projects={projects}
                weekStart={weekStart}
                onWeekStartChange={setWeekStart}
                monthHoursByProject={monthHoursByProject}
                savedWeekProjectIds={savedWeekProjectIds}
                expectedHours={expectedHours}
                isSubmitting={isSubmitting}
                onSubmit={handleSubmit}
                onAddEntry={handleAddEntry}
                onOpenHolidayModal={() => setHolidayModalOpen(true)}
              />
            )}
          </>
        )}

        <HolidayModal
          open={holidayModalOpen}
          initialDate={weekStart}
          onClose={() => setHolidayModalOpen(false)}
          onHolidayCreated={handleHolidayChanged}
        />

        <RequestUnlockModal
          open={unlockModalOpen}
          weekStart={weekStart}
          organizationId={closedWeekOrganizationId}
          onClose={() => setUnlockModalOpen(false)}
        />
      </div>
    </Layout>
  );
}
