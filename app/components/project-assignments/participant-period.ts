import type { KippoProject } from "~/lib/api/generated/models";
import { firstOfMonth, remainingPeriod } from "~/lib/dates";

type ProjectPeriod = Pick<KippoProject, "start_date" | "target_date">;

/** The months a new participant gets rows for (kippo#75 R1): the later of this month and the
 * start_date month, through the target_date month. Null when a date is missing or the period ended. */
export const participantPeriod = (project: ProjectPeriod, today: Date = new Date()) =>
  remainingPeriod(project.start_date, project.target_date, firstOfMonth(today));

/** Why a participant can't be added to `project` (kippo#72 D6: both dates are needed; kippo#75 R1:
 * the remaining period must not be empty), or null when adding is allowed. */
export function participantPeriodReason(
  project: ProjectPeriod | null,
  today: Date = new Date(),
): string | null {
  if (!project) return "プロジェクトを読み込めませんでした";
  const missing = [!project.start_date && "開始日", !project.target_date && "目標終了日"].filter(
    Boolean,
  );
  if (missing.length > 0) return `${missing.join("と")}を設定すると参加者を追加できます`;
  return participantPeriod(project, today) ? null : "プロジェクト期間が終了しています";
}
