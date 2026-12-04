import { adminPermissionKeyAllowed } from "@/lib/admin/access/admin-permission-implication";
// @vitest-environment jsdom
/**
 * 재감사 v2 §6-3·§6-4·§6-8·§5-1·§5-3 — 알림음 보조 모듈 (docs/audit/admin-reaudit-fix-design-2026-12-04.md §5·§6).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/get-current-user", () => ({ getCurrentUser: () => ({ id: "admin-1" }) }));
const invalidated: string[] = [];
vi.mock("@/lib/notifications/fetch-admin-notification-preferences-client", () => ({
  ADMIN_OPS_SOUND_PREFERENCE_CHANGED: "samarket:admin-ops-sound-preference-changed",
  invalidateAdminNotificationPreferencesFlight: (uid: string) => invalidated.push(uid),
}));

import { ADMIN_ACTION_QUEUE_REGISTRY } from "@/lib/admin/admin-action-queue-registry";
import { isAdminSoundEligible } from "@/lib/notifications/admin-notification-sound-policy";
import { adminOpsQueueCategoryKeysForTable, adminOpsSoundPermitted } from "@/lib/admin/sound/admin-ops-sound-permission";
import {
  ADMIN_OPS_SOUND_PREFERENCE_REV_KEY,
  notifyAdminOpsSoundPreferenceChanged,
  subscribeAdminOpsSoundPreferenceChanged,
} from "@/lib/admin/sound/admin-ops-sound-preference-sync";
import { createAdminServerClock, isBeforeShellMount } from "@/lib/admin/sound/admin-ops-server-clock";
import { adminSharedPollDue, openAdminCrossTabResultShare } from "@/lib/admin/sound/admin-cross-tab-result-share";

const SOUND_TABLES = [
  "store_point_charge_requests",
  "point_charge_requests",
  "feed_ad_requests",
  "reports",
  "store_reports",
  "community_reports",
  "stores",
  "member_admin_note_threads",
  "platform_admin_inquiries",
  "support_messages",
  "business_cash_charge_requests",
  "delivery_operation_alert_events",
];

afterEach(() => {
  invalidated.length = 0;
});

describe("§6-4 — 소리·안내 권한 거름 = 종 숫자와 같은 정의(처리 대기 레지스트리)", () => {
  it("광고 권한만 있는 관리자: 거래글 신고·매장 포인트 충전 소리 없음, 거래 회원 신고·배달 경고(관리자 전원 칸)는 울림", () => {
    const adsOnly = { role: "admin", permissions: ["ads"] };
    // 신고 표는 행의 대상 종류로 칸을 고른다 — 거래글 신고는 거래 권한, 피드 광고 신고는 광고 권한(신고 대상 등록부)
    expect(adminOpsSoundPermitted("reports", adsOnly, { target_type: "product" })).toBe(false);
    // 거래 회원 신고 = Owner 결정 O-2(거래 신고 화면·API 관리자 전원) → 칸·소리도 관리자 전원 (2026-12-05)
    expect(adminOpsSoundPermitted("reports", adsOnly, { target_type: "user" })).toBe(true);
    expect(adminOpsSoundPermitted("reports", adsOnly, { target_type: "feed_ad" })).toBe(true);
    // 등록부가 세지 않는 대상은 종 숫자에도 없으므로 누구에게도 소리 없음
    expect(adminOpsSoundPermitted("reports", { role: "super_admin", permissions: [] }, { target_type: "unknown_kind" })).toBe(false);
    expect(adminOpsSoundPermitted("store_point_charge_requests", adsOnly)).toBe(false);
    expect(adminOpsSoundPermitted("support_messages", adsOnly)).toBe(false);
    expect(adminOpsSoundPermitted("delivery_operation_alert_events", adsOnly)).toBe(true);
    expect(adminOpsSoundPermitted("reports", { role: "admin", permissions: ["reports"] }, { target_type: "product" })).toBe(true);
    expect(adminOpsSoundPermitted("reports", { role: "super_admin", permissions: [] })).toBe(true);
    /** 권한을 모르면 막지 않는다 */
    expect(adminOpsSoundPermitted("reports", null)).toBe(true);
  });

  it("재발 방지 — 소리 나는 표는 전부 레지스트리 칸에 닿는다(권한 정의를 따로 두지 않음)", () => {
    for (const t of SOUND_TABLES) {
      expect(isAdminSoundEligible(t)).toBe(true);
      expect(adminOpsQueueCategoryKeysForTable(t).length, t).toBeGreaterThan(0);
    }
    /** 레지스트리의 권한과 그대로 같다 */
    for (const def of ADMIN_ACTION_QUEUE_REGISTRY) {
      if (!def.requiredPermission) continue;
      for (const src of def.sources) {
        const others = ADMIN_ACTION_QUEUE_REGISTRY.filter((d) => d.sources.includes(src));
        if (others.some((d) => d.requiredPermission == null)) continue;
        // 화면 키 + (있으면) 처리 키 — 병합 전 재감사 5 (`adminQueueCategoryPermitted`)
        const allowedSets = others.map((d) => [d.requiredPermission!, ...(d.processPermission ? [d.processPermission] : [])]);
        expect(adminOpsSoundPermitted(src, { role: "admin", permissions: ["__none__"] }), src).toBe(false);
        for (const keys of allowedSets) {
          expect(adminOpsSoundPermitted(src, { role: "admin", permissions: keys }), `${src}:${keys.join("+")}`).toBe(true);
          if (keys.length > 1) {
            for (const k of keys) {
              // 키 하나만: 나머지 키를 함의할 때만 받음 (예: 예전 point = finance 인정)
              const expected = keys.every((need) => adminPermissionKeyAllowed([k], need));
              expect(adminOpsSoundPermitted(src, { role: "admin", permissions: [k] }), `${src}:${k} only`).toBe(expected);
            }
          }
        }
      }
    }
  });
});

