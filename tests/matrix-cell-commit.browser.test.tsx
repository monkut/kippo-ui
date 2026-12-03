import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import React, { useEffect } from "react";
import { createRoot } from "react-dom/client";
import type { MatrixCellCommitArgs } from "../app/components/project-assignments";
import type { ProjectAssignmentMutations } from "../app/hooks/useProjectAssignmentMutations";
import type { KippoProject, ProjectMonthlyAssignment } from "../app/lib/api/generated/models";

// kiconiaworks/kippo#86: what an inline matrix cell commit does — update, delete (after a
// confirm), add the month for a participant, or add a non-participant over the remaining period
// (after a confirm naming it).

const api = vi.hoisted(() => ({ participants: [] as unknown[] }));
vi.mock("~/lib/api/generated/projects/projects", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  projectsParticipantsList: async () => ({ status: 200, data: api.participants }),
}));

import { useMatrixCellCommit } from "../app/hooks/useMatrixCellCommit";

const MONTH = "2099-02-01";
const project = {
  id: "proj-1",
  name: "Project Alpha",
  start_date: "2026-01-05",
  target_date: "2099-03-31",
} as KippoProject;
const user = { user_id: "u-1", display_name: "Alice" };
const saved = { id: 7, project: "proj-1", user: "u-1", percentage: 50 } as ProjectMonthlyAssignment;

function makeMutations() {
  return {
    isSaving: false,
    setError: vi.fn(),
    updateAssignment: vi.fn(async () => true),
    deleteAssignment: vi.fn(async () => true),
    addAssignment: vi.fn(async () => true),
    addParticipant: vi.fn(async () => ({ participant: {}, created: [{}, {}], skipped_months: [] })),
    createProject: vi.fn(async () => true),
  };
}

describe("useMatrixCellCommit", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let mutations: ReturnType<typeof makeMutations>;
  let onNotice: ReturnType<typeof vi.fn>;

  /** Render a probe and run one commit through the hook. */
  async function commit(args: Partial<MatrixCellCommitArgs>) {
    const full = { project, user, assignment: null, percentage: null, ...args };
    await new Promise<void>((resolve) => {
      function Probe() {
        const run = useMatrixCellCommit(
          MONTH,
          mutations as unknown as ProjectAssignmentMutations,
          onNotice,
        );
        useEffect(() => {
          run(full).then(resolve);
        }, [run]);
        return null;
      }
      root.render(<Probe />);
    });
  }

  beforeEach(() => {
    api.participants = [];
    mutations = makeMutations();
    onNotice = vi.fn();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    root.unmount();
    container.remove();
    vi.restoreAllMocks();
  });

  test("a filled cell with a new % updates the row; the same % does nothing", async () => {
    await commit({ assignment: saved, percentage: 30 });
    expect(mutations.updateAssignment).toHaveBeenCalledWith(7, { percentage: 30 });

    mutations.updateAssignment.mockClear();
    await commit({ assignment: saved, percentage: 50 });
    expect(mutations.updateAssignment).not.toHaveBeenCalled();
  });

  test("a cleared or 0 filled cell deletes only after the confirm", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await commit({ assignment: saved, percentage: null });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(mutations.deleteAssignment).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    await commit({ assignment: saved, percentage: 0 });
    expect(mutations.deleteAssignment).toHaveBeenCalledWith(7);
  });

  test("an empty cell of a participant adds that month with the participant's role", async () => {
    api.participants = [{ id: 1, user: "u-1", role: "tester", percentage: 20 }];
    await commit({ percentage: 40 });
    expect(mutations.addAssignment).toHaveBeenCalledWith({
      project: "proj-1",
      user: "u-1",
      month: MONTH,
      percentage: 40,
      role: "tester",
    });
    expect(mutations.addParticipant).not.toHaveBeenCalled();
  });

  test("an empty cell of a non-participant adds them over the remaining period after a confirm", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    await commit({ percentage: 40 });
    expect(confirm.mock.calls[0][0]).toContain("参加者ではありません");
    expect(confirm.mock.calls[0][0]).toMatch(/〜 2099-03 の各月に 40% を登録/);
    expect(mutations.addParticipant).toHaveBeenCalledWith("proj-1", {
      user: "u-1",
      percentage: 40,
      role: "",
    });
    expect(onNotice.mock.calls[0][0]).toContain("2か月作成");
    expect(mutations.addAssignment).not.toHaveBeenCalled();
  });

  test("a non-participant on a project without a target date gets the reason, no add", async () => {
    const confirm = vi.spyOn(window, "confirm");
    await commit({ project: { ...project, target_date: null } as KippoProject, percentage: 40 });
    expect(confirm).not.toHaveBeenCalled();
    expect(mutations.setError.mock.calls[0][0]).toContain(
      "目標終了日を設定すると参加者を追加できます",
    );
    expect(mutations.addParticipant).not.toHaveBeenCalled();
  });

  test("an empty cell left empty does nothing", async () => {
    await commit({ percentage: null });
    expect(mutations.addAssignment).not.toHaveBeenCalled();
    expect(mutations.addParticipant).not.toHaveBeenCalled();
  });
});
