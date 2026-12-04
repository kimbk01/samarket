/**
 * 실기 v6 FAIL 2 (Owner 「설계안대로 진행」 2026-11-07 · docs/audit/ads-v6-device-fail-design-2026-11-07.md)
 * 원장 행 S-F(e8199d8c): 기간 UTC · 남은 기간 8시간 어긋남 · 대상/소재 「운영자」·uuid · 종료 광고 「승인 전」·「종료까지 N」.
 */
import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { afterEach, describe, expect, it } from "vitest";
import { formatAdsPeriodRange } from "@/lib/admin/ads-exposure/canonical-location-period";
const START = "2026-11-07T12:37:41.987Z"; // 20:37 PHT
const END = "2026-11-13T12:37:41.987Z"; // 11-13 20:37 PHT

describe("v6 FAIL 2-1 기간 = PHT (실행 기계 시간대와 무관)", () => {
  const prevTz = process.env.TZ;
  afterEach(() => {
    process.env.TZ = prevTz;
  });
  it.each(["UTC", "America/Los_Angeles", "Asia/Manila"])("TZ=%s → 2026.11.07 20:37 ~ 2026.11.13 20:37", (tz) => {
    process.env.TZ = tz;
    expect(formatAdsPeriodRange(START, END, true).label).toBe("2026.11.07 20:37 ~ 2026.11.13 20:37");
  });
});

// 마무리 R1: v6 2-2~2-6(원장 행 → 옛 광고 작업 화면 목록 줄 shell-row)은 그 투영이 9단계에서 지운 화면만 써서 삭제 — 시험 삭제
