/**
 * 2026-11-29 대시보드 자동 갱신 호출 비용 설계 A — 알림 지표는 건수만 센다.
 * 설계: docs/audit/supabase-request-surge-2026-11-18/admin-dashboard-autorefresh-cost-design-2026-11-29.md
 * 예전 코드(목록 함수로 total)는 지표 1개에 목록 GET + 분류 HEAD 5 + 탭 HEAD 4 = 10번 이상 불렀다 → 「1번」 시험이 실패한다.
 * 독립 재감사: HEAD 는 오류 본문이 비어(postgrest-js) 보관 열 대체 처리가 안 된다 → 건수 요청은 GET 이어야 한다.
 */
import "@/lib/i18n/admin-catalog";
import { describe, expect, it } from "vitest";
import {
  countAdminNotificationCampaigns,
  listAdminNotificationCampaigns,
} from "@/lib/admin/notification-campaigns/campaign-list-service";
import { parseCampaignListQuery } from "@/lib/admin/notification-campaigns/campaign-status-machine";
import { createFakeSupabase } from "@/lib/admin/notification-campaigns/__tests__/fake-supabase-recorder";

const q = (s: string) => parseCampaignListQuery(new URLSearchParams(s));
/** 대시보드 알림 지표 3개의 링크 질의 (registry href) */
const DASHBOARD_QUERIES = ["tab=completed&status=failed", "tab=completed&status=partially_failed", "tab=in_progress"];

describe("알림 지표 — 건수만", () => {
  for (const qs of DASHBOARD_QUERIES) {
    it(`${qs}: 요청 1번(행 최대 1개) · 목록 화면 total 과 같은 거르기·같은 값`, async () => {
      const count = createFakeSupabase(() => ({ data: null, count: 7 }));
      const r = await countAdminNotificationCampaigns(count.svc as never, q(qs));
      expect(r).toEqual({ ok: true, total: 7 });
      expect(count.calls).toHaveLength(1);
      /** HEAD 는 오류 본문을 못 읽는다 → GET(오류 코드로 보관 열 대체 처리) */
      expect(count.calls[0].head).toBe(false);
      expect(count.calls[0].table).toBe("admin_notification_campaigns");

      const list = createFakeSupabase((c) => (c.table === "admin_notification_campaigns" ? { data: [], count: 7 } : { data: [] }));
      const l = await listAdminNotificationCampaigns(list.svc as never, q(qs));
      expect(l.ok && l.total).toBe(7);
      const listMain = list.calls.find((c) => c.table === "admin_notification_campaigns" && !c.head)!;
      /** 같은 거르기 — 조건과 순서가 같다(가짜는 정렬을 기록하지 않는다) */
      expect(count.calls[0].filters).toEqual(listMain.filters);
      /** 목록 경로의 호출 수(목록 + 숫자 묶음 RPC — 재감사 v2 §5-5) — 이것이 지표마다 들던 비용 */
      expect(list.calls.length + list.rpcCalls.length).toBeGreaterThan(1);
    });
  }

  it("보관 열이 없는 예전 DB: 보관 조건 없이 다시 센다 · 보관 탭은 0", async () => {
    let n = 0;
    const f = createFakeSupabase(() => {
      n += 1;
      return n === 1 ? { error: { code: "42703", message: "column archived_at does not exist" } } : { count: 3 };
    });
    expect(await countAdminNotificationCampaigns(f.svc as never, q("tab=in_progress"))).toEqual({ ok: true, total: 3 });
    expect(f.calls).toHaveLength(2);
    expect(f.calls[1].filters.some(([, col]) => col === "archived_at")).toBe(false);
    const g = createFakeSupabase(() => ({ error: { code: "42703", message: "column archived_at does not exist" } }));
    expect(await countAdminNotificationCampaigns(g.svc as never, q("tab=archived"))).toEqual({ ok: true, total: 0 });
  });

  it("표 없음 = 0 · 그 밖 오류 = 실패(지표 「—」)", async () => {
    const missing = createFakeSupabase(() => ({ error: { code: "42P01", message: "relation does not exist" } }));
    expect(await countAdminNotificationCampaigns(missing.svc as never, q("tab=in_progress"))).toEqual({ ok: true, total: 0 });
    const bad = createFakeSupabase(() => ({ error: { code: "57014", message: "timeout" } }));
    expect((await countAdminNotificationCampaigns(bad.svc as never, q("tab=in_progress"))).ok).toBe(false);
  });

  it("결과 거르기(회원 단위)는 건수만으로 셀 수 없어 받지 않는다", async () => {
    const f = createFakeSupabase(() => ({ count: 1 }));
    const r = await countAdminNotificationCampaigns(f.svc as never, q("tab=completed&res=fail"));
    expect(r.ok).toBe(false);
    expect(f.calls).toHaveLength(0);
  });
});
