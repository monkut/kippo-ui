import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import React from "react";
import { createRoot } from "react-dom/client";
import type {
  KippoProject,
  ProjectMonthlyAssignment,
  ProjectParticipant,
} from "../app/lib/api/generated/models";

// kiconiaworks/kippo#86: 割当を追加 from an empty matrix cell. A participant gets the clicked
// month only (POST monthly-assignments); anyone else is added as a participant over the remaining
// period (POST participants), or the add is blocked with the reason.

const api = vi.hoisted(() => ({
  participants: [] as unknown[],
  monthRows: [] as unknown[],
}));

vi.mock("~/lib/api/generated/projects/projects", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  projectsParticipantsList: async () => ({ status: 200, data: api.participants }),
}));
vi.mock("~/lib/api/pagination", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchAllMonthlyAssignments: async () => api.monthRows,
}));

import {
  AddAssignmentModal,
  type AddAssignmentTarget,
} from "../app/components/project-assignments/AddAssignmentModal";

const project = {
  id: "proj-1",
  name: "Project Alpha",
  customer_name: "Acme Corp",
  start_date: "2026-01-05",
  target_date: "2099-03-31",
} as KippoProject;

const target = (over: Partial<AddAssignmentTarget> = {}): AddAssignmentTarget => ({
  project,
  userId: "u-1",
  userName: "Alice Anderson",
  month: "2099-02-01",
  ...over,
});

const participant = (over: Partial<ProjectParticipant>) =>
  ({
    id: 1,
    project: "proj-1",
    user: "u-1",
    user_username: "alice",
    user_display_name: "Alice Anderson",
    role: "project_manager",
    percentage: 20,
    ...over,
  }) as ProjectParticipant;

const row = (over: Partial<ProjectMonthlyAssignment>) =>
  ({
    id: 9,
    project: "proj-2",
    project_name: "Project Gamma",
    user: "u-1",
    user_username: "alice",
    user_display_name: "Alice Anderson",
    month: "2099-02-01",
    percentage: 70,
    ...over,
  }) as ProjectMonthlyAssignment;

async function waitFor<T>(probe: () => T | null | undefined, timeout = 1500): Promise<T | null> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = probe();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 25));
  }
  return null;
}

describe("AddAssignmentModal", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let onAddMonth: ReturnType<typeof vi.fn>;
  let onAddParticipant: ReturnType<typeof vi.fn>;
  let onClose: ReturnType<typeof vi.fn>;

  const renderModal = (t: AddAssignmentTarget) =>
    root.render(
      <AddAssignmentModal
        target={t}
        isSaving={false}
        error=""
        onClose={onClose}
        onAddMonth={onAddMonth}
        onAddParticipant={onAddParticipant}
      />,
    );
  const submitButton = (label: string) =>
    Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent?.trim() === label,
    ) ?? null;

  beforeEach(() => {
    api.participants = [];
    api.monthRows = [];
    onAddMonth = vi.fn(async () => true);
    onAddParticipant = vi.fn(async () => ({
      participant: participant({}),
      created: [row({ project: "proj-1", month: "2099-02-01" })],
      skipped_months: [],
    }));
    onClose = vi.fn();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    root.unmount();
    container.remove();
  });

  test("a participant gets the clicked month only, with their default % and role", async () => {
    api.participants = [participant({})];
    api.monthRows = [row({})];
    renderModal(target());

    const text = await waitFor(() =>
      container.textContent?.includes("参加者の既定") ? container.textContent : null,
    );
    expect(text).toContain("2099-02 の割当を追加します（参加者の既定: 20%）");
    // The user's month: Gamma 70% + the new 20% on this project.
    expect(text).toContain("90%");
    expect(container.querySelector("#add-participant-role")).toBeNull();

    submitButton("追加")?.click();
    await waitFor(() => onClose.mock.calls.length > 0);
    expect(onAddMonth).toHaveBeenCalledWith({
      project: "proj-1",
      user: "u-1",
      month: "2099-02-01",
      percentage: 20,
      role: "project_manager",
    });
    expect(onAddParticipant).not.toHaveBeenCalled();
  });

  test("a non-participant is added as a participant over the remaining period", async () => {
    api.participants = [participant({ user: "u-2", user_display_name: "Bob" })];
    renderModal(target());

    const text = await waitFor(() =>
      container.textContent?.includes("参加者ではありません") ? container.textContent : null,
    );
    expect(text).toContain("参加者として追加し、残りの期間");
    expect(text).toContain("〜 2099-03");
    expect(container.querySelector("#add-participant-role")).not.toBeNull();

    submitButton("参加者として追加")?.click();
    const result = await waitFor(() =>
      container.textContent?.includes("参加者を追加しました") ? container.textContent : null,
    );
    expect(result).toContain("作成: 1か月");
    expect(onAddParticipant).toHaveBeenCalledWith("proj-1", {
      user: "u-1",
      percentage: 50,
      role: "",
    });
    expect(onAddMonth).not.toHaveBeenCalled();
  });

  test("a non-participant can't be added when the project has no target date", async () => {
    renderModal(target({ project: { ...project, target_date: null } as KippoProject }));

    const text = await waitFor(() =>
      container.textContent?.includes("参加者ではありません") ? container.textContent : null,
    );
    expect(text).toContain("目標終了日を設定すると参加者を追加できます");
    expect(submitButton("参加者として追加")?.disabled).toBe(true);
  });

  test("shows the save error passed from the page", async () => {
    root.render(
      <AddAssignmentModal
        target={target()}
        isSaving={false}
        error="割当の追加に失敗しました"
        onClose={onClose}
        onAddMonth={onAddMonth}
        onAddParticipant={onAddParticipant}
      />,
    );
    const text = await waitFor(() =>
      container.textContent?.includes("失敗") ? container.textContent : null,
    );
    expect(text).toContain("割当の追加に失敗しました");
  });
});
