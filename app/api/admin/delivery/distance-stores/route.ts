import { NextResponse } from "next/server";
import { isRouteAdmin } from "@/lib/auth/is-route-admin";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { parseAdminStoresPaging, sanitizeAdminStoresSearchTerm } from "@/lib/admin-business/admin-stores-list-query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 배달 거리 화면 표에 쓰는 칸만 (전화·주소록·상품·광고·판매 권한 조회 없음). */
const DISTANCE_STORE_SELECT =
  "id, store_name, slug, region, city, district, formatted_address, address_line1, address_line2, delivery_radius_km, updated_at";

/**
 * 배달 거리 설정 화면 (`/admin/delivery/distance`) 전용 가벼운 매장 목록 — DIPICK 최종 감사 T-15 · C-3.
 * 예전에는 입점 심사용 무거운 `/api/admin/stores` (상태 숫자 7번·상품 옵션 전체·광고·판매 권한) 를 썼다.
 * 권한 = 같은 화면의 설정 조회(`GET /api/admin/delivery/settings`)와 같은 관리자 확인.
 * 승인 매장만 · 최신순 · 매장 이름·주소 검색(`q`) · 쪽(`page`·`page_size`, 최대 100).
 */
export async function GET(req: Request) {
  if (!(await isRouteAdmin())) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  const sp = new URL(req.url).searchParams;
  const paging = parseAdminStoresPaging(sp.has("page") ? sp : new URLSearchParams({ page: "1", page_size: "50" }));
  if (!paging) return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  const term = sanitizeAdminStoresSearchTerm(sp.get("q"));

  let q = sb
    .from("stores")
    .select(DISTANCE_STORE_SELECT, { count: "exact" })
    .eq("approval_status", "approved");
  if (term) {
    const like = `%${term}%`;
    q = q.or(
      [`store_name.ilike.${like}`, `slug.ilike.${like}`, `city.ilike.${like}`, `district.ilike.${like}`, `region.ilike.${like}`].join(",")
    );
  }
  const { data, error, count } = await q
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(paging.from, paging.to);
  if (error) {
    console.error("[admin/delivery/distance-stores GET]", error.message);
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
  const stores = Array.isArray(data) ? data : [];
  return NextResponse.json({
    ok: true,
    stores,
    total: typeof count === "number" ? count : stores.length,
    page: paging.page,
    pageSize: paging.pageSize,
  });
}
