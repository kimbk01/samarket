/**
 * 정보 공유 어드민 5단계 A (설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-4 D1·D2 · §5-3 S14)
 * 1) D1 조치 API 범위 검사 — 범위판이 보낸 scope 와 원장 한 건 행(`admin_ads_ledger_row`) 도메인이 다르면 403 out_of_scope
 *    (단건 · 묶음 = 그 행만 실패) · scope 없음 = 예전 그대로
 * 2) D2 원장 분류 SQL — 두 함수를 현재 정의 그대로 복사하고 팝업·당겨서 새로고침 ledger_domain CASE 만 바꿈 (구조 확인)
 * 3) S14 「지금 앱에 떠 있는 것」 묶음별 개수
 */
import "@/lib/i18n/admin-catalog";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const dispatchMock = vi.fn();
vi.mock("@/lib/admin/ads-console/server/dispatch-ads-console-action", () => ({
  dispatchAdsConsoleAction: (...args: unknown[]) => dispatchMock(...args),
}));

import {
  ADS_CONSOLE_OUT_OF_SCOPE_ERROR,
  ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY,
  adsConsoleRowOutOfScope,
  isAdsConsoleOutOfScopeError,
  parseAdsConsoleActionScope,
  withAdsConsoleActionScope,
} from "@/lib/admin/ads-console/action-scope";
import { adsConsoleActionFailureOf } from "@/lib/admin/ads-console/display";
import { adsConsoleDeleteFailureKey } from "@/lib/admin/ads-console/delete-flow";
import { countCommunityLiveAdGroups } from "@/lib/admin/domain-dashboard/community-live-surfaces-model";
import { adminMemberSharedMessages } from "@/lib/i18n/catalog/admin-member-shared";

const root = process.cwd();
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

const ADMIN = "11111111-1111-4111-8111-111111111111";
const AD_PLATFORM = "22222222-2222-4222-8222-222222222222";
const AD_COMMUNITY = "33333333-3333-4333-8333-333333333333";

/** 원장 한 건 행 가짜 — id 마다 ledger_domain 을 정한다 */
function fakeSb(domainById: Record<string, string>) {
  const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
  const sb = {
    rpc(fn: string, args: Record<string, unknown>) {
      rpcCalls.push({ fn, args });
      const id = String(args.p_id ?? "");
      const row = {
        family: "popup_campaign",
        source_id: id,
        kind: "popup_admin",
        ledger_domain: domainById[id] ?? "platform",
        ops: "live",
        status_tab: "live",
        at: "2026-12-02T00:00:00Z",
        advertiser_type: "operator",
        pay_currency: "NONE",
        pay_status: "none",
        start_at: "2026-12-01T00:00:00Z",
        end_at: "2027-01-01T00:00:00Z",
        title: "popup",
        deleted: false,
        delete_kind: "popup_campaign",
      };
      const chain = {
        select: () => chain,
        limit: async () => ({ data: [row], error: null }),
      };
      return chain;
    },
  } as unknown as SupabaseClient;
  return { sb, rpcCalls };
}

const req = () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { NextRequest } = require("next/server") as typeof import("next/server");
  return new NextRequest("http://localhost/api/admin/ads-console/action", { method: "POST" });
};

beforeEach(async () => {
  dispatchMock.mockReset();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { NextResponse } = require("next/server") as typeof import("next/server");
  dispatchMock.mockImplementation(async () => NextResponse.json({ ok: true, status: "paused" }));
});

describe("D1 범위 값 읽기", () => {
  it("없음 = 검사 없음 · community = 범위 · 그 밖 = 거부", () => {
    expect(parseAdsConsoleActionScope(undefined)).toEqual({ ok: true, scope: null });
    expect(parseAdsConsoleActionScope(null)).toEqual({ ok: true, scope: null });
    expect(parseAdsConsoleActionScope("")).toEqual({ ok: true, scope: null });
    expect(parseAdsConsoleActionScope("community")).toEqual({ ok: true, scope: "community" });
    // 어드민 감사 6단계 (2026-12-03): 마켓·배달 범위판이 생겨 trade·delivery 도 범위 값 — 그 밖 값만 거부
    expect(parseAdsConsoleActionScope("trade")).toEqual({ ok: true, scope: "trade" });
    expect(parseAdsConsoleActionScope("common")).toEqual({ ok: false });
    expect(parseAdsConsoleActionScope(1)).toEqual({ ok: false });
  });

  it("행 도메인 대조 · 몸통에 범위 붙이기", () => {
    expect(adsConsoleRowOutOfScope({ domain: "common" }, "community")).toBe(true);
    expect(adsConsoleRowOutOfScope({ domain: "community" }, "community")).toBe(false);
    expect(adsConsoleRowOutOfScope({ domain: "trade" }, null)).toBe(false);
    expect(withAdsConsoleActionScope({ kind: "x" }, "community")).toEqual({ kind: "x", scope: "community" });
    expect(withAdsConsoleActionScope({ kind: "x" }, undefined)).toEqual({ kind: "x" });
  });
});

