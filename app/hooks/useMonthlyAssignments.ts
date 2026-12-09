import { useCallback, useEffect, useMemo, useState } from "react";
import { useApiQuery } from "~/hooks/useApiQuery";
import type {
  KippoProject,
  OrganizationMemberDetail,
  ProjectEffortSeries,
  ProjectMonthlyAssignment,
} from "~/lib/api/generated/models";
import { organizationsMembersRetrieve } from "~/lib/api/generated/organizations/organizations";
import { projectsEffortSeriesList } from "~/lib/api/generated/projects/projects";
import { fetchAllMonthlyAssignments, fetchAllProjects } from "~/lib/api/pagination";
import {
  isExcludedUsername,
  isProjectInMonthWindow,
  MATRIX_MIN_CONFIDENCE,
} from "~/components/project-assignments/utils";

export type UseMonthlyAssignmentsState = {
  isLoading: boolean;
  error: string;
  projects: KippoProject[];
  /** In-window projects hidden because 確度 < MATRIX_MIN_CONFIDENCE (kippo#71). */
  hiddenLowConfidenceCount: number;
  assignments: ProjectMonthlyAssignment[];
  members: OrganizationMemberDetail[];
  /** 稼働推移 series per active project for the displayed month (kiconiaworks/kippo#106). Empty
   * while loading or on failure: the matrix then shows no budget mark or graph. */
  effortSeries: ProjectEffortSeries[];
  /** Re-fetch assignments for the displayed month. Projects + members are
   * unchanged by assignment mutations, so this only hits the assignments
   * endpoint (per #22 wiring notes). */
  refresh: () => Promise<void>;
};

const FETCH_ERROR = "データの取得に失敗しました";
const NO_PROJECTS: KippoProject[] = [];
const NO_EFFORT_SERIES: ProjectEffortSeries[] = [];

/** Fetch members across every organization spanning the given projects, with
 * `available_work_days` populated for the displayed month so the matrix can
 * compute per-project effort in person-days (not just summed percentages).
 * Only assignable members (OrganizationMembership.is_assignable, kiconiaworks/kippo#102) get a
 * column; a non-assignable user still appears while they have an assignment in the month.
 */
async function fetchOrgMembersForProjects(
  projects: KippoProject[],
  month: string,
): Promise<OrganizationMemberDetail[]> {
  const orgIds = Array.from(new Set(projects.map((p) => p.organization)));
  const responses = await Promise.all(
    orgIds.map((orgId) => organizationsMembersRetrieve(orgId, { month, is_assignable: true })),
  );
  const byUserId = new Map<string, OrganizationMemberDetail>();
  for (const response of responses) {
    if (response.status !== 200) continue;
    for (const member of response.data.members ?? []) {
      byUserId.set(member.user_id, member);
    }
  }
  return Array.from(byUserId.values());
}

function useProjects(): { projects: KippoProject[]; isLoading: boolean; error: string } {
  // page_size 200: one request for the active projects instead of 50-row pages (kippo#89).
  const query = useApiQuery(() => fetchAllProjects({ is_active: true, page_size: 200 }), []);
  return {
    projects: query.data ?? NO_PROJECTS,
    isLoading: query.isLoading,
    error: query.error ? FETCH_ERROR : "",
  };
}

/** One request for every active project's series. Optional data: it neither blocks the matrix
 * nor reports an error. */
function useEffortSeries(month: string): ProjectEffortSeries[] {
  const query = useApiQuery(async () => {
    const response = await projectsEffortSeriesList({ is_active: true, month });
    return response.status === 200 ? response.data : NO_EFFORT_SERIES;
  }, [month]);
  return query.data ?? NO_EFFORT_SERIES;
}

/** Re-fetches members whenever `month` changes so `available_work_days` reflects
 * the displayed month. Depends on `projects` only to discover which orgs to query. */
