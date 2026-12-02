import { describe, expect, it } from "vitest";
import {
  SIGNUP_TERMS_MAX_ELAPSED_MS,
  sanitizeSignupTermsTelemetryEvent,
} from "@/lib/telemetry/signup-terms-telemetry-contract";

const ok = { v: 1, flowId: "st_abcdEFGH1234", ev: "rejected", kind: "new", code: "dob_required", elapsedMs: 1234.4, platform: "android" };

describe("가입 약관 화면 기록 계약", () => {
  it("계약 필드만 통과 · 알 수 없는 필드(사용자 ID 등)는 버린다", () => {
    const out = sanitizeSignupTermsTelemetryEvent({ ...ok, userId: "abc", email: "x@y" });
    expect(out).toEqual({ v: 1, flowId: "st_abcdEFGH1234", ev: "rejected", kind: "new", code: "dob_required", elapsedMs: 1234, platform: "android" });
  });

  it("필수 값이 틀리면 기록하지 않는다", () => {
    expect(sanitizeSignupTermsTelemetryEvent({ ...ok, v: 2 })).toBeNull();
    expect(sanitizeSignupTermsTelemetryEvent({ ...ok, flowId: "af_abcdefgh" })).toBeNull();
    expect(sanitizeSignupTermsTelemetryEvent({ ...ok, ev: "clicked" })).toBeNull();
    expect(sanitizeSignupTermsTelemetryEvent({ ...ok, kind: "other" })).toBeNull();
    expect(sanitizeSignupTermsTelemetryEvent({ ...ok, elapsedMs: -1 })).toBeNull();
    expect(sanitizeSignupTermsTelemetryEvent([ok])).toBeNull();
  });

  it("사유 문자열은 짧은 토큰만 · 머문 시간 상한", () => {
    expect(sanitizeSignupTermsTelemetryEvent({ ...ok, code: "has space" })?.code).toBeNull();
    expect(sanitizeSignupTermsTelemetryEvent({ ...ok, elapsedMs: 9e12 })?.elapsedMs).toBe(SIGNUP_TERMS_MAX_ELAPSED_MS);
  });
});
