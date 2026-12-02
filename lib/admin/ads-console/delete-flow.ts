/**
 * 광고 삭제·되살리기 흐름 — 하나뿐인 정의 (전체 광고 목록 · 광고 상세 공용 · Owner 2026-12-01 「광고 리스트에 삭제 기능이 없다」).
 * 순서: ① 미리보기(`admin_ad_delete` p_preview=true · 쓰기 없음) → 방식(완전 삭제 / 삭제 표시 / 종료하고 삭제)·환급 예정
 *       ② 결제한 광고의 종료하고 삭제(`needsFault`)면 운영 사유 / 광고주 사유 고르기 → 그 사유로 다시 미리보기
 *       ③ 확인창(사유 필수) ④ 실행.
 * 요청은 모두 통합 조치 API(`POST /api/admin/ads-console/action` · 판정 표 재검사)로 보낸다. Client-safe 순수 함수.
 */
import { ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY, isAdsConsoleOutOfScopeError } from "@/lib/admin/ads-console/action-scope";
import type { MessageKey } from "@/lib/i18n/messages";
import type { AdsConsoleCurrency, AdsConsoleRow } from "@/lib/admin/ads-console/types";
import {
  adminAdDeleteErrorMessageKey,
  type AdminAdDeleteFault,
  type AdminAdDeleteMode,
  type AdminAdDeletePlan,
} from "@/lib/admin/ads-delete/admin-ad-delete-contract";
import { formatAdsConsoleMoney } from "@/lib/admin/ads-console/display";
import { adsConsoleMatrixInputOf, resolveAdsConsoleButtons } from "@/lib/admin/ads-console/action-matrix";
import type { AdsConsoleButton } from "@/lib/admin/ads-console/types";

export const ADS_CONSOLE_ACTION_URL = "/api/admin/ads-console/action";

/** 삭제 대상 — `status` 가 「삭제됨」이면 이 삭제는 영구 삭제(`purge`)다 (설계 v4 5-1 · server/extra-delete.ts) */
export type AdsConsoleDeleteTarget = Pick<AdsConsoleRow, "kind" | "id" | "title" | "currency"> & {
  status?: AdsConsoleRow["status"];
};

/** 삭제됨 행의 삭제 = 영구 삭제 */
export function adsConsoleDeleteIsPurge(target: Pick<AdsConsoleDeleteTarget, "status">): boolean {
  return target.status === "deleted";
}

export const ADS_CONSOLE_DELETE_FAULTS: readonly AdminAdDeleteFault[] = ["operator", "advertiser"];

/** 삭제 요청 본문 — 미리보기(preview) · 실행(reason) 공용 */
export function adsConsoleDeleteBody(
  target: Pick<AdsConsoleDeleteTarget, "kind" | "id" | "status">,
  opts: { preview: boolean; fault: AdminAdDeleteFault | null; reason?: string | null; lang: "ko" | "en" }
): { kind: string; id: string; action: "delete"; payload: Record<string, unknown> } {
  const payload: Record<string, unknown> = { lang: opts.lang };
  // 영구 삭제는 화면이 삭제됨 행에서 눌렀을 때만 — 서버는 이 표시가 없으면 이미 삭제된 행을 지우지 않는다(두 번 누름 방지)
  if (adsConsoleDeleteIsPurge(target)) payload.purge = true;
  if (opts.preview) payload.preview = true;
  else payload.reason = String(opts.reason ?? "").trim();
  if (opts.fault) payload.fault = opts.fault;
  return { kind: target.kind, id: target.id, action: "delete", payload };
}

/** 되살리기 요청 본문 */
export function adsConsoleUndeleteBody(
  target: Pick<AdsConsoleDeleteTarget, "kind" | "id">,
  reason: string,
  lang: "ko" | "en"
): { kind: string; id: string; action: "undelete"; payload: Record<string, unknown> } {
  return { kind: target.kind, id: target.id, action: "undelete", payload: { reason: reason.trim(), lang } };
}

/**
 * 삭제 계획 + 「종료하고 삭제」 표시 — 완전 삭제 종류(홈 배너·인트로 소재)를 노출 중에 지우면 앱에서 바로 빠진다(`endsFirst`).
 * 삭제 표시 종류의 종료하고 삭제는 DB 방식 `end_and_soft` 가 정한다.
 */
export type AdsConsoleDeletePlan = AdminAdDeletePlan & { endsFirst?: boolean; purge?: boolean };

/** 「종료하고 삭제」인 계획 */
export function adsConsoleDeletePlanEndsFirst(plan: AdsConsoleDeletePlan): boolean {
  return plan.mode === "end_and_soft" || plan.endsFirst === true;
}

/** 확인 버튼 글자 키 — 완전 삭제 + 노출 중 = 「종료하고 삭제」 */
export function adsConsoleDeleteConfirmKey(plan: AdsConsoleDeletePlan): MessageKey {
  if (plan.purge === true) return "ads_v4_a_action_purge" as MessageKey;
  if ((plan.mode === "hard" || plan.mode === "soft") && plan.endsFirst === true) return "ads_v4_a_action_end_and_delete" as MessageKey;
  return adsConsoleDeleteModeKey(plan.mode);
}

