import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BOTTOM_NAV_FIX_OFFSET_ABOVE_STATUS_BAR_CLASS,
  MAIN_SCROLL_PADDING_HOME_WITH_FLOAT_CLASS,
  MAIN_SCROLL_PADDING_WITH_BOTTOM_NAV_CLASS,
} from "@/lib/main-menu/bottom-nav-config";
import { MOIM_STICKY_FOOTER_KB_OFFSET_CLASS } from "@/components/moim/MoimStickyFooter";

/**
 * 설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §7-22 —
 * 탭 위 전체 폭 네트워크 상태 띠(32px)가 아래 고정 요소를 가리지 않게, 위치·여백 식에 띠 높이를 더한다.
 */
const BAR = "var(--network-status-bar-h,0px)";
const read = (p: string) => readFileSync(p, "utf8");

describe("네트워크 상태 띠 — 아래 고정 요소 가림 없음 (§7-22)", () => {
  it("셸 스크롤 본문 아래 여백 2종에 띠 높이가 들어간다", () => {
    expect(MAIN_SCROLL_PADDING_WITH_BOTTOM_NAV_CLASS).toContain(BAR);
    expect(MAIN_SCROLL_PADDING_HOME_WITH_FLOAT_CLASS).toContain(BAR);
  });

  it("친구 요청 카드·그룹 초대 팝업은 띠 높이를 더한 위치 클래스를 쓴다", () => {
    expect(BOTTOM_NAV_FIX_OFFSET_ABOVE_STATUS_BAR_CLASS).toContain(BAR);
    for (const f of [
      "components/community-messenger/GlobalIncomingFriendRequestHost.tsx",
      "components/community-messenger/MessengerIncomingGroupInvitePopup.tsx",
    ]) {
      const src = read(f);
      expect(src, f).toContain("BOTTOM_NAV_FIX_OFFSET_ABOVE_STATUS_BAR_CLASS");
      expect(src, f).not.toMatch(/\$\{BOTTOM_NAV_FIX_OFFSET_ABOVE_BOTTOM_CLASS\}/);
    }
  });

  it("토스트 위치 식에 띠 높이가 들어간다", () => {
    const css = read("app/dibay-overlay.css");
    const rule = css.match(/\.dibay-toast-stack \{[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain("var(--network-status-bar-h, 0px)");
  });

  it("모임 하단 버튼 줄 키보드 보정은 셸 여백(띠 높이 포함)과 같은 식", () => {
    expect(MOIM_STICKY_FOOTER_KB_OFFSET_CLASS).toContain(BAR);
  });

  it("배달 모집 첫 화면 높이 계산은 띠 높이를 빼고, 띠가 뜨고 걷힐 때 다시 잰다", () => {
    const src = read("components/delivery/launch/DeliveryRecruitingHeroLayout.tsx");
    expect(src).toContain('getPropertyValue("--network-status-bar-h")');
    expect(src).toMatch(/nav\.getBoundingClientRect\(\)\.top - statusBarPx/);
    expect(src).toContain('attributeFilter: ["data-network-notice"]');
  });
});