describe("D1 단건 조치 — 원장 한 건 행으로 범위 검사", () => {
  it("범위판 + 원장 도메인 platform → 403 out_of_scope · 처리 함수 안 부름", async () => {
    const { runAdsConsoleAction } = await import("@/lib/admin/ads-console/server/run-ads-console-action");
    const { sb, rpcCalls } = fakeSb({ [AD_PLATFORM]: "platform" });
    const res = await runAdsConsoleAction(req(), {
      sb,
      adminUserId: ADMIN,
      kind: "popup_admin",
      id: AD_PLATFORM,
      action: "pause",
      payload: { reason: "x" },
      scope: "community",
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ ok: false, error: ADS_CONSOLE_OUT_OF_SCOPE_ERROR });
    expect(dispatchMock).not.toHaveBeenCalled();
    expect(rpcCalls[0]).toMatchObject({ fn: "admin_ads_ledger_row", args: { p_kind: "popup_admin", p_id: AD_PLATFORM } });
  });

  it("범위판 + 원장 도메인 community → 처리 함수로 보냄", async () => {
    const { runAdsConsoleAction } = await import("@/lib/admin/ads-console/server/run-ads-console-action");
    const { sb } = fakeSb({ [AD_COMMUNITY]: "community" });
    const res = await runAdsConsoleAction(req(), {
      sb,
      adminUserId: ADMIN,
      kind: "popup_admin",
      id: AD_COMMUNITY,
      action: "pause",
      payload: { reason: "x" },
      scope: "community",
    });
    expect(res.status).toBe(200);
    expect(dispatchMock).toHaveBeenCalledTimes(1);
  });

  it("범위 없음(공통 광고 화면) → 도메인과 상관없이 예전 그대로", async () => {
    const { runAdsConsoleAction } = await import("@/lib/admin/ads-console/server/run-ads-console-action");
    const { sb } = fakeSb({ [AD_PLATFORM]: "platform" });
    const res = await runAdsConsoleAction(req(), {
      sb,
      adminUserId: ADMIN,
      kind: "popup_admin",
      id: AD_PLATFORM,
      action: "pause",
      payload: { reason: "x" },
    });
    expect(res.status).toBe(200);
    expect(dispatchMock).toHaveBeenCalledTimes(1);
  });
});

describe("D1 묶음 조치 — 범위 밖 건만 실패, 나머지는 계속", () => {
  it("완료 1 · 실패 1(out_of_scope)", async () => {
    const { runAdsConsoleBulk } = await import("@/lib/admin/ads-console/server/run-ads-console-bulk");
    const { adsConsoleBulkSummary } = await import("@/lib/admin/ads-console/bulk-actions");
    const { sb } = fakeSb({ [AD_PLATFORM]: "platform", [AD_COMMUNITY]: "community" });
    const results = await runAdsConsoleBulk(req(), {
      sb,
      adminUserId: ADMIN,
      action: "pause",
      items: [
        { kind: "popup_admin", id: AD_PLATFORM },
        { kind: "popup_admin", id: AD_COMMUNITY },
      ],
      reason: "x",
      fault: null,
      lang: "ko",
      scope: "community",
    });
    expect(results.map((r) => [r.id, r.ok, r.status, r.error])).toEqual([
      [AD_PLATFORM, false, 403, ADS_CONSOLE_OUT_OF_SCOPE_ERROR],
      [AD_COMMUNITY, true, 200, null],
    ]);
    expect(adsConsoleBulkSummary(results)).toEqual({ done: 1, failed: 1 });
    expect(dispatchMock).toHaveBeenCalledTimes(1);
  });
});