/** 미리보기 응답 → 계획 (API 가 `parseAdminAdDeletePlan` 으로 바꾼 plan · ok·preview 가 아니면 null) */
export function adsConsoleDeletePlanOf(body: Record<string, unknown> | null | undefined): AdsConsoleDeletePlan | null {
  if (!body || body.ok !== true || body.preview !== true) return null;
  const p = (body.plan ?? null) as Partial<AdminAdDeletePlan> | null;
  if (!p || typeof p !== "object") return null;
  const mode: AdminAdDeleteMode = p.mode === "hard" || p.mode === "end_and_soft" ? p.mode : "soft";
  const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return {
    mode,
    refundAmount: num(p.refundAmount),
    paidAmount: num(p.paidAmount),
    refundUnit: p.refundUnit === "point" || p.refundUnit === "business_cash" ? p.refundUnit : "none",
    needsFault: p.needsFault === true,
    endsFirst: (p as { endsFirst?: unknown }).endsFirst === true,
    purge: (p as { purge?: unknown }).purge === true,
  };
}

export const adsConsoleDeleteModeKey = (mode: AdminAdDeleteMode) => `ads_console_delete_mode_${mode}` as MessageKey;
export const adsConsoleDeleteModeDescKey = (mode: AdminAdDeleteMode) => `ads_console_delete_mode_${mode}_desc` as MessageKey;

/** 환급 금액 단위 — 환급 단위가 있으면 그것, 없으면 광고 결제 단위 */
export function adsConsoleDeleteRefundCurrency(plan: AdminAdDeletePlan, rowCurrency: AdsConsoleCurrency): AdsConsoleCurrency {
  if (plan.refundUnit === "point") return "point";
  if (plan.refundUnit === "business_cash") return "cash";
  return rowCurrency;
}

type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** 확인창 설명 줄: 방식 · 방식 설명 · (고른 사유) · 환급 */
export function adsConsoleDeleteSummaryLines(
  plan: AdsConsoleDeletePlan,
  fault: AdminAdDeleteFault | null,
  rowCurrency: AdsConsoleCurrency,
  t: T,
  lang: "ko" | "en"
): string[] {
  if (plan.purge === true) {
    // 영구 삭제 — 원본은 광고 기록(감사)에 남기고 지운다 · 되살릴 수 없다
    return [
      t("ads_console_delete_mode_line" as MessageKey, { mode: t("ads_v4_a_action_purge" as MessageKey) }),
      t("ads_v4_a_delete_purge_desc" as MessageKey),
    ];
  }
  const lines = [
    t("ads_console_delete_mode_line" as MessageKey, { mode: t(adsConsoleDeleteModeKey(plan.mode)) }),
    t(adsConsoleDeleteModeDescKey(plan.mode)),
  ];
  if (plan.mode === "hard" && plan.endsFirst === true) lines.push(t("ads_v4_a_delete_hard_live_line" as MessageKey));
  if (plan.mode === "soft" && plan.endsFirst === true) lines.push(t("ads_v4_a_delete_soft_live_line" as MessageKey));
  if (fault) lines.push(`${t("ads_console_end_choose" as MessageKey)}: ${t(`ads_console_end_reason_${fault}` as MessageKey)}`);
  if (plan.mode === "end_and_soft") {
    const amount = formatAdsConsoleMoney(adsConsoleDeleteRefundCurrency(plan, rowCurrency), plan.refundAmount, lang);
    lines.push(
      plan.refundAmount > 0 && amount
        ? t("ads_console_delete_refund_line" as MessageKey, { amount })
        : t("ads_console_delete_refund_none" as MessageKey)
    );
  }
  return lines;
}

/** 판정 표 흐림 이유 문구 키인가 (`ads_console_reason_*` · v4 `ads_v4_a_reason_*`) */
export function adsConsoleIsReasonKey(v: unknown): v is string {
  return typeof v === "string" && (v.startsWith("ads_console_reason_") || v.startsWith("ads_v4_a_reason_"));
}

/** 삭제·되살리기 실패 → 문구 키 (409 판정 표 거부는 이유 키 · 그 밖은 삭제 계약 오류 키) */
export function adsConsoleDeleteFailureKey(body: Record<string, unknown>): MessageKey {
  if (adsConsoleIsReasonKey(body.reasonKey)) return body.reasonKey as MessageKey;
  if (isAdsConsoleOutOfScopeError(body)) return ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY;
  return adminAdDeleteErrorMessageKey(typeof body.error === "string" ? body.error : null);
}

/** 목록 행의 삭제·되살리기 버튼 — 상세와 같은 판정 표 (목록 API 가 원천 `family` 를 함께 줄 때는 그것도 쓴다) */
export function adsConsoleRowDeleteButton(row: AdsConsoleRow & { family?: string | null }): AdsConsoleButton | null {
  const buttons = resolveAdsConsoleButtons(adsConsoleMatrixInputOf(row));
  return buttons.find((b) => b.action === "delete" || b.action === "undelete") ?? null;
}
