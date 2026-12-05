import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAuthenticatedUserId } from "@/lib/auth/api-session";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { loadMypageSummaryFieldsServer } from "@/lib/mypage/mypage-summary.server";
import type { MypageSummaryField } from "@/lib/mypage/mypage-summary-types";
import { countIncomingFriendRequestsServer, countPurchaseTradingServer } from "@/lib/home/home-hero-card.server";
import type { HomeHeroCardResponse, HomeHeroCardStore } from "@/lib/home/home-hero-card";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 내정보 요약과 같은 값별 시간 상한 */
const FIELD_TIMEOUT_MS = 1500;

function okOrNull<T>(f: MypageSummaryField<T>): T | null {
  return f.status === "ok" ? f.value : null;
}

async function settle<T>(p: Promise<T>, tag: string): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race<T>([
      p,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), FIELD_TIMEOUT_MS);
      }),
    ]);
  } catch (e) {
    console.error(`[home/hero-card ${tag}]`, e instanceof Error ? e.message : e);
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 홈 v2 회원 카드 — 요청 1번 (설계 `docs/design/home-v2-redo-design-2026-12-05.md` §3-3).
 * 숫자마다 목적지 화면과 **같은 함수**: 포인트·CREW REP·판매중·진행 중 주문 = 내정보 요약(`loadMypageSummaryFieldsServer` 일부 필드),
 * 구매 거래중 = 구매 내역 「거래중」 탭 규칙, 친구 요청 = 메신저 받은 요청(대기).
 * 통화 「부재중」 칸은 통화 변경 규정(영향 문서·Owner 승인·단독 PR) 뒤 — 그 전엔 그 자리에 친구 요청.
 * 매장 = 처음 만든 매장 1개(매장 관리 허브 목록 첫 매장과 같은 순서).
 */
export async function GET() {
  const auth = await requireAuthenticatedUserId();
  if (!auth.ok) return auth.response;
  const uid = auth.userId;
  const sb = tryCreateSupabaseServiceClient() as SupabaseClient<any> | null;
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  const [summary, purchasesTrading, friendRequests, store] = await Promise.all([
    loadMypageSummaryFieldsServer(sb, uid, {
      fields: ["pointsBalance", "trust", "salesActiveCount", "storeOrdersActiveCount"],
      timeoutMs: FIELD_TIMEOUT_MS,
    }),
    settle(countPurchaseTradingServer(sb, uid), "purchases"),
    settle(countIncomingFriendRequestsServer(sb, uid), "friend_requests"),
    sb
      .from("stores")
      .select("id, store_name, business_type, profile_image_url, approval_status, is_open, is_visible")
      .eq("owner_user_id", uid)
      .order("created_at", { ascending: true })
      .limit(1),
  ]);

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

  const body: HomeHeroCardResponse = {
    ok: true,
    points: okOrNull(summary.pointsBalance),
    trust: okOrNull(summary.trust),
    salesActive: okOrNull(summary.salesActiveCount),
    purchasesTrading,
    ordersActive: okOrNull(summary.storeOrdersActiveCount),
    friendRequests,
    store: storeOut,
  };
  return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
}
