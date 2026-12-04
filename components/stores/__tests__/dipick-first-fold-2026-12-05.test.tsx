// @vitest-environment jsdom
/**
 * DIPICK 하단 탭 진입 — 단계마다 같은 모양 (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` §3-1 D1~D5 ·
 * Owner 「승인, 구현」 2026-12-05). 각 시험은 고치기 전 코드에서 실패한다(「구조 확인」 표시는 소스 문자열 확인).
 * - D1: 주소 문지기 확인 중 빈 상자(실기 12-05 00:33 PHT 빈 화면 약 0.15초, 복귀 새로고침 뒤 모듈 기억 사라짐)
 * - D2: 모집 중 자리 = 초록 상자 하나(안내 띠·흐린 판·카드 자리 없음)
 * - D3·D4: 배달 지역 아님·비회원 자리 없음
 * - D5: 매장 카드 자리에 선반 제목 줄 자리 없음(목록이 오며 32.4px 내려감)
 */
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeStoredStoresHomeBoardHeight } from "@/lib/stores/stores-home-first-fold-memory";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let pathname = "/stores";
let membership: { status: "checking" | "guest" | "member"; profile?: { id: string } } = { status: "checking" };
let currentUserId: string | null = null;
const fetchCalls: string[] = [];
let resolveFetch: ((v: unknown) => void) | null = null;

vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }),
}));
vi.mock("@/hooks/use-client-membership-state", () => ({
  useClientMembershipState: () => membership,
}));
vi.mock("@/lib/auth/get-current-user", () => ({
  getCurrentUser: () => (currentUserId ? { id: currentUserId } : null),
}));
vi.mock("@/components/addresses/MandatoryAddressGate", () => ({
  SAMARKET_ADDRESSES_UPDATED_EVENT: "samarket:addresses-updated",
}));
vi.mock("@/lib/auth/require-auth-action", () => ({ requireAuthAction: () => {} }));
vi.mock("@/lib/delivery/launch/use-delivery-store-owner-entry", () => ({
  useDeliveryStoreOwnerEntry: () => null,
  useRememberedDeliveryStoreOwnerEntry: () => null,
}));
vi.mock("@/lib/addresses/fetch-address-defaults-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/addresses/fetch-address-defaults-client")>(
    "@/lib/addresses/fetch-address-defaults-client"
  );
  return {
    ...actual,
    fetchAddressDefaultsSnapshot: (opts?: { caller?: string }) => {
      fetchCalls.push(opts?.caller ?? "");
      return new Promise((resolve) => {
        resolveFetch = resolve;
      });
    },
  };
});

import {
  DeliveryRoutableAddressGate,
  resetDeliveryRoutableAddressGateCacheForTests,
} from "@/components/addresses/DeliveryRoutableAddressGate";
import { StoresHubFirstFold } from "@/components/stores/home/hub/StoresHubFirstFold";
import { StoresHomeFeedCardsPlaceholder } from "@/components/layout/hub-skeleton-parts";
import {
  invalidateAddressDefaultsSnapshotCache,
  seedAddressDefaultsSnapshotCache,
} from "@/lib/addresses/fetch-address-defaults-client";
import {
  deliveryRoutableGateVerdictFromSnapshot,
  peekDeliveryRoutableGateVerdict,
} from "@/lib/delivery/delivery-routable-gate-verdict";

const read = (p: string) => readFileSync(p, "utf8");
const GATE_KEY = "dibay:delivery-routable-gate:v1";
const ROUTABLE_MASTER = { id: "a1", latitude: 14.55, longitude: 121.02, canonicalLguId: "1381300000", countryCode: "PH" };

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  pathname = "/stores";
  membership = { status: "checking" };
  /** 확인 중 시험은 회원 기기(로그인 쿠키 있음) — 쿠키가 없으면 첫 화면 자리가 손님 카드다(재감사 측정 DIPICK) */
  document.cookie = "sb-test-auth-token=x; path=/";
  currentUserId = null;
  fetchCalls.length = 0;
  resolveFetch = null;
  window.localStorage.clear();
  window.sessionStorage.clear();
  invalidateAddressDefaultsSnapshotCache();
  resetDeliveryRoutableAddressGateCacheForTests();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

