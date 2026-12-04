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

import {
  ADMIN_ACTION_QUEUE_REGISTRY,
  ADMIN_QUEUE_BADGE_LANDINGS,
  adminQueueBadgeLandingHref,
  type AdminActionQueueCategory,
} from "@/lib/admin/admin-action-queue-registry";
import { adminMenu, type AdminMenuItem } from "@/components/admin/admin-menu";
import { ADS_CONSOLE_KIND_CAPS } from "@/lib/admin/ads-console/action-matrix";
import { chargeListApiUrl, parseChargeStatusFilter, parseChargeTab } from "@/components/admin/ads-console/charges/charges-model";
import { parsePointChargeStatusFilter } from "@/lib/points/admin-point-charge-list-query";
import { parseChatReportQueueQuery } from "@/lib/admin/chat-admin/admin-chat-report-queue-model";
import { chatReportQueueRpcArgs } from "@/lib/admin-chat-reports/list-chat-report-queue";
import { MOIM_ADMIN_REPORT_TABS, moimAdminReportRawStatuses, pickEnum } from "@/lib/admin/moim/moim-admin-contract";
import { resolveCommissionTab, tabLedgerState } from "@/components/stores/commission/StoreCommissionLedgerParts";
import { OWNER_EVENT_PROMO_PENDING_STATUSES } from "@/lib/platform-event-owner-requests/types";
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
  // 어드민 감사 6단계 (2026-12-03): 3단계에서 남긴 3건을 고쳐 지웠다 —
  // ads.waiting = 지표 삭제(광고 화면은 노출 대기를 노출 중에 합침) · ads.incomplete = 전체 광고 `status=draft` 를 바로 열고 숫자도 같은 읽기 ·
  // 바로가기 delivery_ads = 배달 광고 범위판 승인 대기(`/admin/delivery/ads/approvals`)를 바로 연다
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
  for (const [menuKey, l] of Object.entries(ADMIN_QUEUE_BADGE_LANDINGS)) {
    out.push({ source: `badge ${menuKey}`, href: l.href });
    for (const tab of l.tabs ?? []) out.push({ source: `badge-tab ${menuKey}`, href: tab.href });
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

/**
 * 사이드바 배지 → 도착 화면 (재감사 v2 §3 자동 검사 ②) — 배지 숫자 칸마다 「누르면 가는 화면의 목록 API 거름 = 숫자 정의」.
 * 메뉴 주소는 등록부에서만 오고, 배지 칸은 도착 화면(본문 또는 탭) 한 곳에 정확히 한 번 보인다.
 */
function walkMenu(items: readonly AdminMenuItem[], out: AdminMenuItem[] = []): AdminMenuItem[] {
  for (const it of items) {
    out.push(it);
    if (it.children) walkMenu(it.children, out);
  }
  return out;
}

const sorted = (a: readonly string[] | null | undefined) => [...(a ?? [])].sort().join(",");

/** 도착 화면 주소 → 그 화면이 목록 API 에 넘기는 거름 (화면 코드의 해석 함수 그대로) */
function screenFilterOf(category: AdminActionQueueCategory, u: URL): string | null {
  const sp = u.searchParams;
  switch (category) {
    case "user_charges":
    case "cash_charges": {
      if (u.pathname !== "/admin/advertising/charges") return `path:${u.pathname}`;
      const view = parseChargeTab(sp.get("charge"));
      const tab = category === "user_charges" ? "point" : "cash";
      if (view !== "all" && view !== tab) return `tab:${view}`;
      const api = new URL(chargeListApiUrl({ tab, status: parseChargeStatusFilter(sp.get("status")), page: 1, size: 20 }), "http://x");
      return tab === "point" ? sorted(parsePointChargeStatusFilter(api.searchParams.get("status"))) : sorted([api.searchParams.get("status") ?? ""]);
    }
    case "messenger_actionable":
    case "trade_chat_reports": {
      if (u.pathname !== "/admin/chats/reported") return `path:${u.pathname}`;
      const args = chatReportQueueRpcArgs(parseChatReportQueueQuery(sp), { limit: 20, offset: 0 });
      const st = (args.p_statuses ?? {}) as Record<string, string[]>;
      return (args.p_sources as string[]).sort().map((s) => `${s}=${sorted(st[s])}`).join(";");
    }
    case "moim_reports": {
      if (u.pathname !== "/admin/community/moims/reports") return `path:${u.pathname}`;
      return sorted(moimAdminReportRawStatuses(pickEnum(MOIM_ADMIN_REPORT_TABS, sp.get("status"), "open")));
    }
    case "settlements_actionable": {
      if (u.pathname !== "/admin/store-settlements") return `path:${u.pathname}`;
      const r = resolveCommissionTab(sp.get("tab"), ["ledger", "review", "cash", "exceptions", "payable"]);
      return r.tab === "review" ? tabLedgerState("review", "all", r.review ?? "review_required") : `tab:${String(r.tab)}`;
    }
    case "event_owner_requests": {
      if (u.pathname !== "/admin/platform-event-owner-requests") return `path:${u.pathname}`;
      // admin-review.ts: status=pending → OWNER_EVENT_PROMO_PENDING_STATUSES
      return sp.get("status") === "pending" ? sorted(OWNER_EVENT_PROMO_PENDING_STATUSES) : `status:${String(sp.get("status"))}`;
    }
    default:
      return null;
  }
}

describe("sidebar badge → landing screen = the counted definition", () => {
  const p = buildAdminActionQueueCountsRpcParams(NOW) as Record<string, any>;
  /** 숫자 정의 (RPC 인자 그대로) */
  const COUNTED: Partial<Record<AdminActionQueueCategory, string>> = {
    user_charges: sorted(p.user_charge_statuses),
    cash_charges: sorted([p.cash_charge_status]),
    messenger_actionable: `messenger=${sorted(p.messenger_report_statuses)}`,
    trade_chat_reports: `trade_chat=${sorted(p.chat_report_statuses)};trade_report=${sorted(p.trade_report_statuses)}`,
    moim_reports: sorted(p.moim_report_statuses),
    settlements_actionable: String(p.settlement_status),
    event_owner_requests: sorted(p.event_owner_request_statuses),
  };

  it("배지 메뉴 주소 = 등록부 도착 주소, 배지 칸은 도착 화면 한 곳에 정확히 한 번", () => {
    const menu = walkMenu(adminMenu);
    const failures: string[] = [];
    for (const [menuKey, l] of Object.entries(ADMIN_QUEUE_BADGE_LANDINGS)) {
      const items = menu.filter((m) => m.key === menuKey);
      if (items.length !== 1) failures.push(`${menuKey}: menu items ${items.length}`);
      else if (items[0].path !== adminQueueBadgeLandingHref(menuKey)) failures.push(`${menuKey}: menu path ${items[0].path} ≠ ${l.href}`);
    }
    for (const def of ADMIN_ACTION_QUEUE_REGISTRY) {
      for (const menuKey of def.sidebarMenuKeys) {
        const l = ADMIN_QUEUE_BADGE_LANDINGS[menuKey];
        if (!l) {
          failures.push(`${def.key}: badge menu ${menuKey} has no landing`);
          continue;
        }
        const n = l.categories.filter((c) => c === def.key).length + (l.tabs ?? []).filter((t) => t.categories.includes(def.key)).length;
        if (n !== 1) failures.push(`${def.key}: shown ${n} times on ${menuKey}`);
      }
    }
    for (const [menuKey, l] of Object.entries(ADMIN_QUEUE_BADGE_LANDINGS)) {
      for (const c of [...l.categories, ...(l.tabs ?? []).flatMap((t) => t.categories)]) {
        if (!ADMIN_ACTION_QUEUE_REGISTRY.find((d) => d.key === c)?.sidebarMenuKeys.includes(menuKey)) failures.push(`${menuKey}: ${c} not badged here`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("배지 칸마다 도착 화면(redirect 끝까지)의 목록 거름 = 숫자 정의", async () => {
    const failures: string[] = [];
    let checked = 0;
    for (const [menuKey, l] of Object.entries(ADMIN_QUEUE_BADGE_LANDINGS)) {
      const targets = [
        ...l.categories.map((c) => ({ c, href: l.href })),
        ...(l.tabs ?? []).flatMap((t) => t.categories.map((c) => ({ c, href: t.href }))),
      ];
      for (const { c, href } of targets) {
        const want = COUNTED[c];
        if (want === undefined) continue;
        const { final, hops } = await follow(href);
        checked += 1;
        const got = screenFilterOf(c, final);
        if (got !== want) failures.push(`${menuKey}/${c}: ${hops.join(" → ")} lists [${got}] but counts [${want}]`);
      }
    }
    expect(checked).toBe(Object.keys(COUNTED).length);
    expect(failures).toEqual([]);
  }, 60_000);

  it("승인 대기 배지 = 승인 받는 종류 전부 (각 칸 목록 주소의 kind 합)", () => {
    const approvalKinds = (Object.keys(ADS_CONSOLE_KIND_CAPS) as (keyof typeof ADS_CONSOLE_KIND_CAPS)[]).filter((k) => ADS_CONSOLE_KIND_CAPS[k].approval);
    const kinds = new Set<string>();
    for (const c of ADMIN_QUEUE_BADGE_LANDINGS["ads-console-approvals"].categories) {
      const href = ADMIN_ACTION_QUEUE_REGISTRY.find((d) => d.key === c)?.listHref ?? "";
      for (const k of (new URL(href, "http://x").searchParams.get("kind") ?? "").split(",").filter(Boolean)) kinds.add(k);
    }
    expect([...kinds].sort()).toEqual([...approvalKinds].sort());
  });
});
