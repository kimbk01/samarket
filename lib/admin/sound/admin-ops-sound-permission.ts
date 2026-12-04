/**
 * 관리자 운영 알림음·새 건 안내의 권한 거름 — 재감사 v2 §6-4.
 *
 * 운영 RLS 는 실시간 행을 모든 관리자에게 보낸다. 그래서 광고 권한만 있는 관리자에게도 거래 신고 소리·안내가 났다.
 * 종 숫자(`loadAdminActionQueueCounts`)가 칸마다 거르는 정의 = 처리 대기 레지스트리의 `requiredPermission` +
 * 권한 포함 규칙(`adminPermissionKeyAllowed`)을 그대로 쓴다 — 여기서 새 권한 표를 만들지 않는다.
 * 표 → 칸은 레지스트리 `sources` (한 표가 여러 칸이면 하나라도 볼 수 있으면 허용). 고객 글(`support_messages`)은
 * 고객센터 칸(`support_cases`)으로 본다.
 */
import { ADMIN_ACTION_QUEUE_REGISTRY } from "@/lib/admin/admin-action-queue-registry";
import { adminPermissionKeyAllowed } from "@/lib/admin/access/admin-permission-implication";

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

/**
 * 이 관리자가 이 표의 새 건 소리·안내를 받을지.
 * 권한을 아직 모르면(조회 실패) 막지 않는다 — 권한을 읽으면 구독을 다시 붙인다(Provider D3).
 */
export function adminOpsSoundPermitted(sourceTable: string, actor: AdminOpsSoundPermissionActor | null | undefined): boolean {
  if (!actor) return true;
  if (actor.role === "super_admin") return true;
  const table = sourceTable.trim();
  const source = SOURCE_ALIAS[table] ?? table;
  const defs = ADMIN_ACTION_QUEUE_REGISTRY.filter((d) => d.sources.includes(source));
  if (defs.length === 0) return false;
  return defs.some((d) => d.requiredPermission == null || adminPermissionKeyAllowed(actor.permissions, d.requiredPermission));
}
