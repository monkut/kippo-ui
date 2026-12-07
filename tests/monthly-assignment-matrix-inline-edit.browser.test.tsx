import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import React from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import {
  type MatrixCellCommitArgs,
  MonthlyAssignmentMatrix,
} from "../app/components/project-assignments/MonthlyAssignmentMatrix";
import type {
  KippoProject,
  OrganizationMemberDetail,
  ProjectMonthlyAssignment,
} from "../app/lib/api/generated/models";

// kiconiaworks/kippo#86: a click turns a matrix cell into a % input. Enter / blur commits through
// `onCellCommit` (the route decides update / delete / add), Escape cancels; the ユーザー月合計 and
// 合計 (%) totals follow the unsaved value. Past months render <span>s, no input.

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

/** Find the cell <button> for a given user column. Confirmed/unconfirmed both
 * render their percentage as the button's only text node, so locating by text
 * is the most robust strategy. */
function cellButtonByText(container: HTMLElement, text: string): HTMLButtonElement | null {
  return (
    Array.from(container.querySelectorAll<HTMLButtonElement>("td button")).find(
      (b) => b.textContent?.trim() === text,
    ) ?? null
  );
}

function cellInput(container: HTMLElement): HTMLInputElement | null {
  return container.querySelector<HTMLInputElement>("tbody input");
}

