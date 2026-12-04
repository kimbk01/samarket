/**
 * 알림 1단계 — 알림음 주소 이동·DIPICK 알림음 칸 삭제·회원 설정 칸 이름/위치 (구조 확인).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MESSAGES } from "@/lib/i18n/messages";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("알림음 주소 (감사 2-1)", () => {
  it("새 주소가 알림음 화면을 그리고 옛 주소 2곳은 그리로 보낸다", () => {
    expect(read("app/admin/notifications/sounds/page.tsx")).toContain("<AdminNotificationDomainsSettings />");
    // 어드민 감사 9단계 L6: 옛 주소 이동은 next.config 이동 표 한 곳 (config/admin-legacy-redirects.json, 307)
    const rows = JSON.parse(read("config/admin-legacy-redirects.json")) as Array<{ source: string; destination: string; permanent: boolean }>;
    for (const old of ["/admin/settings/notifications", "/admin/order-notifications/settings"]) {
      expect(rows.find((r) => r.source === old)).toMatchObject({ destination: "/admin/notifications/sounds", permanent: false });
    }
  });

  it("개발자 문구 안내(SSOT·레거시·업로드 한도 나열)를 쓰지 않는다 (2-3)", () => {
    const table = read("components/admin/settings/AdminNotificationSoundSsotTable.tsx");
    expect(table).not.toContain("admin_notif_sound_ssot_intro");
    expect(table).not.toContain("admin_notif_sound_ssot_limits_hint");
    expect(table).not.toContain("admin_notif_sound_applied_badge");
    expect(table).not.toContain("admin_notif_sound_policy_repeat");
  });
});

describe("DIPICK 매장 알림 설정 (감사 6-1~6-3)", () => {
  it("저장해도 소리가 안 바뀌던 두 칸을 지우고 알림음 › 매장 사장님 링크 한 개", () => {
    const src = read("components/admin/stores/AdminStoreApplicationSettingsPage.tsx");
    expect(src).not.toContain("AdminGlobalAlertSoundSection");
    expect(src).not.toContain("/admin/settings/notifications");
    expect(src).toContain('href="/admin/notifications/sounds?tab=owner"');
  });
});

describe("회원 설정 「telRING 채팅·친구」 (감사 7-5)", () => {
  it("이름이 실제로 꺼지는 알림과 맞다", () => {
    expect(MESSAGES.ko.settings_notif_community_chat).toBe("telRING 채팅·친구");
    expect(MESSAGES.en.settings_notif_community_chat).toBe("telRING chats & friends");
  });

  it("LOUNGE 묶음에서 빠지고 「채팅 알림」 바로 아래, 저장 칸은 community_chat_enabled 그대로", () => {
    const src = read("components/my/settings/NotificationsSettingsContent.tsx");
    const chatRow = src.indexOf('label={t("notifications_chat")}');
    const moved = src.indexOf('testId="notif-row-community_chat_enabled"');
    const webPush = src.indexOf("<WebPushSettingsRow");
    expect(chatRow).toBeGreaterThan(0);
    expect(moved).toBeGreaterThan(chatRow);
    expect(moved).toBeLessThan(webPush);
    expect(src).toContain('toggleDomain("community_chat_enabled", next)');
    expect(src).not.toContain('{ key: "community_chat_enabled", labelKey: "settings_notif_community_chat" }');
  });
});
