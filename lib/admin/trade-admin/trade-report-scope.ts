/**
 * 「마켓 신고 범위」 단일 정의 — 마켓 재감사 v2 R-1 · D-1 (docs/audit/admin-trade-market-audit-2026-12-02.md §4-6·§4-8).
 * 승인 설계 §C-4: 거래 신고 = 거래글 · 거래 회원 · 거래 채팅.
 *
 * `reports.target_type` 기준 (운영 2026-12-02: product 7 · user 2 · feed_ad 1 · chat_room 1)
 * - 거래글 탭 = product · post (`app/api/reports/route.ts` 가 product/post 모두 거래글 `posts` 를 확인하고 받는다)
 * - 회원 탭   = user
 *     ⚠ 회원 신고(`target_type='user'`)는 거래 화면(구매·판매 내역 `PurchaseHistoryCard`·`SalesHistoryCard`·`SellerTradeRow`,
 *     게시물 상세 `ReportReasonModal`)뿐 아니라 공개 프로필 `/u/[username]`(`PublicProfileSafetyActions`)에서도 접수된다.
 *     reports 행에는 접수 화면 칸이 없어 거래에서 온 것만 고를 수 없다 — 승인 설계 §C-4 「거래 사용자 신고」대로 회원 신고는 모두 포함한다.
 * - 거래 채팅 탭 = chat_room · chat_message 는 이 함수가 아니라 채팅 신고 큐(`/api/admin/chat/report-queue?domain=trade`)가 맡는다
 *     (구매자 문제 신고 = chat_room, room_id = product_chats.id — `app/api/trade/product-chat/[roomId]/buyer-issue/route.ts`).
 * - comment(거래글 게시판 글의 댓글)는 거래글 탭, feed_ad(피드 광고)는 광고·배너 › 제재 「신고된 광고」 탭 —
 *   신고 대상 등록부(`lib/admin/reports/report-target-registry.ts`)가 정한다 (재감사 v2 §3).
 *
 * 거래 신고 목록 API(`/api/admin/trade/reports`)·마켓 대시보드 신고 숫자(`trade-metrics.ts`)가 이 함수만 쓴다 (숫자 = 목록).
 * 클라이언트 안전(서버 모듈 import 없음).
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST builder chain */
import { reportTargetTypesFor } from "@/lib/admin/reports/report-target-registry";
type Q = any;

/** 거래 신고 화면 위 탭 */
export const TRADE_REPORT_SCOPES = ["post", "user", "chat"] as const;
export type TradeReportScope = (typeof TRADE_REPORT_SCOPES)[number];

/** reports 표를 읽는 탭 (거래 채팅 탭은 채팅 신고 큐) */
export type TradeReportTableScope = Exclude<TradeReportScope, "chat">;

/** 탭 대상 종류 = 신고 대상 등록부의 처리 대기 칸 대상 (재감사 v2 §3 — 댓글은 거래글 게시판 칸) */
export const TRADE_REPORT_SCOPE_TARGET_TYPES: Readonly<Record<TradeReportTableScope, readonly string[]>> = {
  post: reportTargetTypesFor("reports", "reports"),
  user: reportTargetTypesFor("reports", "trade_user_reports"),
};

/** 마켓 범위 reports 대상 전체 (거래글 + 회원) — 대시보드 처리 대기·기간 신고 숫자 */
export const TRADE_REPORT_MARKET_TARGET_TYPES: readonly string[] = [
  ...TRADE_REPORT_SCOPE_TARGET_TYPES.post,
  ...TRADE_REPORT_SCOPE_TARGET_TYPES.user,
];

export function isTradeReportScope(v: unknown): v is TradeReportScope {
  return typeof v === "string" && (TRADE_REPORT_SCOPES as readonly string[]).includes(v);
}

/** 주소 `scope` → 탭 (없거나 모르는 값 = 거래글) */
export function parseTradeReportScope(v: unknown): TradeReportScope {
  return isTradeReportScope(v) ? v : "post";
}

/** 옛 주소 `targetType` → 탭 (거래 신고 화면 호환) */
export function tradeReportScopeOfLegacyTargetType(targetType: string | null | undefined): TradeReportScope | null {
  const t = String(targetType ?? "");
  if (t === "product" || t === "post") return "post";
  if (t === "user") return "user";
  if (t === "chat_room" || t === "chat" || t === "chat_message") return "chat";
  return null;
}

/**
 * 거래 신고 화면이 실제로 여는 탭 — 주소 `scope` 가 있으면 그 탭, 없으면 옛 `targetType`, 둘 다 없으면 「거래글」.
 * 화면(`TradeReportsPage`)·숫자 계약 시험·대시보드 숫자가 이 함수 하나로 판정한다 (감사 3단계 재감사 — scope 없음 = post).
 */
export function resolveTradeReportPageScope(get: (key: string) => string | null): TradeReportScope {
  const raw = get("scope");
  if (raw) return parseTradeReportScope(raw);
  return tradeReportScopeOfLegacyTargetType(get("targetType")) ?? "post";
}

/** reports 조회에 마켓 범위 조건을 건다 — `scope` 없으면 거래글 + 회원 (마켓 전체). */
export function applyTradeReportScopeFilter(q: Q, scope?: TradeReportTableScope): Q {
  const types = scope ? TRADE_REPORT_SCOPE_TARGET_TYPES[scope] : TRADE_REPORT_MARKET_TARGET_TYPES;
  return q.in("target_type", [...types]);
}

/**
 * `/admin/reports?domain=trade` → 거래 신고 화면. `domain` 만 빼고 나머지 주소 값(탭·기간·대상)은 그대로 (R-5 — 예전에는 모두 사라졌다).
 */
export function tradeReportsRedirectHref(params: Record<string, string | string[] | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (k === "domain" || v === undefined) continue;
    for (const one of Array.isArray(v) ? v : [v]) sp.append(k, one);
  }
  const qs = sp.toString();
  return qs ? `/admin/trade/reports?${qs}` : "/admin/trade/reports";
}
/* eslint-enable @typescript-eslint/no-explicit-any */
