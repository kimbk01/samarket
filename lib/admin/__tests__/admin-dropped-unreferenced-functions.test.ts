/**
 * 어드민 재감사 v2 §2-11 — 참조 0 인 운영 DB 함수 11개 삭제(마이그레이션 20271204204000).
 * 재발 방지: 지운 함수를 앱 코드가 다시 부르거나, 필수 목록(required-objects.json)·마이그레이션 재생 결과에 다시 들어오면 실패.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildManifest } from "../../../scripts/prod-schema-drift/lib.mjs";

const ROOT = process.cwd();
const MIGRATION = "20271204204000_drop_unreferenced_admin_functions.sql";
const DROPPED = [
  "admin_ads_deleted_rows",
  "admin_ads_history_page",
  "admin_delivery_ad_business_cash_credit",
  "admin_recommendation_alert_events_page",
  "admin_recommendation_automation_executions_page",
  "admin_recommendation_impressions_page",
  "admin_recommendation_incidents_page",
  "admin_recommendation_records_summary",
  "admin_refund_delivery_ad_campaign_funding",
  "claim_admin_notification_campaign_send",
  "claim_due_admin_notification_campaign",
];

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    if (n === "node_modules" || n === "__tests__" || n.startsWith(".")) continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mjs|js)$/.test(n) && !/\.test\./.test(n)) out.push(p);
  }
  return out;
}

describe("참조 0 함수 삭제 (§2-11)", () => {
  it("마이그레이션이 11개를 모두 지운다", () => {
    const sql = readFileSync(join(ROOT, "supabase", "migrations", MIGRATION), "utf8");
    for (const n of DROPPED) expect(sql).toMatch(new RegExp(`drop function if exists public\\.${n}\\(`));
  });

  it("앱 코드(app·lib·components)가 지운 함수를 부르지 않는다", () => {
    const hits: string[] = [];
    for (const f of ["app", "lib", "components"].flatMap((d) => walk(join(ROOT, d)))) {
      const text = readFileSync(f, "utf8");
      for (const n of DROPPED) if (new RegExp(`\\b${n}\\b`).test(text)) hits.push(`${f.slice(ROOT.length + 1)}:${n}`);
    }
    expect(hits).toEqual([]);
  });

  it("필수 목록·마이그레이션 재생 결과에 남아 있지 않다", () => {
    const req = JSON.parse(readFileSync(join(ROOT, "scripts/prod-schema-drift/required-objects.json"), "utf8")) as { functions: string[] };
    expect(DROPPED.filter((n) => req.functions.includes(n))).toEqual([]);
    const dir = join(ROOT, "supabase", "migrations");
    const migrations = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .map((name) => ({ name, sql: readFileSync(join(dir, name), "utf8") }));
    const fns = buildManifest(migrations).functions as string[];
    expect(DROPPED.filter((n) => fns.includes(n))).toEqual([]);
  });
});
