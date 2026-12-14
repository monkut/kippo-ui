import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { personalHolidaysList } from "~/lib/api/generated/personal-holidays/personal-holidays";
import { organizationHolidaysList } from "~/lib/api/generated/organization-holidays/organization-holidays";
import { publicHolidaysList } from "~/lib/api/generated/public-holidays/public-holidays";
import type {
  OrganizationHoliday,
  PersonalHoliday,
  PublicHoliday,
} from "~/lib/api/generated/models";
import { readList } from "~/lib/api/read-list";
import { formatDateKey } from "~/lib/dates";
import {
  type CalendarHoliday,
  personalHolidayQueryRange,
  personalHolidaysOverlapping,
  toCalendarHolidays,
} from "~/lib/holidays";
import { monthDateRange } from "~/components/weekly-effort/utils";

export type UseMonthHolidaysReturn = {
  monthPersonalHolidays: PersonalHoliday[];
  monthPublicHolidays: CalendarHoliday[];
  weekPersonalHolidays: PersonalHoliday[];
  weekPublicHolidays: CalendarHoliday[];
  isLoadingMonthHolidays: boolean;
  /** Force a refetch for the given date's month (used after a holiday is created / edited). */
  refresh: (dateStr: string) => Promise<void>;
};

/**
 * Personal + public holidays for the month of the selected week. The week-scoped
 * slices are derived from the month set so navigating within a month never refetches.
 */
export function useMonthHolidays(weekStart: string, enabled: boolean): UseMonthHolidaysReturn {
  const [monthPersonalHolidays, setMonthPersonalHolidays] = useState<PersonalHoliday[]>([]);
  const [monthPublicHolidays, setMonthPublicHolidays] = useState<CalendarHoliday[]>([]);
  const [isLoadingMonthHolidays, setIsLoadingMonthHolidays] = useState(false);
  const lastFetchedMonthRef = useRef<string | null>(null);

  const fetchMonthHolidays = useCallback(async (dateStr: string) => {
    setIsLoadingMonthHolidays(true);
    try {
      const { dayGte, dayLte } = monthDateRange(dateStr);
      // Personal holidays are queried over a widened window: the API filters on the
      // START date, so a span beginning in a prior month would otherwise be missing
      // even though it covers days in this one (#133). Overlap is re-checked here.
      const personalRange = personalHolidayQueryRange(dayGte, dayLte);

      const [personalRes, publicRes, organizationRes] = await Promise.all([
        personalHolidaysList({ day_gte: personalRange.dayGte, day_lte: personalRange.dayLte }),
        publicHolidaysList({ day_gte: dayGte, day_lte: dayLte }),
        organizationHolidaysList({ day_gte: dayGte, day_lte: dayLte, page_size: 100 }),
      ]);

      setMonthPersonalHolidays(
        personalHolidaysOverlapping(readList<PersonalHoliday>(personalRes.data), dayGte, dayLte),
      );
      setMonthPublicHolidays(
        toCalendarHolidays(
          readList<PublicHoliday>(publicRes.data),
          readList<OrganizationHoliday>(organizationRes.data),
        ),
      );
      lastFetchedMonthRef.current = dateStr.substring(0, 7);
    } catch {
      setMonthPersonalHolidays([]);
      setMonthPublicHolidays([]);
    } finally {
      setIsLoadingMonthHolidays(false);
    }
  }, []);

  // Fetch on mount and only when the selected week crosses into a new month; the
  // month ref makes same-month week navigation a no-op (no refetch storm, #44).
  useEffect(() => {
    if (!enabled || !weekStart) return;
    if (lastFetchedMonthRef.current === weekStart.substring(0, 7)) return;
    fetchMonthHolidays(weekStart);
  }, [enabled, weekStart, fetchMonthHolidays]);

  const { weekPersonalHolidays, weekPublicHolidays } = useMemo(() => {
    const startDate = new Date(`${weekStart}T00:00:00`);
    const endDate = new Date(startDate);
    endDate.setDate(endDate.getDate() + 6);
    const endStr = formatDateKey(endDate);
    return {
      // Overlap, not start-date containment: a span opening in the previous week
      // still consumes days of this one (#133).
      weekPersonalHolidays: personalHolidaysOverlapping(monthPersonalHolidays, weekStart, endStr),
      weekPublicHolidays: monthPublicHolidays.filter((h) => h.day >= weekStart && h.day <= endStr),
    };
  }, [weekStart, monthPersonalHolidays, monthPublicHolidays]);

  return {
    monthPersonalHolidays,
    monthPublicHolidays,
    weekPersonalHolidays,
    weekPublicHolidays,
    isLoadingMonthHolidays,
    refresh: fetchMonthHolidays,
  };
}
