/**
 * 수수료 감면 마무리 감사 수정 (Owner 「한 번에 수정」 2026-11-30) — 마이그레이션 정적 계약.
 * 실행 검증은 로컬 Postgres 시나리오(설계 §15 표)로 별도 수행.
 * supabase/migrations/20271130210000_store_fee_relief_audit_fixes.sql
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SQL = readFileSync(join(process.cwd(), "supabase/migrations/20271130210000_store_fee_relief_audit_fixes.sql"), "utf8");

function body(name: string): string {
  const re = new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\bAS\\s+(\\$[a-z_]*\\$)([\\s\\S]*?)\\1`, "i");
  return re.exec(SQL)?.[2] ?? "";
}

const FUNCS = [
  "store_fee_relief_launch_promise",
  "store_fee_relief_lowers_fee",
  "store_fee_relief_schedule",
  "store_fee_relief_launch_cover",
  "store_fee_relief_signed_violation",
  "admin_fee_relief_create_v2",
  "admin_fee_relief_update",
  "admin_fee_relief_create",
  "store_fee_relief_summary",
  "admin_fee_relief_preview",
];

describe("fee relief audit-fix migration", () => {
  it("every function is replaced and its body is ASCII only (production apply tool)", () => {
    for (const f of FUNCS) {
      const b = body(f);
      expect(b.length, f).toBeGreaterThan(20);
      expect(/[^\x00-\x7F]/.test(b), f).toBe(false);
    }
  });

  it("F2: one promise at a time = non-overlapping windows (an ended promise no longer blocks); create accepts the flag", () => {
    expect(SQL).toContain("DROP INDEX IF EXISTS public.store_fee_reliefs_one_promise_uidx");
    expect(SQL).toMatch(/EXCLUDE USING gist \(tstzrange\(starts_at, ends_at, '\[\)'\) WITH &&\)\s+WHERE \(is_launch_promise AND cancelled_at IS NULL\)/);
    const c = body("admin_fee_relief_create");
    expect(c).toContain("v_promise boolean := coalesce((p->>'is_launch_promise')::boolean, false);");
    expect(c).toContain("'promise_must_be_all_free'");
    expect(c).toContain("WHEN exclusion_violation THEN");
    expect(c).toContain("'promise_overlap'");
    expect(body("store_fee_relief_launch_promise")).toContain("r.starts_at <= now() AND r.ends_at > now()");
  });

  it("F3: schedule shows a relief only when it lowers the fee (same rule as the charge)", () => {
    const l = body("store_fee_relief_lowers_fee");
    expect(l).toContain("WHEN r.relief_kind = 'free' THEN");
    expect(l).toContain("coalesce(r.relief_fee_percent, 100) < coalesce((p_policy->>'fee_percent')::numeric, 0)");
    const s = body("store_fee_relief_schedule");
    expect(s).toContain("IF public.store_fee_relief_lowers_fee(v_cur, v_policy) THEN");
    expect(s).toContain("v_r_id := CASE WHEN public.store_fee_relief_lowers_fee(v_r, v_policy) THEN v_r.id ELSE NULL END;");
  });

  it("F4: signed free periods are checked per affected store, on stop / change_end / cancel of launch rules", () => {
    const v = body("store_fee_relief_signed_violation");
    expect(v).toContain("x.is_launch_promise OR x.reason = 'launch_free_store:' || sg.store_id::text");
    // 막는 것 = 그 매장의 덮임을 서명 날짜보다·바꾸기 전보다 짧게 만드는 변경 (이미 짧던 매장은 더 줄이는 변경만 막는다)
    expect(v).toContain("WHERE c_new < LEAST(c_old, s_end)");
    // 덮임 = 지금부터 빈 기간 없이 이어지는 끝 (뒤에 빈 기간을 두고 시작하는 약속은 세지 않는다)
    const c = body("store_fee_relief_launch_cover");
    expect(c).toContain("z.starts_at <= v_cover AND z.e > v_cover");
    expect(c).toContain("v_cover timestamptz := now();");
    const u = body("admin_fee_relief_update");
    expect(u).toContain("v_old.is_launch_promise OR v_old.reason LIKE 'launch_free_store:%'");
    expect(u).toContain("v_violation := public.store_fee_relief_signed_violation(p_id, v_end);");
    // 약속·매장 무료 규칙 변경은 한 줄로 세운다 (동시에 바꿔 서로 옛 값을 보고 통과하는 일 없음)
    expect(u).toContain("PERFORM pg_advisory_xact_lock(hashtext('store_fee_relief_launch_rules'));");
    expect(u.indexOf("pg_advisory_xact_lock")).toBeLessThan(u.indexOf("FOR UPDATE"));
    expect(u).toContain("'before_signed_promise', 'signed_promise_end', v_violation");
    // 취소도 같은 검사를 지난다 (v_end NULL = 규칙 없어짐)
    expect(u.indexOf("v_end := NULL;")).toBeGreaterThan(0);
    expect(u.indexOf("v_end := NULL;")).toBeLessThan(u.indexOf("store_fee_relief_signed_violation"));
    expect(SQL).toContain("DROP FUNCTION IF EXISTS public.store_fee_relief_signed_promise_end();");
  });

  it("F5: relief summary filters on relief_id so the relief index is usable; P: preview reports no_effect_count", () => {
    expect(body("store_fee_relief_summary")).toContain("WHERE ob.relief_id IS NOT NULL AND ob.relief_minor > 0");
    const p = body("admin_fee_relief_preview");
    expect(p).toContain("'no_effect_count', (SELECT count(*) FROM st WHERE st.no_effect)");
    expect(p).toContain("CROSS JOIN LATERAL (SELECT public.store_commission_resolve_policy(s.id) AS v) pol");
  });

  it("deploy safety: one transaction; new web creates through v2 so an old DB creates nothing", () => {
    expect(SQL).toMatch(/\nBEGIN;\n/);
    expect(SQL.trimEnd().endsWith("COMMIT;")).toBe(true);
    expect(body("admin_fee_relief_create_v2")).toContain("SELECT public.admin_fee_relief_create(p, p_actor);");
    expect(body("store_fee_relief_schedule")).toContain("'normal_delivery_fee_percent'");
  });
});
