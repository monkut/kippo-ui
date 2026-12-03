import { useEffect, useMemo, useState } from "react";
import { useAssignmentEditContext } from "~/hooks/useAssignmentEditContext";
import type {
  KippoProject,
  ProjectMonthlyAssignmentRequest,
  ProjectParticipant,
  ProjectParticipantCreateRequest,
  ProjectParticipantResponse,
  RoleEnum,
} from "~/lib/api/generated/models";
import { formatMonth } from "~/lib/dates";
import { ParticipantResult } from "./AddParticipantModal";
import {
  ErrorBanner,
  ModalActions,
  ModalShell,
  PercentageField,
  RoleField,
} from "./assignment-form";
import { DEFAULT_PARTICIPANT_PERCENTAGE } from "./constants";
import { ParticipantsSection, ReadOnlyHeader } from "./EditAssignmentModal";
import { buildParticipantRows, buildUserRows } from "./edit-context";
import { participantPeriod, participantPeriodReason } from "./participant-period";
import { UserMonthAssignments } from "./UserMonthAssignments";

/** An empty matrix cell: the user × project slot in the displayed month ("YYYY-MM-01"). */
export type AddAssignmentTarget = {
  project: KippoProject;
  userId: string;
  userName: string;
  month: string;
};

type AddAssignmentModalProps = {
  target: AddAssignmentTarget | null;
  isSaving: boolean;
  /** The last failed save's message (the page banner sits behind the modal). */
  error: string;
  onClose: () => void;
  onAddMonth: (payload: ProjectMonthlyAssignmentRequest) => Promise<boolean>;
  onAddParticipant: (
    projectId: string,
    payload: ProjectParticipantCreateRequest,
  ) => Promise<ProjectParticipantResponse | null>;
};

const BADGE_LABEL = "追加";

/** 割当を追加 (kiconiaworks/kippo#86), opened from an empty matrix cell in the current or a later
 * month. A participant of the project gets that month's row only; any other user is added as a
 * participant, which creates rows for the remaining period (kippo#75 O2, R1). */
export function AddAssignmentModal({
  target,
  isSaving,
  error,
  onClose,
  onAddMonth,
  onAddParticipant,
}: AddAssignmentModalProps) {
  const contextTarget = useMemo(
    () =>
      target ? { project: target.project.id, user: target.userId, month: target.month } : null,
    [target],
  );
  const context = useAssignmentEditContext(contextTarget);
  const participant = context.participants.find((p) => p.user === target?.userId) ?? null;
  const form = useAddForm(target, participant);

  if (!target) return null;

  const { project, userId, userName } = target;
  const month = formatMonth(target.month);

  if (form.result) {
    return (
      <ModalShell title="参加者を追加しました" onClose={onClose}>
        <ParticipantResult result={form.result} />
        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700"
          >
            閉じる
          </button>
        </div>
      </ModalShell>
    );
  }

  const isReady = !context.isLoading && !context.error;
  const blockedReason = isReady && !participant ? participantPeriodReason(project) : null;

  const handleSubmit = async () => {
    if (participant) {
      const payload = { project: project.id, user: userId, month: target.month };
      const ok = await onAddMonth({
        ...payload,
        percentage: form.percentage,
        role: participant.role,
      });
      if (ok) onClose();
      return;
    }
    const response = await onAddParticipant(project.id, {
      user: userId,
      percentage: form.percentage,
      role: form.role,
    });
    if (response) form.setResult(response);
  };

  const sectionState = { isLoading: context.isLoading, error: context.error };
  const participantRows = buildParticipantRows(
    context.participants,
    context.projectMonthRows,
    { user: userId },
    form.percentage,
  );
  const userRows = buildUserRows(
    context.userMonthRows,
    { project: project.id, project_name: project.name },
    form.percentage,
  );

  return (
    <ModalShell title="割当を追加" onClose={onClose} wide>
      {error && <ErrorBanner message={error} />}
      <ReadOnlyHeader projectName={project.name} project={project} month={month} />
      <div className="mb-5 space-y-3 rounded-md border border-indigo-200 bg-indigo-50 p-4">
        <div>
          <div className="text-xs text-gray-600">ユーザー</div>
          <div className="font-medium text-gray-900">{userName}</div>
        </div>
        {isReady && (
          <AddModeNotice
            project={project}
            participant={participant}
            userName={userName}
            month={month}
            blockedReason={blockedReason}
          />
        )}
        <PercentageField
          value={form.percentage}
          onChange={form.setPercentage}
          disabled={isSaving}
        />
        {isReady && !participant && (
          <RoleField value={form.role} onChange={form.setRole} disabled={isSaving} />
        )}
      </div>
      <ParticipantsSection
        month={month}
        rows={participantRows}
        badgeLabel={BADGE_LABEL}
        {...sectionState}
      />
      <UserMonthAssignments
        badgeLabel={BADGE_LABEL}
        month={month}
        userName={userName}
        rows={userRows}
        {...sectionState}
      />
      <ModalActions
        onCancel={onClose}
        onSubmit={handleSubmit}
        isSaving={isSaving}
        submitDisabled={!isReady || blockedReason !== null}
        submitLabel={participant || !isReady ? "追加" : "参加者として追加"}
      />
    </ModalShell>
  );
}

/** Form state, reset per opened cell. A participant's default % and role apply once the
 * participants have loaded; anyone else starts at the 参加者を追加 default. */
function useAddForm(target: AddAssignmentTarget | null, participant: ProjectParticipant | null) {
  const [percentage, setPercentage] = useState(DEFAULT_PARTICIPANT_PERCENTAGE);
  const [role, setRole] = useState<RoleEnum | "">("");
  const [result, setResult] = useState<ProjectParticipantResponse | null>(null);

  useEffect(() => {
    setResult(null);
  }, [target]);
  useEffect(() => {
    setPercentage(participant?.percentage ?? DEFAULT_PARTICIPANT_PERCENTAGE);
    setRole(participant?.role ?? "");
  }, [target, participant]);

  return { percentage, setPercentage, role, setRole, result, setResult };
}

/** What 追加 does for this user: one month for a participant, otherwise a participant add over
 * the remaining period — or why the add is not possible. */
function AddModeNotice({
  project,
  participant,
  userName,
  month,
  blockedReason,
}: {
  project: KippoProject;
  participant: ProjectParticipant | null;
  userName: string;
  month: string;
  blockedReason: string | null;
}) {
  if (participant) {
    return (
      <p className="text-sm text-gray-700">
        {month} の割当を追加します（参加者の既定: {participant.percentage}%）。
      </p>
    );
  }
  if (blockedReason) {
    return (
      <p className="text-sm text-red-700">
        {userName} はこのプロジェクトの参加者ではありません。{blockedReason}。
      </p>
    );
  }
  const period = participantPeriod(project);
  const range = period ? `${formatMonth(period.from)} 〜 ${formatMonth(period.to)}` : "—";
  return (
    <p className="text-sm text-gray-700">
      {userName} はこのプロジェクトの参加者ではありません。参加者として追加し、残りの期間{" "}
      <span className="font-medium text-gray-900">{range}</span>{" "}
      の各月に同じ割当を登録します（登録済みの月は変更しません）。
    </p>
  );
}
