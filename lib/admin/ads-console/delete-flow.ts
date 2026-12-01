/**
 * 광고 삭제·되살리기 흐름 — 하나뿐인 정의 (전체 광고 목록 · 광고 상세 공용 · Owner 2026-12-01 「광고 리스트에 삭제 기능이 없다」).
 * 순서: ① 미리보기(`admin_ad_delete` p_preview=true · 쓰기 없음) → 방식(완전 삭제 / 삭제 표시 / 종료하고 삭제)·환급 예정
 *       ② 결제한 광고의 종료하고 삭제(`needsFault`)면 운영 사유 / 광고주 사유 고르기 → 그 사유로 다시 미리보기
 *       ③ 확인창(사유 필수) ④ 실행.
 * 요청은 모두 통합 조치 API(`POST /api/admin/ads-console/action` · 판정 표 재검사)로 보낸다. Client-safe 순수 함수.
 */
import type { MessageKey } from "@/lib/i18n/messages";
import type { AdsConsoleCurrency, AdsConsoleRow } from "@/lib/admin/ads-console/types";
import {
  adminAdDeleteErrorMessageKey,
  type AdminAdDeleteFault,
  type AdminAdDeleteMode,
  type AdminAdDeletePlan,
} from "@/lib/admin/ads-delete/admin-ad-delete-contract";
import { formatAdsConsoleMoney } from "@/lib/admin/ads-console/display";
import { resolveAdsConsoleButtons } from "@/lib/admin/ads-console/action-matrix";
import { adsConsoleEditHref } from "@/lib/admin/ads-console/kinds";
import type { AdsConsoleButton } from "@/lib/admin/ads-console/types";

export const ADS_CONSOLE_ACTION_URL = "/api/admin/ads-console/action";

export type AdsConsoleDeleteTarget = Pick<AdsConsoleRow, "kind" | "id" | "title" | "currency">;

export const ADS_CONSOLE_DELETE_FAULTS: readonly AdminAdDeleteFault[] = ["operator", "advertiser"];

/** 삭제 요청 본문 — 미리보기(preview) · 실행(reason) 공용 */
export function adsConsoleDeleteBody(
  target: Pick<AdsConsoleDeleteTarget, "kind" | "id">,
  opts: { preview: boolean; fault: AdminAdDeleteFault | null; reason?: string | null; lang: "ko" | "en" }
): { kind: string; id: string; action: "delete"; payload: Record<string, unknown> } {
  const payload: Record<string, unknown> = { lang: opts.lang };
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

/** 미리보기 응답 → 계획 (API 가 `parseAdminAdDeletePlan` 으로 바꾼 plan · ok·preview 가 아니면 null) */
export function adsConsoleDeletePlanOf(body: Record<string, unknown> | null | undefined): AdminAdDeletePlan | null {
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
  plan: AdminAdDeletePlan,
  fault: AdminAdDeleteFault | null,
  rowCurrency: AdsConsoleCurrency,
  t: T,
  lang: "ko" | "en"
): string[] {
  const lines = [
    t("ads_console_delete_mode_line" as MessageKey, { mode: t(adsConsoleDeleteModeKey(plan.mode)) }),
    t(adsConsoleDeleteModeDescKey(plan.mode)),
  ];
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

/** 삭제·되살리기 실패 → 문구 키 (409 판정 표 거부는 이유 키 · 그 밖은 삭제 계약 오류 키) */
export function adsConsoleDeleteFailureKey(body: Record<string, unknown>): MessageKey {
  if (typeof body.reasonKey === "string" && body.reasonKey.startsWith("ads_console_reason_")) return body.reasonKey as MessageKey;
  return adminAdDeleteErrorMessageKey(typeof body.error === "string" ? body.error : null);
}

/** 목록 행의 삭제·되살리기 버튼 — 상세와 같은 판정 표 (목록 API 가 원천 `family` 를 함께 줄 때는 그것도 쓴다) */
export function adsConsoleRowDeleteButton(row: AdsConsoleRow & { family?: string | null }): AdsConsoleButton | null {
  const buttons = resolveAdsConsoleButtons({
    kind: row.kind,
    status: row.status,
    advertiserClass: row.advertiserClass,
    payStatus: row.payStatus,
    deleteKind: row.deleteKind,
    pausedBy: row.pausedBy,
    editHref: adsConsoleEditHref({
      kind: row.kind,
      id: row.id,
      family: row.family ?? null,
      linkedRequestId: row.linkedRequestId,
      linkedCampaignId: row.linkedCampaignId,
      advertiserId: row.advertiserId,
    }),
    copyHref: null,
    family: row.family ?? null,
  });
  return buttons.find((b) => b.action === "delete" || b.action === "undelete") ?? null;
}
