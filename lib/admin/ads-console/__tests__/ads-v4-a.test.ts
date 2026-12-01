/**
 * 광고 설계 v4 — 작업자 A (plan-v4.html §5-1 · §6-2 · 7-1·7-2·7-5)
 * 1) 원장: 옛 인트로 게시본 행 없음(20271201150000) · 인트로 = 소재 행 → 삭제 종류 intro_creative
 * 2) 삭제: 인트로 소재(켜진 소재 = 먼저 종료 → 삭제) · 홈 배너 노출 중 = 「종료하고 삭제」
 * 3) 여러 개 한 번에: 판정 · 돈 합계 · 요청 검사 · 서버는 단건을 한 건씩(최대 50 · 다시 시도 없음 · 행마다 결과)
 * 4) 목록 거름: 상태 묶음 · 남은 날
 */
import "@/lib/i18n/admin-catalog";
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ADS_CONSOLE_BULK_MAX,
  adsConsoleBulkBody,
  adsConsoleBulkEligible,
  adsConsoleBulkMoneyTotal,
  adsConsoleBulkNeedsFault,
  adsConsoleBulkPayload,
  adsConsoleBulkSplit,
  adsConsoleBulkSummary,
  parseAdsConsoleBulkBody,
} from "@/lib/admin/ads-console/bulk-actions";
import {
  adsConsoleDaysLeft,
  adsConsoleRowFromLedger,
  filterAdsConsoleRows,
} from "@/lib/admin/ads-console/list-model";
import { ledgerStatusGroupOrFilter } from "@/lib/admin/ads-console/server/load-ads-console";
import { adsConsoleFeedCampaignIdOf } from "@/lib/admin/ads-console/server/list-thumbnails";
import { isAdsConsoleExtraDeleteKind } from "@/lib/admin/ads-console/action-matrix";
import type { AdsConsoleRow } from "@/lib/admin/ads-console/types";

