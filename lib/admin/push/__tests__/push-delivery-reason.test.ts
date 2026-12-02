/**
 * 알림 1단계 — 푸시 기기 「실패 이유」 한국어 표 (감사 3-2). 값은 운영 DB 최근 실제 응답 모양.
 */
import { describe, expect, it } from "vitest";
import { pushDeliveryReason } from "@/lib/admin/push/push-delivery-reason";

describe("pushDeliveryReason", () => {
  it("보낸 줄은 이유 없음", () => {
    expect(pushDeliveryReason("sent", {})).toEqual({ code: "none", raw: null });
  });

  it("실패 — 기기 등록 끝남 · 맞지 않음 · 연결 끊김", () => {
    expect(pushDeliveryReason("failed", { code: "NOT_FOUND", error: "NotRegistered" }).code).toBe("expired");
    expect(pushDeliveryReason("failed", { error: '{"reason":"Unregistered"}' }).code).toBe("expired");
    expect(pushDeliveryReason("failed", { error: '{"reason":"BadDeviceToken"}' }).code).toBe("invalid");
    expect(pushDeliveryReason("failed", { error: '{"reason":"DeviceTokenNotForTopic"}' }).code).toBe("invalid");
    expect(pushDeliveryReason("failed", { error: "The pending stream has been canceled (caused by: )" }).code).toBe(
      "temporary"
    );
  });

  it("건너뜀 — 기기 없음 · 회원 설정 꺼짐 · 통화 경로 · 서버 설정", () => {
    expect(pushDeliveryReason("skipped", { reason: "no_active_targets" }).code).toBe("no_device");
    expect(pushDeliveryReason("skipped", { reason: "user_settings_gate" }).code).toBe("member_off");
    expect(pushDeliveryReason("skipped", { reason: "ios_call_alert_callkit_owned" }).code).toBe("call_route");
    expect(pushDeliveryReason("skipped", { reason: "voip_reserved_for_call_push" }).code).toBe("call_route");
    expect(pushDeliveryReason("skipped", { reason: "fcm_not_configured" }).code).toBe("server_config");
  });

  it("모르는 값은 기타 + 원문", () => {
    expect(pushDeliveryReason("skipped", { reason: "something_new" })).toEqual({ code: "other", raw: "something_new" });
    expect(pushDeliveryReason("failed", { error: "weird" })).toEqual({ code: "other", raw: "weird" });
  });
});