/** Type into the cell input as a user would (React tracks the native value setter). */
function typeInto(input: HTMLInputElement, value: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setValue?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function pressKey(input: HTMLInputElement, key: string) {
  input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
}

const percentageButtons = (container: HTMLElement) =>
  Array.from(container.querySelectorAll<HTMLButtonElement>("td button")).filter((b) => {
    const txt = b.textContent?.trim() ?? "";
    return txt === "—" || /%$/.test(txt);
  });

describe("MonthlyAssignmentMatrix — inline cell edit (#22, kippo#86)", () => {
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

  const project = makeProject();
  const alice = makeMember({ user_id: "u-1", display_name: "Alice" });
  const bob = makeMember({ user_id: "u-2", display_name: "Bob" });
  const aliceAssignment = makeAssignment({ user: "u-1", percentage: 50, is_confirmed: false });
  const baseProps = {
    projects: [project],
    assignments: [aliceAssignment],
    members: [alice, bob],
    editableMonth: true,
  };

  test("a filled cell opens an input with its %; Enter commits the new value", async () => {
    const onCellCommit = vi.fn(async (_args: MatrixCellCommitArgs) => {});
    renderMatrix(root, { ...baseProps, onCellCommit });

    (await waitFor(() => cellButtonByText(container, "50%")))?.click();
    const input = await waitFor(() => cellInput(container));
    expect(input?.value).toBe("50");
    if (!input) throw new Error("no input");
    typeInto(input, "30");
    pressKey(input, "Enter");

    await waitFor(() => onCellCommit.mock.calls.length > 0);
    expect(onCellCommit).toHaveBeenCalledTimes(1);
    const args = onCellCommit.mock.calls[0][0];
    expect(args.assignment?.id).toBe(aliceAssignment.id);
    expect(args.user.user_id).toBe("u-1");
    expect(args.percentage).toBe(30);
    expect(cellInput(container)).toBeNull();
  });

  test("the totals follow the unsaved value while typing", async () => {
    renderMatrix(root, { ...baseProps, onCellCommit: async () => {} });

    (await waitFor(() => cellButtonByText(container, "50%")))?.click();
    const input = await waitFor(() => cellInput(container));
    if (!input) throw new Error("no input");
    typeInto(input, "80");

    const totals = await waitFor(() =>
      container.querySelector("thead")?.textContent?.includes("80%")
        ? container.querySelector("thead")?.textContent
        : null,
    );
    expect(totals).toContain("80%");
    const rowTotal = container.querySelector("tbody td a[href*='/status/']");
    expect(rowTotal?.textContent).toBe("80%");
  });

  test("an empty cell opens an empty input; blur commits with assignment null", async () => {
    const onCellCommit = vi.fn(async (_args: MatrixCellCommitArgs) => {});
    renderMatrix(root, { ...baseProps, onCellCommit });

    const bobBtn = await waitFor(() => cellButtonByText(container, "—"));
    expect(bobBtn?.getAttribute("title")).toBe("クリックして割当を追加");
    bobBtn?.click();
    const input = await waitFor(() => cellInput(container));
    expect(input?.value).toBe("");
    if (!input) throw new Error("no input");
    typeInto(input, "20");
    input.blur();

    await waitFor(() => onCellCommit.mock.calls.length > 0);
    expect(onCellCommit).toHaveBeenCalledTimes(1);
    const args = onCellCommit.mock.calls[0][0];
    expect(args.assignment).toBeNull();
    expect(args.user.user_id).toBe("u-2");
    expect(args.percentage).toBe(20);
  });

  test("a cleared input commits percentage null (the route deletes after a confirm)", async () => {
    const onCellCommit = vi.fn(async (_args: MatrixCellCommitArgs) => {});
    renderMatrix(root, { ...baseProps, onCellCommit });

    (await waitFor(() => cellButtonByText(container, "50%")))?.click();
    const input = await waitFor(() => cellInput(container));
    if (!input) throw new Error("no input");
    typeInto(input, "");
    pressKey(input, "Enter");

    await waitFor(() => onCellCommit.mock.calls.length > 0);
    const args = onCellCommit.mock.calls[0][0];
    expect(args.percentage).toBeNull();
  });

  test("Escape cancels without committing", async () => {
    const onCellCommit = vi.fn(async (_args: MatrixCellCommitArgs) => {});
    renderMatrix(root, { ...baseProps, onCellCommit });

    (await waitFor(() => cellButtonByText(container, "50%")))?.click();
    const input = await waitFor(() => cellInput(container));
    if (!input) throw new Error("no input");
    typeInto(input, "10");
    pressKey(input, "Escape");

    await waitFor(() => cellButtonByText(container, "50%"));
    expect(cellInput(container)).toBeNull();
    expect(onCellCommit).not.toHaveBeenCalled();
  });

  test("past-month cells render as <span>, no button, no input", async () => {
    const onCellCommit = vi.fn(async (_args: MatrixCellCommitArgs) => {});
    renderMatrix(root, { ...baseProps, editableMonth: false, onCellCommit });

    await waitFor(() => container.querySelector("table"));
    const spans = Array.from(container.querySelectorAll("td span"));
    const filled = spans.find((s) => s.textContent?.trim() === "50%");
    expect(filled?.getAttribute("title")).toContain("過去月のためロック");
    const empty = spans.find((s) => s.textContent?.trim() === "—");
    expect(empty?.getAttribute("title")).toBe("過去月のためロック");
    expect(percentageButtons(container).length).toBe(0);
  });

  test("editableMonth=true but onCellCommit omitted falls back to read-only", async () => {
    renderMatrix(root, baseProps);

    await waitFor(() => container.querySelector("table"));
    expect(percentageButtons(container).length).toBe(0);
  });

  test("an editable filled cell's tooltip carries the edit hint, not the lock", async () => {
    renderMatrix(root, { ...baseProps, members: [alice], onCellCommit: async () => {} });

    const aliceBtn = await waitFor(() => cellButtonByText(container, "50%"));
    expect(aliceBtn?.getAttribute("title")).not.toContain("過去月のためロック");
    expect(aliceBtn?.getAttribute("title")).toContain("Enter で保存");
  });
  test("clearing the only cell of a user not in members keeps the column and its input", async () => {
    const zed = makeAssignment({ id: 9, user: "u-9", user_display_name: "Zed", percentage: 40 });
    renderMatrix(root, {
      ...baseProps,
      assignments: [aliceAssignment, zed],
      onCellCommit: async () => {},
    });

    (await waitFor(() => cellButtonByText(container, "40%")))?.click();
    const input = await waitFor(() => cellInput(container));
    if (!input) throw new Error("no input");
    typeInto(input, "");
    await new Promise((r) => setTimeout(r, 50));
    expect(cellInput(container)).not.toBeNull();
    expect(container.querySelector("thead")?.textContent).toContain("Zed");
  });

  test("no cell opens while a save is pending", async () => {
    let finish: () => void = () => {};
    const onCellCommit = vi.fn(
      (_args: MatrixCellCommitArgs) => new Promise<void>((resolve) => (finish = resolve)),
    );
    renderMatrix(root, { ...baseProps, onCellCommit });

    (await waitFor(() => cellButtonByText(container, "—")))?.click();
    const input = await waitFor(() => cellInput(container));
    if (!input) throw new Error("no input");
    typeInto(input, "20");
    pressKey(input, "Enter");
    await waitFor(() => onCellCommit.mock.calls.length > 0);

    // The pending cell shows 20% but cannot be reopened, and neither can any other cell.
    const pendingBtn = await waitFor(() => cellButtonByText(container, "20%"));
    expect(pendingBtn?.disabled).toBe(true);
    pendingBtn?.click();
    cellButtonByText(container, "50%")?.click();
    await new Promise((r) => setTimeout(r, 50));
    expect(cellInput(container)).toBeNull();

    finish();
    await waitFor(() => cellButtonByText(container, "50%")?.disabled === false);
    expect(cellButtonByText(container, "50%")?.disabled).toBe(false);
    expect(onCellCommit).toHaveBeenCalledTimes(1);
  });

  test("a project with no cells has no 月合計 tooltip", async () => {
    const empty = makeProject({ id: "p-2", name: "Project 2" });
    renderMatrix(root, { ...baseProps, projects: [project, empty], onCellCommit: async () => {} });

    await waitFor(() => container.querySelector("table"));
    const rows = Array.from(container.querySelectorAll("tbody tr"));
    const emptyRow = rows.find((r) => r.textContent?.includes("Project 2"));
    const totalCell = emptyRow?.querySelectorAll("td")[5];
    expect(totalCell?.textContent).toBe("—");
    expect(totalCell?.getAttribute("title")).toBeNull();
  });
});
