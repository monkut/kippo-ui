import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createRoot } from "react-dom/client";
import type { OrganizationHoliday, PublicHoliday } from "~/lib/api/generated/models";
import { WeekCalendar } from "~/components/weekly-effort/WeekCalendar";
import { HolidayCalendar } from "~/components/weekly-effort/HolidayCalendar";
import { toCalendarHolidays } from "~/lib/holidays";

// 会社休日 (kiconiaworks/kippo#107) are teal, 祝日 red; on a day that is both, the public holiday shows.

const flush = () => new Promise((r) => setTimeout(r, 30));

const organizationHolidays = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"].map(
  (day, index) =>
    ({ id: index + 1, day, name: "冬休み", organization: "o1" }) as unknown as OrganizationHoliday,
);
// A public holiday on one of the organization holidays (made up for the test).
const publicHolidays = [
  { id: 9, day: "2026-12-30", name: "テスト祝日" } as unknown as PublicHoliday,
];
const holidays = toCalendarHolidays(publicHolidays, organizationHolidays);

/** Day numbers of the cells whose class contains `marker`, with each cell's title. */
function markedDays(container: HTMLElement, marker: string): string[] {
  return Array.from(container.querySelectorAll<HTMLElement>("div, button"))
    .filter((el) => el.className.includes?.(marker) && /^\d+$/.test(el.textContent ?? ""))
    .map((el) => `${el.textContent} ${el.title}`);
}

describe("calendar holiday colors (kippo#107)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    root.unmount();
    container.remove();
  });

  test("WeekCalendar: organization holidays teal, the overlapping day as the public holiday", async () => {
    root.render(
      <WeekCalendar
        weekStart="2026-12-28"
        onWeekSelect={() => {}}
        personalHolidays={[]}
        publicHolidays={holidays}
      />,
    );
    await flush();
    expect(markedDays(container, "bg-teal-100")).toEqual(["28 冬休み", "29 冬休み", "31 冬休み"]);
    expect(markedDays(container, "bg-red-100")).toEqual(["30 テスト祝日"]);
  });

  test("HolidayCalendar: organization holidays teal, the overlapping day as the public holiday", async () => {
    root.render(
      <HolidayCalendar
        selectedDate="2026-12-10"
        onDateSelect={() => {}}
        personalHolidays={[]}
        publicHolidays={holidays}
      />,
    );
    await flush();
    expect(markedDays(container, "bg-teal-100")).toEqual(["28 冬休み", "29 冬休み", "31 冬休み"]);
    expect(markedDays(container, "bg-red-100")).toEqual(["30 テスト祝日"]);
  });
});
