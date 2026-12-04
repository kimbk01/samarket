/**
 * Admin IA 재설계 R1 (감사 2026-10-30 · Owner 권장안 승인) — 메뉴 섹션·배너 현황 문구.
 * 경로·메뉴 key·원장은 바꾸지 않는다. messages.ts 의 ko/en 맨 끝에서 spread 된다.
 */
import { DIBAY_SERVICE_BRAND as B } from "../../brand/dibay-service-brand";
import { DIBAY_SERVICE_BRAND_KO as BK } from "../brand-display-ko";
export const adminIaR1Messages = {
  ko: {
    // 운영 실측 (2026-10-30): 운영자 화면에 DB 테이블 이름이 보이던 문구 — 운영자 용어로 덮어쓴다 (admin.ts 원문 유지, TS7056 회피)
    admin_sanction_ledger_intro:
      "신고 처리 기록 · 거래·커뮤니티 이용 제한 · 계정 정지·차단 이력을 한 목록으로 봅니다. 각 행의 출처에서 원래 처리 화면으로 이동할 수 있습니다.",
    admin_report_card_log: "처리 이력",
    // D-5 (2026-11-04): 처리된 신고는 다시 처리할 수 없다(DB `already_processed`) — 버튼 대신 결과·글 관리 링크
    admin_report_processed_title: "처리 완료된 신고예요",
    admin_report_processed_line: "{status} · {admin} · {at}",
    admin_report_processed_hint: "이 신고로는 다시 처리할 수 없어요. 글 숨김·삭제는 글 관리 화면에서 하세요.",
    admin_report_processed_post_manage: "이 글 관리(숨김·삭제)",
    admin_report_sanctions_intro:
      "반려·경고·채팅 제한·게시글 숨김·계정 정지 등 처리 결과는 처리 이력에 기록되고, 제재가 걸리면 제재 기록에도 남습니다.",
    admin_report_list_description:
      `신고 원장 6종을 한 목록으로 봅니다. ${BK.MARKET}(reports)·${BK.FEED}(community_reports) 신고는 「상세」에서 처리하고, 매장·모임·${B.LETARING}·구 거래 채팅 신고는 조회만 하며 각 행의 「처리 화면」에서 처리합니다. 계정 정지·차단은 회원 상세에서 합니다.`,
    admin_report_filter_domain_all: "도메인: 전체",
    admin_banners_overview_title: "배너 현황",
  },
  en: {
    admin_sanction_ledger_intro:
      "Report actions, trade/community restrictions and account suspensions/bans in one list. Each row links to its original processing screen.",
    admin_report_card_log: "Action history",
    admin_report_processed_title: "This report has been processed",
    admin_report_processed_line: "{status} · {admin} · {at}",
    admin_report_processed_hint: "It can't be processed again. Hide or delete the post from the post management screen.",
    admin_report_processed_post_manage: "Manage this post (hide/delete)",
    admin_report_sanctions_intro:
      "Rejections, warnings, chat restrictions, hidden posts and suspensions are recorded in the action history; sanctions also appear in the sanction log.",
    admin_report_list_description:
      `All six report ledgers in one list. ${B.MARKET} (reports) and ${B.FEED} (community_reports) reports are processed from Detail; store, meeting, ${B.LETARING} and legacy trade-chat reports are view-only here and processed via each row’s domain screen. Account suspensions are done in member detail.`,
    admin_report_filter_domain_all: "Domain: all",
    admin_banners_overview_title: "Banner overview",
  },
} as const;
