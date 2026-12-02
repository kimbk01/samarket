/**
 * 사장님 유료 팝업 중간 종료 + 운영 사유면 남은 기간 비례 Cash 환급 — DB 함수 `admin_platform_popup_owner_end_with_refund`
 * (마이그레이션 20271201120000) 한 트랜잭션만 부른다. TS 는 금액을 계산·기록하지 않는다.
 * 다른 Cash 광고 종료(admin_delivery_ad_end_with_refund)와 같은 규칙: operator 만 환급 · owner/member/none = 0 · 키 1회.
 * 통합 조치 API(C1)의 「종료」와 제재 종료(sanction-end.ts)가 같이 쓴다.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { invalidatePlatformPopupCatalog } from "@/lib/platform-popup/load-popup-candidates";

export const ADMIN_PLATFORM_POPUP_OWNER_END_RPC = "admin_platform_popup_owner_end_with_refund" as const;

export type OwnerPopupEndFault = "operator" | "owner" | "member" | "none";

export function isOwnerPopupEndFault(v: unknown): v is OwnerPopupEndFault {
  return v === "operator" || v === "owner" || v === "member" || v === "none";
}

export type OwnerPopupEndResult =
  | {
      ok: true;
      preview: boolean;
      refundAmount: number;
      paidAmount: number;
      remainingSeconds: number;
      periodKnown: boolean;
      requestId: string | null;
    }
  | { ok: false; error: string; httpStatus: number };

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function statusFor(code: string): number {
  if (code === "not_found") return 404;
  if (code === "already_ended" || code === "already_deleted" || code === "illegal_transition") return 409;
  if (code === "forbidden") return 403;
  if (code === "rpc_missing") return 503;
  if (code === "rpc_failed") return 500;
  return 400;
}

async function adminEndOwnerPopupWithRefundImpl(
  sb: SupabaseClient,
  input: { campaignId: string; adminUserId: string; fault: OwnerPopupEndFault; reason: string; preview?: boolean }
): Promise<OwnerPopupEndResult> {
  if (!isOwnerPopupEndFault(input.fault)) return { ok: false, error: "fault_required", httpStatus: 400 };
  const reason = String(input.reason ?? "").trim();
  if (reason.length < 2) return { ok: false, error: "reason_required", httpStatus: 400 };
  const { data, error } = await sb.rpc(ADMIN_PLATFORM_POPUP_OWNER_END_RPC, {
    p_campaign_id: input.campaignId,
    p_admin: input.adminUserId,
    p_fault: input.fault,
    p_reason: reason,
    p_preview: input.preview === true,
  });
  if (error) {
    const missing =
      error.code === "PGRST202" || error.code === "42883" || /could not find the function/i.test(String(error.message ?? ""));
    const code = missing ? "rpc_missing" : "rpc_failed";
    return { ok: false, error: code, httpStatus: statusFor(code) };
  }
  const p = (data ?? null) as Record<string, unknown> | null;
  if (!p || p.ok !== true) {
    const raw = typeof p?.error === "string" ? p.error : "";
    const code = /^[a-z_]{1,64}$/.test(raw) ? raw : "rpc_failed";
    return { ok: false, error: code, httpStatus: statusFor(code) };
  }
  return {
    ok: true,
    preview: p.preview === true,
    refundAmount: num(p.refund_amount),
    paidAmount: num(p.paid_amount),
    remainingSeconds: num(p.remaining_seconds),
    periodKnown: p.period_known === true,
    requestId: typeof p.request_id === "string" ? p.request_id : null,
  };
}


/* 광고 감사 2026-12-01 후속 — 팝업 표를 바꾸는 경로: 끝나면 고객 조회용 공유 캐시를 비운다(성공·실패 모두 · 실패면 캐시만 새로 읽음) */

export async function adminEndOwnerPopupWithRefund(...args: Parameters<typeof adminEndOwnerPopupWithRefundImpl>): ReturnType<typeof adminEndOwnerPopupWithRefundImpl> {
  try {
    return await adminEndOwnerPopupWithRefundImpl(...args);
  } finally {
    invalidatePlatformPopupCatalog();
  }
}
