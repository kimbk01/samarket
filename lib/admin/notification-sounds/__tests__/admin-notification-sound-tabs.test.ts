/**
 * 알림 1단계 — 알림음 탭 분류 · 「적용」 칸 판정 · 기기 기본음/업로드 대기 표시 (감사 2-2·2-4, 휴대폰 반영 표).
 */
import { describe, expect, it } from "vitest";
import {
  adminSoundApplyCell,
  adminSoundCurrentFile,
  adminSoundGroupForEvent,
  adminSoundSelection,
  adminSoundShowsRepeat,
  adminSoundTabForEvent,
  adminSoundVolumeControl,
  ADMIN_CALL_RING_SECONDS,
  parseAdminSoundTab,
} from "@/lib/admin/notification-sounds/admin-notification-sound-tabs";
import { adminNotifS1SoundsMessages } from "@/lib/i18n/catalog/admin-notif-s1-sounds";

describe("탭 = 듣는 사람", () => {
  it("통화 도메인은 audience 와 상관없이 통화 탭", () => {
    expect(adminSoundTabForEvent({ domain: "call_voice", audience: "receiver" })).toBe("call");
    expect(adminSoundTabForEvent({ domain: "call_video", audience: "sender" })).toBe("call");
    expect(adminSoundTabForEvent({ domain: "call_voice", audience: "user" })).toBe("call");
  });

  it("관리자 묶음에 섞여 있던 회원 공지 11종은 회원 앱, 신고 접수만 운영 관리자 (2-2)", () => {
    expect(adminSoundTabForEvent({ domain: "admin", audience: "user" })).toBe("member");
    expect(adminSoundGroupForEvent({ domain: "admin", audience: "user" })).toBe("notice");
    // 2단계 — 회원 공지성 소리 3묶음 (소리 키는 항목마다 그대로)
    expect(adminSoundGroupForEvent({ domain: "admin", audience: "user", event_key: "admin_notice_received" })).toBe("notice");
    expect(adminSoundGroupForEvent({ domain: "admin", audience: "user", event_key: "item_campaign_system" })).toBe("notice");
    expect(adminSoundGroupForEvent({ domain: "admin", audience: "user", event_key: "item_campaign_marketing" })).toBe("benefit");
    expect(adminSoundGroupForEvent({ domain: "admin", audience: "user", event_key: "item_support_reply" })).toBe("support");
    expect(adminSoundGroupForEvent({ domain: "admin", audience: "user", event_key: "item_chat_report_sanction" })).toBe("support");
    expect(adminSoundTabForEvent({ domain: "admin", audience: "admin" })).toBe("admin");
  });

  it("「충전 요청 (관리자)」는 사장님 정산 묶음이 아니라 운영 관리자 탭 (2-2)", () => {
    expect(adminSoundTabForEvent({ domain: "settlement", audience: "admin" })).toBe("admin");
    expect(adminSoundTabForEvent({ domain: "settlement", audience: "owner" })).toBe("owner");
    expect(adminSoundGroupForEvent({ domain: "settlement", audience: "owner" })).toBe("owner_settlement");
    expect(adminSoundGroupForEvent({ domain: "delivery_owner", audience: "owner" })).toBe("owner_order");
  });

  it("나머지는 회원 앱 — 묶음은 회원 설정 이름", () => {
    expect(adminSoundGroupForEvent({ domain: "messenger_direct", audience: "receiver" })).toBe("chat");
    expect(adminSoundGroupForEvent({ domain: "messenger_group", audience: "receiver" })).toBe("chat");
    expect(adminSoundGroupForEvent({ domain: "trade", audience: "user" })).toBe("trade");
    expect(adminSoundGroupForEvent({ domain: "delivery_user", audience: "receiver" })).toBe("order");
    expect(adminSoundGroupForEvent({ domain: "community", audience: "receiver" })).toBe("community");
    expect(adminSoundGroupForEvent({ domain: "system", audience: "user" })).toBe("system");
  });

  it("주소 ?tab= 값 — 모르는 값은 회원 앱", () => {
    expect(parseAdminSoundTab("owner")).toBe("owner");
    expect(parseAdminSoundTab("call")).toBe("call");
    expect(parseAdminSoundTab("nope")).toBe("member");
    expect(parseAdminSoundTab(null)).toBe("member");
  });
});

