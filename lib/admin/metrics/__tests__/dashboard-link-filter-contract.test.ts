/**
 * 숫자 링크 = 같은 거름 (관리자 감사 3단계 · 대시보드·종 숫자 정확성).
 *
 * 대시보드 지표(registry `ADMIN_METRIC_DEFINITIONS` · 요약 띠 · 탭 바로가기), 커뮤니티 지표(`COMMUNITY_METRIC_DEFINITIONS`),
 * 처리 대기 목록 주소(`ADMIN_ACTION_QUEUE_REGISTRY.listHref`) **전부**를 실제 `app/admin/**​/page.tsx` 로 따라간다.
 * - 페이지 소스에 `redirect(` 가 있으면 그 페이지 기본 함수를 **실제로 실행**하고(`next/navigation` redirect 만 가짜),
 *   넘긴 주소를 다음 단계로 따라간다 (최대 6번).
 * - 마지막 주소에 원래 링크의 쿼리 키·값이 **그대로** 있어야 한다. 이름만 바뀐 값은 아래 `RENAMED` 표에 이유와 함께 적는다.
 * - 커뮤니티 화면(`COMMUNITY_ADMIN_PAGE_FILTERS`)에 닿으면 그 화면이 읽는 키·값만 써야 한다 (화면이 무시하는 키 = 조용히 버림).
 * 소스 문자열 비교가 아니라 redirect 함수를 실행해 판정한다.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- 페이지 기본 함수의 인자·반환 모양은 페이지마다 다르다 */
import "@/lib/i18n/admin-catalog";
import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

class RedirectSignal extends Error {
  constructor(readonly url: string) {
    super(`redirect:${url}`);
  }
}

vi.mock("next/navigation", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  redirect: (url: string) => {
    throw new RedirectSignal(url);
  },
  permanentRedirect: (url: string) => {
    throw new RedirectSignal(url);
  },
}));

import { ADMIN_ACTION_QUEUE_REGISTRY } from "@/lib/admin/admin-action-queue-registry";
import {
  ADMIN_DASHBOARD_BAND,
  ADMIN_DASHBOARD_TABS,
  ADMIN_METRIC_DEFINITIONS,
  getAdminMetricDefinition,
  resolveAdminMetricHref,
} from "@/lib/admin/metrics/registry";
import {
  COMMUNITY_ADMIN_PAGE_FILTERS,
  COMMUNITY_METRIC_DEFINITIONS,
  communityPeriodMetricHref,
} from "@/lib/admin/metrics/community-metrics";
import { resolveAdminDashboardPeriod } from "@/lib/admin/metrics/dashboard-period";
import { buildAdminActionQueueCountsRpcParams } from "@/lib/admin/admin-action-queue";
import { resolveTradeReportPageScope, TRADE_REPORT_SCOPE_TARGET_TYPES } from "@/lib/admin/trade-admin/trade-report-scope";

const ROOT = path.resolve(__dirname, "../../../..");
const NOW = new Date("2026-12-03T04:00:00.000Z");
const RANGE = resolveAdminDashboardPeriod("7d", NOW);
const HREF_PARAMS = { todayPht: "2026-12-03", range: RANGE };

/**
 * 이름만 바뀐 거름 (같은 뜻) — `원래 경로|키=값` → 마지막 주소에 있어야 하는 `키=값`.
 * 새 줄을 넣을 때는 두 값이 같은 행 집합이라는 근거를 주석으로 적는다.
 */
const RENAMED: Readonly<Record<string, string>> = {
  // 옛 거래 신고 주소 `/admin/reports?domain=trade` → 거래 신고 화면 자체가 거래 범위 (tradeReportsRedirectHref 가 domain 만 뺀다)
  "/admin/reports|domain=trade": "@path=/admin/trade/reports",
};

/**
 * 감사 3단계 지시 범위(DB1~DB12) 밖에서 이 시험이 찾아낸 결함 — 고치지 않고 보고만 (AGENTS.md 「지시 범위 밖 작업 금지」).
 * 여기 있는 줄은 지금도 실패해야 한다(아래 시험이 확인) — 고치면 이 표에서 지운다.
 */
const KNOWN_OUT_OF_SCOPE: Readonly<Record<string, string>> = {
  // 광고 현황 링크 `?status=waiting` → 옛 거름 넘김(adsConsoleOverviewLegacyRedirect)이 전체 광고 `status=live` 로 바꾼다.
  // 숫자 = 광고 워크스페이스 요약 waiting, 목록 = 노출 중(live·waiting 합) → 같은 거름 아님
  "metric ads.waiting": "status=waiting",
  // `?status=incomplete` → 전체 광고 `status=draft` (원장 incomplete·draft 를 한 상태로 합침) — 숫자 정의와 같은지 확인 못 함
  "metric ads.incomplete": "status=incomplete",
  // 바로가기 `/admin/delivery-ads/manage?view=actionable` → 전체 광고 domain=delivery, `view` 버림
  "shortcut ads_ops.delivery_ads": "view=actionable",
};

