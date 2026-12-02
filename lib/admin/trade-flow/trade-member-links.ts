/**
 * 판매자·구매자 상세(`TradeMemberDetailPage`) 조회·링크 주소 — 최종 감사 D9·회원 상세 호출 줄이기 (클라이언트 안전).
 */

/** 거래 채팅 신고 = 채팅 신고 큐(거래 방) — 회원이 신고자·신고 대상인 것 모두 (큐 p_target 일치 조건) */
export function tradeMemberChatReportsHref(userId: string): string {
  return `/admin/trade/reports?scope=chat&status=all&target=${encodeURIComponent(userId)}`;
}
export function tradeMemberChatReportCountUrl(userId: string): string {
  return `/api/admin/chat/report-queue?${new URLSearchParams({ domain: "trade", status: "all", target: userId, limit: "20", offset: "0" }).toString()}`;
}
/** 회원 거래 탭 API 주소 — 요약은 한 번만(only), 탭·쪽은 요약 없이(0) */
export function tradeMemberTradeTabUrl(userId: string, section: string, page: number, pageSize: number): string {
  return `/api/admin/trade/members/${encodeURIComponent(userId)}/trade?section=${section}&page=${page}&pageSize=${pageSize}&summary=0`;
}
export function tradeMemberSummaryUrl(userId: string): string {
  return `/api/admin/trade/members/${encodeURIComponent(userId)}/trade?section=listings&summary=only`;
}
