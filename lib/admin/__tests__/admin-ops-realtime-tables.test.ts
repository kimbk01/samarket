/**
 * 재감사 v2 §6-a — 관리자 운영 실시간 구독 표 = 처리 대기 레지스트리 sources ∪ 신고 대상 등록부 (단일 정의).
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ADMIN_ACTION_QUEUE_REGISTRY } from "@/lib/admin/admin-action-queue-registry";
import { REPORT_TARGET_REGISTRY } from "@/lib/admin/reports/report-target-registry";
import {
  ADMIN_OPS_REALTIME_COUNT_ONLY_TABLES,
  ADMIN_OPS_REALTIME_DEDICATED_TABLES,
  ADMIN_QUEUE_LOGICAL_SOURCE_TABLES,
  adminOpsRealtimeRequiredTables,
} from "@/lib/admin/admin-ops-realtime-tables";

const PROVIDER = readFileSync(
  path.join(process.cwd(), "components/admin/store-points/AdminStorePointPendingProvider.tsx"),
  "utf8"
);

/** Provider 가 실제로 구독하는 표 = 본문의 postgres_changes 표 이름 + 「숫자만」 표 묶음을 도는 구독 */
function providerSubscribedTables(): Set<string> {
  const literal = [...PROVIDER.matchAll(/schema: "public", table: "([a-z_]+)"/g)].map((m) => m[1]);
  const out = new Set(literal);
  if (/for \(const table of ADMIN_OPS_REALTIME_COUNT_ONLY_TABLES\)/.test(PROVIDER)) {
    for (const t of ADMIN_OPS_REALTIME_COUNT_ONLY_TABLES) out.add(t);
  }
  return out;
}

describe("관리자 운영 실시간 구독 표 (§6-a)", () => {
  it("레지스트리 활성 칸의 표 + 신고 표 전부를 구독한다", () => {
    const subscribed = providerSubscribedTables();
    const registryTables = ADMIN_ACTION_QUEUE_REGISTRY.filter((d) => d.lifecycle === "active").flatMap((d) =>
      d.sources.flatMap((s) => ADMIN_QUEUE_LOGICAL_SOURCE_TABLES[s] ?? [s])
    );
    const countedReportTables = REPORT_TARGET_REGISTRY.filter((r) => r.category != null).map((r) => r.table);
    const missing = [...new Set([...registryTables, ...countedReportTables])].filter((t) => !subscribed.has(t));
    expect(missing).toEqual([]);
  });

  it("전용 처리 표 목록 = Provider 본문의 표 이름 (손으로 적은 목록이 어긋나지 않게)", () => {
    const literal = new Set([...PROVIDER.matchAll(/schema: "public", table: "([a-z_]+)"/g)].map((m) => m[1]));
    expect([...literal].sort()).toEqual([...ADMIN_OPS_REALTIME_DEDICATED_TABLES].sort());
  });

  it("모임 신고·옛 채팅 신고·메신저 신고·운영자 팝업·배달 광고 캠페인·주문(쿠폰)은 「숫자만」 구독", () => {
    for (const t of [
      "moim_reports",
      "chat_reports",
      "community_messenger_reports",
      "platform_popup_campaigns",
      "store_paid_ad_campaigns",
      "store_banner_ad_campaigns",
      "store_orders",
    ]) {
      expect(ADMIN_OPS_REALTIME_COUNT_ONLY_TABLES, t).toContain(t);
    }
    // 상품권 지급 칸의 표(stores)는 이미 전용 처리로 구독
    expect(adminOpsRealtimeRequiredTables()).toContain("stores");
  });

  it("세지 않는 옛 신고 표(post_reports)는 구독·발행하지 않는다", () => {
    expect(adminOpsRealtimeRequiredTables()).not.toContain("post_reports");
  });

  it("관리자 SELECT 정책은 칸 권한 키로만 연다 (광고 권한만 있는 관리자가 주문·메신저 신고를 직접 못 읽게)", () => {
    const dir = path.join(process.cwd(), "supabase/migrations");
    const file = readdirSync(dir).find((f) => f.endsWith("_admin_ops_realtime_publication.sql"));
    const sql = readFileSync(path.join(dir, String(file)), "utf8");
    expect(sql).not.toMatch(/using \(internal\.is_platform_admin/);
    expect(sql).toMatch(/\('store_orders', array\['business'\]::text\[\]\)/);
    expect(sql).toMatch(/\('community_messenger_reports', array\['chats'\]::text\[\]\)/);
    expect(sql).toMatch(/\('moim_reports', array\['moim'\]::text\[\]\)/);
    expect(sql).toMatch(/\('chat_reports', array\['chats'\]::text\[\]\)/);
  });

  it("레지스트리 이름 중 표가 아닌 것은 실제 표로 풀린다 (원장 함수 이름을 구독하지 않음)", () => {
    expect(adminOpsRealtimeRequiredTables()).not.toContain("admin_ads_ledger_rows");
  });

  it("운영 발행에 없던 표·관리자 SELECT 정책이 없던 표는 마이그레이션이 추가한다 (운영 2026-12-04 조회)", () => {
    const dir = path.join(process.cwd(), "supabase/migrations");
    const file = readdirSync(dir).find((f) => f.endsWith("_admin_ops_realtime_publication.sql"));
    expect(file).toBeTruthy();
    const sql = readFileSync(path.join(dir, String(file)), "utf8");
    /** 운영 2026-12-04 pg_publication_tables: supabase_realtime 에 이미 있는 표 */
    const alreadyPublished = new Set([
      "business_cash_charge_requests", "community_reports", "delivery_operation_alert_events", "feed_ad_requests",
      "member_admin_note_threads", "platform_admin_inquiries", "point_charge_requests", "reports", "store_orders",
      "store_point_charge_requests", "store_reports", "stores", "support_cases",
    ]);
    for (const t of adminOpsRealtimeRequiredTables().filter((x) => !alreadyPublished.has(x))) {
      expect(sql, t).toContain(`'${t}'`);
    }
  });
});
