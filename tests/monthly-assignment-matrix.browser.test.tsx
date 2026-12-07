import { afterEach, beforeEach, describe, expect, test } from "vitest";
import React from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { MonthlyAssignmentMatrix } from "../app/components/project-assignments/MonthlyAssignmentMatrix";
// Real Tailwind styles: the sticky-header test asserts on computed CSS.
import "../app/app.css";
import type {
  KippoProject,
  OrganizationMemberDetail,
  ProjectMonthlyAssignment,
} from "../app/lib/api/generated/models";

// Regression / behaviour tests for kiconiaworks/kippo#21 (F4 + F5):
// - F4: unconfirmed cells render with the new gray palette.
// - F5: `hideUnassigned` prop hides member columns with zero monthly total.

function makeProject(over: Partial<KippoProject> = {}): KippoProject {
  return {
    id: "p-1",
    name: "Project 1",
    start_date: "2026-01-01",
    target_date: "2026-12-31",
    ...over,
  } as unknown as KippoProject;
}

function makeMember(over: Partial<OrganizationMemberDetail>): OrganizationMemberDetail {
  return {
    user_id: "u-1",
    username: "alice",
    display_name: "Alice",
    first_name: "alice",
    last_name: "doe",
    email: "alice@example.com",
    github_login: "alice-gh",
    is_developer: true,
    is_project_manager: false,
    is_intern: false,
    slack_username: "",
    slack_user_id: "",
    slack_image_url: "",
    available_work_days: 20,
    ...over,
  };
}

function makeAssignment(over: Partial<ProjectMonthlyAssignment>): ProjectMonthlyAssignment {
  return {
    id: 1,
    project: "p-1",
    project_name: "Project 1",
    project_customer_name: null,
    project_phase_display: "契約稼働中",
    project_confidence: 100,
    user: "u-1",
    user_username: "alice",
    user_display_name: "Alice",
    user_github_login: "alice-gh",
    user_slack_username: null,
    user_slack_image_url: null,
    month: "2026-05-01",
    percentage: 50,
    is_confirmed: true,
    created_datetime: "2026-05-08T00:00:00Z",
    updated_datetime: "2026-05-08T00:00:00Z",
    ...over,
  };
}

async function waitFor<T>(probe: () => T | null | undefined, timeout = 2000): Promise<T | null> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = probe();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 25));
  }
  return null;
}

function renderMatrix(
  root: ReturnType<typeof createRoot>,
  props: React.ComponentProps<typeof MonthlyAssignmentMatrix>,
) {
  root.render(
    <MemoryRouter>
      <MonthlyAssignmentMatrix {...props} />
    </MemoryRouter>,
  );
}

describe("MonthlyAssignmentMatrix — cell styling", () => {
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

  // 確定 no longer changes display (kiconiaworks/kippo#69 D1): both values share one palette.
  test.each([true, false])("is_confirmed=%s cell uses the indigo palette", async (isConfirmed) => {
    renderMatrix(root, {
      projects: [makeProject()],
      assignments: [makeAssignment({ percentage: 50, is_confirmed: isConfirmed })],
      members: [makeMember({ user_id: "u-1", display_name: "Alice" })],
    });

    const cell = await waitFor(() =>
      Array.from(container.querySelectorAll<HTMLSpanElement>("td span")).find((s) =>
        s.textContent?.includes("%"),
      ),
    );
    expect(cell?.className).toContain("bg-indigo-100");
    expect(cell?.className).not.toContain("border-dashed");
  });
});

describe("MonthlyAssignmentMatrix — #21 F5: hideUnassigned filter", () => {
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

  const baseProps = {
    projects: [makeProject()],
    assignments: [makeAssignment({ user: "u-1", percentage: 50 })],
    members: [
      makeMember({ user_id: "u-1", display_name: "Alice", available_work_days: 20 }),
      makeMember({ user_id: "u-2", display_name: "Bob", available_work_days: 20 }),
      makeMember({ user_id: "u-3", display_name: "Carol", available_work_days: 20 }),
    ],
  };

  function memberHeaderNames(): string[] {
    return Array.from(container.querySelectorAll<HTMLElement>("thead th span"))
      .map((s) => s.textContent?.trim() ?? "")
      .filter((n) => ["Alice", "Bob", "Carol"].includes(n));
  }

  test("hideUnassigned=false (default) shows every member column", async () => {
    renderMatrix(root, { ...baseProps, hideUnassigned: false });
    await waitFor(() => container.querySelector("table"));
    expect(memberHeaderNames()).toEqual(["Alice", "Bob", "Carol"]);
  });

  test("hideUnassigned=true drops columns whose monthly userTotal is 0", async () => {
    renderMatrix(root, { ...baseProps, hideUnassigned: true });
    await waitFor(() => container.querySelector("table"));
    // Only Alice has an assignment this month.
    expect(memberHeaderNames()).toEqual(["Alice"]);
  });

  test("toggling hideUnassigned on then off restores hidden columns", async () => {
    renderMatrix(root, { ...baseProps, hideUnassigned: true });
    await waitFor(() => container.querySelector("table"));
    expect(memberHeaderNames()).toEqual(["Alice"]);

    renderMatrix(root, { ...baseProps, hideUnassigned: false });
    // Wait for the column count to grow back to 3 (Alice + Bob + Carol).
    const restored = await waitFor(() => (memberHeaderNames().length === 3 ? true : null));
    expect(restored).toBe(true);
    expect(memberHeaderNames()).toEqual(["Alice", "Bob", "Carol"]);
  });
});

