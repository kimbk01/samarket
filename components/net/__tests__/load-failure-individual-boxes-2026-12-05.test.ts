import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * 설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §7-23 (개별 상자) —
 * 내용 없이 불러오기 실패한 고객 화면은 자체 문구·버튼 상자 대신 표준 실패 화면(`LoadFailureState`) 하나.
 * (구조 확인 — 문자열 대조)
 */
const read = (p: string) => readFileSync(p, "utf8");

const SURFACES: Array<{ file: string; oldCopy: string; retry: RegExp }> = [
  {
    file: "components/community/post-detail/CommunityCommentSection.tsx",
    oldCopy: "community_comments_load_error",
    retry: /<LoadFailureState compact onRetry=\{onRetryComments\}/,
  },
  {
    file: "components/philife/PhilifeHeaderNotificationInbox.tsx",
    oldCopy: "notif_inbox_error_failed",
    retry: /<LoadFailureState compact onRetry=\{\(\) => loadInbox\(true\)\}/,
  },
  {
    file: "components/community-messenger/room/phase2/CommunityMessengerRoomPhase2MessageTimeline.tsx",
    oldCopy: "cm_ui_timeline_load_failed",
    retry: /onRetry=\{vm\.retryTimelineLoad\}/,
  },
  {
    file: "components/mypage/MyStoreOrderDetailView.tsx",
    oldCopy: "{state.failed ? t(\"mypage_order_detail_load_failed\")",
    retry: /<LoadFailureState\s+compact\s+onRetry=\{\(\) => load\(\)\}\s+autoRetryTriggers=\{LOAD_FAILURE_RECONNECT_ONLY\}/,
  },
];

describe("개별 실패 상자 → LoadFailureState (§7-23)", () => {
  for (const { file, oldCopy, retry } of SURFACES) {
    it(file, () => {
      const src = read(file);
      expect(src).toContain('from "@/components/net/LoadFailureState"');
      expect(src).toMatch(retry);
      expect(src).not.toContain(oldCopy);
    });
  }

  it("주문 목록(내정보 밖) 오류 상자 → LoadFailureState, 다시 읽기 Promise 를 돌려준다", () => {
    const src = read("components/mypage/MyStoreOrdersView.tsx");
    expect(src).toMatch(/<LoadFailureState\s+onRetry=\{\(\) => load\(\)\}\s+detail=\{storeOrdersLoadFailureDetail\(errorKey, t\)\}\s+autoRetryTriggers=\{LOAD_FAILURE_RECONNECT_ONLY\}\s+testId="store-orders-load-failure"/);
    expect(src).not.toContain("space-y-2 rounded-ui-rect border ${FB_DIVIDER} bg-[color:var(--sol-box-bg)] px-4 py-4");
  });

  it("주문 목록은 조용한 새로고침 실패 때 보이던 목록을 지우지 않는다(silent 이면 error 로 바꾸지 않음)", () => {
    const src = read("components/mypage/MyStoreOrdersView.tsx");
    expect(src).toMatch(/if \(!silent\) setState\(\{ kind: "error", message: "network_error" \}\)/);
  });

  it("통합 검색: 칸별 「다시 시도」 대신 결과 전체 실패 1개, 결과가 있으면 실패 칸은 접는다", () => {
    const src = read("components/search/global/GlobalSearchView.tsx");
    expect(src).not.toMatch(/onClick=\{\(\) => retryDomain\("(community|trade|delivery|chat)"\)\}/);
    expect(src).toContain("const searchFailedWhole = showResults && allSettled && !anyHits && anyError;");
    expect(src).toMatch(/searchFailedWhole \? \(\s*<LoadFailureState onRetry=\{retryFailedDomains\}/);
    for (const st of ["communityStatus", "tradeStatus", "deliveryStatus", "chatStatus"]) {
      expect(src).toContain(`if (${st} === "error") return null;`);
    }
    // 다시 시도 = 실패한 칸만 다시 읽고, 끝날 때까지 버튼 자리 스피너(Promise)
    expect(src).toMatch(/\): Promise<void> => \{/);
    expect(src).toContain("return Promise.all(failed.map((d) => retryDomain(d)));");
  });
});
