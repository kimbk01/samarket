/**
 * 어드민 재감사 v2 §2-4·§2-5 — 작업 백업 등록부 정합 마이그레이션 계약.
 * - 미등록 백업 dipick_audit_backup_20261202.store_fee_policies_qa 등록 (원본 기한 2027-01-01 · 압축본 기한 2027-12-02)
 * - 살아 있는 public.posts 를 가리키던 행은 payload 전용(original_dropped_at 표시)
 * - 「원본이 남아 있다고 적힌 행」은 백업 이름 규칙(archive.is_backup_object)에 맞는 표만 — 제약
 * - 같은 규칙으로 실제 백업 표 ↔ 등록부 대조 함수(admin_unregistered_backup_tables · service_role 만)
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = join(process.cwd(), "supabase", "migrations");
const file = readdirSync(DIR).find((f) => /^2027120420\d{4}_data_backup_registry_reconcile\.sql$/.test(f));
const sql = file ? readFileSync(join(DIR, file), "utf8") : "";

describe("백업 등록부 정합 마이그레이션", () => {
  it("파일이 있다", () => {
    expect(file).toBeTruthy();
  });

  it("§2-4 store_fee_policies_qa 등록 — 기한 2027-01-01 / 2027-12-02, payload = 표 전체 행, 표가 없거나 이미 있으면 건너뜀", () => {
    expect(sql).toMatch(/to_regclass\('dipick_audit_backup_20261202\.store_fee_policies_qa'\)/);
    expect(sql).toMatch(/insert\s+into\s+archive\.data_backups/i);
    expect(sql).toContain("'store_fee_policies_qa'");
    expect(sql).toMatch(/date '2027-01-01',\s*date '2027-12-02'/);
    expect(sql).toMatch(/jsonb_agg\(to_jsonb\(x\)\)/);
    expect(sql).toMatch(/if exists \(\s*select 1 from archive\.data_backups/i);
  });

  it("§2-5 posts 행은 payload 전용으로 표시", () => {
    expect(sql).toMatch(
      /update archive\.data_backups\s+set original_dropped_at = created_at\s+where label = 'backup_trade_test_posts_20261202'[\s\S]*source_table = 'posts'/
    );
  });

  it("백업 이름 규칙 단일 정의 + 등록부 제약 + 대조 함수가 같은 규칙을 쓴다", () => {
    expect(sql).toMatch(/create or replace function archive\.is_backup_object\(p_schema text, p_table text\)[\s\S]*immutable/i);
    expect(sql).toMatch(/check \(original_dropped_at is not null or archive\.is_backup_object\(source_schema, source_table\)\)/);
    const fn = sql.slice(sql.indexOf("function public.admin_unregistered_backup_tables"));
    expect(fn).toMatch(/archive\.is_backup_object\(n\.nspname, c\.relname\)/);
    expect(fn).toMatch(/not exists \(\s*select 1 from archive\.data_backups/);
    expect(sql).toMatch(/revoke all on function public\.admin_unregistered_backup_tables\(\) from anon, authenticated;/);
    expect(sql).toMatch(/grant execute on function public\.admin_unregistered_backup_tables\(\) to service_role;/);
  });

  it("제약보다 posts 표시가 먼저 (기존 행이 제약에 걸리지 않게)", () => {
    expect(sql.indexOf("set original_dropped_at = created_at")).toBeLessThan(sql.indexOf("add constraint data_backups_original_is_backup_object_check"));
  });
});
