import { useCallback } from "react";
import type { MatrixCellCommitArgs } from "~/components/project-assignments";
import {
  participantPeriod,
  participantPeriodReason,
} from "~/components/project-assignments/participant-period";
import type { ProjectAssignmentMutations } from "~/hooks/useProjectAssignmentMutations";
import type { ProjectParticipant } from "~/lib/api/generated/models";
import { projectsParticipantsList } from "~/lib/api/generated/projects/projects";
import { readList } from "~/lib/api/read-list";
import { formatMonth } from "~/lib/dates";

const PARTICIPANTS_FETCH_ERROR = "参加者の取得に失敗しました";

/** The project's participant for `userId`: null when the user isn't one, undefined when the
 * participants couldn't be read. */
async function findParticipant(
  projectId: string,
  userId: string,
): Promise<ProjectParticipant | null | undefined> {
  try {
    const response = await projectsParticipantsList(projectId);
    if (response.status !== 200) return undefined;
    return readList<ProjectParticipant>(response.data).find((p) => p.user === userId) ?? null;
  } catch {
    return undefined;
  }
}

/** Saves an inline matrix cell edit for `month` ("YYYY-MM-01", kiconiaworks/kippo#86):
 * - filled cell: a new % updates the row; empty or 0 deletes it after a confirm;
 * - empty cell of a participant: creates that month's row with the participant's role;
 * - empty cell of anyone else: after a confirm naming the period, adds them as a participant,
 *   which creates rows for the remaining period (kippo#75 O2, R1).
 * Failures land in the mutations' error; `onNotice` reports a participant add. */
export function useMatrixCellCommit(
  month: string,
  mutations: ProjectAssignmentMutations,
  onNotice: (message: string) => void,
) {
  const { updateAssignment, deleteAssignment, addAssignment, addParticipant, setError } = mutations;

  return useCallback(
    async ({ project, user, assignment, percentage }: MatrixCellCommitArgs) => {
      const name = user.display_name;
      if (assignment) {
        if (percentage === assignment.percentage) return;
        if (!percentage) {
          const message = `${name} の ${formatMonth(month)} の割当（${project.name}）を削除しますか?`;
          if (window.confirm(message)) await deleteAssignment(assignment.id);
          return;
        }
        await updateAssignment(assignment.id, { percentage });
        return;
      }
      if (!percentage) return;

      const participant = await findParticipant(project.id, user.user_id);
      if (participant === undefined) {
        setError(PARTICIPANTS_FETCH_ERROR);
        return;
      }
      if (participant) {
        await addAssignment({
          project: project.id,
          user: user.user_id,
          month,
          percentage,
          role: participant.role,
        });
        return;
      }

      const notParticipant = `${name} は「${project.name}」の参加者ではありません。`;
      const blocked = participantPeriodReason(project);
      const period = participantPeriod(project);
      if (blocked || !period) {
        setError(`${notParticipant}${blocked ?? ""}`);
        return;
      }
      const range = `${formatMonth(period.from)} 〜 ${formatMonth(period.to)}`;
      const confirmed = window.confirm(
        `${notParticipant}\n参加者として追加し、${range} の各月に ${percentage}% を登録しますか?\n（登録済みの月は変更しません）`,
      );
      if (!confirmed) return;
      const result = await addParticipant(project.id, { user: user.user_id, percentage, role: "" });
      if (result) {
        onNotice(
          `${name} を「${project.name}」の参加者に追加しました（${result.created.length}か月作成: ${range}）。`,
        );
      }
    },
    [month, updateAssignment, deleteAssignment, addAssignment, addParticipant, setError, onNotice],
  );
}