function useMembersForMonth(
  projects: KippoProject[],
  month: string,
): { members: OrganizationMemberDetail[]; isLoading: boolean; error: string } {
  const [members, setMembers] = useState<OrganizationMemberDetail[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");

  // Stable key for the org set so we don't re-fetch when project metadata changes
  // but the spanned orgs don't.
  const orgKey = useMemo(
    () =>
      Array.from(new Set(projects.map((p) => p.organization)))
        .sort()
        .join(","),
    [projects],
  );

  useEffect(() => {
    if (!orgKey) {
      setIsLoading(false);
      return;
    }
    let alive = true;
    setIsLoading(true);
    (async () => {
      try {
        const orgMembers = await fetchOrgMembersForProjects(projects, month);
        if (alive) setMembers(orgMembers.filter((m) => !isExcludedUsername(m.username)));
      } catch {
        if (alive) setError(FETCH_ERROR);
      } finally {
        if (alive) setIsLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
    // `projects` deliberately excluded — `orgKey` captures the only relevant slice
    // (the set of organizations), so we avoid re-fetching when project metadata
    // changes without altering org membership.
    // biome-ignore lint/correctness/useExhaustiveDependencies: see comment above
  }, [orgKey, month]);

  return { members, isLoading, error };
}

function useAssignmentsForMonth(month: string) {
  const [assignments, setAssignments] = useState<ProjectMonthlyAssignment[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");

  // `refresh` is stable across renders for the same month so callers can pass it
  // straight into `useProjectAssignmentMutations` without re-wrapping each cycle.
  // It always reflects the current `month`, never a stale closure (mutations are
  // initiated after the month has settled). It leaves `isLoading` alone: the route swaps the matrix
  // for a loading panel while loading, which would reset its sort and scroll after every save.
  const refresh = useCallback(async () => {
    try {
      const data = await fetchAllMonthlyAssignments({ month });
      setAssignments(data.filter((a) => !isExcludedUsername(a.user_username)));
      setError("");
    } catch {
      setError(FETCH_ERROR);
    }
  }, [month]);

  useEffect(() => {
    let alive = true;
    setIsLoading(true);
    (async () => {
      try {
        const data = await fetchAllMonthlyAssignments({ month });
        if (alive) setAssignments(data.filter((a) => !isExcludedUsername(a.user_username)));
      } catch {
        if (alive) setError(FETCH_ERROR);
      } finally {
        if (alive) setIsLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [month]);

  return { assignments, isLoading, error, refresh };
}

export function useMonthlyAssignments(month: string): UseMonthlyAssignmentsState {
  const projectsState = useProjects();
  const membersState = useMembersForMonth(projectsState.projects, month);
  const assignmentsState = useAssignmentsForMonth(month);
  const effortSeries = useEffortSeries(month);

  // Show every active project whose date window overlaps the displayed month —
  // start_date <= last_day_of(month) AND (target_date == null OR target_date >= first_day_of(month)).
  // Projects with null target_date are open-ended and show indefinitely (#21 F3).
  // The outer `fetchAllProjects({ is_active: true })` still guards the candidate set.
  // Of those, only 確度 >= MATRIX_MIN_CONFIDENCE is listed (kippo#71). Filter on `confidence`,
  // not `phase`: confidence is user-overridable per project (kippo#56).
  const { visibleProjects, hiddenLowConfidenceCount } = useMemo(() => {
    const inWindow = projectsState.projects.filter((p) => isProjectInMonthWindow(p, month));
    const visible = inWindow.filter((p) => (p.confidence ?? 0) >= MATRIX_MIN_CONFIDENCE);
    return { visibleProjects: visible, hiddenLowConfidenceCount: inWindow.length - visible.length };
  }, [projectsState.projects, month]);

  return {
    isLoading: projectsState.isLoading || membersState.isLoading || assignmentsState.isLoading,
    error: projectsState.error || membersState.error || assignmentsState.error,
    projects: visibleProjects,
    hiddenLowConfidenceCount,
    assignments: assignmentsState.assignments,
    members: membersState.members,
    effortSeries,
    refresh: assignmentsState.refresh,
  };
}