const ROOT = path.resolve(__dirname, "../../../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const ID = "22222222-2222-4222-8222-222222222222";

function row(extra: Partial<AdsConsoleRow> = {}): AdsConsoleRow {
  return {
    kind: "feed_member",
    group: "feed_banner",
    id: ID,
    status: "live",
    advertiserClass: "member",
    advertiserName: null,
    advertiserId: null,
    domain: "community",
    currency: "point",
    payAmount: 1500,
    payStatus: "paid",
    refundAmount: null,
    title: "t",
    imageUrl: null,
    destination: null,
    locationKey: null,
    locationTarget: null,
    locationTargetName: null,
    startAt: null,
    endAt: null,
    impressions: null,
    clicks: null,
    pausedBy: null,
    deleteKind: "feed_request",
    linkedRequestId: null,
    linkedCampaignId: null,
    storeId: null,
    isSample: false,
    expired: false,
    ops: null,
    at: null,
    ...extra,
  };
}

describe("1) 원장 v4 마이그레이션 (7-1·7-2)", () => {
  const sql = read("supabase/migrations/20271201150000_ads_ledger_v4.sql");
  const rb = read("supabase/rollback/20271201150000_ads_ledger_v4_rollback.sql");
  const fnBody = (src: string, name: string) => {
    const start = src.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
    const end = src.indexOf("$function$;", start);
    return src.slice(start, end);
  };

  it("ASCII 만 · 두 함수 전체 정의 · 권한 그대로", () => {
    expect(/[^\x00-\x7F]/.test(sql)).toBe(false);
    expect(/[^\x00-\x7F]/.test(rb)).toBe(false);
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.admin_ads_ledger_rows(uuid[], text, timestamptz, boolean) TO service_role;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.admin_ads_ledger_row(text, uuid, uuid[], text, timestamptz) TO service_role;");
  });

  it.each(["admin_ads_ledger_rows", "admin_ads_ledger_row"])("%s: 옛 인트로 게시본 CTE·행이 없고 소재 행만 남는다", (name) => {
    const body = fnBody(sql, name);
    expect(body.length).toBeGreaterThan(1000);
    expect(body).not.toContain("launch_intro_publications");
    expect(body).not.toContain("launch_intro_live");
    expect(body).not.toContain("FROM intro i");
    // 소재 행은 그대로 1개
    expect(body.split("FROM intro_pool ip").length - 1).toBe(1);
    expect(body).toContain("FROM public.launch_intro_creatives c");
    // 매장 팝업 신청 삭제 표시 (20271201140000 Part 2-C 의 deleted_at)
    expect(body).toContain(
      "EXISTS (SELECT 1 FROM public.platform_popup_owner_requests drq WHERE drq.id = q.id AND drq.deleted_at IS NOT NULL), q.id, NULL::uuid"
    );
    expect(body).not.toContain("NULL::text, false, q.id, NULL::uuid");
  });

  it("기준 정의와 다른 곳은 인트로 게시본·팝업 삭제 표시뿐 (나머지 원문 그대로)", () => {
    const strip = (s: string) =>
      s
        .split("\n")
        .filter((l) => !/[^\x00-\x7F]/.test(l.split("--")[0]))
        .map((l) => (/[^\x00-\x7F]/.test(l) ? l.split("--")[0].trimEnd() : l))
        .filter((l) => l.trim() !== "")
        .join("\n");
    const base = strip(fnBody(read("supabase/migrations/20271201130000_ads_console_perf.sql"), "admin_ads_ledger_row"));
    const mine = strip(fnBody(sql, "admin_ads_ledger_row"));
    const removedIntro = base
      .replace(/\n {2}intro AS \(\n[\s\S]*?\n {2}\),(?=\n {2}intro_pool AS)/, "")
      .replace(/\n {4}UNION ALL\n {4}SELECT 'intro', 10, i\.id, [\s\S]*?\n {6}FROM intro i(?=\n {4}UNION ALL)/, "")
      .replace(
        "NULL::text, false, q.id, NULL::uuid",
        "NULL::text, EXISTS (SELECT 1 FROM public.platform_popup_owner_requests drq WHERE drq.id = q.id AND drq.deleted_at IS NOT NULL), q.id, NULL::uuid"
      );
    expect(mine).toBe(removedIntro);
  });

  it("되돌리기 = 기준 정의 그대로 (게시본 행 다시 보임) · 140000 되돌리기보다 먼저", () => {
    expect(fnBody(rb, "admin_ads_ledger_rows")).toContain("launch_intro_publications");
    expect(fnBody(rb, "admin_ads_ledger_row")).toContain("launch_intro_publications");
    expect(rb).toContain("BEFORE 20271201140000 Part 2 rollback");
  });

  it("웹: 인트로 원장 행 → 인트로 소재 삭제 종류 · 이름 그대로", () => {
    const r = adsConsoleRowFromLedger({
      kind: "intro",
      family: "intro",
      source_id: ID,
      status_tab: "live",
      title: "디픽 배달 오픈",
      advertiser_type: "operator",
      ledger_domain: "platform",
      pay_currency: "NONE",
      delete_kind: null,
      deleted: false,
    });
    expect(r).toMatchObject({ kind: "intro", deleteKind: "intro_creative", title: "디픽 배달 오픈", status: "live" });
    expect(isAdsConsoleExtraDeleteKind("intro_creative")).toBe(true);
  });
});

// 2) 인트로 소재·홈 배너 삭제는 삭제 표시 → 되살리기 / 영구 삭제로 바뀌었다(설계 v4 5-1 · 독립 감사) —
//    시험은 lib/admin/ads-console/__tests__/ads-v4-g3-atomic.test.ts 「4) 삭제 → 삭제됨 → 되살리기 / 영구 삭제」.

describe("3) 여러 개 한 번에 — 판정·돈 합계·요청", () => {
  it("할 수 있는 행만 (단건 판정 표의 켜진 API 버튼)", () => {
    const live = row();
    const held = row({ id: "h", status: "pending", payStatus: "held" });
    const deleted = row({ id: "d", status: "deleted" });
    const op = row({ id: "o", kind: "feed_admin", advertiserClass: "operator", currency: "free", payAmount: null, status: "ended" });
    expect(adsConsoleBulkEligible(live, "pause")).toBe(true);
    expect(adsConsoleBulkEligible(held, "pause")).toBe(false);
    expect(adsConsoleBulkEligible(held, "delete")).toBe(false);
    expect(adsConsoleBulkEligible(deleted, "delete")).toBe(false);
    expect(adsConsoleBulkEligible(op, "delete")).toBe(true);
    expect(adsConsoleBulkEligible(op, "end")).toBe(false);
    const split = adsConsoleBulkSplit([live, held, deleted, op], "delete");
    expect(split.ok.map((r) => r.id)).toEqual([ID, "o"]);
    expect(split.skipped.map((r) => r.id)).toEqual(["h", "d"]);
  });

  it("돈 합계 = 결제한 광고 결제 금액 (포인트·Cash 따로 · 보류·무료 제외)", () => {
    expect(
      adsConsoleBulkMoneyTotal([
        row(),
        row({ payStatus: "partial_refund", payAmount: 500 }),
        row({ payStatus: "held", payAmount: 9999 }),
        row({ currency: "cash", payAmount: 20000 }),
        row({ currency: "free", payAmount: 1 }),
      ])
    ).toEqual({ point: 2000, cashMinor: 20000 });
  });

  it("귀책 = 회원·매장 광고의 종료·삭제만 · 본문 = 종료 사유 / 귀책", () => {
    expect(adsConsoleBulkNeedsFault(row(), "end")).toBe(true);
    expect(adsConsoleBulkNeedsFault(row(), "pause")).toBe(false);
    expect(adsConsoleBulkNeedsFault(row({ advertiserClass: "operator" }), "delete")).toBe(false);
    expect(adsConsoleBulkPayload("end", { reason: "r1", fault: "operator", lang: "ko" })).toEqual({ reason: "r1", lang: "ko", endReason: "operator" });
    expect(adsConsoleBulkPayload("delete", { reason: "r1", fault: "advertiser", lang: "en" })).toEqual({ reason: "r1", lang: "en", fault: "advertiser" });
    expect(adsConsoleBulkPayload("pause", { reason: "r1", fault: "operator", lang: "ko" })).toEqual({ reason: "r1", lang: "ko" });
  });

  it("요청 검사: 최대 50 · 중복 제거 · 사유 2자 · 잘못된 값 거부", () => {
    const body = adsConsoleBulkBody("pause", [row(), row()], { reason: " 점검 ", fault: null, lang: "ko" });
    const parsed = parseAdsConsoleBulkBody(body);
    expect(parsed).toMatchObject({ ok: true, action: "pause", items: [{ kind: "feed_member", id: ID }], reason: "점검" });
    const many = Array.from({ length: ADS_CONSOLE_BULK_MAX + 1 }, (_, i) => ({ kind: "feed_admin", id: `a${i}` }));
    expect(parseAdsConsoleBulkBody({ action: "pause", items: many, reason: "점검" })).toEqual({ ok: false, error: "too_many" });
    expect(parseAdsConsoleBulkBody({ action: "approve", items: [{ kind: "feed_admin", id: "a" }], reason: "점검" })).toEqual({
      ok: false,
      error: "invalid_input",
    });
    expect(parseAdsConsoleBulkBody({ action: "end", items: [{ kind: "nope", id: "a" }], reason: "점검" })).toEqual({ ok: false, error: "invalid_input" });
    expect(parseAdsConsoleBulkBody({ action: "end", items: [], reason: "점검" })).toEqual({ ok: false, error: "empty" });
    expect(parseAdsConsoleBulkBody({ action: "end", items: [{ kind: "feed_admin", id: "a" }], reason: "x" })).toEqual({
      ok: false,
      error: "reason_required",
    });
    expect(parseAdsConsoleBulkBody({ action: "end", items: [{ kind: "feed_admin", id: "a" }], reason: "점검", fault: "boss" })).toEqual({
      ok: false,
      error: "invalid_input",
    });
  });
});

describe("3) 여러 개 한 번에 — 서버 (단건 함수를 한 건씩)", () => {
  // 앞 묶음의 vi.resetModules 뒤 새로 불러오는 번역 모듈에도 어드민 문구를 등록한다 (C3)
  beforeEach(async () => {
    vi.resetModules();
    await import("@/lib/i18n/admin-catalog");
  });
  const req = () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { NextRequest } = require("next/server") as typeof import("next/server");
    return new NextRequest("http://localhost/api/admin/ads-console/action/bulk", { method: "POST" });
  };

  it("차례로 한 번씩 · 실패해도 다음 건 계속 · 다시 시도 없음 · 행마다 결과 · 사유·귀책 전달", async () => {
    const { runAdsConsoleBulk } = await import("@/lib/admin/ads-console/server/run-ads-console-bulk");
    const calls: { id: string; action: string; payload: Record<string, unknown> }[] = [];
    const runOne = vi.fn(async (_req: unknown, ctx: { id: string; action: string; payload: Record<string, unknown> }) => {
      calls.push({ id: ctx.id, action: ctx.action, payload: ctx.payload });
      if (ctx.id === "b") return new Response(JSON.stringify({ ok: false, error: "action_not_allowed", reasonKey: "ads_v4_a_reason_already_ended" }), { status: 409 });
      if (ctx.id === "c") throw new Error("boom");
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const results = await runAdsConsoleBulk(
      req(),
      {
        sb: {} as SupabaseClient,
        adminUserId: ID,
        action: "end",
        items: [
          { kind: "feed_member", id: "a" },
          { kind: "feed_member", id: "b" },
          { kind: "feed_member", id: "c" },
          { kind: "feed_admin", id: "d" },
        ],
        reason: "정리",
        fault: "operator",
        lang: "ko",
      },
      runOne as never
    );
    expect(runOne).toHaveBeenCalledTimes(4);
    expect(calls.map((c) => c.id)).toEqual(["a", "b", "c", "d"]);
    expect(calls[0]).toMatchObject({ action: "end", payload: { reason: "정리", endReason: "operator", lang: "ko" } });
    expect(results.map((r) => [r.id, r.ok, r.status, r.error])).toEqual([
      ["a", true, 200, null],
      ["b", false, 409, "action_not_allowed"],
      ["c", false, 500, "action_failed"],
      ["d", true, 200, null],
    ]);
    expect(results[1]!.reasonKey).toBe("ads_v4_a_reason_already_ended");
    expect(adsConsoleBulkSummary(results)).toEqual({ done: 2, failed: 2 });
  });

  it("최대 50건까지만 부른다", async () => {
    const { runAdsConsoleBulk } = await import("@/lib/admin/ads-console/server/run-ads-console-bulk");
    const runOne = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const items = Array.from({ length: 70 }, (_, i) => ({ kind: "feed_admin" as const, id: `x${i}` }));
    const results = await runAdsConsoleBulk(
      req(),
      { sb: {} as SupabaseClient, adminUserId: ID, action: "pause", items, reason: "정리", fault: null, lang: "ko" },
      runOne as never
    );
    expect(runOne).toHaveBeenCalledTimes(ADS_CONSOLE_BULK_MAX);
    expect(results).toHaveLength(ADS_CONSOLE_BULK_MAX);
  });

  it("조치 API·묶음 API 가 같은 단건 실행 함수를 쓴다 (구조)", () => {
    expect(read("app/api/admin/ads-console/action/route.ts")).toContain("runAdsConsoleAction(req,");
    expect(read("app/api/admin/ads-console/action/bulk/route.ts")).toContain("runAdsConsoleBulk(req,");
    expect(read("lib/admin/ads-console/server/run-ads-console-bulk.ts")).not.toMatch(/while\s*\(/);
  });
});

describe("4) 목록 거름·칸 (§6-2)", () => {
  const now = Date.parse("2026-12-01T06:00:00Z");
  it("상태 묶음: 진행 중 = 승인 대기·예약·노출 중·일시중지 · 종료·반려 · 삭제됨", () => {
    const rows = (["draft", "pending", "scheduled", "live", "paused", "ended", "rejected", "deleted"] as const).map((s) =>
      row({ id: s, status: s })
    );
    expect(filterAdsConsoleRows(rows, { statusGroup: "active" }, now).map((r) => r.id)).toEqual(["pending", "scheduled", "live", "paused"]);
    expect(filterAdsConsoleRows(rows, { statusGroup: "closed" }, now).map((r) => r.id)).toEqual(["ended", "rejected"]);
    expect(filterAdsConsoleRows(rows, { statusGroup: "deleted" }, now).map((r) => r.id)).toEqual(["deleted"]);
    // 상태(옛 주소 ?status=)가 있으면 그것이 먼저
    expect(filterAdsConsoleRows(rows, { status: "draft", statusGroup: "active" }, now).map((r) => r.id)).toEqual(["draft"]);
    expect(ledgerStatusGroupOrFilter("active")).toContain("status_tab.in.(pending,scheduled,live,waiting,paused)");
    expect(ledgerStatusGroupOrFilter("closed")).toContain("status_tab.in.(ended,rejected)");
    expect(ledgerStatusGroupOrFilter("deleted")).toBe("status_tab.eq.deleted");
    expect(ledgerStatusGroupOrFilter(null)).toBeNull();
  });

  it("남은 날 = 진행 중 행 끝 시각까지 (하루 안 = 0 · 끝난 행 = 없음)", () => {
    expect(adsConsoleDaysLeft(row({ endAt: new Date(now + 13.5 * 86_400_000).toISOString() }), now)).toBe(13);
    expect(adsConsoleDaysLeft(row({ endAt: new Date(now + 3_600_000).toISOString() }), now)).toBe(0);
    expect(adsConsoleDaysLeft(row({ status: "ended", endAt: new Date(now + 86_400_000 * 3).toISOString() }), now)).toBeNull();
    expect(adsConsoleDaysLeft(row({ endAt: null }), now)).toBeNull();
  });

  it("그림 칸: 피드 배너는 연결 캠페인 소재 (회원 신청 = 연결 캠페인 · 운영 = 자기 id)", () => {
    expect(adsConsoleFeedCampaignIdOf(row({ linkedCampaignId: "c1" }))).toBe("c1");
    expect(adsConsoleFeedCampaignIdOf(row({ linkedCampaignId: null }))).toBeNull();
    expect(adsConsoleFeedCampaignIdOf(row({ kind: "feed_admin", id: "c2" }))).toBe("c2");
    expect(adsConsoleFeedCampaignIdOf(row({ kind: "intro" }))).toBeNull();
  });
});
