/**
 * 실기 v6 FAIL 1 (Owner 「설계안대로 진행」 2026-11-07): 원장 종류 칩이 5개(계열)뿐 — PTR·인트로·이벤트 히어로·마이 배너를
 * 고를 칩이 없었다(주소 `?kind=` 로만). 설계 §5 「전체 광고 = 종류·상태·도메인·위치 필터」.
 * 어드민 감사 9단계 L4 (2026-12-04): 칩을 그리던 AdminAdvertisingWorkspace 는 연결된 화면이 없어 삭제 — 종류 목록·한국어 이름만 본다.
 */
import { describe, expect, it } from "vitest";
import { ADS_LEDGER_KINDS, adsLedgerKindLabel } from "@/lib/admin/ads-ledger/ad-ledger-presentation";

describe("v6 FAIL 1 원장 종류 칩", () => {
  it("원장 13종 전부(PTR·인트로·이벤트 히어로·마이 배너 포함)", () => {
    expect(ADS_LEDGER_KINDS).toHaveLength(13);
    for (const k of ["ptr", "intro", "event_hero", "my_banner"]) expect(ADS_LEDGER_KINDS).toContain(k);
  });

  it("모든 종류에 한국어 이름이 있다(키 그대로 노출 0)", () => {
    for (const k of ADS_LEDGER_KINDS) {
      const label = adsLedgerKindLabel(k, true);
      expect(label).not.toMatch(/^ads_ledger_kind_/);
      expect(label.length).toBeGreaterThan(0);
    }
  });
});
