/**
 * 관리자 운영 알림음·새 건 안내의 권한 거름 — 재감사 v2 §6-4.
 *
 * 운영 RLS 는 실시간 행을 모든 관리자에게 보낸다. 그래서 광고 권한만 있는 관리자에게도 거래 신고 소리·안내가 났다.
 * 종 숫자(`loadAdminActionQueueCounts`)가 칸마다 거르는 정의 = 처리 대기 레지스트리의 `requiredPermission` +
 * 권한 포함 규칙(`adminPermissionKeyAllowed`)을 그대로 쓴다 — 여기서 새 권한 표를 만들지 않는다.
 * 표 → 칸은 레지스트리 `sources` (한 표가 여러 칸이면 하나라도 볼 수 있으면 허용). 고객 글(`support_messages`)은
 * 고객센터 칸(`support_cases`)으로 본다.
 */
import { ADMIN_ACTION_QUEUE_REGISTRY, adminQueueCategoryPermitted } from "@/lib/admin/admin-action-queue-registry";
import { adminPermissionKeyAllowed } from "@/lib/admin/access/admin-permission-implication";
import {
  REPORT_TABLES,
  REPORT_TABLE_TARGET_COLUMN,
  REPORT_TARGET_REGISTRY,
  type ReportTable,
} from "@/lib/admin/reports/report-target-registry";

/** 실시간 표 → 레지스트리 출처 표 (레지스트리에 직접 없는 표만) */
const SOURCE_ALIAS: Readonly<Record<string, string>> = {
  support_messages: "support_cases",
};

export type AdminOpsSoundPermissionActor = {
  role: "super_admin" | "admin" | string;
  permissions: readonly string[];
};

export function adminOpsQueueCategoryKeysForTable(sourceTable: string): string[] {
  const table = sourceTable.trim();
  const source = SOURCE_ALIAS[table] ?? table;
  return ADMIN_ACTION_QUEUE_REGISTRY.filter((d) => d.sources.includes(source)).map((d) => d.key);
}

const isReportTable = (t: string): t is ReportTable => (REPORT_TABLES as readonly string[]).includes(t);

/**
 * 이 행이 세어지는 처리 대기 칸. 신고 표는 대상 종류(target_type·report_type)별로 칸이 나뉜다 —
 * 종 숫자와 같은 신고 대상 등록부(`REPORT_TARGET_REGISTRY`)로 고른다. 그래서 피드 광고 신고는 광고 권한에게,
 * 거래글 신고는 거래 권한에게만 간다. 행이 없거나 대상 칸을 읽을 수 없으면 표 전체 칸.
 * 등록부가 세지 않는 대상(옛 행)은 칸 없음 = 소리·안내 없음(종 숫자에도 안 잡힘).
 */
export function adminOpsQueueCategoryKeysForRow(
  sourceTable: string,
  row?: Record<string, unknown> | null
): string[] {
  const table = sourceTable.trim();
  const tableKeys = adminOpsQueueCategoryKeysForTable(table);
  if (!row || !isReportTable(table)) return tableKeys;
  const col = REPORT_TABLE_TARGET_COLUMN[table];
  const raw = col ? row[col] : null;
  const target = typeof raw === "string" && raw.trim() ? raw.trim() : null;
  if (col && raw === undefined) return tableKeys;
  const keys = REPORT_TARGET_REGISTRY.filter((r) => r.table === table && r.target === target && r.category != null).map(
    (r) => r.category as string
  );
  return [...new Set(keys)].filter((k) => tableKeys.includes(k));
}

/**
 * 이 관리자가 이 표의 새 건 소리·안내를 받을지.
 * 권한을 아직 모르면(조회 실패) 막지 않는다 — 권한을 읽으면 구독을 다시 붙인다(Provider D3).
 */
export function adminOpsSoundPermitted(
  sourceTable: string,
  actor: AdminOpsSoundPermissionActor | null | undefined,
  row?: Record<string, unknown> | null
): boolean {
  const keys = new Set(adminOpsQueueCategoryKeysForRow(sourceTable, row));
  /** 종 숫자가 세지 않는 행(신고 등록부 밖 대상)은 누구에게도 소리·안내 없음 */
  if (keys.size === 0 && row && isReportTable(sourceTable.trim())) return false;
  if (!actor) return true;
  if (actor.role === "super_admin") return true;
  const defs = ADMIN_ACTION_QUEUE_REGISTRY.filter((d) => keys.has(d.key));
  if (defs.length === 0) return false;
  return defs.some((d) => adminQueueCategoryPermitted(d, (key) => adminPermissionKeyAllowed(actor.permissions, key)));
}
