/**
 * 고객센터 이의제기 판정 (어드민 감사 마무리 R2 · G7 · 설계 `docs/audit/admin-full-audit-2026-12-03.md` §15-1).
 * 클라이언트·서버 공용 — 판정 대상 참조 종류, 종류별 도메인 권한, 오류 → HTTP 상태, 화면 문구 키의 단일 정의.
 *
 * 판정 DB 함수 `admin_decide_support_appeal` (마이그레이션 `20271204120000`) 가 받는 참조 종류와 같다.
 * 정보 공유 이의신청(COMMUNITY_*)은 기존 `admin_decide_community_appeal`(정보 공유 › 이의신청 화면)이 맡는다.
 */
import type { MessageKey } from "@/lib/i18n/messages";
import type { AdminPermissionKey } from "@/lib/types/admin-staff";

export const SUPPORT_APPEAL_DECIDE_RPC = "admin_decide_support_appeal";
export const SUPPORT_APPEAL_DECISIONS_TABLE = "support_appeal_decisions";

export const SUPPORT_APPEAL_REFERENCE_TYPES = ["TRADE_SANCTION", "ACCOUNT_MODERATION", "MOIM_SANCTION"] as const;
export type SupportAppealReferenceType = (typeof SUPPORT_APPEAL_REFERENCE_TYPES)[number];

export type SupportAppealDecision = "accept" | "reject";

export function isSupportAppealReferenceType(value: unknown): value is SupportAppealReferenceType {
  return typeof value === "string" && (SUPPORT_APPEAL_REFERENCE_TYPES as readonly string[]).includes(value);
}

export function parseSupportAppealDecision(value: unknown): SupportAppealDecision | null {
  const v = typeof value === "string" ? value.trim() : "";
  return v === "accept" || v === "reject" ? v : null;
}

/**
 * 참조 종류별 도메인 권한 (고객센터 `support` 키에 더해).
 * 거래 = 거래 Admin 가드 O-2(활성 관리자 전원 — 따로 키 없음 → null) · 계정 = `users` · 모임 = `moim`.
 */
export const SUPPORT_APPEAL_DOMAIN_PERMISSION: Record<SupportAppealReferenceType, AdminPermissionKey | null> = {
  TRADE_SANCTION: null,
  ACCOUNT_MODERATION: "users",
  MOIM_SANCTION: "moim",
};

/** 판정 API 오류 코드 → HTTP 상태 */
const ERROR_STATUS: Record<string, number> = {
  invalid_case_id: 400,
  invalid_json: 400,
  invalid_decision: 400,
  reason_required: 400,
  not_appeal: 400,
  invalid_reference: 400,
  invalid_input: 400,
  forbidden: 403,
  forbidden_permission: 403,
  forbidden_super_admin_target: 403,
  not_found: 404,
  conflict: 409,
  not_releasable: 409,
  withdrawn_not_restorable: 409,
  appeal_decision_unavailable: 503,
  admin_target_check_failed: 503,
  supabase_unconfigured: 503,
};

export function supportAppealErrorStatus(code: string | null | undefined): number {
  return ERROR_STATUS[String(code ?? "").trim()] ?? 500;
}

/**
 * 받아들였는데 해제하지 않은 이유 (DB 함수 `not_released_reason`).
 * `already_lifted` = 이미 풀렸거나 기간이 끝남 → 받아들임 기록·문의 종료.
 * 나머지 = 제재가 아직 걸려 있음 → 판정 기록 없이 409 `not_releasable` · 문의는 열린 채(거절하거나 도메인 화면에서 직접 처리).
 */
export const SUPPORT_APPEAL_NOT_RELEASED_REASONS = [
  "already_lifted",
  "not_requester_target",
  "superseded_by_later_action",
  "level_not_releasable",
  "unlinked",
] as const;
export type SupportAppealNotReleasedReason = (typeof SUPPORT_APPEAL_NOT_RELEASED_REASONS)[number];

export function parseSupportAppealNotReleasedReason(value: unknown): SupportAppealNotReleasedReason | null {
  return typeof value === "string" && (SUPPORT_APPEAL_NOT_RELEASED_REASONS as readonly string[]).includes(value)
    ? (value as SupportAppealNotReleasedReason)
    : null;
}

/** 판정 API 성공 응답 */
export type SupportAppealDecisionResponse = {
  ok: true;
  id: string;
  decision: SupportAppealDecision;
  referenceType: SupportAppealReferenceType;
  /** 받아들임으로 실제 해제했는가 (이미 풀렸거나 끝난 조치면 false — 판정만 기록) */
  released: boolean;
  caseClosed: boolean;
  /** 받아들였지만 해제하지 않은 경우의 이유 (성공 응답에서는 `already_lifted` 만) */
  notReleasedReason?: SupportAppealNotReleasedReason;
  sideEffectWarning?: boolean;
};

/** 상세 GET 이 돌려주는 판정 기록 (없으면 null) */
export type SupportAppealDecisionRow = {
  decision: SupportAppealDecision;
  reason: string;
  decided_by: string;
  decided_at: string;
};

/** 화면 문구 — 결과 토스트 */
export function supportAppealResultMessageKey(res: Pick<SupportAppealDecisionResponse, "decision" | "released">): MessageKey {
  if (res.decision === "reject") return "admin_support_appeal_done_reject";
  return res.released ? "admin_support_appeal_done_accept_released" : "admin_support_appeal_done_accept_not_active";
}

/** 화면 문구 — 제재가 아직 걸려 있어 받아들일 수 없음(409 not_releasable) · 이유별 */
export function supportAppealNotReleasableMessageKey(reason: unknown): MessageKey {
  switch (parseSupportAppealNotReleasedReason(reason)) {
    case "not_requester_target":
      return "admin_support_appeal_not_releasable_not_requester_target";
    case "superseded_by_later_action":
      return "admin_support_appeal_not_releasable_superseded";
    case "level_not_releasable":
      return "admin_support_appeal_not_releasable_level";
    case "unlinked":
      return "admin_support_appeal_not_releasable_unlinked";
    default:
      return "admin_support_appeal_error_failed";
  }
}

/** 화면 문구 — 오류 토스트 (코드는 보이지 않는다) */
export function supportAppealErrorMessageKey(code: string | null | undefined, notReleasedReason?: unknown): MessageKey {
  switch (String(code ?? "").trim()) {
    case "not_releasable":
      return supportAppealNotReleasableMessageKey(notReleasedReason);
    case "conflict":
      return "admin_support_appeal_error_conflict";
    case "appeal_decision_unavailable":
      return "admin_support_appeal_error_unavailable";
    case "forbidden_permission":
    case "forbidden":
    case "forbidden_super_admin_target":
      return "admin_support_appeal_error_forbidden";
    case "reason_required":
      return "admin_support_appeal_error_reason";
    default:
      return "admin_support_appeal_error_failed";
  }
}

export function supportAppealDecisionLabelKey(decision: SupportAppealDecision): MessageKey {
  return decision === "accept" ? "admin_support_appeal_accepted" : "admin_support_appeal_rejected";
}
