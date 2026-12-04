import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAuthenticatedUserId } from "@/lib/auth/api-session";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { readMemberTrustSnapshotPercent } from "@/lib/trust/member-trust-read";
import type { HomeHeroCardResponse, HomeHeroCardStore } from "@/lib/home/home-hero-card";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 홈 v2 흰 카드 — 포인트·CREW REP·내 물건 관심·내 매장을 요청 1번으로 (설계 §2-4).
 * 마이페이지 요약(`/api/me/mypage-summary`)은 글·찜·쿠폰·상품권까지 읽어 무거워서 쓰지 않는다.
 * Supabase: 회원 1(points·trust_score) · 신뢰 스냅숏 1 · 판매글 관심 1 · 매장 1 = 4 (신뢰 스냅숏이 없으면 1번 더 = 최대 5). 예산 `/api/home/hero-card` 5.0.
 * 매장 = 처음 만든 매장 1개 (stores 에 「기본 매장」 열이 없다 — 매장 관리 허브 목록 첫 매장과 같은 순서).
 * 포인트 = `readUserPointBalanceResult` 와 같은 열(`profiles.points`), CREW REP = 마이페이지와 같은 규칙(스냅숏이 있으면 스냅숏).
 */
export async function GET() {
  const auth = await requireAuthenticatedUserId();
  if (!auth.ok) return auth.response;
  const uid = auth.userId;
  const sb = tryCreateSupabaseServiceClient() as SupabaseClient | null;
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  const [profile, snapshot, likes, store] = await Promise.all([
    sb.from("profiles").select("points, trust_score").eq("id", uid).maybeSingle(),
    readMemberTrustSnapshotPercent(sb, uid).catch(() => null),
    sb.from("posts").select("favorite_count").eq("user_id", uid).in("status", ["active", "reserved"]).limit(500),
    sb
      .from("stores")
      .select("id, store_name, business_type, profile_image_url, approval_status, is_open, is_visible")
      .eq("owner_user_id", uid)
      .order("created_at", { ascending: true })
      .limit(1),
  ]);

  const p = profile.error ? null : (profile.data as { points?: number | null; trust_score?: number | null } | null);
  const points = p ? Math.trunc(Number(p.points ?? 0)) : null;
  const rawTrust = snapshot ?? (p?.trust_score != null ? Number(p.trust_score) : null);
  const crewRep = rawTrust != null && Number.isFinite(rawTrust) ? rawTrust : null;
  const itemLikes = likes.error
    ? null
    : ((likes.data ?? []) as { favorite_count?: number | null }[]).reduce((n, r) => n + Math.max(0, Math.trunc(Number(r.favorite_count ?? 0))), 0);

  let storeOut: HomeHeroCardStore | null | "unavailable";
  if (store.error) {
    console.error("[home/hero-card store]", store.error.message);
    storeOut = "unavailable";
  } else {
    const row = (store.data ?? [])[0] as
      | {
          id: string;
          store_name: string | null;
          business_type: string | null;
          profile_image_url: string | null;
          approval_status: string | null;
          is_open: boolean | null;
          is_visible: boolean | null;
        }
      | undefined;
    storeOut = row
      ? {
          id: String(row.id),
          name: String(row.store_name ?? "").trim(),
          category: String(row.business_type ?? "").trim(),
          imageUrl: String(row.profile_image_url ?? "").trim(),
          isOpen: row.is_open === true,
          isVisible: row.is_visible !== false,
          approved: row.approval_status === "approved",
          approvalStatus: String(row.approval_status ?? "").trim(),
        }
      : null;
  }

  const body: HomeHeroCardResponse = { ok: true, points, crewRep, itemLikes, store: storeOut };
  return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
}