async function render(node: React.ReactNode) {
  await act(async () => {
    root.render(node);
  });
}

describe("D1 — 주소 문지기 확인 중에 빈 상자 없음", () => {
  it("복귀 새로고침 뒤(모듈 기억 없음) 마지막 판정이 저장돼 있으면 첫 그림부터 본문", async () => {
    window.sessionStorage.setItem(GATE_KEY, JSON.stringify({ uid: null, verdict: "pass" }));
    await render(
      <DeliveryRoutableAddressGate>
        <div data-testid="hub" />
      </DeliveryRoutableAddressGate>
    );
    expect(host.querySelector('[data-testid="hub"]')).not.toBeNull();
    expect(host.innerHTML).not.toContain("min-h-[40vh]");
    /** 그래도 다시 판정한다 */
    expect(fetchCalls).toEqual(["delivery_routable_gate"]);
  });

  it("판정 재료가 없으면 /stores 는 빈 상자 대신 DIPICK 첫 화면 자리", async () => {
    await render(
      <DeliveryRoutableAddressGate>
        <div data-testid="hub" />
      </DeliveryRoutableAddressGate>
    );
    expect(host.querySelector('[data-testid="hub"]')).toBeNull();
    expect(host.querySelector("[data-stores-hub-first-fold]")).not.toBeNull();
    expect(host.innerHTML).toContain("data-delivery-home-board-skeleton");
    expect(host.innerHTML).not.toContain("min-h-[40vh]");
  });

  it("배달 하위 화면은 예전 그대로(빈 자리 + 늦은 스피너)", async () => {
    pathname = "/stores/browse/restaurant";
    await render(
      <DeliveryRoutableAddressGate>
        <div data-testid="hub" />
      </DeliveryRoutableAddressGate>
    );
    expect(host.innerHTML).toContain("min-h-[40vh]");
    expect(host.querySelector("[data-stores-hub-first-fold]")).toBeNull();
  });

  it("이번 실행 주소 스냅샷(헤더와 같은 캐시)이 있으면 그것으로 바로 판정", async () => {
    seedAddressDefaultsSnapshotCache({
      ok: true,
      status: 200,
      defaults: { master: { ...ROUTABLE_MASTER, latitude: null, longitude: null } },
      neighborhoodFromLife: null,
    });
    await render(
      <DeliveryRoutableAddressGate>
        <div data-testid="hub" />
      </DeliveryRoutableAddressGate>
    );
    expect(host.querySelector('[data-testid="hub"]')).toBeNull();
    expect(host.innerHTML).not.toContain("data-stores-hub-first-fold");
    expect(host.querySelector("a")?.getAttribute("href") ?? "").toContain("addresses");
  });

  it("판정은 회원 id 와 함께 저장 — 다른 계정 판정은 쓰지 않음, id 를 모르면 계정 무관 판정", async () => {
    window.sessionStorage.setItem(GATE_KEY, JSON.stringify({ uid: "user-a", verdict: "pass" }));
    expect(peekDeliveryRoutableGateVerdict({ snapshot: null, uid: "user-b" })).toBeNull();
    expect(peekDeliveryRoutableGateVerdict({ snapshot: null, uid: "user-a" })).toBe("pass");
    expect(peekDeliveryRoutableGateVerdict({ snapshot: null, uid: null })).toBe("pass");
  });

  it("효과 판정 결과를 저장하고, 주소 변경 이벤트 때 저장값을 지운 뒤 다시 판정", async () => {
    currentUserId = "user-a";
    await render(
      <DeliveryRoutableAddressGate>
        <div data-testid="hub" />
      </DeliveryRoutableAddressGate>
    );
    await act(async () => {
      resolveFetch?.({ ok: true, status: 200, defaults: { master: ROUTABLE_MASTER }, neighborhoodFromLife: null });
    });
    expect(host.querySelector('[data-testid="hub"]')).not.toBeNull();
    expect(JSON.parse(window.sessionStorage.getItem(GATE_KEY) ?? "null")).toEqual({ uid: "user-a", verdict: "pass" });
    await act(async () => {
      window.dispatchEvent(new Event("samarket:addresses-updated"));
    });
    expect(window.sessionStorage.getItem(GATE_KEY)).toBeNull();
    /** 다시 판정하는 동안 보이던 화면 유지 */
    expect(host.querySelector('[data-testid="hub"]')).not.toBeNull();
    expect(fetchCalls.length).toBe(2);
  });

  it("판정 규칙 — 예전 효과 판정과 같음", () => {
    expect(deliveryRoutableGateVerdictFromSnapshot(null)).toBe("pass");
    expect(deliveryRoutableGateVerdictFromSnapshot({ ok: false, status: 401, defaults: null, neighborhoodFromLife: null })).toBe("pass");
    expect(deliveryRoutableGateVerdictFromSnapshot({ ok: true, status: 200, defaults: {}, neighborhoodFromLife: null })).toBe("pass");
    expect(
      deliveryRoutableGateVerdictFromSnapshot({
        ok: true,
        status: 200,
        defaults: { master: { id: "x", latitude: null, longitude: null } },
        neighborhoodFromLife: null,
      })
    ).toBe("repair");
  });

  it("구조 확인 — 서버·하이드레이션 첫 그림은 「확인 중」(같은 HTML), 첫 화면 자리는 서버에서도 그림", () => {
    const html = renderToStaticMarkup(
      <DeliveryRoutableAddressGate>
        <div data-testid="hub" />
      </DeliveryRoutableAddressGate>
    );
    expect(html).toContain('data-stores-hub-first-fold="open"');
    expect(read("components/addresses/DeliveryRoutableAddressGate.tsx")).toContain(
      "useSyncExternalStore(subscribeAddressDefaultsSnapshot, peekInitialPhase, peekServerPhase)"
    );
  });
});

