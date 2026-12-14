import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { useMonthHolidays } from "~/hooks/useMonthHolidays";

// The weekly-effort calendars show organization holidays (会社休日, kiconiaworks/kippo#107)
// next to public holidays.

const organizationHolidaysList = vi.hoisted(() =>
  vi.fn((_params?: unknown) =>
    Promise.resolve({
      data: {
        results: [
          {
            id: 7,
            organization: "o1",
            organization_name: "KiconiaWorks",
            name: "冬休み",
            day: "2026-12-28",
          },
          {
            id: 8,
            organization: "o1",
            organization_name: "KiconiaWorks",
            name: "冬休み",
            day: "2027-01-01",
          },
        ],
      },
    }),
  ),
);

vi.mock("~/lib/api/generated/personal-holidays/personal-holidays", () => ({
  personalHolidaysList: vi.fn(() => Promise.resolve({ data: { results: [] } })),
}));
vi.mock("~/lib/api/generated/public-holidays/public-holidays", () => ({
  publicHolidaysList: vi.fn(() =>
    Promise.resolve({
      data: { results: [{ id: 1, name: "元日", day: "2027-01-01", country_name: "Japan" }] },
    }),
  ),
}));
vi.mock("~/lib/api/generated/organization-holidays/organization-holidays", () => ({
  organizationHolidaysList,
}));

function Harness({ weekStart }: { weekStart: string }) {
  const { weekPublicHolidays, isLoadingMonthHolidays } = useMonthHolidays(weekStart, true);
  return (
    <div data-testid="state" data-loading={String(isLoadingMonthHolidays)}>
      {weekPublicHolidays.map((h) => `${h.day} ${h.name}`).join("|")}
    </div>
  );
}

describe("useMonthHolidays — organization holidays", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  test("the week lists organization holidays with public holidays, one per day", async () => {
    await act(async () => root.render(<Harness weekStart="2026-12-28" />));
    await vi.waitFor(() => expect(container.textContent).toBe("2026-12-28 冬休み|2027-01-01 元日"));
    expect(organizationHolidaysList).toHaveBeenCalledWith(
      expect.objectContaining({ day_gte: "2026-12-01", day_lte: "2026-12-31" }),
    );
  });
});