describe("MonthlyAssignmentMatrix — 合計 (%) breakdown tooltip on the value", () => {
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

  // Regression: the staff-days breakdown must live on the hovered value (the
  // status-view link), not only on the <td>. Otherwise the link's own title
  // shadows it and the breakdown never surfaces on mouse-over.
  test("the 合計 link's title carries the staff-days breakdown + the click hint", async () => {
    const project = makeProject({
      allocated_staff_days: 14,
      // current_effort_hours(80) * allocated_staff_days(14) / allocated_effort_hours(112) = 10 spent
      allocated_effort_hours: 112,
      projectstatus_display: { current_effort_hours: 80 },
    } as unknown as Partial<KippoProject>);

    renderMatrix(root, {
      projects: [project],
      // 50% of a 20-day month = 10 person-days → "Monthly Staff Days: 10"
      assignments: [makeAssignment({ user: "u-1", percentage: 50, is_confirmed: true })],
      members: [makeMember({ user_id: "u-1", display_name: "Alice", available_work_days: 20 })],
    });

    const link = await waitFor(() =>
      container.querySelector<HTMLAnchorElement>('a[href*="/status/"]'),
    );
    expect(link).not.toBeNull();
    const title = link?.getAttribute("title") ?? "";
    expect(title).toContain("Monthly Staff Days: 10");
    expect(title).toContain("Total Project Staff Days: 14");
    expect(title).toContain("Spent Project Staff Days: 10");
    // still tells the user the value is clickable
    expect(title).toContain("プロジェクトステータス");
  });
});

describe("MonthlyAssignmentMatrix — 顧客 and プロジェクト名 cells", () => {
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

  const render = (over: Partial<KippoProject>) =>
    renderMatrix(root, {
      projects: [makeProject({ id: "3f2a-uuid", customer_name: "Acme", ...over })],
      assignments: [makeAssignment({ project: "3f2a-uuid" })],
      members: [makeMember({})],
    });

  test("no プロジェクトID column; the customer name shows the ID on hover and copies it on click", async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text: string) => void copied.push(text) },
      configurable: true,
    });
    render({});

    const customer = await waitFor(() =>
      Array.from(container.querySelectorAll<HTMLButtonElement>("td button")).find(
        (b) => b.textContent === "Acme",
      ),
    );
    expect(container.querySelector("thead")?.textContent).not.toContain("プロジェクトID");
    expect(customer?.getAttribute("title")).toContain("3f2a-uuid");

    customer?.click();
    expect(await waitFor(() => copied[0])).toBe("3f2a-uuid");
    expect(await waitFor(() => customer?.getAttribute("title")?.includes("コピーしました"))).toBe(
      true,
    );
  });

  test("a name over 25 characters is cut with ... and its full text is in the title", async () => {
    const name = "A very long project name over the limit";
    render({ name });

    const link = await waitFor(() =>
      container.querySelector<HTMLAnchorElement>('a[href="/projects/3f2a-uuid/assignments"]'),
    );
    expect(link?.textContent).toBe(`${name.slice(0, 25)}...`);
    expect(link?.getAttribute("title")).toContain(name);
  });

  test("a short name is shown whole", async () => {
    render({ name: "Short" });

    const link = await waitFor(() =>
      container.querySelector<HTMLAnchorElement>('a[href="/projects/3f2a-uuid/assignments"]'),
    );
    expect(link?.textContent).toBe("Short");
  });
});

describe("MonthlyAssignmentMatrix — sticky header rows", () => {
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

  // The column header + ユーザー月合計 rows stay pinned at the top of the matrix
  // while the project rows scroll beneath them inside a bounded-height container.
  test("thead (header + ユーザー月合計) stays pinned while project rows scroll", async () => {
    const projects = Array.from({ length: 60 }, (_, i) =>
      makeProject({ id: `p-${i}`, name: `Project ${i}` }),
    );
    renderMatrix(root, {
      projects,
      assignments: [makeAssignment({ project: "p-0", user: "u-1", percentage: 50 })],
      members: [makeMember({ user_id: "u-1", display_name: "Alice" })],
    });

    const thead = await waitFor(() => container.querySelector<HTMLElement>("thead"));
    expect(thead).not.toBeNull();
    if (!thead) return;
    expect(getComputedStyle(thead).position).toBe("sticky");
    expect(thead.textContent).toContain("ユーザー月合計");

    const scroller = thead.closest<HTMLElement>("div");
    expect(scroller).not.toBeNull();
    if (!scroller) return;
    expect(getComputedStyle(scroller).overflowY).toBe("auto");
    expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight);

    const headTopBefore = thead.getBoundingClientRect().top;
    const firstRow = container.querySelector<HTMLElement>("tbody tr");
    const rowTopBefore = firstRow?.getBoundingClientRect().top ?? 0;

    scroller.scrollTop = 300;
    await new Promise((r) => requestAnimationFrame(() => r(null)));

    // Project rows moved up; the header rows did not.
    expect(firstRow?.getBoundingClientRect().top ?? 0).toBeLessThan(rowTopBefore);
    expect(Math.abs(thead.getBoundingClientRect().top - headTopBefore)).toBeLessThan(1);
  });
});