describe("D2 — 모집 중 자리 = 실제 화면 구조(배너 레이아웃 + 안내 띠 + 흐린 업종판 + 카드 자리)", () => {
  it("저장된 배달 오픈 상태가 모집이면 같은 배너 레이아웃·흐린 판 부품", async () => {
    window.localStorage.setItem(
      "dibay:delivery-launch-state:v1",
      JSON.stringify({ mode: "recruiting", freeUntil: null, freePromoActive: false, fabEnabled: true, content: {} })
    );
    /** 지금 조건(폭 구간·언어·글자 배율) 키로 남긴 높이만 쓴다 — 남은 위험 설계 판 2 §2-E-4 */
    writeStoredStoresHomeBoardHeight(319);
    await render(<StoresHubFirstFold />);
    const html = host.innerHTML;
    expect(html).toContain('data-stores-hub-first-fold="recruiting"');
    expect(html).toContain("data-stores-home-recruiting-placeholder");
    expect(html).toContain("data-delivery-recruiting-hero");
    expect(html).toContain("data-delivery-recruiting-ribbon");
    expect(html).toContain('data-delivery-recruiting-dim="1"');
    expect(html).toContain('data-delivery-recruiting-cta="pending"');
    expect(html).toContain('data-stores-home-feed-pending-blank="true"');
    const board = host.querySelector<HTMLElement>('[data-delivery-home-board-skeleton="hub"]');
    expect(board?.style.height).toBe("319px");
    /** 순서: 배너 → 안내 띠 → 업종판 → 카드 */
    expect(html.indexOf("data-delivery-recruiting-hero")).toBeLessThan(html.indexOf("data-delivery-recruiting-ribbon"));
    expect(html.indexOf("data-delivery-recruiting-ribbon")).toBeLessThan(html.indexOf("data-delivery-home-board-skeleton"));
    expect(html.indexOf("data-delivery-home-board-skeleton")).toBeLessThan(html.indexOf("data-stores-home-feed-pending-blank"));
  });

  it("구조 확인 — 실제 화면과 자리가 같은 부품을 쓴다", () => {
    const hub = read("components/stores/home/hub/StoresHomeHub.tsx");
    expect(hub).toContain('import { StoresHomeRecruitingDim } from "@/components/stores/home/hub/StoresHomeRecruitingDim";');
    expect(hub).not.toContain("function StoresHomeRecruitingDim");
    const fold = read("components/stores/home/hub/StoresHomeRecruitingFirstFold.tsx");
    expect(fold).toContain("primaryAction={<DeliveryRecruitingPrimary state={state} owner={owner} inert />}");
    expect(read("components/delivery/launch/DeliveryRecruitingSurface.tsx")).toContain("if (!owner) return <DeliveryRecruitingPrimaryPending />;");
    expect(read("components/layout/hub-skeleton-parts.tsx")).not.toContain("min-h-[min(58dvh,480px)]");
  });
});

