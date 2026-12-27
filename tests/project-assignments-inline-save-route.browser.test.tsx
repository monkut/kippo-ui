import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createRoot } from "react-dom/client";
import type { KippoProject, ProjectMonthlyAssignment } from "~/lib/api/generated/models";
import { firstOfMonth } from "~/lib/dates";

// kiconiaworks/kippo#86 review: an inline save keeps the matrix mounted while the month's rows
// refresh, and a rejected save shows a closable error.

const auth = vi.hoisted(() => ({ state: { user: { username: "me" }, isLoading: false } }));
const api = vi.hoisted(() => ({
  fetchCount: 0,
  refreshGate: null as Promise<void> | null,
  membersDelayMs: 0,
  patch: { status: 200, data: {} } as { status: number; data: unknown },
}));
const month = firstOfMonth(new Date());

vi.mock("react-router", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Link: ({ children }: { children: unknown }) => children,
}));
vi.mock("~/lib/auth-context", () => ({ useAuth: () => auth.state }));
vi.mock("~/lib/api/pagination", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchAllProjects: async () => [
    {
      id: "p-1",
      name: "Contract100",
      confidence: 100,
      organization: "org-1",
      customer_name: "Cust",
      start_date: month,
      target_date: null,
      weekly_effort_users: [],
    } as unknown as KippoProject,
  ],
  fetchAllMonthlyAssignments: async () => {
    api.fetchCount += 1;
    if (api.fetchCount > 1 && api.refreshGate) await api.refreshGate;
    return [
      {
        id: 7,
        project: "p-1",
        user: "u-1",
        user_username: "alice",
        user_display_name: "Alice",
        month,
        percentage: 50,
      } as ProjectMonthlyAssignment,
    ];
  },
}));
vi.mock("~/lib/api/generated/organizations/organizations", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  organizationsMembersRetrieve: async () => {
    if (api.membersDelayMs) await new Promise((r) => setTimeout(r, api.membersDelayMs));
    return { status: 200, data: { members: [] } };
  },
}));
vi.mock("~/lib/api/generated/monthly-assignments/monthly-assignments", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  monthlyAssignmentsPartialUpdate: async () => api.patch,
}));

import { MemoryRouter } from "react-router";
import ProjectAssignmentsMonthly from "../app/routes/project-assignments";

const flush = (ms = 30) => new Promise((r) => setTimeout(r, ms));

async function waitFor<T>(probe: () => T | null | undefined, timeout = 2000): Promise<T | null> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = probe();
    if (value) return value;
    await flush(25);
  }
  return null;
}

function typeInto(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("月別プロジェクト割当 inline save", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  /** Open Alice's 50% cell, type `value` and press Enter. */
  async function editCell(value: string) {
    root.render(
      <MemoryRouter initialEntries={["/project-assignments"]}>
        <ProjectAssignmentsMonthly />
      </MemoryRouter>,
    );
    const cell = await waitFor(() =>
      Array.from(container.querySelectorAll<HTMLButtonElement>("td button")).find(
        (b) => b.textContent?.trim() === "50%",
      ),
    );
    cell?.click();
    const input = await waitFor(() => container.querySelector<HTMLInputElement>("tbody input"));
    if (!input) throw new Error("no input");
    typeInto(input, value);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await flush();
  }

  beforeEach(() => {
    api.fetchCount = 0;
    api.refreshGate = null;
    api.membersDelayMs = 0;
    api.patch = { status: 200, data: {} };
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    root.unmount();
    container.remove();
  });

  // The members request starts only once the projects are in. The matrix must wait for it instead
  // of mounting, dropping back to the loading panel and mounting again: an edit opened in the first
  // mount was lost (the flaky "no input" failure of this file in CI).
  test("the matrix mounts once on first load", async () => {
    api.membersDelayMs = 30;
    let tableMounts = 0;
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof Element && (node.matches("table") || node.querySelector("table"))) {
            tableMounts += 1;
          }
        }
      }
    });
    observer.observe(container, { childList: true, subtree: true });
    root.render(
      <MemoryRouter initialEntries={["/project-assignments"]}>
        <ProjectAssignmentsMonthly />
      </MemoryRouter>,
    );
    await waitFor(() => container.querySelector("table"));
    await flush(100);
    observer.disconnect();

    expect(container.querySelector("table")).not.toBeNull();
    expect(tableMounts).toBe(1);
  });

  test("the matrix stays mounted while the rows refresh after a save", async () => {
    let release: () => void = () => {};
    api.refreshGate = new Promise((resolve) => (release = resolve));
    await editCell("30");
    await waitFor(() => api.fetchCount >= 2);

    expect(api.fetchCount).toBe(2);
    expect(container.textContent).not.toContain("読み込み中");
    expect(container.querySelector("table")).not.toBeNull();
    release();
  });

  test("a rejected save shows the API error, closable with ✕", async () => {
    api.patch = { status: 400, data: { detail: "保存できません" } };
    await editCell("30");
    await waitFor(() => container.querySelector('[role="alert"]'));

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("保存できません");
    container.querySelector<HTMLButtonElement>('button[aria-label="エラーを閉じる"]')?.click();
    await flush();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(api.fetchCount).toBe(1);
  });

  test("12.5 is not saved as 125: the cell stays open", async () => {
    await editCell("12.5");
    const input = container.querySelector<HTMLInputElement>("tbody input");
    expect(input?.value).toBe("12.5");
    expect(input?.validity.valid).toBe(false);
    expect(api.fetchCount).toBe(1); // nothing saved, so nothing refreshed
  });
});
