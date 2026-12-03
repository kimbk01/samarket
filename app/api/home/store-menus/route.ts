import { NextResponse } from "next/server";
import { getRouteUserId } from "@/lib/auth/get-route-user-id";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { loadHomeLayoutServerCached } from "@/lib/home/load-home-layout-server";
import { HOME_STORE_SHOW_MAX } from "@/lib/home/home-layout-contract";
import { loadHomeStoreMenuPools } from "@/lib/home/load-home-store-menu-pools.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 메뉴 0개 매장을 빼고도 보일 수를 채우도록 보일 수 + 3 매장까지 받는다 */
const STORE_IDS_MAX = HOME_STORE_SHOW_MAX + 3;

/**
 * 홈 「우리 동네 배달 매장」 메뉴 (회원만 — 배달 열람 규정 S-07).
 * 2026-12-04 홈 선반 직렬 사슬 설계 §5-4: 앱 홈은 `GET /api/home/stores-shelf` 한 번으로 바뀌어 이 라우트를 부르지 않는다.
 * 배포 중 옛 화면 코드가 잠깐 부를 수 있어 1주기 남긴다 — 7일 호출 0 확인 뒤 지우는 PR 에서 예산 항목도 삭제.
 * - 매장: 승인·공개 매장만 (숨김·미승인 매장 메뉴는 주지 않음 — 감사 2026-11-09)
 * - 메뉴: 공용 `loadHomeStoreMenuPools` (stores-shelf 와 같은 판정)
 */
export async function GET(req: Request) {
  if (!(await getRouteUserId())) {
    return NextResponse.json({ ok: false, error: "login_required" }, { status: 401 });
  }
  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  const requested = (new URL(req.url).searchParams.get("ids") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^[0-9a-f-]{36}$/i.test(s))
    .slice(0, STORE_IDS_MAX);
  if (requested.length === 0) return NextResponse.json({ ok: true, menus: {} });

  const [{ config }, storesRes] = await Promise.all([
    loadHomeLayoutServerCached(),
    sb.from("stores").select("id").in("id", requested).eq("approval_status", "approved").eq("is_visible", true),
  ]);
  if (storesRes.error) {
    console.error("[api/home/store-menus] stores", storesRes.error.message);
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
  const allowed = new Set(((storesRes.data ?? []) as { id: string }[]).map((r) => String(r.id)));
  const ids = requested.filter((id) => allowed.has(id));
  if (ids.length === 0) return NextResponse.json({ ok: true, menus: {} });

  const loaded = await loadHomeStoreMenuPools(sb, ids, config.stores);
  if (!loaded.ok) {
    console.error("[api/home/store-menus]", loaded.error);
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
  return NextResponse.json({ ok: true, menus: loaded.menus }, { headers: { "Cache-Control": "private, no-store" } });
}
