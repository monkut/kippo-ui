import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { InfraCostDisplay } from "~/components/infra-cost-display";

// The slide's cost block reads the per-month totals of GET /api/monthly-costs/summary/ (kiconiaworks/kippo#91).

const total = (month: string, amount: number, currency = "USD") => ({
  project: "proj-a",
  month,
  currency,
  total: amount,
});

describe("InfraCostDisplay", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    root.unmount();
    container.remove();
  });

  test("今月 is the latest month's total and 累計 the sum of every month", () => {
    flushSync(() =>
      root.render(
        <InfraCostDisplay
          costs={[total("2026-11-01", 15), total("2026-10-01", 10.5), total("2026-12-01", 7)]}
        />,
      ),
    );
    const text = container.textContent ?? "";
    expect(text).toContain("今月$7.00");
    expect(text).toContain("累計$32.50");
  });

  test("costs in more than one currency show the warning instead of totals", () => {
    flushSync(() =>
      root.render(
        <InfraCostDisplay costs={[total("2026-11-01", 15), total("2026-11-01", 1000, "JPY")]} />,
      ),
    );
    expect(container.textContent).toContain(
      "通貨が混在しているため合計を表示できません (USD, JPY)",
    );
    expect(container.textContent).not.toContain("累計");
  });

  test("no costs render nothing", () => {
    flushSync(() => root.render(<InfraCostDisplay costs={[]} />));
    expect(container.innerHTML).toBe("");
  });
});
