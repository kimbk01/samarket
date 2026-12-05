/**
 * 디픽 파트너 P3·P5·P9 마이그레이션 계약 — 구조 확인(문자열 검사).
 * 설계: docs/audit/dipick-audit-2026-12-05/design-partner.md SQL A·B
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("SQL A — 동의표 source revision · 업종 고유 기준 · 고정 수수료 열 (구조 확인)", () => {
  const sql = read("supabase/migrations/20271206130000_store_partner_agreements_revision_taxonomy.sql");
  it("source 에 revision 추가 (운영 제약 이름 그대로 교체)", () => {
    expect(sql).toMatch(/DROP CONSTRAINT store_partner_agreements_source_check/);
    expect(sql).toMatch(/CHECK \(source IN \('application', 'reconsent', 'revision'\)\)/);
  });
  it("고유 기준 = 매장·버전·업종·세부업종 (null 끼리 같음)", () => {
    expect(sql).toMatch(/DROP CONSTRAINT store_partner_agreements_store_version_uidx/);
    expect(sql).toMatch(/CREATE UNIQUE INDEX store_partner_agreements_store_version_tax_uidx/);
    expect(sql).toMatch(/coalesce\(store_category_id, '00000000-0000-0000-0000-000000000000'::uuid\)/);
    expect(sql).toMatch(/coalesce\(store_topic_id, '00000000-0000-0000-0000-000000000000'::uuid\)/);
  });
  it("고정 수수료 기록 열 — 0 이상 정수 PHP, 금액 계산 함수 변경 없음", () => {
    expect(sql).toMatch(/ADD COLUMN fixed_fee_php_after numeric\(12, 0\) NULL/);
    expect(sql).not.toMatch(/store_commission_charge_order_internal|CREATE OR REPLACE FUNCTION/);
  });
});

describe("SQL B — 사장님 Partner 신청 취소 (구조 확인)", () => {
  const sql = read("supabase/migrations/20271206130100_owner_withdraw_partner_membership.sql");
  it("서비스 롤 전용", () => {
    expect(sql).toMatch(/auth\.role\(\)\) IS DISTINCT FROM 'service_role'/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.owner_withdraw_partner_membership\(uuid, uuid, uuid\) FROM PUBLIC, anon, authenticated/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.owner_withdraw_partner_membership\(uuid, uuid, uuid\) TO service_role/);
  });
  it("멤버십·펀딩 행 잠금 + 가입 대기만", () => {
    expect(sql).toMatch(/FROM public\.delivery_ad_partner_memberships WHERE id = p_membership_id FOR UPDATE/);
    expect(sql).toMatch(/WHERE product_kind = 'partner' AND application_id = v_row\.id\s+FOR UPDATE/);
    expect(sql).toMatch(/v_row\.status IS DISTINCT FROM 'PENDING_REVIEW'/);
  });
  it("반려 환불과 같은 멱등 키 · 상태 제약 확장 없음", () => {
    expect(sql).toContain("'bc_refund:partner:' || v_row.id::text");
    expect(sql).toMatch(/SET status = 'ENDED'/);
    expect(sql).toMatch(/'owner_partner_withdraw'/);
    expect(sql).not.toMatch(/delivery_ad_partner_memberships_status_check/);
  });
});
