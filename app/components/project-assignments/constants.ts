/** kippo creates one `unassigned-<org>` placeholder user per organization, displayed as
 * "(unassigned)" (backend `UNASSIGNED_USER_GITHUB_LOGIN_PREFIX`). The member endpoints already
 * exclude it and list only `is_assignable` members (kiconiaworks/kippo#102); the monthly
 * assignments endpoint does not, so its rows are filtered with this. */
const UNASSIGNED_USERNAME_PREFIX = "unassigned";

/** True for the per-organization "(unassigned)" placeholder user. */
export const isUnassignedUsername = (username: string): boolean =>
  username.startsWith(UNASSIGNED_USERNAME_PREFIX);

/** The 月別プロジェクト割当 matrix lists only projects at or above this 確度 (口頭受注 99,
 * 契約(稼働中) 100, 完了 100). Lower-confidence 提案 projects live on プロジェクト状況 (kippo#71). */
export const MATRIX_MIN_CONFIDENCE = 99;

export const MATRIX_CONFIDENCE_RULE = `確度 ${MATRIX_MIN_CONFIDENCE}% 以上 (口頭受注・契約(稼働中)・完了) のプロジェクトのみ表示します。確度 ${MATRIX_MIN_CONFIDENCE}% 未満の提案中プロジェクトは「プロジェクト状況」で確認できます。`;