describe("D1 화면 — 범위 밖 거부 문구 · 범위판이 scope 를 보냄 (구조 확인)", () => {
  it("상세·삭제 흐름 실패 문구 = 범위 밖 키 · 카탈로그 ko·en", () => {
    const body = { ok: false, error: "out_of_scope" };
    expect(isAdsConsoleOutOfScopeError(body)).toBe(true);
    expect(adsConsoleActionFailureOf(403, body)).toEqual({
      code: "out_of_scope",
      reasonKey: ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY,
      reload: false,
    });
    expect(adsConsoleDeleteFailureKey(body)).toBe(ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY);
    // 회원 묶음에서 닿는 파일(action-scope)이 쓰는 키라 회원 묶음 문구 파일에 있다 (분리 계약)
    expect(adminMemberSharedMessages.ko.admin_info_share_ads_action_out_of_scope).toBeTruthy();
    expect(adminMemberSharedMessages.en.admin_info_share_ads_action_out_of_scope).toBeTruthy();
  });

  it("조치 API·묶음 API 가 scope 를 읽어 실행 함수에 넘긴다", () => {
    expect(read("app/api/admin/ads-console/action/route.ts")).toContain("scope: scope.scope");
    expect(read("app/api/admin/ads-console/action/bulk/route.ts")).toContain("scope: scope.scope");
  });

  it("범위판 화면이 scope 를 보낸다 (상세 · 승인 대기 · 목록 · 삭제 흐름)", () => {
    expect(read("components/admin/ads-console/AdsConsoleDetailPage.tsx")).toContain("scope: lockedDomain");
    expect(read("components/admin/ads-console/approvals/AdsConsoleApprovalsView.tsx")).toContain(
      "withAdsConsoleActionScope(approvalActionBody(row, action, reason), lockedDomain)"
    );
    const list = read("components/admin/ads-console/AdsConsoleListPage.tsx");
    expect(list.match(/withAdsConsoleActionScope\(/g)?.length).toBe(3);
    expect(list).toContain("useAdsConsoleDelete({ onDone: load, onResult: setResult, scope: lockedDomain })");
    expect(read("components/admin/ads-console/use-ads-console-delete.tsx").match(/withAdsConsoleActionScope\(/g)?.length).toBe(3);
  });
});

describe("D2 원장 분류 SQL (구조 확인)", () => {
  const NEW = "supabase/migrations/20271202250100_ads_ledger_community_popup_pull_domain.sql";
  const OLD = "supabase/migrations/20271201180000_ads_v4_atomic_fixes.sql";
  const OLD_CASE = "           CASE WHEN NOT p.admin_direct THEN 'delivery' ELSE 'platform' END,";
  const NEW_CASE = [
    "           CASE WHEN NOT p.admin_direct THEN 'delivery'",
    "                WHEN coalesce(p.surfaces, '') <> ''",
    "                     AND string_to_array(p.surfaces, ',') <@ ARRAY['COMMUNITY', 'MOIM']::text[] THEN 'community'",
    "                ELSE 'platform' END,",
  ].join("\n");

  function functionsPart(sql: string): string {
    const start = sql.indexOf("CREATE OR REPLACE FUNCTION public.admin_ads_ledger_rows(");
    const endMarker = "GRANT EXECUTE ON FUNCTION public.admin_ads_ledger_row(text, uuid, uuid[], text, timestamptz) TO service_role;";
    const end = sql.indexOf(endMarker) + endMarker.length;
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    return sql.slice(start, end);
  }

  it("두 함수 · 팝업·당겨서 새로고침 CASE 두 곳만 바뀌고 나머지(권한·SECURITY DEFINER 포함)는 원본과 같다", () => {
    const next = read(NEW);
    const prev = read(OLD);
    const nextPart = functionsPart(next);
    expect(nextPart.split(NEW_CASE).length - 1).toBe(2);
    expect(nextPart).not.toContain(OLD_CASE);
    expect(nextPart.split(NEW_CASE).join(OLD_CASE)).toBe(functionsPart(prev));
    expect(next.match(/STABLE SECURITY DEFINER/g)?.length).toBe(2);
    expect(next).toMatch(/^BEGIN;$/m);
    expect(next).toMatch(/^COMMIT;$/m);
  });

  it("이후 마이그레이션이 두 함수를 다시 정의하지 않는다 (이 파일이 마지막 정의)", () => {
    const files = readdirSync(path.join(root, "supabase/migrations")).filter((f) => f.endsWith(".sql")).sort();
    const definers = files.filter((f) =>
      /FUNCTION\s+public\.admin_ads_ledger_rows?\s*\(/i.test(read(`supabase/migrations/${f}`).replace(/REVOKE[^;]*;|GRANT[^;]*;/g, ""))
    );
    expect(definers[definers.length - 1]).toBe(path.basename(NEW));
  });

  it("함수 본문은 ASCII 만 (원본 규칙)", () => {
    expect(/[^\x00-\x7F]/.test(functionsPart(read(NEW)))).toBe(false);
  });
});

describe("S14 지금 앱에 떠 있는 것 — 묶음별 개수", () => {
  it("묶음마다 센다 · 없는 묶음은 키 없음(0 으로 표시는 로더가)", () => {
    const c = countCommunityLiveAdGroups([
      { group: "promotion" },
      { group: "promotion" },
      { group: "popup" },
      { group: "ptr" },
    ]);
    expect(c.promotion).toBe(2);
    expect(c.popup).toBe(1);
    expect(c.ptr).toBe(1);
    expect(c.feed_banner).toBeUndefined();
  });
});
