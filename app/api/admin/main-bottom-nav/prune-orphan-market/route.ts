import { NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import { getAuditRequestMeta } from "@/lib/audit/request-meta";
import { requireAdminApiActor, requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { actorMeetsAdminRouteRequirement, resolveAdminRouteAccess } from "@/lib/admin/access/admin-route-access";
import {
  adminSettingVersionsFromRows,
  casWriteAdminSetting,
} from "@/lib/admin/concurrency/admin-settings-cas";
import { MAIN_BOTTOM_NAV_SERVER_CACHE_TAG } from "@/lib/main-menu/load-main-bottom-nav-items-server";
import { MAIN_BOTTOM_NAV_SETTINGS_KEY } from "@/lib/main-menu/main-bottom-nav-key";
import { pruneOrphanMarketTabsInMainBottomNavValueJson } from "@/lib/main-menu/prune-orphan-market-tabs-main-bottom-nav";
import { resolveMainBottomNavAdminRows } from "@/lib/main-menu/resolve-main-bottom-nav";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 거래 카테고리 삭제 등으로 `/market/…` 하단 탭이 고아가 된 경우 admin_settings 에서 제거.
 * POST — 본문 없음.
 * 플랫폼 감사 v3 §3-8 (2026-12-02): 쓰기 = settings 키(본 메뉴 관리 API 와 같음) 또는 이 API 를 부르는 거래 카테고리 관리 화면
 * (`/admin/menus/trade`)의 접근표 쓰기 권한 — 둘 중 하나 (재감사 2026-12-02 · 판정은 접근표 `resolveAdminRouteAccess` 그대로) ·
 * 감사 기록은 응답 전에 남김 ·
 * 읽은 값 그대로일 때만 쓴다(사이에 다른 저장이 있으면 409 stale_updated_at).
 */
/** 이 API 를 부르는 화면 — 거래 카테고리 관리 (`AdminMenusPage`) */
const PRUNE_CALLER_SCREEN = "/admin/menus/trade";

export async function POST(req: Request) {
  // ① settings 키 (본 메뉴 관리 API 와 같음) ② 아니면 부르는 화면(거래 카테고리 관리)의 접근표 쓰기 권한
  const settingsGate = await requireAdminPermission("settings");
  const gate = settingsGate.ok ? settingsGate : await requireAdminApiActor();
  if (!gate.ok) return gate.response;
  if (!settingsGate.ok) {
    const actor = {
      role: gate.actor.isSuperAdmin ? "super_admin" : gate.actor.role,
      permissions: gate.actor.permissions,
    };
    if (!actorMeetsAdminRouteRequirement(resolveAdminRouteAccess(PRUNE_CALLER_SCREEN).actionRequirement, actor)) {
      return settingsGate.response;
    }
  }

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false as const, error: "supabase_unconfigured" }, { status: 503 });
  }

  const { data: row, error } = await sb
    .from("admin_settings")
    .select("key, value_json, updated_at")
    .eq("key", MAIN_BOTTOM_NAV_SETTINGS_KEY)
    .maybeSingle();

  if (error) {
    if (error.message?.includes("admin_settings") && error.message?.includes("does not exist")) {
      return NextResponse.json({ ok: false as const, error: "table_missing" }, { status: 503 });
    }
    console.error("[POST prune-orphan-market]", error);
    return NextResponse.json({ ok: false as const, error: "load_failed" }, { status: 500 });
  }

  const valueJson = row?.value_json ?? null;
  if (valueJson == null || typeof valueJson !== "object") {
    return NextResponse.json({
      ok: true as const,
      changed: false as const,
      removed: 0,
      message: "no_stored_main_bottom_nav",
    });
  }

  let pruned;
  try {
    pruned = await pruneOrphanMarketTabsInMainBottomNavValueJson(sb, valueJson);
  } catch (e) {
    console.error("[POST prune-orphan-market] prune failed", e);
    return NextResponse.json({ ok: false as const, error: "prune_failed" }, { status: 500 });
  }

  if (!pruned.changed) {
    return NextResponse.json({
      ok: true as const,
      changed: false as const,
      removed: pruned.removed,
    });
  }

  const prev = adminSettingVersionsFromRows([MAIN_BOTTOM_NAV_SETTINGS_KEY], row ? [row] : [])[
    MAIN_BOTTOM_NAV_SETTINGS_KEY
  ];
  const written = await casWriteAdminSetting(sb, {
    key: MAIN_BOTTOM_NAV_SETTINGS_KEY,
    prev,
    op: { kind: "upsert", valueJson: pruned.payload },
  });
  if (!written.ok) {
    if (written.status === 500) console.error("[POST prune-orphan-market] write", written.error);
    return NextResponse.json(
      { ok: false as const, error: written.status === 500 ? "save_failed" : written.error },
      { status: written.status }
    );
  }

  const actorId = gate.actor.userId;
  const rm = getAuditRequestMeta(req);
  await appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: actorId,
    target_type: "main_bottom_nav",
    target_id: "global",
    action: "main_bottom_nav.prune_orphan_market",
    before_json: { value_json: valueJson },
    after_json: { value_json: pruned.payload },
    ip: rm.ip,
    user_agent: rm.userAgent,
  });
  revalidateTag(MAIN_BOTTOM_NAV_SERVER_CACHE_TAG, "default");

  return NextResponse.json({
    ok: true as const,
    changed: true as const,
    removed: pruned.removed,
    items: resolveMainBottomNavAdminRows(pruned.payload),
  });
}
