/**
 * 알림 1단계 — 푸시 기기 화면 「실패 이유」 (표시 전용, 발송·재시도 판단과 무관).
 * 실패(failed) 분류는 알림 보내기 상세와 같은 `classifyPushFailure` 를 쓴다.
 * 건너뜀(skipped)은 `provider_response.reason` — 운영 DB 최근 30일 실제 값(2026-12-02 조회)을 기준으로 묶었다.
 * 모르는 값은 「기타」 + 원문.
 */
import { classifyPushFailure } from "@/lib/admin/notification-campaigns/campaign-push-failure-breakdown";

export type PushDeliveryReasonCode =
  | "none"
  | "expired"
  | "invalid"
  | "temporary"
  | "no_device"
  | "member_off"
  | "call_route"
  | "server_config"
  | "other";

export type PushDeliveryReason = { code: PushDeliveryReasonCode; raw: string | null };

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

export function pushDeliveryReason(status: string, providerResponse: unknown): PushDeliveryReason {
  const st = String(status ?? "").trim().toLowerCase();
  if (st === "failed") {
    const c = classifyPushFailure(providerResponse);
    if (c.reason === "expired_token") return { code: "expired", raw: null };
    if (c.reason === "invalid_token") return { code: "invalid", raw: null };
    if (c.reason === "temporary") return { code: "temporary", raw: null };
    return { code: "other", raw: c.detail || null };
  }
  if (st === "skipped") {
    const reason = String(obj(providerResponse).reason ?? "").trim();
    if (reason === "no_active_targets") return { code: "no_device", raw: null };
    if (reason === "user_settings_gate") return { code: "member_off", raw: null };
    if (/^(ios_call_|ios_voip_|voip_|call_)/.test(reason)) return { code: "call_route", raw: null };
    if (/_not_configured$/.test(reason)) return { code: "server_config", raw: null };
    return { code: "other", raw: reason || null };
  }
  return { code: "none", raw: null };
}
