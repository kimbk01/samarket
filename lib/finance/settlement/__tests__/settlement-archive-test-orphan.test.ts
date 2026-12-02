import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  SETTLEMENT_ORPHAN_RELATED_TYPES,
  SETTLEMENT_TEST_RELATED_TYPES,
  memberPointColumns,
  parseSettlementSource,
  pointLedgerSettlementCategory,
} from "../settlement-contract";

const SQL = readFileSync("supabase/migrations/20271202160000_admin_finance_settlement_archive_test_orphan.sql", "utf8");

describe("결제·정산 — 삭제 전 보관 기록 · 시험 지급 · 근거 끊김", () => {
  it("보관 기록 전환은 「archive」만", () => {
    expect(parseSettlementSource("archive")).toBe("archive");
    expect(parseSettlementSource("live")).toBe("live");
    expect(parseSettlementSource(null)).toBe("live");
    expect(parseSettlementSource("ARCHIVE")).toBe("live");
  });

  it("시험 실행 표식 줄은 「시험 지급」, 충전은 충전 그대로", () => {
    for (const rt of SETTLEMENT_TEST_RELATED_TYPES) expect(pointLedgerSettlementCategory("admin_credit", rt)).toBe("test");
    expect(pointLedgerSettlementCategory("charge", "qa_runtime")).toBe("charge");
    expect(pointLedgerSettlementCategory("admin_credit", "admin_manual")).toBe("admin");
  });

  it("「시험 지급」 칸은 시험 포함에서만", () => {
    expect(memberPointColumns(false)).not.toContain("test");
    expect(memberPointColumns(true)).toContain("test");
  });

  it("DB 분류·끊김 대상 목록이 TS 와 같다", () => {
    const testLine = SQL.split("\n").find((l) => l.includes("then 'test'")) ?? "";
    for (const rt of SETTLEMENT_TEST_RELATED_TYPES) expect(testLine).toContain(`'${rt}'`);
    for (const rt of SETTLEMENT_ORPHAN_RELATED_TYPES) expect(SQL).toContain(`when '${rt}' then not exists`);
  });

  it("보관 행 읽기는 허용 표만 · 서버 전용", () => {
    expect(SQL).toContain("admin_finance_arch: table not allowed");
    expect(SQL).toContain("revoke all on function %s from public, anon, authenticated");
    expect(SQL).not.toMatch(/\b(insert|update|delete)\s+(into\s+)?(public|archive)\./i);
  });
});

describe("결제·정산 — 12-02 재감사 결함 수정 (DB 20271202170000)", () => {
  const FIX = readFileSync("supabase/migrations/20271202170000_admin_finance_settlement_reaudit_fixes.sql", "utf8");

  it("보관 기록 읽기는 행 전체 jsonb distinct 대신 id 기준 한 번 (병목) · 겹치는 백업도 두 번 세지 않음", () => {
    expect(FIX).toContain("distinct on (coalesce(e.value ->> 'id', e.value::text))");
    expect(FIX).not.toMatch(/select distinct e\.value as e/);
    expect(FIX).toMatch(/create or replace function public\.admin_finance_arch[\s\S]*?language sql/);
  });

  it("회원 장부는 원장을 한 번만 읽고 회원 1명이면 그 회원 줄만 · 상품권은 매장마다 함수를 부르지 않는다", () => {
    const led = FIX.slice(FIX.indexOf("create or replace function public.admin_finance_member_ledger("));
    const body = led.slice(0, led.indexOf("$$;"));
    expect(body).toContain("where p_user_id is not null and l.user_id = p_user_id");
    expect(body.match(/admin_finance_src_point_ledger\(/g)?.length).toBe(2);
    expect(FIX).not.toContain("gift_certificate_store_revenue_available(sc.id)");
    expect(FIX).not.toContain("gift_certificate_store_revenue_available(r.store_id)");
  });

  it("근거 끊김은 uuid 로 비교(색인) · 보관 기록 화면은 보관된 신청 원본도 본다", () => {
    expect(FIX).toContain("::uuid as id");
    expect(FIX).not.toMatch(/f\.id::text\s*=/);
    expect(FIX).toContain("admin_finance_arch(null::public.feed_ad_requests, 'feed_ad_requests')");
  });

  it("쿠폰 금액은 되돌리지 않은 것만 · 상품권 지급 가능액은 매장별 한 번에 · 정산서 주문 계산 1번", () => {
    expect(FIX).toContain("filter (where cr.reversed_at is null)");
    expect(FIX).toContain("admin_finance_gift_available_set(p_archive)");
    expect(FIX).not.toMatch(/admin_finance_gift_available\(sc\.id/);
    const settle = FIX.slice(FIX.indexOf("create or replace function public.admin_finance_store_order_settlement("));
    const body = settle.slice(0, settle.indexOf("$$;"));
    expect(body.match(/admin_finance_store_order_facts\(/g)?.length).toBe(1);
  });
});
