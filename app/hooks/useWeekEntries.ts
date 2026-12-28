import { useCallback, useEffect, useRef, useState } from "react";
import {
  projectsWeeklyeffortList,
  projectsWeeklyeffortCreate,
  projectsWeeklyeffortPartialUpdate,
  projectsWeeklyeffortDestroy,
} from "~/lib/api/generated/projects/projects";
import {
  weeklyEffortExpectedHoursRetrieve,
  weeklyEffortMissingWeeksRetrieve,
} from "~/lib/api/generated/weekly-effort/weekly-effort";
import { fetchAllProjectSummaries } from "~/lib/api/pagination";
import { apiErrorMessage, throwOnError } from "~/lib/api/api-error";
import { readList } from "~/lib/api/read-list";
import type { KippoProjectSummary, ProjectWeeklyEffort } from "~/lib/api/generated/models";
import type { FormEntry } from "~/components/weekly-effort/types";
import {
  createEmptyEntry,
  isProjectOpenForWeek,
  twoWeekWindow,
} from "~/components/weekly-effort/utils";

// The API caps page_size at 200 (kippo: commons.pagination.CustomPageNumberPagination).
const MAX_PAGE_SIZE = 200;

const SAVED_BUT_NOT_RELOADED =
  "保存しましたが、一覧を更新できませんでした。画面を更新してください。";

function buildTemplateEntries(
  sourceEntries: ProjectWeeklyEffort[],
  projectsList: KippoProjectSummary[],
  resetHours: boolean,
  targetWeekStart: string,
): FormEntry[] {
  const projectsMap = new Map(projectsList.map((p) => [p.id, p]));
  // A project missing from the list was closed before the list's cutoff, so it is not open now (kippo#89).
  const carried = sourceEntries
    .filter((e) => {
      const project = projectsMap.get(e.project);
      return project !== undefined && isProjectOpenForWeek(project, targetWeekStart);
    })
    .map((e, idx) => {
      const project = projectsMap.get(e.project);
      const filterType: "project" | "anon-project" =
        project?.category === "non-project" ? "anon-project" : "project";
      return {
        id: Date.now() + idx,
        projectId: e.project,
        projectName: e.project_name,
        hours: resetHours ? 0 : e.hours,
        filterType,
      };
    });
  return carried.length > 0 ? carried : [createEmptyEntry()];
}

export type UseWeekEntriesReturn = {
  isLoading: boolean;
  isSubmitting: boolean;
  error: string;
  setError: (err: string) => void;
  projects: KippoProjectSummary[];
  recentUserEntries: ProjectWeeklyEffort[];
  selectedWeekEntries: ProjectWeeklyEffort[];
  expectedHours: number | null;
  missingWeeks: string[];
  templateEntries: FormEntry[];
  fetchExpectedHours: (weekStartDate: string) => Promise<void>;
  createEntries: (entries: FormEntry[], weekStart: string) => Promise<boolean>;
  updateEntryHours: (entryId: number, hours: number, weekStart: string) => Promise<boolean>;
  deleteEntry: (entryId: number, weekStart: string) => Promise<boolean>;
};

/**
 * Effort entries for the selected week: the project list, the two-week window used to
 * build carry-over templates, expected hours, missing weeks, and the create / update /
 * delete mutations. After each mutation `refreshMonth` re-pulls the cumulative monthly
 * totals owned by {@link useMonthlyEffort}.
 */
