// @vitest-environment jsdom
/**
 * DIPICK 모집 배너 — 실기(2026-12-05 05:51 PHT Samsung · q테스트1 · 운영 2e93f12) 누르고 약 0.5초 뒤 바뀐 2곳.
 * 1. 고객센터 FAB: 「고객센터」(초록) → 「매장 고객센터」(갈색) — 매장 상태(`GET /api/me/stores`) 응답 전에는 회원용.
 * 2. 배너 주 버튼: 빈 자리 → 「매장 진입 · 쿠폰 받기」 — 응답 전에는 보이지 않는 자리, 첫 화면 자리도 늘 빈 자리.
 * 고친 뒤: 이 기기에서 이 계정이 마지막으로 받은 매장 상태를 첫 그림부터 쓴다(자리 그림·실제 화면 같은 부품).
 * 각 시험은 고치기 전 코드에서 실패한다.
 */
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let resolveStores: ((v: { status: number; json: unknown }) => void) | null = null;

vi.mock("@/lib/me/fetch-me-stores-deduped", async () => {
  const actual = await vi.importActual<typeof import("@/lib/me/fetch-me-stores-deduped")>("@/lib/me/fetch-me-stores-deduped");
  return {
    ...actual,
    fetchMeStoresListDeduped: () =>
      new Promise((resolve) => {
        resolveStores = resolve;
      }),
  };
});

import {
  DeliveryRecruitingHero,
  DeliveryRecruitingPrimary,
} from "@/components/delivery/launch/DeliveryRecruitingSurface";
import { StoresHomeRecruitingFirstFold } from "@/components/stores/home/hub/StoresHomeRecruitingFirstFold";
import { DEFAULT_DELIVERY_LAUNCH_PUBLIC_STATE, type DeliveryLaunchPublicState } from "@/lib/delivery/launch/delivery-launch-contract";
import {
  DELIVERY_STORE_OWNER_ENTRY_STORAGE_KEY,
  deliveryStoreOwnerEntryMemory,
} from "@/lib/delivery/launch/delivery-store-owner-entry-memory";
import { useDeliveryStoreOwnerEntry, type DeliveryStoreOwnerEntry } from "@/lib/delivery/launch/use-delivery-store-owner-entry";
import { ACCOUNT_SHAPE_MEMORY_STORAGE_KEYS, pruneAccountShapeMemoriesToGuest } from "@/lib/home/account-shape-memory-keys";
import { DIBAY_DEVICE_PERSISTENT_STORAGE_KEYS } from "@/lib/auth/dibay-session-policy";

