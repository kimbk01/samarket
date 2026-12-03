/**
 * R3 Member Detail — CTA → CAP 대조표 (능력 목록 33행과 맞는지 시험이 확인하는 기계용 표).
 * 화면은 이 파일을 import 하지 않는다 — 화면 문구가 아니라 시험 전용 대조 자료라서
 * `member-detail-control-center-ia.ts`(화면 SSOT)에서 옮겼다 (어드민 감사 7단계 2부 · 2026-12-04).
 * `ctaKo` 는 운영 문서(R0 SSOT)의 버튼 이름을 그대로 적은 대조값이며 화면에 그리지 않는다.
 */
import { MEMBER_ADMIN_CAPABILITY_CATALOG } from "@/lib/admin-users/member-admin-capability-catalog";

export type MemberDetailVisibleCtaKey =
  | "edit"
  | "messenger"
  | "password"
  | "dibay_id"
  | "account_tab"
  | "store_detail"
  | "store_rel"
  | "privilege_view"
  | "ops_history"
  | "danger_suspend"
  | "danger_unsuspend"
  | "danger_block"
  | "danger_unblock"
  | "danger_withdraw"
  | "danger_purge"
  | "support_note";

export type MemberDetailCtaCapabilityRow = {
  ctaKey: MemberDetailVisibleCtaKey;
  ctaKo: string;
  capId: string;
  currentState: string;
  targetPhase: string;
  handlerOrRoute: string;
  executableInR3: boolean;
};

/**
 * Mandatory Detail CTA → CAP map. Every visible action must appear here.
 * Dead/regressed capabilities stay represented without fake executable buttons.
 */
export const MEMBER_DETAIL_CTA_CAPABILITY_MAP: readonly MemberDetailCtaCapabilityRow[] = [
  {
    ctaKey: "edit",
    ctaKo: "정보 수정",
    capId: "CAP-PROFILE-EDIT",
    currentState: "YES",
    targetPhase: "R4",
    handlerOrRoute: "EditMemberForm S13 profile-only (nickname/email/phone)",
    executableInR3: true,
  },
  {
    ctaKey: "dibay_id",
    ctaKo: "@회원 ID 변경",
    capId: "CAP-DIBAY-ID",
    currentState: "YES",
    targetPhase: "R4",
    handlerOrRoute: "AdminMemberDibayIdDialog S14 → PATCH dibayId",
    executableInR3: true,
  },
  {
    ctaKey: "messenger",
    ctaKo: "메신저 보기",
    capId: "CAP-MSG-MESSENGER",
    currentState: "YES",
    targetPhase: "R8_PRESERVE",
    handlerOrRoute: "adminMemberMessengerHref → /community-messenger",
    executableInR3: true,
  },
  {
    ctaKey: "password",
    ctaKo: "비밀번호 관리",
    capId: "CAP-PASSWORD",
    currentState: "YES",
    targetPhase: "R4_PRESERVE",
    handlerOrRoute: "AdminMemberPasswordDialog (P4 backend unchanged)",
    executableInR3: true,
  },
  {
    ctaKey: "account_tab",
    ctaKo: "인증 관리",
    capId: "CAP-VERIFY-VIEW",
    currentState: "YES",
    targetPhase: "R4",
    handlerOrRoute: "AdminMemberVerificationDialog S15 (+ CAP-VERIFY-APPROVE/RESET)",
    executableInR3: true,
  },
  {
    ctaKey: "store_detail",
    ctaKo: "매장 상세",
    capId: "CAP-STORE-VIEW",
    currentState: "YES",
    targetPhase: "R5",
    handlerOrRoute: "/admin/business/[storeId]",
    executableInR3: true,
  },
  {
    ctaKey: "store_rel",
    ctaKo: "관계 관리",
    capId: "CAP-STORE-REL",
    currentState: "YES",
    targetPhase: "R5",
    handlerOrRoute: "AdminMemberStoreRelationDialog S27 (1:1; no attach/transfer)",
    executableInR3: true,
  },
  {
    ctaKey: "privilege_view",
    ctaKo: "관리 권한",
    capId: "CAP-PRIV-VIEW",
    currentState: "YES",
    targetPhase: "R6",
    handlerOrRoute: "AdminMemberPrivilegeDialog mode=view (CAP-PRIV-VIEW); mutation CTAs separate R6",
    executableInR3: true,
  },
  {
    ctaKey: "ops_history",
    ctaKo: "운영 이력",
    capId: "CAP-OPS-HISTORY",
    currentState: "YES",
    targetPhase: "R9",
    handlerOrRoute: "tab=ops",
    executableInR3: true,
  },
  {
    ctaKey: "support_note",
    ctaKo: "쪽지 보내기",
    capId: "CAP-MSG-SUPPORT",
    currentState: "DEAD",
    targetPhase: "R8",
    handlerOrRoute: "NOT rendered as CTA (legacy 410; Ops deferred copy; R8 Support)",
    executableInR3: false,
  },
  {
    ctaKey: "danger_suspend",
    ctaKo: "이용 정지",
    capId: "CAP-SUSPEND",
    currentState: "REGRESSED",
    targetPhase: "R7",
    handlerOrRoute: "Danger Zone eligibility shell (execution R7)",
    executableInR3: false,
  },
  {
    ctaKey: "danger_unsuspend",
    ctaKo: "정지 해제",
    capId: "CAP-UNSUSPEND",
    currentState: "REGRESSED",
    targetPhase: "R7",
    handlerOrRoute: "Danger Zone eligibility shell (execution R7)",
    executableInR3: false,
  },
  {
    ctaKey: "danger_block",
    ctaKo: "이용 차단",
    capId: "CAP-BLOCK",
    currentState: "REGRESSED",
    targetPhase: "R7",
    handlerOrRoute: "Danger Zone eligibility shell (execution R7)",
    executableInR3: false,
  },
  {
    ctaKey: "danger_unblock",
    ctaKo: "차단 해제",
    capId: "CAP-UNBLOCK",
    currentState: "REGRESSED",
    targetPhase: "R7",
    handlerOrRoute: "Danger Zone eligibility shell (execution R7)",
    executableInR3: false,
  },
  {
    ctaKey: "danger_withdraw",
    ctaKo: "탈퇴 처리",
    capId: "CAP-WITHDRAW",
    currentState: "REGRESSED",
    targetPhase: "R7",
    handlerOrRoute: "Danger Zone eligibility shell (execution R7)",
    executableInR3: false,
  },
  {
    ctaKey: "danger_purge",
    ctaKo: "영구 삭제",
    capId: "CAP-PURGE",
    currentState: "REGRESSED",
    targetPhase: "R7",
    handlerOrRoute: "Danger Zone eligibility shell (execution R7)",
    executableInR3: false,
  },
] as const;

export function memberDetailCtaCapabilityMapAccountsForCatalog(): boolean {
  const mapped = new Set(MEMBER_DETAIL_CTA_CAPABILITY_MAP.map((r) => r.capId));
  // Structural: every map row resolves to a catalog CAP; catalog still 33.
  return (
    MEMBER_ADMIN_CAPABILITY_CATALOG.length === 33 &&
    MEMBER_DETAIL_CTA_CAPABILITY_MAP.every((row) =>
      MEMBER_ADMIN_CAPABILITY_CATALOG.some((c) => c.id === row.capId),
    ) &&
    mapped.size === MEMBER_DETAIL_CTA_CAPABILITY_MAP.length
  );
}