type Link = { source: string; href: string };

function collectLinks(): Link[] {
  const out: Link[] = [];
  for (const def of ADMIN_METRIC_DEFINITIONS) {
    out.push({ source: `metric ${def.id}`, href: resolveAdminMetricHref(def, HREF_PARAMS) });
  }
  for (const tile of ADMIN_DASHBOARD_BAND) {
    for (const id of [tile.primaryMetricId, tile.secondaryMetricId].filter(Boolean) as string[]) {
      out.push({ source: `band ${tile.id}:${id}`, href: resolveAdminMetricHref(getAdminMetricDefinition(id), HREF_PARAMS) });
    }
  }
  for (const tab of ADMIN_DASHBOARD_TABS) {
    for (const s of tab.shortcuts) out.push({ source: `shortcut ${tab.id}.${s.id}`, href: s.href });
  }
  for (const def of COMMUNITY_METRIC_DEFINITIONS) {
    const href =
      def.section === "period" ? communityPeriodMetricHref(def.href, { period: "7d", from: null, to: null }) : def.href;
    out.push({ source: `community ${def.id}`, href });
  }
  for (const def of ADMIN_ACTION_QUEUE_REGISTRY) {
    if (def.listHref) out.push({ source: `queue ${def.key}`, href: def.listHref });
  }
  return out;
}