const LOGIN_COOKIE = "sb-test-auth-token";
function setLoginCookie(on: boolean) {
  document.cookie = on ? `${LOGIN_COOKIE}=x; path=/` : `${LOGIN_COOKIE}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
}
function setAccount(id: string) {
  window.localStorage.setItem("sb-test-auth-token", JSON.stringify({ user: { id } }));
}

const STATE: DeliveryLaunchPublicState = { ...DEFAULT_DELIVERY_LAUNCH_PUBLIC_STATE, mode: "recruiting", freePromoActive: true, fabEnabled: true };

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  window.localStorage.clear();
  setLoginCookie(true);
  setAccount("u1");
  resolveStores = null;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  setLoginCookie(false);
  window.localStorage.clear();
});

async function render(node: React.ReactNode) {
  await act(async () => {
    root.render(node);
  });
}

const probe: { seen: DeliveryStoreOwnerEntry | null | "unset" } = { seen: "unset" };
function Probe() {
  const value = useDeliveryStoreOwnerEntry(true);
  useEffect(() => {
    probe.seen = value;
  });
  return null;
}

function cta(): HTMLElement | null {
  return host.querySelector<HTMLElement>("[data-delivery-recruiting-cta]");
}

describe("DIPICK 모집 배너 — 매장 상태 기억", () => {
  it("응답 전에도 마지막으로 받은 매장 상태(승인 매장)를 쓴다 → 고객센터 FAB 는 처음부터 매장용", async () => {
    deliveryStoreOwnerEntryMemory.write({ kind: "approved", approvalStatus: null, storeId: "s1" });
    await render(<Probe />);
    expect(resolveStores).not.toBeNull();
    expect(probe.seen).not.toBeNull();
    expect((probe.seen as DeliveryStoreOwnerEntry).gate.kind).toBe("approved");
    expect((probe.seen as DeliveryStoreOwnerEntry).storeId).toBe("s1");
  });

  it("응답이 오면 응답 값으로 고치고 기억한다 — 반려 사유·수정 요청 글은 남기지 않는다", async () => {
    await render(<Probe />);
    expect(probe.seen).toBeNull();
    await act(async () => {
      resolveStores!({
        status: 200,
        json: { ok: true, stores: [{ id: "s9", approval_status: "rejected", rejected_reason: "사업자 번호 확인 필요", revision_note: "메모" }] },
      });
    });
    expect((probe.seen as DeliveryStoreOwnerEntry).gate.kind).toBe("pending");
    expect(deliveryStoreOwnerEntryMemory.read()).toEqual({ kind: "pending", approvalStatus: "rejected", storeId: "s9" });
    expect(window.localStorage.getItem(DELIVERY_STORE_OWNER_ENTRY_STORAGE_KEY)).not.toContain("사업자");
    expect(window.localStorage.getItem(DELIVERY_STORE_OWNER_ENTRY_STORAGE_KEY)).not.toContain("메모");
  });

  it("다른 계정의 기억은 읽지 않는다", async () => {
    deliveryStoreOwnerEntryMemory.write({ kind: "approved", approvalStatus: null, storeId: "s1" });
    setAccount("u2");
    expect(deliveryStoreOwnerEntryMemory.read()).toBeNull();
  });

  it("실제 배너 주 버튼은 응답 전에도 기억대로 「매장 진입 · 쿠폰 받기」", async () => {
    deliveryStoreOwnerEntryMemory.write({ kind: "approved", approvalStatus: null, storeId: "s1" });
    await render(<DeliveryRecruitingHero state={STATE} />);
    expect(cta()?.getAttribute("data-delivery-recruiting-cta")).toBe("approved");
    expect(host.querySelector("[data-delivery-recruiting-coupon-chip]")).not.toBeNull();
  });

  it("첫 화면 자리 주 버튼이 실제 화면과 같은 글자·칩(누를 수 없는 표시)", async () => {
    deliveryStoreOwnerEntryMemory.write({ kind: "approved", approvalStatus: null, storeId: "s1" });
    await render(<StoresHomeRecruitingFirstFold state={STATE} boardHeightPx={null} />);
    const fold = cta();
    expect(fold?.getAttribute("data-delivery-recruiting-cta")).toBe("approved");
    expect(fold?.tagName).toBe("SPAN");
    const foldHtml = fold?.innerHTML;
    await act(async () => root.unmount());
    root = createRoot(host);
    await render(<DeliveryRecruitingHero state={STATE} />);
    expect(cta()?.tagName).toBe("A");
    expect(cta()?.innerHTML).toBe(foldHtml);
    expect(cta()?.className).toBe(fold?.className);
  });

  it("기억이 없으면 예전처럼 보이지 않는 같은 높이 자리", async () => {
    await render(<DeliveryRecruitingPrimary state={STATE} owner={null} />);
    expect(cta()?.getAttribute("data-delivery-recruiting-cta")).toBe("pending");
    expect(cta()?.style.visibility).toBe("hidden");
    expect(cta()?.getAttribute("aria-hidden")).toBe("true");
  });

  it("기억과 응답이 다르면 응답 값으로 바뀐다(기억 = 승인 매장, 응답 = 매장 없음)", async () => {
    deliveryStoreOwnerEntryMemory.write({ kind: "approved", approvalStatus: null, storeId: "s1" });
    await render(<Probe />);
    expect((probe.seen as DeliveryStoreOwnerEntry).gate.kind).toBe("approved");
    await act(async () => {
      resolveStores!({ status: 200, json: { ok: true, stores: [] } });
    });
    expect((probe.seen as DeliveryStoreOwnerEntry).gate.kind).toBe("empty");
    expect(deliveryStoreOwnerEntryMemory.read()).toEqual({ kind: "empty", approvalStatus: null, storeId: null });
  });

  it("받기에 실패하면 기억 값을 쓰지 않는다(지워진 매장 id 로 사장님 문의가 붙지 않게)", async () => {
    deliveryStoreOwnerEntryMemory.write({ kind: "approved", approvalStatus: null, storeId: "s1" });
    await render(<Probe />);
    await act(async () => {
      resolveStores!({ status: 503, json: {} });
    });
    expect(probe.seen).toBeNull();
  });

  it("로그아웃 정리 때 계정 칸은 지우고 손님 칸만 남긴다", () => {
    expect(ACCOUNT_SHAPE_MEMORY_STORAGE_KEYS).toContain(DELIVERY_STORE_OWNER_ENTRY_STORAGE_KEY);
    expect(DIBAY_DEVICE_PERSISTENT_STORAGE_KEYS.has(DELIVERY_STORE_OWNER_ENTRY_STORAGE_KEY)).toBe(true);
    deliveryStoreOwnerEntryMemory.write({ kind: "approved", approvalStatus: null, storeId: "s1" });
    pruneAccountShapeMemoriesToGuest(window.localStorage);
    expect(window.localStorage.getItem(DELIVERY_STORE_OWNER_ENTRY_STORAGE_KEY)).toBeNull();
  });
});