describe("§6-3 — 「업무 알림 소리」 변경을 다른 탭에 전파", () => {
  it("다른 탭이 바꾼 storage 신호로 다시 읽는다(같은 rev 는 1번)", () => {
    const got: number[] = [];
    const off = subscribeAdminOpsSoundPreferenceChanged(() => got.push(1));
    window.dispatchEvent(new StorageEvent("storage", { key: ADMIN_OPS_SOUND_PREFERENCE_REV_KEY, newValue: "r1" }));
    window.dispatchEvent(new StorageEvent("storage", { key: ADMIN_OPS_SOUND_PREFERENCE_REV_KEY, newValue: "r1" }));
    window.dispatchEvent(new StorageEvent("storage", { key: "other", newValue: "x" }));
    expect(got).toEqual([1]);
    expect(invalidated).toEqual(["admin-1"]);
    off();
  });

  it("저장한 탭은 같은 창 이벤트로 바로, 다른 탭에는 storage 표시값을 남긴다", () => {
    const got: number[] = [];
    const off = subscribeAdminOpsSoundPreferenceChanged(() => got.push(1));
    notifyAdminOpsSoundPreferenceChanged();
    expect(got).toEqual([1]);
    expect(localStorage.getItem(ADMIN_OPS_SOUND_PREFERENCE_REV_KEY)).toBeTruthy();
    off();
  });
});

describe("§6-8 — 서버 시각 기준 비교", () => {
  it("PC 시계가 서버보다 20초 빨라도, 틀이 열린 뒤 만든 행은 막지 않는다", () => {
    const mountClient = 1_000_000_000_000;
    const skew = 20_000;
    const clock = createAdminServerClock();
    /** 첫 종 응답: 요청 가운데(PC) = mountClient+500, 서버 시각 = 그보다 20초 늦음 */
    clock.observe(new Date(mountClient + 500 - skew).toISOString(), mountClient, mountClient + 1_000);
    /** 틀이 열리고 2초 뒤 서버가 만든 행 */
    const rowCreated = new Date(mountClient - skew + 2_000).toISOString();
    /** 예전 비교(서버 시각 vs PC 시각)라면 막혔다 — 기준이 서버 시각이어야 하는 이유 */
    expect(Date.parse(rowCreated) < mountClient - 15_000).toBe(true);
    expect(isBeforeShellMount(rowCreated, clock.toServer(mountClient))).toBe(false);
    /** 정말 오래된 행은 그대로 막는다 */
    expect(isBeforeShellMount(new Date(mountClient - skew - 60_000).toISOString(), clock.toServer(mountClient))).toBe(true);
  });

  it("서버 시각을 아직 모르면 막지 않는다", () => {
    expect(isBeforeShellMount(new Date(0).toISOString(), null)).toBe(false);
  });
});

describe("§5-1·§5-3 — 탭 사이 조회 결과 나눠 주기", () => {
  function bus() {
    const chans = new Set<{ name: string; ls: Set<(ev: MessageEvent) => void> }>();
    return (name: string) => {
      const me = { name, ls: new Set<(ev: MessageEvent) => void>() };
      chans.add(me);
      return {
        postMessage: (data: unknown) => {
          for (const c of chans) if (c !== me && c.name === name) c.ls.forEach((l) => l({ data } as MessageEvent));
        },
        addEventListener: (_t: string, l: (ev: MessageEvent) => void) => me.ls.add(l),
        removeEventListener: (_t: string, l: (ev: MessageEvent) => void) => me.ls.delete(l),
        close: () => chans.delete(me),
      } as unknown as BroadcastChannel;
    };
  }

  it("한 탭 결과를 다른 탭 N개가 받는다(보낸 탭은 자기 결과를 다시 받지 않음)", () => {
    const b = bus();
    const sender = openAdminCrossTabResultShare<{ n: number }>("c", b);
    const others = [1, 2, 3].map(() => openAdminCrossTabResultShare<{ n: number }>("c", b));
    const got: number[] = [];
    const selfGot: number[] = [];
    sender.listen((m) => selfGot.push(m.payload.n));
    for (const o of others) o.listen((m) => got.push(m.payload.n));
    sender.post("k", { n: 7 }, 123);
    expect(got).toEqual([7, 7, 7]);
    expect(selfGot).toEqual([]);
  });

  it("주기 안에 받은 결과가 있으면 주기 조회를 건너뛴다", () => {
    expect(adminSharedPollDue({ now: 20_000, lastResultAt: 10_000, intervalMs: 15_000 })).toBe(false);
    expect(adminSharedPollDue({ now: 24_500, lastResultAt: 10_000, intervalMs: 15_000 })).toBe(true);
    expect(adminSharedPollDue({ now: 30_000, lastResultAt: 0, intervalMs: 15_000 })).toBe(true);
  });
});