/** `/admin/a/b` → app/admin/a/b/page.tsx (동적 칸 `[x]` 허용) */
function pageFileOf(pathname: string): string | null {
  const segs = pathname.split("/").filter(Boolean);
  let dir = path.join(ROOT, "app");
  for (const seg of segs) {
    const exact = path.join(dir, seg);
    if (fs.existsSync(exact) && fs.statSync(exact).isDirectory()) {
      dir = exact;
      continue;
    }
    const dyn = fs.existsSync(dir) ? fs.readdirSync(dir).find((d) => /^\[[^\]]+\]$/.test(d)) : undefined;
    if (!dyn) return null;
    dir = path.join(dir, dyn);
  }
  for (const f of ["page.tsx", "page.ts"]) {
    const p = path.join(dir, f);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function spObject(u: URL): Record<string, string | string[]> {
  const o: Record<string, string | string[]> = {};
  for (const k of new Set(u.searchParams.keys())) {
    const all = u.searchParams.getAll(k);
    o[k] = all.length > 1 ? all : all[0];
  }
  return o;
}

/** 한 단계 — 페이지가 넘기면 새 주소, 아니면 null */
async function step(u: URL): Promise<string | null> {
  const file = pageFileOf(u.pathname);
  if (!file) throw new Error(`page_not_found:${u.pathname}`);
  const src = fs.readFileSync(file, "utf8");
  if (!/\bredirect\(/.test(src)) return null;
  const rel = path.relative(ROOT, file).replace(/\\/g, "/").replace(/\.tsx?$/, "");
  const mod = (await import(/* @vite-ignore */ `@/${rel}`)) as { default: (props: any) => unknown };
  try {
    await mod.default({ searchParams: Promise.resolve(spObject(u)), params: Promise.resolve({}) });
    return null;
  } catch (e) {
    if (e instanceof RedirectSignal) return e.url;
    throw e;
  }
}

async function follow(href: string): Promise<{ final: URL; hops: string[] }> {
  let u = new URL(href.split("#")[0], "http://admin.local");
  const hops = [u.pathname + u.search];
  for (let i = 0; i < 6; i += 1) {
    const next = await step(u);
    if (!next) return { final: u, hops };
    u = new URL(next, "http://admin.local");
    hops.push(u.pathname + u.search);
  }
  throw new Error(`redirect_loop:${hops.join(" → ")}`);
}

/** 원래 링크의 키·값이 마지막 주소에서 사라진 목록 */
function droppedParams(original: URL, final: URL): string[] {
  const out: string[] = [];
  for (const [k, v] of original.searchParams) {
    if (final.searchParams.getAll(k).includes(v)) continue;
    const renamed = RENAMED[`${original.pathname}|${k}=${v}`];
    if (renamed) {
      if (renamed.startsWith("@path=") ? final.pathname === renamed.slice(6) : final.searchParams.getAll(renamed.split("=")[0]).includes(renamed.split("=").slice(1).join("="))) {
        continue;
      }
    }
    out.push(`${k}=${v}`);
  }
  return out;
}

/** 커뮤니티 화면 계약 밖 키·값 (화면이 읽지 않아 조용히 버려지는 값) */
function unreadCommunityParams(final: URL): string[] {
  const contract = COMMUNITY_ADMIN_PAGE_FILTERS[final.pathname];
  if (!contract) return [];
  const out: string[] = [];
  for (const [k, v] of final.searchParams) {
    if (!(k in contract)) out.push(`${k}=${v} (key not read)`);
    else if (contract[k] && !contract[k]!.includes(v)) out.push(`${k}=${v} (value not read)`);
  }
  return out;
}

describe("dashboard / badge link filter contract — 숫자 링크는 같은 거름 목록을 연다", () => {
  const links = collectLinks();

  it("모든 링크를 모았다 (지표·띠·바로가기·커뮤니티·처리 대기)", () => {
    expect(links.length).toBeGreaterThan(60);
  });

  it("redirect 를 따라가도 원래 쿼리 키·값이 하나도 사라지지 않는다", async () => {
    const failures: string[] = [];
    for (const l of links) {
      const original = new URL(l.href.split("#")[0], "http://admin.local");
      let res: { final: URL; hops: string[] };
      try {
        res = await follow(l.href);
      } catch (e) {
        failures.push(`${l.source}: ${l.href} → ERROR ${(e as Error).message}`);
        continue;
      }
      const dropped = droppedParams(original, res.final);
      const unread = unreadCommunityParams(res.final);
      if (dropped.length || unread.length) {
        failures.push(
          `${l.source}: ${res.hops.join(" → ")}${dropped.length ? ` · dropped [${dropped.join(", ")}]` : ""}${
            unread.length ? ` · unread [${unread.join(", ")}]` : ""
          }`
        );
      }
    }
    const unknown = failures.filter((f) => !Object.keys(KNOWN_OUT_OF_SCOPE).some((k) => f.startsWith(`${k}:`)));
    expect(unknown).toEqual([]);
    // 범위 밖 결함 표가 낡지 않게 — 표의 줄은 아직 그 값을 버리고 있어야 한다
    for (const [source, param] of Object.entries(KNOWN_OUT_OF_SCOPE)) {
      expect(
        failures.some((f) => f.startsWith(`${source}:`) && f.includes(param)),
        `${source} 가 고쳐졌으면 KNOWN_OUT_OF_SCOPE 에서 지운다`
      ).toBe(true);
    }
  }, 120_000);
});

/**
 * 주소 키·값만으로는 모자란다 — 거래 신고 화면은 `scope` 가 없으면 스스로 「거래글」 탭(product·post)을 연다.
 * 처리 대기 숫자가 세는 대상 종류 = 링크가 실제로 여는 탭의 대상 종류 (감사 3단계 재감사).
 */
describe("trade report queue counts = the tab the trade report page actually opens", () => {
  it("거래 신고 화면으로 가는 처리 대기 항목마다 숫자 대상 종류 = 열리는 탭 대상 종류", async () => {
    const p = buildAdminActionQueueCountsRpcParams(NOW) as Record<string, unknown>;
    /** 처리 대기 칸 → 숫자가 세는 reports.target_type (RPC 인자 그대로) */
    const COUNTED: Record<string, unknown> = {
      reports: p.trade_report_target_types,
      trade_user_reports: p.trade_user_report_target_types,
    };
    const failures: string[] = [];
    let checked = 0;
    for (const def of ADMIN_ACTION_QUEUE_REGISTRY) {
      if (!def.listHref) continue;
      const { final, hops } = await follow(def.listHref);
      if (final.pathname !== "/admin/trade/reports") continue;
      checked += 1;
      const scope = resolveTradeReportPageScope((k) => final.searchParams.get(k));
      const counted = COUNTED[def.key];
      if (!Array.isArray(counted)) {
        failures.push(`${def.key}: counted target types unknown (add to COUNTED)`);
        continue;
      }
      const opened = scope === "chat" ? null : [...TRADE_REPORT_SCOPE_TARGET_TYPES[scope]].sort();
      const got = [...(counted as string[])].sort();
      if (!opened || JSON.stringify(opened) !== JSON.stringify(got)) {
        failures.push(`${def.key}: ${hops.join(" → ")} opens tab ${scope} [${opened?.join(",") ?? "chat queue"}] but counts [${got.join(",")}]`);
      }
    }
    expect(checked).toBeGreaterThan(0);
    expect(failures).toEqual([]);
  }, 60_000);
});
