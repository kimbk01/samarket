/** @vitest-environment jsdom */
/**
 * 관리자 운영 알림음 판정 — 감사 SD1·SD2·SD6·SD7·SD8·SD10 (docs/audit/admin-full-audit-2026-12-03.md §5-1).
 * 고치기 전 같은 경우를 회원 GATE 2(`ingestAdminRowSound`)로 돌리면 5건 모두 SKIP 이었다(숨은 담당·포커스 없음·긴급 묶임·회원 소리 끔·통화 중).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetAdminOpsSoundRuntimeForTests,
  decideAdminOpsSound,
  ingestAdminOpsSound,
  runAsRelayedAdminOpsSignal,
} from "@/lib/admin/sound/admin-ops-sound-runtime";
import { __setAdminOpsLeaderForTests } from "@/lib/admin/sound/admin-ops-sound-leader";
import { syncNotificationSoundGateSnapshot } from "@/lib/notifications/notification-sound-gate-snapshot";
import { useCallStore } from "@/lib/community-messenger/stores/useCallStore";

const play = vi.fn();

function setDocument(visibility: "visible" | "hidden", focused: boolean) {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  document.hasFocus = () => focused;
}

describe("admin ops sound runtime", () => {
  beforeEach(() => {
    play.mockClear();
    __resetAdminOpsSoundRuntimeForTests({ play });
    __setAdminOpsLeaderForTests(true);
    setDocument("visible", true);
  });

  it("SD1·SD2 — 담당 탭이 숨어 있어도 울린다", () => {
    setDocument("hidden", false);
    expect(ingestAdminOpsSound({ sourceTable: "point_charge_requests", canonicalEventId: "a1" }).action).toBe("PLAY");
    expect(play).toHaveBeenCalledWith("settlement_charge_requested");
  });

  it("SD2 — 보이지만 다른 앱에 포커스가 있어도 울린다", () => {
    setDocument("visible", false);
    expect(ingestAdminOpsSound({ sourceTable: "reports", canonicalEventId: "r1" }).action).toBe("PLAY");
  });

  it("담당이 아닌 탭은 울리지 않는다 (탭 여러 개 → 1번)", () => {
    __setAdminOpsLeaderForTests(false);
    expect(ingestAdminOpsSound({ sourceTable: "reports", canonicalEventId: "r2" }).reason).toBe("SKIP_NOT_LEADER");
    expect(play).not.toHaveBeenCalled();
  });

  it("같은 행은 1번만", () => {
    expect(ingestAdminOpsSound({ sourceTable: "reports", canonicalEventId: "r3" }).action).toBe("PLAY");
    expect(ingestAdminOpsSound({ sourceTable: "reports", canonicalEventId: "r3" }).reason).toBe("SKIP_ALREADY_CONSUMED");
  });

  it("SD6 — 2.5초 안 긴급은 묶지 않는다, 보통은 묶는다", () => {
    const t = 1_000_000;
    expect(decideAdminOpsSound({ sourceTable: "point_charge_requests", canonicalEventId: "p1", now: t }).action).toBe("PLAY");
    expect(decideAdminOpsSound({ sourceTable: "reports", canonicalEventId: "p2", now: t + 500 }).reason).toBe("SKIP_COALESCED");
    expect(decideAdminOpsSound({ sourceTable: "delivery_operation_alert_events", canonicalEventId: "c1", now: t + 600 }).action).toBe("PLAY");
    expect(decideAdminOpsSound({ sourceTable: "delivery_operation_alert_events", canonicalEventId: "c2", now: t + 700 }).action).toBe("PLAY");
    expect(decideAdminOpsSound({ sourceTable: "reports", canonicalEventId: "p3", now: t + 2_600 }).action).toBe("PLAY");
  });

  it("SD7 — 회원 「앱 안 알림음 끄기」는 관리자 운영 알림에 걸리지 않는다", () => {
    syncNotificationSoundGateSnapshot({
      userNotificationSettings: {
        trade_chat_enabled: true,
        community_chat_enabled: true,
        order_enabled: true,
        store_enabled: true,
        sound_enabled: false,
        vibration_enabled: true,
      },
      activeTradeChatRoomId: null,
      activeCommunityChatRoomId: null,
      activeGroupChatRoomId: null,
      isWindowFocused: false,
    });
    expect(ingestAdminOpsSound({ sourceTable: "reports", canonicalEventId: "m1" }).action).toBe("PLAY");
  });

  it("SD8 — 관리자가 통화 중이어도 긴급 운영 알림은 울린다", () => {
    useCallStore.setState({ callStatus: "active" } as never);
    expect(ingestAdminOpsSound({ sourceTable: "delivery_operation_alert_events", canonicalEventId: "c9" }).action).toBe("PLAY");
    useCallStore.setState({ callStatus: "idle" } as never);
  });

  it("SD10 — 다시 대기로 돌아온 건은 새 식별값이면 다시 울린다", () => {
    expect(ingestAdminOpsSound({ sourceTable: "reports", canonicalEventId: "r5" }).action).toBe("PLAY");
    expect(
      decideAdminOpsSound({ sourceTable: "reports", canonicalEventId: "r5:reopen:2026-12-03T10:00:00Z", now: Date.now() + 10_000 }).action
    ).toBe("PLAY");
  });

  it("정책에 없는 표·주문·문의 스레드는 울리지 않는다 (SD11)", () => {
    expect(ingestAdminOpsSound({ sourceTable: "store_orders", canonicalEventId: "o1" }).reason).toBe("SKIP_ADMIN_INFORMATIONAL");
    expect(ingestAdminOpsSound({ sourceTable: "inquiry_threads", canonicalEventId: "q1" }).reason).toBe("SKIP_ADMIN_INFORMATIONAL");
  });

  it("재감사 4 — 다른 탭이 중계해 준 신호로는 소리를 내지 않는다(교대 순간 2번 울림 방지)", () => {
    let d: ReturnType<typeof ingestAdminOpsSound> | null = null;
    runAsRelayedAdminOpsSignal(() => {
      d = ingestAdminOpsSound({ sourceTable: "delivery_operation_alert_events", canonicalEventId: "rel1" });
    });
    expect(d!.reason).toBe("SKIP_NOT_LEADER");
    expect(play).not.toHaveBeenCalled();
    expect(ingestAdminOpsSound({ sourceTable: "delivery_operation_alert_events", canonicalEventId: "rel2" }).action).toBe("PLAY");
  });

  it("식별값 없으면 건너뜀", () => {
    expect(ingestAdminOpsSound({ sourceTable: "reports", canonicalEventId: " " }).reason).toBe("SKIP_NO_IDENTITY");
  });
});