export function useWeekEntries(
  username: string | undefined,
  weekStart: string,
  refreshMonth: (weekStartDate: string) => void,
): UseWeekEntriesReturn {
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");

  const [expectedHours, setExpectedHours] = useState<number | null>(null);
  const [missingWeeks, setMissingWeeks] = useState<string[]>([]);
  const [recentUserEntries, setRecentUserEntries] = useState<ProjectWeeklyEffort[]>([]);
  const [selectedWeekEntries, setSelectedWeekEntries] = useState<ProjectWeeklyEffort[]>([]);
  const [projects, setProjects] = useState<KippoProjectSummary[]>([]);
  const [templateEntries, setTemplateEntries] = useState<FormEntry[]>([]);
  // The week start `projects` was loaded for. The list holds every project open on or after it,
  // which covers that week and every later one (kippo#89).
  const projectsCutoffRef = useRef("");
  // The displayed week. A reply for any other week is out of date and must not be shown.
  const weekStartRef = useRef(weekStart);
  weekStartRef.current = weekStart;
  // Bumped when the first load ends after the week was switched: the displayed week still has to be loaded.
  const [weekReloads, setWeekReloads] = useState(0);

  /** Projects open during `cutoff`'s week or later: not closed, or closed on/after it. */
  const fetchProjectsOpenSince = useCallback(async (cutoff: string) => {
    const list = await fetchAllProjectSummaries({
      open_on_or_after: cutoff,
      page_size: MAX_PAGE_SIZE,
    });
    projectsCutoffRef.current = cutoff;
    setProjects(list);
    return list;
  }, []);

  const fetchExpectedHours = useCallback(async (weekStartDate: string) => {
    try {
      const response = await weeklyEffortExpectedHoursRetrieve({
        week_start: weekStartDate,
      });
      if (response.status === 200 && weekStartRef.current === weekStartDate) {
        setExpectedHours(response.data.expected_hours ?? null);
      }
    } catch {
      // Failed to fetch expected hours
    }
  }, []);

  // Initial load
  useEffect(() => {
    if (!username) return;
    // Set when `username` changes before this load finishes: its results are then dropped.
    let cancelled = false;

    // Expected hours and missing weeks fill a heading and a side panel: the page renders without
    // waiting for them, so a slow answer (often a cold Lambda) does not hold it (kippo#98).
    fetchExpectedHours(weekStart);
    weeklyEffortMissingWeeksRetrieve()
      .then((res) => {
        if (!cancelled && res.status === 200 && res.data.missing_weeks) {
          setMissingWeeks(res.data.missing_weeks);
        }
      })
      .catch(() => {
        // Failed to fetch missing weeks: the panel stays hidden
      });

    const fetchData = async () => {
      setIsLoading(true);
      setError("");

      try {
        const initialWindow = twoWeekWindow(weekStart);
        const [allProjects, weeklyEffortRes] = await Promise.all([
          fetchProjectsOpenSince(weekStart),
          projectsWeeklyeffortList({
            user_username: username,
            week_start_gte: initialWindow.gte,
            week_start_lte: initialWindow.lte,
          }),
        ]);
        if (cancelled) return;
        if (weekStartRef.current !== weekStart) {
          setWeekReloads((count) => count + 1);
          setIsLoading(false);
          return;
        }

        const userEntries = readList<ProjectWeeklyEffort>(weeklyEffortRes.data);
        setRecentUserEntries(userEntries);

        const entriesForSelectedWeek = userEntries.filter((e) => e.week_start === weekStart);
        setSelectedWeekEntries(entriesForSelectedWeek);

        if (entriesForSelectedWeek.length > 0) {
          setTemplateEntries([]);
        } else {
          const previousWeekEntries = userEntries.filter((e) => e.week_start !== weekStart);
          setTemplateEntries(
            previousWeekEntries.length > 0
              ? buildTemplateEntries(previousWeekEntries, allProjects, false, weekStart)
              : [createEmptyEntry()],
          );
        }
        setIsLoading(false);
      } catch {
        if (cancelled) return;
        setError("データの取得に失敗しました");
        setIsLoading(false);
      }
    };

    fetchData();
    return () => {
      cancelled = true;
    };
  }, [username]);

  // Refetch expected hours / template entries when week_start changes
  useEffect(() => {
    if (!weekStart || projects.length === 0) return;
    // Set when the week is switched before its replies arrive: they are then dropped.
    let cancelled = false;

    const updateWeekData = async () => {
      // The previous week's data must not stay under the new week, also when loading fails.
      setError("");
      setExpectedHours(null);
      setRecentUserEntries([]);
      setSelectedWeekEntries([]);
      setTemplateEntries([]);
      fetchExpectedHours(weekStart);

      const window = twoWeekWindow(weekStart);

      try {
        // An earlier week can list projects closed since the loaded cutoff: reload for it.
        const weekProjects =
          weekStart < projectsCutoffRef.current
            ? await fetchProjectsOpenSince(weekStart)
            : projects;
        if (cancelled) return;
        const weeklyEffortRes = await projectsWeeklyeffortList({
          user_username: username,
          week_start_gte: window.gte,
          week_start_lte: window.lte,
        });
        if (cancelled) return;

        const windowEntries = readList<ProjectWeeklyEffort>(weeklyEffortRes.data);
        setRecentUserEntries(windowEntries);

        const entriesForSelectedWeek = windowEntries.filter((e) => e.week_start === weekStart);
        setSelectedWeekEntries(entriesForSelectedWeek);

        if (entriesForSelectedWeek.length > 0) {
          setTemplateEntries([]);
        } else {
          const previousWeekEntries = windowEntries.filter((e) => e.week_start !== weekStart);
          setTemplateEntries(
            previousWeekEntries.length > 0
              ? buildTemplateEntries(previousWeekEntries, weekProjects, true, weekStart)
              : [createEmptyEntry()],
          );
        }
      } catch {
        if (!cancelled) setError("データの取得に失敗しました");
      }
    };

    updateWeekData();
    return () => {
      cancelled = true;
    };
    // `projects` intentionally omitted: including it causes a duplicate-fetch cascade on initial mount (#44).
    // `projects` is set by the initial-load effect, and by this effect when the week moves before the loaded cutoff;
    // the runtime early return above still gates first invocation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekStart, fetchExpectedHours, fetchProjectsOpenSince, username, weekReloads]);

  /** Show the entries reloaded after a save, unless the user has moved on to another week. */
  const showReloadedEntries = useCallback((entries: ProjectWeeklyEffort[], loadedWeek: string) => {
    if (weekStartRef.current !== loadedWeek) return;
    setRecentUserEntries(entries);
    setSelectedWeekEntries(entries.filter((e) => e.week_start === loadedWeek));
  }, []);

  const createEntries = useCallback(
    async (entries: FormEntry[], currentWeekStart: string): Promise<boolean> => {
      setIsSubmitting(true);
      setError("");

      try {
        const validEntries = entries.filter((e) => e.projectId && e.hours >= 0);
        if (validEntries.length === 0) {
          setError("有効なエントリがありません");
          return false;
        }

        for (const entry of validEntries) {
          const duplicate = selectedWeekEntries.find((e) => e.project === entry.projectId);
          if (duplicate) {
            setError(`${entry.projectName} は既にこの週のエントリが存在します。`);
            return false;
          }
        }

        const savedIds = new Set<number>();
        const failures: string[] = [];
        for (const entry of validEntries) {
          try {
            throwOnError(
              await projectsWeeklyeffortCreate({
                week_start: currentWeekStart,
                project: entry.projectId,
                hours: entry.hours,
              }),
            );
            savedIds.add(entry.id);
          } catch (err) {
            const reason = apiErrorMessage(err) ?? "エントリの保存に失敗しました";
            failures.push(`${entry.projectName}: ${reason}`);
          }
        }
        if (failures.length > 0) setError(failures.join(" / "));
        if (savedIds.size === 0) return false;

        // What was rejected stays in the form; what was saved must not be sent again.
        const unsavedEntries = entries.filter((e) => !savedIds.has(e.id));
        if (weekStartRef.current === currentWeekStart) {
          setTemplateEntries(failures.length > 0 ? unsavedEntries : [createEmptyEntry()]);
        }

        try {
          const window = twoWeekWindow(currentWeekStart);
          const [weeklyEffortRes, missingWeeksRes] = await Promise.all([
            projectsWeeklyeffortList({
              user_username: username,
              week_start_gte: window.gte,
              week_start_lte: window.lte,
            }),
            weeklyEffortMissingWeeksRetrieve(),
          ]);

          const userEntries = readList<ProjectWeeklyEffort>(weeklyEffortRes.data);
          showReloadedEntries(userEntries, currentWeekStart);

          if (missingWeeksRes.status === 200 && missingWeeksRes.data.missing_weeks) {
            setMissingWeeks(missingWeeksRes.data.missing_weeks);
          }
        } catch {
          setError([...failures, SAVED_BUT_NOT_RELOADED].join(" / "));
        }

        void refreshMonth(weekStartRef.current);
        return failures.length === 0;
      } finally {
        setIsSubmitting(false);
      }
    },
    [username, selectedWeekEntries, refreshMonth, showReloadedEntries],
  );

  const updateEntryHours = useCallback(
    async (entryId: number, hours: number, currentWeekStart: string): Promise<boolean> => {
      setIsSubmitting(true);
      setError("");
      try {
        throwOnError(await projectsWeeklyeffortPartialUpdate(entryId, { hours }));

        const window = twoWeekWindow(currentWeekStart);
        const weeklyEffortRes = await projectsWeeklyeffortList({
          user_username: username,
          week_start_gte: window.gte,
          week_start_lte: window.lte,
        });
        const userEntries = readList<ProjectWeeklyEffort>(weeklyEffortRes.data);
        showReloadedEntries(userEntries, currentWeekStart);
        void refreshMonth(weekStartRef.current);
        return true;
      } catch (err) {
        setError(apiErrorMessage(err) ?? "更新に失敗しました");
        return false;
      } finally {
        setIsSubmitting(false);
      }
    },
    [username, refreshMonth, showReloadedEntries],
  );

  const deleteEntry = useCallback(
    async (entryId: number, currentWeekStart: string): Promise<boolean> => {
      setIsSubmitting(true);
      setError("");
      try {
        throwOnError(await projectsWeeklyeffortDestroy(entryId));

        const window = twoWeekWindow(currentWeekStart);
        const [weeklyEffortRes, missingWeeksRes] = await Promise.all([
          projectsWeeklyeffortList({
            user_username: username,
            week_start_gte: window.gte,
            week_start_lte: window.lte,
          }),
          weeklyEffortMissingWeeksRetrieve(),
        ]);

        const userEntries = readList<ProjectWeeklyEffort>(weeklyEffortRes.data);
        showReloadedEntries(userEntries, currentWeekStart);

        if (missingWeeksRes.status === 200 && missingWeeksRes.data.missing_weeks) {
          setMissingWeeks(missingWeeksRes.data.missing_weeks);
        }
        void refreshMonth(weekStartRef.current);
        return true;
      } catch (err) {
        setError(apiErrorMessage(err) ?? "削除に失敗しました");
        return false;
      } finally {
        setIsSubmitting(false);
      }
    },
    [username, refreshMonth, showReloadedEntries],
  );

  return {
    isLoading,
    isSubmitting,
    error,
    setError,
    projects,
    recentUserEntries,
    selectedWeekEntries,
    expectedHours,
    missingWeeks,
    templateEntries,
    fetchExpectedHours,
    createEntries,
    updateEntryHours,
    deleteEntry,
  };
}
