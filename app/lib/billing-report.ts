// Pure helpers for the 請求一覧 (billing list) view: labels, filtering, per-project grouping,
// summation and CSV serialization. Kept free of React/DOM so they are unit-testable and reused
// by both the route component and its tests. The download side-effect lives in ./csv.

import type { BillingListEntry } from "~/lib/api/billing";
import { formatDisplayDate } from "~/lib/dates";

export const BILLING_TYPE_LABELS: Record<string, string> = {
  delivery: "納品",
  monthly: "月額",
};

export const PRICING_BASIS_LABELS: Record<string, string> = {
  fixed: "固定",
  effort: "実績",
};

/** The project phase key that counts as "完了" for the 完了案件のみ toggle. */
export const COMPLETED_PHASE = "completed";

export type ReceivedFilter = "all" | "received" | "unreceived";

export interface BillingFilters {
  search: string;
  completedOnly: boolean;
  received: ReceivedFilter;
  month: string; // "" = all months, else "YYYY-MM"
}

/** 請求先: the contract's billed_to, falling back to the project's 顧客, else "-". */
export function billedToDisplay(row: BillingListEntry): string {
  return row.billed_to_name || row.customer_name || "-";
}

/** "2026-08-31" → "2026-08". Empty-safe. */
export function billingMonth(row: BillingListEntry): string {
  return (row.billing_date ?? "").slice(0, 7);
}

function amountOf(row: BillingListEntry): number {
  const n = Number(row.amount);
  return Number.isFinite(n) ? n : 0;
}

