import { describe, expect, it, vi } from "vitest";
import {
  resolveStoreDisplayStatus,
  resolveStoreDiscoveryEligibility,
} from "@/lib/stores/store-discovery-eligibility";
import { resolveDeliveryHomeRowStatus } from "@/lib/stores/load-delivery-home-candidates.server";

const openHours = {
  auto_business_hours: {
    enabled: true,
    schedule_enforced: true,
    timezone: "Asia/Manila",
    open: "00:00",
    close: "23:59",
  },
};

const breakHours = {
  ...openHours,
  break_hours: {
    start: "12:00",
    end: "13:00",
  },
};

/**
 * B-9 (후속 감사 2026-11-08) — 기본 시각을 정오 PHT 로 고정. 실제 시계를 쓰면 영업 종료 「23:59」(종료 시각 미포함)
 * 때문에 23:59 PHT 1분 동안 CI 가 실패했다. 형제 테스트(`noonManila`)와 같은 값.
 */
const FIXED_NOON_MANILA = new Date("2026-08-23T04:30:00.000Z");

function baseInput(overrides: Record<string, unknown> = {}) {
  return {
    now: FIXED_NOON_MANILA,
    business_hours_json: openHours,
    is_open: true,
    point_commerce_blocked: false,
    delivery_available: true,
    distanceOutOfRange: false,
    ...overrides,
  };
}

describe("resolveStoreDiscoveryEligibility", () => {
  it("E1: orderable + delivery + serviceable → highest band", () => {
    const r = resolveStoreDiscoveryEligibility(baseInput());
    expect(r.state).toBe("orderable_deliverable");
    expect(r.rank).toBe(0);
  });

  it("E2: open + delivery_available=false → below deliverable", () => {
    const deliverable = resolveStoreDiscoveryEligibility(baseInput());
    const disabled = resolveStoreDiscoveryEligibility(baseInput({ delivery_available: false }));
    expect(disabled.state).toBe("open_delivery_disabled");
    expect(disabled.rank).toBeGreaterThan(deliverable.rank);
  });

  it("E3: open + out_of_range → below serviceable deliverable", () => {
    const deliverable = resolveStoreDiscoveryEligibility(baseInput());
    const oor = resolveStoreDiscoveryEligibility(baseInput({ distanceOutOfRange: true }));
    expect(oor.state).toBe("open_out_of_range");
    expect(oor.rank).toBeGreaterThan(deliverable.rank);
  });

  it("E4: resting → lower band", () => {
    const noonManila = new Date("2026-08-23T04:30:00.000Z");
    const r = resolveStoreDiscoveryEligibility(
      baseInput({
        business_hours_json: breakHours,
        now: noonManila,
      })
    );
    expect(r.state).toBe("resting");
    expect(r.inBreak).toBe(true);
    expect(r.rank).toBeGreaterThan(2);
  });

  it("E5: retired point_commerce_blocked does not change eligibility", () => {
    const blocked = resolveStoreDiscoveryEligibility(baseInput({ point_commerce_blocked: true }));
    const open = resolveStoreDiscoveryEligibility(baseInput({ point_commerce_blocked: false }));
    expect(blocked.state).toBe(open.state);
    expect(blocked.rank).toBe(open.rank);
  });

  it("E6: closed → lowest operational band among visible stores", () => {
    const r = resolveStoreDiscoveryEligibility(baseInput({ is_open: false }));
    expect(r.state).toBe("closed");
    expect(r.rank).toBe(5);
  });

  it("S23: 쉬는 시간 → 목록·홈 모두 resting (한 함수)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-23T04:30:00.000Z"));
    try {
      const input = baseInput({ business_hours_json: breakHours, now: new Date("2026-08-23T04:30:00.000Z") });
      expect(resolveStoreDisplayStatus(input)).toBe("resting");
      expect(
        resolveDeliveryHomeRowStatus(
          {
            business_hours_json: breakHours,
            is_open: input.is_open,
            point_commerce_blocked: null,
            sales_allowed: null,
            is_sample_store: false,
            delivery_available: true,
          } as never,
          false
        )
      ).toBe("resting");
    } finally {
      vi.useRealTimers();
    }
  });
});
