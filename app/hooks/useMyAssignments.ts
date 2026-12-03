import { useMemo } from "react";
import { useApiQuery } from "~/hooks/useApiQuery";
import type { ProjectMonthlyAssignment } from "~/lib/api/generated/models";
import { fetchAllMonthlyAssignments } from "~/lib/api/pagination";
import {
  buildMyAssignmentsMatrix,
  MY_ASSIGNMENTS_WINDOW_MONTHS,
  type MyAssignmentsMatrix,
  monthRange,
} from "~/lib/my-assignments";

export type UseMyAssignmentsReturn = {
  isLoading: boolean;
  error: string;
  matrix: MyAssignmentsMatrix;
};

const FETCH_ERROR = "データの取得に失敗しました";
const NO_ASSIGNMENTS: ProjectMonthlyAssignment[] = [];
// The API caps page_size at 200 (kippo: commons.pagination.CustomPageNumberPagination).
const MAX_PAGE_SIZE = 200;

/** The signed-in user's assignments over `MY_ASSIGNMENTS_WINDOW_MONTHS` months from `startMonth`.
 * Filtered by username server-side, and each row carries its project's customer, phase and 確度,
 * so one request per page covers the table (kippo#90). */
export function useMyAssignments(
  username: string | undefined,
  startMonth: string,
): UseMyAssignmentsReturn {
  const months = useMemo(() => monthRange(startMonth, MY_ASSIGNMENTS_WINDOW_MONTHS), [startMonth]);
  const query = useApiQuery(
    () =>
      fetchAllMonthlyAssignments({
        month_gte: months[0],
        month_lte: months[months.length - 1],
        user_username: username,
        page_size: MAX_PAGE_SIZE,
      }),
    [username, months],
    { enabled: !!username, keepPreviousData: true },
  );
  const assignments = query.data ?? NO_ASSIGNMENTS;
  // Loading until the first fetch for a signed-in user settles (nothing is fetched before that).
  const isLoading = !username || query.isLoading;
  const error = query.error ? FETCH_ERROR : "";

  const matrix = useMemo(
    () => buildMyAssignmentsMatrix(assignments, months),
    [assignments, months],
  );
  return { isLoading, error, matrix };
}