describe("「적용」 칸 = 감사 휴대폰 반영 표", () => {
  it("켜짐 + 파일 → 앱 안 ✓ · Android ✓ · iPhone 기본음", () => {
    expect(adminSoundApplyCell({ tab: "member", enabled: true, source: "custom" })).toEqual({
      app: "on",
      android: "on",
      iphone: "default",
    });
    expect(adminSoundApplyCell({ tab: "owner", enabled: true, source: "dibay" })).toEqual({
      app: "on",
      android: "on",
      iphone: "default",
    });
  });

  it("꺼짐 → 앱 안 무음 · Android 무음(진동 없음) · iPhone 무음 (3단계 3-1: 서버 soundMode silent)", () => {
    for (const tab of ["member", "owner"] as const) {
      expect(adminSoundApplyCell({ tab, enabled: false, source: "custom" })).toEqual({
        app: "silent",
        android: "silent_no_vibrate",
        iphone: "silent",
      });
    }
  });

  it("관리자 탭 꺼짐 → 휴대폰은 무음이되 긴급 업무는 소리 (D-Q7)", () => {
    expect(adminSoundApplyCell({ tab: "admin", enabled: false, source: "dibay" })).toEqual({
      app: "silent",
      android: "silent_except_urgent",
      iphone: "silent_except_urgent",
    });
  });

  it("기기 기본음 → 앱 안 무음 · Android 기기 기본음 · iPhone 기본음", () => {
    expect(adminSoundApplyCell({ tab: "admin", enabled: true, source: "device" })).toEqual({
      app: "silent",
      android: "device_default",
      iphone: "default",
    });
  });

  it("통화 탭 — iPhone: 켜짐은 iPhone 소리 이름이 없으면 시스템 벨·있으면 그 소리, 꺼짐은 무음 · 반복 칸 없음", () => {
    expect(adminSoundApplyCell({ tab: "call", enabled: true, source: "custom" }).iphone).toBe("system_ring");
    expect(adminSoundApplyCell({ tab: "call", enabled: true, source: "custom", iosSoundName: "dibay_ring.caf" }).iphone).toBe("on");
    expect(adminSoundApplyCell({ tab: "call", enabled: false, source: "custom" })).toEqual({
      app: "silent",
      android: "silent",
      iphone: "silent",
    });
    expect(adminSoundShowsRepeat("call", true)).toBe(false);
    expect(adminSoundShowsRepeat("owner", true)).toBe(true);
    expect(adminSoundShowsRepeat("member", false)).toBe(false);
  });
});

describe("기기 기본음 · 업로드 대기 표시", () => {
  it("기기 기본음 행은 이전 파일 이름이 아니라 「기기 기본음」, 미리듣기 끔", () => {
    expect(adminSoundCurrentFile({ actual: "device", awaitingUpload: false })).toEqual({
      kind: "device",
      canPreview: false,
    });
    expect(adminSoundCurrentFile({ actual: "custom", awaitingUpload: false })).toEqual({
      kind: "file",
      canPreview: true,
    });
  });

  it("「올린 파일」을 업로드 전에 눌러도 DIBAY 기본음으로 튀지 않고 업로드 대기", () => {
    expect(adminSoundSelection("dibay", true)).toEqual({ shown: "custom", awaitingUpload: true });
    expect(adminSoundCurrentFile({ actual: "dibay", awaitingUpload: true })).toEqual({
      kind: "awaiting",
      canPreview: false,
    });
    // 이미 올린 파일이 있으면 대기 아님
    expect(adminSoundSelection("custom", true)).toEqual({ shown: "custom", awaitingUpload: false });
    expect(adminSoundSelection("dibay", false)).toEqual({ shown: "dibay", awaitingUpload: false });
  });
});

describe("4단계 — 통화 탭 볼륨·벨 시간", () => {
  it("통화 수신 행: 슬라이더 하한 20%, 통화 벨 안내", () => {
    expect(adminSoundVolumeControl("call", "call_incoming_voice")).toEqual({ kind: "slider", min: 0.2, hint: "call_ring" });
    expect(adminSoundVolumeControl("call", "call_incoming_video")).toEqual({ kind: "slider", min: 0.2, hint: "call_ring" });
  });

  it("발신 연결음 행: 슬라이더 없음(수신 볼륨을 따른다)", () => {
    expect(adminSoundVolumeControl("call", "call_outgoing_voice")).toEqual({ kind: "follows_incoming" });
    expect(adminSoundVolumeControl("call", "call_outgoing_video")).toEqual({ kind: "follows_incoming" });
  });

  it("부재중·종료·거절 신호와 다른 탭: 하한 0, 앱 안 안내(기존 그대로)", () => {
    for (const key of ["call_missed", "call_ended", "call_rejected"]) {
      expect(adminSoundVolumeControl("call", key)).toEqual({ kind: "slider", min: 0, hint: "in_app" });
    }
    expect(adminSoundVolumeControl("member", "trade_chat_message_received")).toEqual({ kind: "slider", min: 0, hint: "in_app" });
  });

  it("벨 시간 30초 고정", () => {
    expect(ADMIN_CALL_RING_SECONDS).toBe(30);
  });

  it("통화 탭 반복 칸 없음(수신 벨도)", () => {
    expect(adminSoundShowsRepeat("call", true)).toBe(false);
    expect(adminSoundShowsRepeat("call", false)).toBe(false);
  });

  it("안내 문구는 설치된 앱 기준 — 새 빌드 기능(Android 비율·iPhone 맞춤 벨)을 단정하지 않는다", () => {
    const ko = adminNotifS1SoundsMessages.ko as Record<string, string>;
    const en = adminNotifS1SoundsMessages.en as Record<string, string>;
    for (const dict of [ko, en]) {
      const hint = dict.admin_notif_snd_volume_call_hint ?? "";
      expect(hint).not.toMatch(/새 앱|최신|new app|latest/i);
    }
    expect(ko.admin_notif_snd_call_ring_time).toContain("{seconds}");
    expect(en.admin_notif_snd_call_ring_time).toContain("{seconds}");
  });
});
