/**
 * 「순서 저장」 (광고 설계 v4 §6-7 · 결함 7-8 · 7-9) — 어드민이 정한 「위가 먼저」를 각 표의 순서 칸으로 바꿔 쓴다.
 * 고객 화면 정렬 코드는 바꾸지 않는다. 표마다 방향:
 *  - DIPICK 홈 상단: 기존 한 트랜잭션 함수 `reorder_store_banner_hero_slides` (0부터 · 작은 것 먼저 · 감사 포함)
 *  - DIPICK 홈 중간 · 업종 상단: `store_banner_ad_campaigns.sort_order` 작은 것 먼저
 *  - 팝업 · 당겨서 새로고침: `platform_popup_campaigns.priority` 큰 것 먼저
 *  - 내정보 배너: `my_page_banners.priority` 작은 것 먼저
 *  - 인트로: `launch_intro_creatives.sort_order` 작은 것 먼저 (기존 `reorderLaunchIntroPoolCreatives` — 판 대조)
 *  - 홈 배너: 홈 구성 배열 순서 (기존 홈 구성 저장 `PUT /api/admin/home-layout` — 판 대조 · settings 키)
 *
 * 동시 저장 보호 (허위 보고 금지 8번): 표 하나의 순서 저장 = DB 함수 한 번 = 한 트랜잭션 (독립 감사 결함 · 20271201180000).
 *  - 숫자 순서 칸 3표: `admin_ads_placement_reorder` — 모든 행을 잠그고 읽은 값(`expected`)을 먼저 전부 대조해
 *    하나라도 다르면 아무것도 쓰지 않고 409, 같으면 전부 쓴다(중간에 멈춰 순서 값이 겹친 채 남지 않는다).
 *  - 인트로: `admin_launch_intro_reorder` (같은 방식 · 판 = updated_at).
 *  - DIPICK 홈 상단: 기존 한 트랜잭션 함수 · 홈 배너: 홈 구성 한 행 저장(판 번호 조건) — 원래 한 번에 쓴다.
 * DB 함수가 아직 없으면 쓰지 않고 503 `order_function_missing` (한 줄씩 쓰는 예전 경로로 돌아가지 않는다).
 */
import "server-only";
import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { reorderDeliveryHeroBannerSlides } from "@/lib/admin/ads-exposure/reorder-hero-banners";
import { isMissingRpcError, reorderLaunchIntroPoolCreatives } from "@/lib/launch-intro/pool-server";
import { loadHomeLayoutFromStore } from "@/lib/home/load-home-layout-server";
import { PUT as homeLayoutPut } from "@/app/api/admin/home-layout/route";
import { sameRevision } from "@/lib/admin/same-revision";
import {
  isPlacementSpotKey,
  placementSpot,
  type PlacementSpotKey,
} from "@/lib/admin/ads-console/placements/placement-registry";
import { placementOrderValues, reorderSubsetInPlace } from "@/lib/admin/ads-console/placements/placement-order";
import { invalidatePlatformPopupCatalog } from "@/lib/platform-popup/load-popup-candidates";

export type PlacementOrderBody = {
  spot: PlacementSpotKey;
  target: string;
  /** 위가 먼저 · expected = 화면이 읽은 순서 값(숫자) 또는 판(인트로 updated_at) */
  items: { id: string; expected: number | string | null }[];
  /** 홈 배너 — 읽은 홈 구성 판 */
  revision: string | null;
};

const ORDER_MAX_ITEMS = 50;

export function parsePlacementOrderBody(raw: unknown): { ok: true; body: PlacementOrderBody } | { ok: false; error: string } {
  const o = (raw ?? {}) as Record<string, unknown>;
  if (!isPlacementSpotKey(o.spot)) return { ok: false, error: "invalid_spot" };
  const spot = placementSpot(o.spot);
  if (spot.orderMode !== "admin" || !spot.orderStore) return { ok: false, error: "order_not_admin" };
  if (!Array.isArray(o.items) || o.items.length === 0 || o.items.length > ORDER_MAX_ITEMS) return { ok: false, error: "invalid_items" };
  const seen = new Set<string>();
  const items: PlacementOrderBody["items"] = [];
  for (const it of o.items) {
    const r = (it ?? {}) as Record<string, unknown>;
    const id = typeof r.id === "string" ? r.id.trim() : "";
    if (!id || id.length > 120 || seen.has(id)) return { ok: false, error: "invalid_items" };
    const ex = r.expected;
    if (!(ex === null || typeof ex === "string" || (typeof ex === "number" && Number.isFinite(ex)))) {
      return { ok: false, error: "invalid_items" };
    }
    seen.add(id);
    items.push({ id, expected: ex as number | string | null });
  }
  return {
    ok: true,
    body: {
      spot: o.spot,
      target: typeof o.target === "string" ? o.target.slice(0, 120) : "",
      items,
      revision: typeof o.revision === "string" ? o.revision : null,
    },
  };
}

