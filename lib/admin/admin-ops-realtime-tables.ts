/**
 * 관리자 운영 실시간 구독 표 — 단일 정의 (재감사 v2 §6-a · Owner 「전체 승인」 2026-12-04).
 *
 * 예전: Provider(`AdminStorePointPendingProvider`)가 표 이름을 손으로 적어 구독했다. 처리 대기 레지스트리에 모임 신고·옛 채팅 신고·
 * 메신저 신고·운영자 팝업·배달 광고 캠페인·상품권 지급(매장)·플랫폼 쿠폰(주문) 칸이 늘어도 구독은 그대로라, 그 칸들은 종 주기 조회(75초)
 * 전에는 숫자가 안 바뀌었다.
 * 지금: 구독해야 할 표 = 처리 대기 레지스트리 활성 칸의 `sources` (원장처럼 표가 아닌 이름은 실제 표로 풀어서) ∪ 신고 대상 등록부에서 처리 대기 칸이 세는 신고 표.
 * Provider 는 표마다 전용 처리(소리·안내·상태 기억)가 있는 표(`ADMIN_OPS_REALTIME_DEDICATED_TABLES`)를 그대로 두고,
 * 나머지(`ADMIN_OPS_REALTIME_COUNT_ONLY_TABLES`)는 「종 숫자 다시 읽기」만 붙인다(소리 없음 — 이 칸들은 레지스트리 rt=POLL_SUFFICIENT).
 *
 * 실시간 전달 조건(운영 2026-12-04 읽기 전용 조회): 표가 `supabase_realtime` 발행에 있고, 관리자가 그 행을 SELECT 할 수 있어야 한다(RLS).
 * 빠진 발행·관리자 SELECT 정책은 마이그레이션 `20271204226000_admin_ops_realtime_publication.sql`.
 *
 * 클라이언트 안전 (서버 모듈 import 없음).
 */
import { ADMIN_ACTION_QUEUE_REGISTRY } from "@/lib/admin/admin-action-queue-registry";
import { REPORT_TARGET_REGISTRY } from "@/lib/admin/reports/report-target-registry";

/**
 * 레지스트리 `sources` 중 표가 아닌 이름 → 그 칸을 세는 DB 함수(`admin_action_queue_counts`)가 실제로 읽는 표.
 * `admin_ads_ledger_rows` = 광고 원장 DB 함수(표 아님). 배달 광고 승인 대기 = 매장 유료·배너 캠페인, 팝업 승인 대기 = 팝업 캠페인·사장님 신청.
 */
export const ADMIN_QUEUE_LOGICAL_SOURCE_TABLES: Readonly<Record<string, readonly string[]>> = {
  admin_ads_ledger_rows: [
    "store_paid_ad_campaigns",
    "store_banner_ad_campaigns",
    "platform_popup_campaigns",
    "platform_popup_owner_requests",
  ],
};

/** Provider 가 표마다 전용 처리 함수로 구독하는 표 (Provider 본문의 `table: "…"` 와 같아야 한다 — 시험이 강제) */
export const ADMIN_OPS_REALTIME_DEDICATED_TABLES: readonly string[] = [
  "store_point_charge_requests",
  "point_charge_requests",
  "member_admin_note_threads",
  "platform_admin_inquiries",
  "feed_ad_requests",
  "business_cash_charge_requests",
  "delivery_operation_alert_events",
  "reports",
  "store_reports",
  "community_reports",
  "stores",
  "admin_notifications",
  "support_messages",
  "support_cases",
];

function uniq(xs: readonly string[]): string[] {
  return [...new Set(xs)];
}

/** 처리 대기·신고 숫자가 바뀔 수 있는 실제 표 전부 (구독해야 할 표) */
export function adminOpsRealtimeRequiredTables(): string[] {
  const fromRegistry = ADMIN_ACTION_QUEUE_REGISTRY.filter((d) => d.lifecycle === "active").flatMap((d) =>
    d.sources.flatMap((s) => ADMIN_QUEUE_LOGICAL_SOURCE_TABLES[s] ?? [s])
  );
  /** 신고 표는 처리 대기 칸이 세는 표만 — 세지 않는 옛 표(post_reports)는 숫자가 바뀌지 않으니 구독하지 않는다 */
  const countedReportTables = REPORT_TARGET_REGISTRY.filter((r) => r.category != null).map((r) => r.table);
  return uniq([...fromRegistry, ...countedReportTables]);
}

/** 전용 처리가 없는 표 — Provider 가 「종 숫자 다시 읽기」만 붙인다 */
export const ADMIN_OPS_REALTIME_COUNT_ONLY_TABLES: readonly string[] = adminOpsRealtimeRequiredTables().filter(
  (t) => !ADMIN_OPS_REALTIME_DEDICATED_TABLES.includes(t)
);
