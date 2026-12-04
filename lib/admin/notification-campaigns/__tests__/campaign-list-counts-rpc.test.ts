/**
 * 재감사 v2 §5-5 — 알림 캠페인 목록의 분류 숫자 5 + 상태 탭 숫자 4 (count exact 9회) → DB 함수 1회.
 * - `fixtures/campaign-list-counts-expected.json` = 고치기 전 함수(분류·탭 count exact)를 아래 픽스처에 돌린 값.
 * - 같은 픽스처를 로컬 Postgres 에 넣고 DB 함수 결과가 이 값과 같은지 대조했다(마이그레이션 머리말).
 * - 여기서는 새 묶음 함수가 RPC 1회만 부르고, 받은 값을 예전과 같은 모양으로 돌려주는지 본다.
 */
import "@/lib/i18n/admin-catalog";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { makeMemorySupabase } from "@/lib/admin/__tests__/helpers/postgrest-memory-fake";
import { CAMPAIGN_COUNT_FIXTURE, CAMPAIGN_COUNT_QUERIES } from "./campaign-list-counts.fixture";
import { parseCampaignListQuery } from "@/lib/admin/notification-campaigns/campaign-status-machine";
import {
  campaignListCountsRpcArgs,
  loadCampaignListCounts,
} from "@/lib/admin/notification-campaigns/campaign-list-service";

const EXPECTED = JSON.parse(
  readFileSync(path.join(__dirname, "fixtures/campaign-list-counts-expected.json"), "utf8")
) as Record<string, { kindCounts: unknown; tabCounts: unknown }>;

describe("loadCampaignListCounts — RPC 1회 (§5-5)", () => {
  for (const qs of CAMPAIGN_COUNT_QUERIES) {
    it(`예전 숫자와 같은 모양 · RPC 1회: ${qs || "(기본)"}`, async () => {
      const exp = EXPECTED[qs || "(none)"];
      const mem = makeMemorySupabase({
        tables: { admin_notification_campaigns: CAMPAIGN_COUNT_FIXTURE },
        rpc: {
          admin_notification_campaign_list_counts: () => ({
            data: { kinds: exp.kindCounts, tabs: exp.tabCounts },
            error: null,
          }),
        },
      });
      const q = parseCampaignListQuery(new URLSearchParams(qs));
      const out = await loadCampaignListCounts(mem.sb as never, q);
      expect(out).toEqual(exp);
      expect(mem.calls).toHaveLength(1);
      expect(mem.calls[0]).toMatchObject({ kind: "rpc", name: "admin_notification_campaign_list_counts" });
    });
  }

  it("RPC 실패 = 숫자 없음(undefined) — 목록은 그대로", async () => {
    const mem = makeMemorySupabase({ tables: {}, rpc: {} });
    const out = await loadCampaignListCounts(mem.sb as never, parseCampaignListQuery(new URLSearchParams("")));
    expect(out).toEqual({ kindCounts: undefined, tabCounts: undefined });
  });

  it("인자: 상태 묶음은 앱 단일 정의(CAMPAIGN_TAB_STATUSES)에서, 검색은 제목 패턴으로", () => {
    const args = campaignListCountsRpcArgs(parseCampaignListQuery(new URLSearchParams("q=50%25&tab=in_progress")));
    expect(args.p.tab_statuses).toEqual({
      drafting: ["draft"],
      in_progress: ["scheduled", "sending", "active", "paused"],
      completed: ["sent", "partially_failed", "failed", "cancelled", "ended"],
    });
    expect(args.p.title_pattern).toBe("%50\\%%");
  });
});

/** 로컬 Postgres 대조용 자료 내보내기 (DUMP_CAMPAIGN_COUNT_PROOF=<경로> 일 때만) */
it.runIf(process.env.DUMP_CAMPAIGN_COUNT_PROOF)("proof dump", async () => {
  const { writeFileSync } = await import("node:fs");
  const queries = CAMPAIGN_COUNT_QUERIES.map((qs) => ({
    qs,
    args: campaignListCountsRpcArgs(parseCampaignListQuery(new URLSearchParams(qs))),
    expected: EXPECTED[qs || "(none)"],
  }));
  writeFileSync(String(process.env.DUMP_CAMPAIGN_COUNT_PROOF), JSON.stringify({ rows: CAMPAIGN_COUNT_FIXTURE, queries }));
});