/** Apply the UI filters. Free-text search matches プロジェクト / 顧客 / 請求先 / 組織 (case-insensitive). */
export function filterBillingRows(
  rows: BillingListEntry[],
  filters: BillingFilters,
): BillingListEntry[] {
  const query = filters.search.trim().toLowerCase();
  return rows.filter((row) => {
    if (filters.completedOnly && row.project_phase !== COMPLETED_PHASE) return false;
    if (filters.received === "received" && !row.is_received) return false;
    if (filters.received === "unreceived" && row.is_received) return false;
    if (filters.month && billingMonth(row) !== filters.month) return false;
    if (query) {
      const haystack = [
        row.project_name,
        row.customer_name,
        billedToDisplay(row),
        row.organization_name,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

export interface BillingTotals {
  count: number;
  amount: number;
  receivedAmount: number;
  unreceivedAmount: number;
}

export function summarize(rows: BillingListEntry[]): BillingTotals {
  return rows.reduce<BillingTotals>(
    (acc, row) => {
      const value = amountOf(row);
      acc.count += 1;
      acc.amount += value;
      if (row.is_received) acc.receivedAmount += value;
      else acc.unreceivedAmount += value;
      return acc;
    },
    { count: 0, amount: 0, receivedAmount: 0, unreceivedAmount: 0 },
  );
}

export interface ProjectGroup {
  projectId: string;
  projectName: string;
  customerName: string | null;
  billedTo: string;
  phase: string;
  billingType: string; // 請求方法 (delivery/monthly) — contract-level, same for all entries
  pricingBasis: string; // fixed/effort — contract-level
  contractTotal: string | null; // 契約金額 (contract cost)
  exceededAmount: number | null; // yen by which the logged effort is over 契約金額 (実績 contracts)
  contractEndDate: string | null; // 契約終了日 (contract end date)
  entries: BillingListEntry[]; // billing entries, 請求日 ascending (the fold-down detail)
  totals: BillingTotals; // count + summed billing entries (請求合計) + received/unreceived split
}

/** kiconiaworks/kippo#121. The published API schema does not have the field yet, and an older backend does
 * not send it. TODO: read it directly after `pnpm update:api`. */
function exceededAmountOf(row: BillingListEntry): number | null {
  const { contract_exceeded_amount: exceeded } = row as {
    contract_exceeded_amount?: string | null;
  };
  return exceeded ? Number(exceeded) : null;
}

/** One group per project (collapsed master row): its contract cost, summed billing entries, and
 * the entries themselves (請求日 ascending) for the fold-down. Groups ordered by 顧客 then project.
 * Project-level fields (name/顧客/請求先/契約金額/phase) are taken from the first entry — all of a
 * project's entries share them. */
export function groupByProject(rows: BillingListEntry[]): ProjectGroup[] {
  const byProject = new Map<string, BillingListEntry[]>();
  for (const row of rows) {
    const bucket = byProject.get(row.project_id);
    if (bucket) bucket.push(row);
    else byProject.set(row.project_id, [row]);
  }
  const collator = new Intl.Collator("ja");
  const groups = [...byProject.values()].map((projectRows) => {
    const entries = [...projectRows].sort((a, b) => a.billing_date.localeCompare(b.billing_date));
    const head = entries[0];
    return {
      projectId: head.project_id,
      projectName: head.project_name,
      customerName: head.customer_name,
      billedTo: billedToDisplay(head),
      phase: head.project_phase,
      billingType: head.billing_type,
      pricingBasis: head.pricing_basis,
      contractTotal: head.contract_total_amount,
      exceededAmount: exceededAmountOf(head),
      contractEndDate: head.contract_end_date,
      entries,
      totals: summarize(entries),
    };
  });
  return groups.sort(
    (a, b) =>
      collator.compare(a.customerName ?? "", b.customerName ?? "") ||
      collator.compare(a.projectName, b.projectName),
  );
}

export type SortKey =
  | "contractEndDate"
  | "projectName"
  | "customerName"
  | "phase"
  | "billedTo"
  | "method"
  | "contractTotal"
  | "count"
  | "amount"
  | "received"
  | "unreceived";

export interface SortState {
  key: SortKey;
  dir: "asc" | "desc";
}

function sortValue(g: ProjectGroup, key: SortKey): string | number {
  switch (key) {
    case "contractEndDate":
      return g.contractEndDate ?? "9999-99-99"; // null (open-ended) sorts last ascending
    case "projectName":
      return g.projectName;
    case "customerName":
      return g.customerName ?? "";
    case "phase":
      return g.phase;
    case "billedTo":
      return g.billedTo;
    case "method":
      return `${g.billingType} ${g.pricingBasis}`;
    case "contractTotal":
      return Number(g.contractTotal ?? 0);
    case "count":
      return g.totals.count;
    case "amount":
      return g.totals.amount;
    case "received":
      return g.totals.receivedAmount;
    case "unreceived":
      return g.totals.unreceivedAmount;
  }
}

/** Sort project master rows by the chosen column/direction; project name is the stable tiebreaker.
 * The route applies the default (contractEndDate ascending). */
export function sortGroups(groups: ProjectGroup[], sort: SortState): ProjectGroup[] {
  const collator = new Intl.Collator("ja");
  const factor = sort.dir === "asc" ? 1 : -1;
  return [...groups].sort((a, b) => {
    const va = sortValue(a, sort.key);
    const vb = sortValue(b, sort.key);
    const primary =
      typeof va === "number" && typeof vb === "number"
        ? va - vb
        : collator.compare(String(va), String(vb));
    return primary !== 0 ? primary * factor : collator.compare(a.projectName, b.projectName);
  });
}

/** Distinct 請求月 present in the rows, newest first — drives the month filter dropdown. */
export function availableMonths(rows: BillingListEntry[]): string[] {
  return [...new Set(rows.map(billingMonth).filter(Boolean))].sort((a, b) => b.localeCompare(a));
}

const CSV_HEADERS = [
  "請求月",
  "請求日",
  "請求先",
  "プロジェクト",
  "組織",
  "請求方法",
  "料金体系",
  "金額",
  "入金状況",
  "入金日",
  "契約金額",
  "フェーズ",
  "完了日",
  "手動追加",
  "備考",
] as const;

function csvCell(value: string | number | null | undefined): string {
  const text = value === null || value === undefined ? "" : String(value);
  // Neutralize CSV/formula injection: a leading =, +, -, @ (or tab/CR) makes spreadsheets evaluate
  // the cell as a formula. Prefix with an apostrophe so it renders as literal text.
  const guarded = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  // Quote on CR as well as LF: a bare CR left unquoted starts a new row in Excel, so text after it
  // would begin a fresh cell that the leading-character guard above never saw.
  return /[",\r\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

/** Serialize rows to CSV (no BOM — the download helper adds it for Excel). One row per entry,
 * in the given order, so the export matches exactly what the filtered table shows. */
export function buildBillingCsv(rows: BillingListEntry[]): string {
  const lines = [CSV_HEADERS.join(",")];
  for (const row of rows) {
    lines.push(
      [
        billingMonth(row),
        row.billing_date,
        billedToDisplay(row),
        row.project_name,
        row.organization_name,
        BILLING_TYPE_LABELS[row.billing_type] ?? row.billing_type,
        PRICING_BASIS_LABELS[row.pricing_basis] ?? row.pricing_basis,
        row.amount,
        row.is_received ? "入金済" : "未入金",
        row.received_datetime ? formatDisplayDate(row.received_datetime) : "",
        row.contract_total_amount ?? "",
        row.project_phase,
        row.project_actual_date ?? "",
        row.is_manual ? "手動" : "",
        row.note ?? "",
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\r\n");
}
