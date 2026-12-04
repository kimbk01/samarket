/**
 * 신고 대상 등록부 — 「신고 표 × 대상 종류 → 처리 대기 칸 1개 · 처리 화면 1개」 (재감사 v2 §3 · 1-1 · Owner 「전체 승인」 2026-12-04).
 *
 * - 운영 신고 표의 모든 대상 종류(CHECK 제약 · `report-target-enum-snapshot.json`)가 이 표에 **정확히 한 번** 있다.
 *   `lib/admin/reports/__tests__/report-target-registry.test.ts` 가 강제한다.
 * - 처리 대기 DB 함수 `admin_action_queue_counts` 의 신고 칸 인자(대상 종류·상태)는 이 표에서만 만든다
 *   (`reportTargetTypesFor` · `REPORT_TABLE_ADMIN_ACTIONABLE`). 화면 목록(거래 신고 탭·채팅 신고 탭)도 같은 함수를 쓴다.
 * - 처리 화면 = 그 칸의 `listHref` (처리 대기 레지스트리). 처리 대기 칸이 없는 줄은 이유를 적는다.
 *
 * 클라이언트 안전 (서버 모듈 import 없음).
 */
import type { AdminActionQueueCategory } from "@/lib/admin/admin-action-queue-registry";
import {
  COMMUNITY_REPORT_ADMIN_ACTIONABLE,
  LEGACY_CHAT_REPORT_ADMIN_ACTIONABLE,
  MESSENGER_REPORT_ADMIN_ACTIONABLE,
  MOIM_REPORT_ADMIN_ACTIONABLE,
  STORE_REPORT_ADMIN_ACTIONABLE,
  TRADE_REPORT_ADMIN_ACTIONABLE,
} from "@/lib/admin/admin-ops-actionable-status";

export const REPORT_TABLES = [
  "reports",
  "chat_reports",
  "community_messenger_reports",
  "community_reports",
  "moim_reports",
  "post_reports",
  "store_reports",
] as const;
export type ReportTable = (typeof REPORT_TABLES)[number];

/** 표별 「처리 대기」 상태 — 처리 대기 숫자·목록 기본 거름이 같은 상수 */
export const REPORT_TABLE_ADMIN_ACTIONABLE: Readonly<Record<ReportTable, readonly string[]>> = {
  reports: TRADE_REPORT_ADMIN_ACTIONABLE,
  chat_reports: LEGACY_CHAT_REPORT_ADMIN_ACTIONABLE,
  community_messenger_reports: MESSENGER_REPORT_ADMIN_ACTIONABLE,
  community_reports: COMMUNITY_REPORT_ADMIN_ACTIONABLE,
  moim_reports: MOIM_REPORT_ADMIN_ACTIONABLE,
  /** 처리 대기 칸 없음(아래 줄) — 표 CHECK 의 미처리 값만 적어 둔다 */
  post_reports: ["pending"],
  store_reports: STORE_REPORT_ADMIN_ACTIONABLE,
};

/** 표별 대상 칸 이름 (운영 CHECK 제약 기준 · 옛 `chat_reports`·메신저 신고는 report_type · 대상 칸 없는 표 = null) */
export const REPORT_TABLE_TARGET_COLUMN: Readonly<Record<ReportTable, string | null>> = {
  reports: "target_type",
  chat_reports: "report_type",
  community_messenger_reports: "report_type",
  community_reports: "target_type",
  moim_reports: "target_type",
  post_reports: null,
  store_reports: "target_type",
};

export type ReportTargetEntry = {
  table: ReportTable;
  /** 대상 칸 값 (대상 칸이 없거나 NULL 행 = null) */
  target: string | null;
  /** 이 줄을 세는 처리 대기 칸 (null = 세지 않음 → `excludedReason` 필수) */
  category: AdminActionQueueCategory | null;
  excludedReason?: string;
};

const row = (table: ReportTable, category: AdminActionQueueCategory, targets: readonly string[]): ReportTargetEntry[] =>
  targets.map((target) => ({ table, target, category }));

export const REPORT_TARGET_REGISTRY: readonly ReportTargetEntry[] = [
  // 통합 신고 `reports`
  // 거래글 게시판(posts)의 글·댓글 = 거래 신고 「거래글」 탭 (댓글 = posts 의 커뮤니티형 글 댓글 · `createCommunityCommentReport`)
  ...row("reports", "reports", ["product", "post", "comment"]),
  ...row("reports", "trade_user_reports", ["user"]),
  // 거래 채팅 = 채팅 신고 「거래 채팅」 탭 (옛 `chat_reports` 와 같은 칸)
  ...row("reports", "trade_chat_reports", ["chat_room", "chat_message"]),
  // 피드 광고 = 광고·배너 › 제재 「신고된 광고」 탭
  ...row("reports", "feed_ad_reports", ["feed_ad"]),
  // 옛 거래 채팅 신고 `chat_reports` (`app/api/chat/reports`)
  ...row("chat_reports", "trade_chat_reports", ["room", "message", "user", "item"]),
  // 메신저 신고
  ...row("community_messenger_reports", "messenger_actionable", ["room", "message", "user"]),
  // 정보 공유 신고
  ...row("community_reports", "community_reports", ["post", "comment", "user"]),
  {
    table: "community_reports",
    target: null,
    category: null,
    // 대상 종류 없는 옛 행 — 지금 접수 경로(`app/api/community/reports`)는 post·comment 만 넣고, 목록 함수도 그리지 않는다 (운영 0행 · 2026-12-04)
    excludedReason: "legacy rows without a target type: intake writes post/comment only; no admin list renders them (0 rows in production 2026-12-04)",
  },
  // 모임 신고
  ...row("moim_reports", "moim_reports", ["moim", "member", "post", "comment", "schedule", "album", "chat_message"]),
  {
    table: "post_reports",
    target: null,
    category: null,
    // 옛 표 — 접수하는 코드·DB 함수가 없다(회원 탈퇴 정리만 참조) · 처리 화면 없음
    excludedReason: "legacy table: no intake code or DB function (only account purge touches it); 0 rows in production 2026-12-04",
  },
  // 매장 신고
  ...row("store_reports", "store_reports", ["store", "product", "review"]),
];

/** 이 표에서 이 칸이 세는 대상 종류 (등록 순서) */
export function reportTargetTypesFor(table: ReportTable, category: AdminActionQueueCategory): string[] {
  return REPORT_TARGET_REGISTRY.filter((r) => r.table === table && r.category === category && r.target != null).map(
    (r) => r.target as string
  );
}

/** 이 칸이 세는 신고 표 */
export function reportTablesOfCategory(category: AdminActionQueueCategory): ReportTable[] {
  return [...new Set(REPORT_TARGET_REGISTRY.filter((r) => r.category === category).map((r) => r.table))];
}
