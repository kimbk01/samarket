/**
 * 수수료 감면 마이그레이션 계약 — 정적 검사 (실행 검증은 운영 DB begin…rollback 시나리오로 별도 수행, PR 본문).
 * docs/audit/delivery-fee-relief-design-2026-11-30.md §3 · supabase/migrations/20271130120000_store_fee_reliefs.sql
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SQL = readFileSync(join(process.cwd(), "supabase/migrations/20271130120000_store_fee_reliefs.sql"), "utf8");

function functionBodies(sql: string): Array<{ name: string; body: string }> {
  const out: Array<{ name: string; body: string }> = [];
  const re = /CREATE OR REPLACE FUNCTION public\.([a-z0-9_]+)\([\s\S]*?\bAS\s+(\$[a-z_]*\$)([\s\S]*?)\2/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql))) out.push({ name: m[1], body: m[3] });
  return out;
}

describe("store fee relief migration", () => {
  const bodies = functionBodies(SQL);

  it("function bodies are ASCII only (production apply tool)", () => {
    expect(bodies.length).toBeGreaterThanOrEqual(15);
    for (const b of bodies) {
      expect(/[^\x00-\x7F]/.test(b.body), b.name).toBe(false);
    }
  });

  it("relief is decided at the charge instant (published terms art. 4) — no order-time column", () => {
    const charge = bodies.find((b) => b.name === "store_commission_charge_order_internal")?.body ?? "";
    expect(charge).toContain("store_fee_relief_resolve(v_order.store_id, now())");
    expect(SQL).not.toMatch(/ALTER TABLE public\.store_orders/);
  });

  it("normal fee formula unchanged; free zeroes every part; rate only replaces the percent", () => {
    const charge = bodies.find((b) => b.name === "store_commission_charge_order_internal")?.body ?? "";
    expect(charge).toContain("v_percent_fee := LEAST(v_base, floor(v_base * v_pct / 100))::bigint;");
    expect(charge).toContain("v_platform := LEAST(v_base, v_percent_fee + v_fixed);");
    expect(charge).toMatch(/relief_kind = 'free' THEN\s+v_app_pct := 0; v_app_fixed := 0; v_app_percent_fee := 0; v_app_platform := 0; v_app_delivery := 0; v_app_fee_php := 0;/);
    expect(charge).toContain("v_app_pct := LEAST(v_pct, v_relief.relief_fee_percent);");
    expect(charge).toContain("'applied', jsonb_build_object(");
  });

  it("zero-fee charges write a row (relief / no_fee) and never move Cash", () => {
    const rec = bodies.find((b) => b.name === "store_commission_record_charge_internal")?.body ?? "";
    expect(rec).toContain("v_status := CASE WHEN v_relief > 0 THEN 'relief' ELSE 'no_fee' END;");
    expect(rec).toMatch(/IF v_cash_paid > 0 THEN[\s\S]*SALE_FEE/);
    expect(rec).toContain("'standard_ne_due_plus_relief'");
    expect(SQL).toContain("CHECK (status IN ('open', 'settled', 'waived', 'relief', 'no_fee'))");
  });

  it("row state keeps relief/no_fee apart from refunded", () => {
    const rs = bodies.find((b) => b.name === "store_commission_row_state")?.body ?? "";
    const relief = rs.indexOf("'relief'");
    const refunded = rs.indexOf("THEN 'refunded'");
    expect(relief).toBeGreaterThan(0);
    expect(relief).toBeLessThan(refunded);
  });

  it("rules: start >= now, frozen after start, end only to the future, signed promise guard, append-only logs", () => {
    const create = bodies.find((b) => b.name === "admin_fee_relief_create")?.body ?? "";
    expect(create).toContain("'start_in_past'");
    const guard = bodies.find((b) => b.name === "store_fee_reliefs_guard")?.body ?? "";
    expect(guard).toContain("store_fee_relief_frozen_fields");
    expect(guard).toContain("store_fee_relief_end_in_past");
    expect(guard).toContain("store_fee_relief_delete_forbidden");
    const upd = bodies.find((b) => b.name === "admin_fee_relief_update")?.body ?? "";
    expect(upd).toContain("'stale_revision'");
    expect(upd).toContain("'before_signed_promise'");
    expect(SQL).toContain("store_fee_relief_logs_append_only");
  });

  it("net relief excludes only cancelled/refunded orders whose store net fee is 0 — same rule in ledger, breakdown, summary", () => {
    for (const name of ["store_commission_ledger_page", "store_commission_breakdown", "store_fee_relief_summary"]) {
      const body = bodies.find((b) => b.name === name)?.body ?? "";
      expect(body, name).toMatch(/order_status IN \('cancelled', 'refunded'\)/);
      expect(body, name).toMatch(/= 0\) AS (relief_voided|voided)/);
    }
  });

  it("integrity: standard = charged + relief, wired into exception alerts", () => {
    expect(SQL).toContain("'standard_eq_charged_plus_relief'");
    const enq = bodies.find((b) => b.name === "store_commission_enqueue_exception_notifications")?.body ?? "";
    expect(enq).toContain("'standard_eq_charged_plus_relief']");
  });

  it("cash gate lets a store with a current free relief take orders", () => {
    const gate = bodies.find((b) => b.name === "store_orders_enforce_cash_order_gate")?.body ?? "";
    expect(gate).toMatch(/v_relief\.relief_kind = 'free' THEN\s+RETURN NEW;/);
  });

  it("data: free_until moves into one launch-promise rule; test policies archived; existing rows backfilled", () => {
    expect(SQL).toMatch(/is_launch_promise, reason\s*\)\s*SELECT/);
    expect(SQL).toContain("(src.free_until + 1)::timestamp AT TIME ZONE 'Asia/Manila'");
    expect(SQL).toContain("policy_name LIKE 'fin-ssot-%' AND NOT is_active");
    expect(SQL).toContain("SET standard_fee_minor = coalesce(original_fee_due_minor, fee_due_minor),");
  });
});