type Result =
  | { ok: true; before: Record<string, number>; after: Record<string, number> }
  | { ok: false; error: string; status: number };

const stale = (): Result => ({ ok: false, error: "stale_order", status: 409 });

/** 표 하나의 숫자 순서 칸 — DB 함수 한 번(한 트랜잭션): 읽은 값 전부 대조 → 전부 쓰기 또는 아무것도 안 쓰기 */
export async function writeNumericOrder(
  sb: Pick<SupabaseClient, "rpc">,
  table: "store_banner_ad_campaigns" | "platform_popup_campaigns" | "my_page_banners",
  direction: "asc" | "desc",
  items: PlacementOrderBody["items"]
): Promise<Result> {
  const expectedOf = (it: PlacementOrderBody["items"][number]): number | null => {
    if (typeof it.expected === "number") return it.expected;
    if (it.expected == null) return null;
    const n = Number(it.expected);
    return Number.isFinite(n) ? n : null;
  };
  // 새 값은 화면이 읽은 값(= DB 가 대조할 값)의 묶음 안에서 「위가 먼저」로 다시 나눈다 (값이 다르면 DB 가 409 로 멈춘다)
  const next = placementOrderValues(
    items.map((i) => ({ id: i.id, value: expectedOf(i) })),
    direction
  );
  const { data, error } = await sb.rpc("admin_ads_placement_reorder", {
    p_table: table,
    p_items: items.map((i) => ({ id: i.id, expected: expectedOf(i), value: next.get(i.id)! })),
  });
  if (error) {
    if (isMissingRpcError(error)) return { ok: false, error: "order_function_missing", status: 503 };
    return { ok: false, error: "save_failed", status: 500 };
  }
  const out = (data ?? {}) as Record<string, unknown>;
  if (out.ok !== true) {
    const code = typeof out.error === "string" ? out.error : "save_failed";
    if (code === "stale_order") return stale();
    if (code === "not_found") return { ok: false, error: "not_found", status: 404 };
    if (code === "forbidden") return { ok: false, error: "forbidden", status: 403 };
    return { ok: false, error: code, status: 400 };
  }
  return { ok: true, before: numberMap(out.before), after: numberMap(out.after) };
}

function numberMap(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const n = Number(v);
      if (Number.isFinite(n)) out[k] = n;
    }
  }
  return out;
}

async function writeHeroOrder(sb: SupabaseClient, adminUserId: string, items: PlacementOrderBody["items"]): Promise<Result> {
  const ids = items.map((i) => i.id);
  const cur = await sb.from("store_banner_ad_campaigns").select("id, sort_order").in("id", ids);
  if (cur.error) return { ok: false, error: "read_failed", status: 500 };
  const current = new Map(((cur.data ?? []) as { id: string; sort_order: number | null }[]).map((r) => [String(r.id), r.sort_order]));
  for (const it of items) {
    if (!current.has(it.id)) return { ok: false, error: "not_found", status: 404 };
    if ((current.get(it.id) ?? null) !== (typeof it.expected === "number" ? it.expected : null)) return stale();
  }
  const res = await reorderDeliveryHeroBannerSlides(sb, { adminUserId, orderedCampaignIds: ids });
  if (!res.ok) return { ok: false, error: res.error, status: 400 };
  const before: Record<string, number> = {};
  const after: Record<string, number> = {};
  ids.forEach((id, i) => {
    const was = current.get(id);
    if (typeof was === "number") before[id] = was;
    after[id] = i;
  });
  return { ok: true, before, after };
}

