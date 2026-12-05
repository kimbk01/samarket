import { describe, expect, it, vi } from "vitest";

/**
 * O8 (주소 감사 2026-12-06 §8) — 가입 상태 대체 경로(DB 함수 실패 시)가 주소 조회를 0.9초 시간 경주로 「주소 없음」 판정하지 않는다.
 * 예전: 조회가 0.9초를 넘으면 false → 주소가 있는 회원을 주소 단계로 보냄 · 타이머도 남음.
 */
vi.mock("@/lib/legal/resolve-required-consent-versions", () => ({
  resolveRequiredConsentVersions: async () => ({ termsVersion: "T1", privacyVersion: "P1" }),
}));

import { getOnboardingStatus } from "@/lib/auth/get-onboarding-status";
import { invalidateAdminMembershipJudgmentCache } from "@/lib/admin/admin-membership";

const PROFILE = {
  id: "u1",
  username: "dibay_abc",
  username_confirmed: true,
  dibay_id: "dibay_abc",
  dibay_id_locked: true,
  display_name: "홍길동",
  avatar_url: null,
  nickname: null,
  email: "a@b.c",
  role: "user",
  phone_verified: true,
  phone_verified_at: "2026-10-01T00:00:00Z",
  phone_verification_method: "sms",
  provider: "email",
  auth_provider: "email",
  terms_accepted_at: "2026-10-01T00:00:00Z",
  terms_version: "T1",
  privacy_accepted_at: "2026-10-01T00:00:00Z",
  privacy_version: "P1",
  onboarding_completed_at: "2026-10-01T00:00:00Z",
  onboarding_status: "completed",
  phone: "+639171234567",
};

/** DB 함수 없음 → 대체 경로. 주소 조회(`user_addresses … limit`)만 지연·실패를 흉내 낸다 */
function legacySb(address: { delayMs?: number; fail?: boolean; rows?: unknown[] }) {
  const sb = {
    from(table: string) {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.limit = async () => {
        if (table !== "user_addresses") return { data: [], error: null };
        if (address.delayMs) await new Promise((r) => setTimeout(r, address.delayMs));
        if (address.fail) return { data: null, error: { message: "timeout" } };
        return { data: address.rows ?? [{ id: "a1" }], error: null };
      };
      chain.maybeSingle = async () => ({ data: table === "profiles" ? PROFILE : null, error: null });
      return chain;
    },
  };
  return sb as never;
}

describe("O8 가입 상태 대체 경로 — 시간 경주 없음", () => {
  it("주소 조회가 0.9초보다 늦어도 주소가 있으면 주소 완료(예전: 0.9초에 「주소 없음」)", async () => {
    invalidateAdminMembershipJudgmentCache();
    const s = await getOnboardingStatus(legacySb({ delayMs: 1_200 }), "u1");
    expect(s.addressComplete).toBe(true);
    expect(s.registrationNextStep).not.toBe("address");
  });

  it("주소 조회 실패 = 모름 → 막지 않는다(주소 단계로 보내지 않음)", async () => {
    invalidateAdminMembershipJudgmentCache();
    const s = await getOnboardingStatus(legacySb({ fail: true }), "u1");
    expect(s.addressComplete).toBe(true);
  });

  it("주소가 정말 없으면 그대로 주소 단계", async () => {
    invalidateAdminMembershipJudgmentCache();
    const s = await getOnboardingStatus(legacySb({ rows: [] }), "u1");
    expect(s.addressComplete).toBe(false);
  });

  it("시간 경주 타이머를 남기지 않는다(파일에 0.9초 경주가 없다)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("lib/auth/get-onboarding-status.ts", "utf8");
    expect(src).not.toMatch(/Promise\.race/);
    expect(src).not.toMatch(/ADDRESS_STATUS_TIMEOUT_MS/);
  });
});