describe("D3·D4 — 비회원·배달 지역 아님 자리", () => {
  it("비회원 확정이면 로그인 안내 카드(게이트와 같은 부품)", async () => {
    membership = { status: "guest" };
    await render(<StoresHubFirstFold />);
    expect(host.querySelector("[data-delivery-viewer-guest-screen]")).not.toBeNull();
    expect(host.querySelector('[data-delivery-viewer-gate="login_required"]')).not.toBeNull();
    expect(host.innerHTML).not.toContain("data-delivery-home-board-skeleton");
  });

  it("회원 + 한국 대표 주소(기한 지난 스냅샷 포함)면 업종판 없이 안내 판", async () => {
    membership = { status: "member", profile: { id: "u" } };
    seedAddressDefaultsSnapshotCache({
      ok: true,
      status: 200,
      defaults: { master: { id: "k", fullAddress: "Seoul", canonicalLguId: "KR:11680", countryCode: "KR", latitude: 37.5, longitude: 127 } },
      neighborhoodFromLife: null,
    });
    await render(<StoresHubFirstFold />);
    expect(host.querySelector('[data-delivery-viewer-gate="not_service_area"]')).not.toBeNull();
    expect(host.innerHTML).not.toContain("data-delivery-home-board-skeleton");
    expect(host.innerHTML).not.toContain("data-delivery-recruiting-hero");
  });

  it("구조 확인 — 화면 안 예측도 기한 지난 스냅샷을 쓴다", () => {
    expect(read("components/stores/home/hub/StoresHomeHub.tsx")).toContain(
      "addressSnapshot: peekFreshAddressDefaultsSnapshot() ?? peekAddressDefaultsSnapshotAnyAge(),"
    );
    expect(read("components/delivery/viewer-gate/DeliveryViewerGuestGate.tsx")).toContain(
      "return <DeliveryViewerGuestLoginScreen />;"
    );
  });
});

describe("D5 — 매장 카드 자리에 선반 제목 줄 자리", () => {
  it("제목 줄(16px × 1.4) + 10px 뒤에 카드", () => {
    const html = renderToStaticMarkup(<StoresHomeFeedCardsPlaceholder />);
    expect(html).toContain("data-stores-home-feed-pending-title");
    expect(html).toContain("h-[calc(var(--delivery-fs-section-title)*var(--delivery-lh-section-title))]");
    expect(html).toContain("space-y-2.5");
    expect(html.indexOf("data-stores-home-feed-pending-title")).toBeLessThan(html.indexOf("h-[72px]"));
    /** 실제 선반 머리와 같은 값 */
    const shell = read("components/stores/home/hub/StoresHomeSectionShell.tsx");
    expect(shell).toContain('<section className="space-y-2.5">');
    expect(read("lib/stores/stores-home-ui.ts")).toContain(
      "text-[length:var(--delivery-fs-section-title)] font-bold leading-[var(--delivery-lh-section-title)]"
    );
  });
});