async function writeIntroOrder(sb: SupabaseClient, items: PlacementOrderBody["items"]): Promise<Result> {
  const cur = await sb
    .from("launch_intro_creatives")
    .select("id, sort_order, updated_at")
    .in(
      "id",
      items.map((i) => i.id)
    );
  if (cur.error) return { ok: false, error: "read_failed", status: 500 };
  const byId = new Map(((cur.data ?? []) as { id: string; sort_order: number; updated_at: string }[]).map((r) => [r.id, r]));
  for (const it of items) {
    const row = byId.get(it.id);
    if (!row) return { ok: false, error: "not_found", status: 404 };
    if (typeof it.expected !== "string" || !sameRevision(row.updated_at, it.expected)) return stale();
  }
  const next = placementOrderValues(
    items.map((i) => ({ id: i.id, value: byId.get(i.id)!.sort_order })),
    "asc"
  );
  const res = await reorderLaunchIntroPoolCreatives(
    sb,
    items.map((i) => ({ id: i.id, expectedUpdatedAt: String(i.expected), sortOrder: next.get(i.id)! }))
  );
  if (!res.ok) return { ok: false, error: res.error === "stale_revision" ? "stale_order" : res.error, status: res.status ?? 500 };
  return { ok: true, before: res.before, after: res.after };
}

async function writeHomeBannerOrder(req: NextRequest, body: PlacementOrderBody): Promise<Result> {
  let current: Awaited<ReturnType<typeof loadHomeLayoutFromStore>>;
  try {
    current = await loadHomeLayoutFromStore();
  } catch {
    return { ok: false, error: "read_failed", status: 503 };
  }
  if (current.source !== "db" || (current.revision ?? null) !== body.revision) return stale();
  const banners = current.config.banners;
  const nextBanners = reorderSubsetInPlace(banners, (b) => b.id, body.items.map((i) => i.id));
  if (!nextBanners) return { ok: false, error: "not_found", status: 404 };
  const before: Record<string, number> = {};
  const after: Record<string, number> = {};
  banners.forEach((b, i) => (before[b.id] = i));
  nextBanners.forEach((b, i) => (after[b.id] = i));
  const headers = new Headers(req.headers);
  headers.delete("content-length");
  headers.set("content-type", "application/json");
  const res = await homeLayoutPut(
    new NextRequest(new URL("/api/admin/home-layout", req.url), {
      method: "PUT",
      headers,
      body: JSON.stringify({ config: { ...current.config, banners: nextBanners }, expectedRevision: current.revision }),
    })
  );
  if (!res.ok) {
    if (res.status === 409) return stale();
    if (res.status === 403) return { ok: false, error: "forbidden", status: 403 };
    return { ok: false, error: "save_failed", status: 500 };
  }
  return { ok: true, before, after };
}

/** 자리 → 쓰기 권한 키 (그 표의 원래 편집 화면과 같은 키) */
export function placementOrderPermission(spot: PlacementSpotKey): "ads" | "business" | "settings" {
  const store = placementSpot(spot).orderStore;
  if (store?.table === "store_banner_ad_campaigns") return "business";
  if (store?.table === "admin_settings.home_layout") return "settings";
  return "ads";
}

async function savePlacementOrderImpl(req: NextRequest, sb: SupabaseClient, body: PlacementOrderBody): Promise<NextResponse> {
  const gate = await requireAdminPermission(placementOrderPermission(body.spot));
  if (!gate.ok) return gate.response;
  const store = placementSpot(body.spot).orderStore!;
  let res: Result;
  if (body.spot === "dipick_home_hero") res = await writeHeroOrder(sb, gate.actor.userId, body.items);
  else if (store.table === "launch_intro_creatives") res = await writeIntroOrder(sb, body.items);
  else if (store.table === "admin_settings.home_layout") res = await writeHomeBannerOrder(req, body);
  else res = await writeNumericOrder(sb, store.table, store.direction, body.items);

  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: res.status });
  await appendAdminRouteAudit(sb, req, {
    actorId: gate.actor.userId,
    targetType: "ads_placement_order",
    targetId: body.target ? `${body.spot}:${body.target}` : body.spot,
    action: "ads_placement.reorder",
    before: { values: res.before, table: store.table, column: store.column },
    after: { values: res.after, order_top_first: body.items.map((i) => i.id) },
  });
  return NextResponse.json({ ok: true, changed: Object.keys(res.after).length });
}


/* 광고 감사 2026-12-01 후속 — 팝업 표를 바꾸는 경로: 끝나면 고객 조회용 공유 캐시를 비운다(성공·실패 모두 · 실패면 캐시만 새로 읽음) */

export async function savePlacementOrder(...args: Parameters<typeof savePlacementOrderImpl>): ReturnType<typeof savePlacementOrderImpl> {
  try {
    return await savePlacementOrderImpl(...args);
  } finally {
    invalidatePlatformPopupCatalog();
  }
}
