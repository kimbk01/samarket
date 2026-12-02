import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { publishTradeListingVisibilityForModeration } from "@/lib/trade/listing-visibility/listing-visibility-server";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import { callTradeAdminRpc, tradeAuditMetaArgs } from "@/lib/admin/trade-admin/trade-admin-rpc";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import { adminServerText } from "@/lib/i18n/admin-server-language";
import { readExpectedUpdatedAt } from "@/lib/admin/concurrency/admin-expected-updated-at";
import { invalidateTradePostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED = new Set(["active", "reserved", "sold", "hidden", "deleted"]);
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function resolveSoldBuyerId(
  sb: SupabaseClient,
  postId: string,
  before: { sold_buyer_id?: string | null; reserved_buyer_id?: string | null },
  requested: string | null
): Promise<{ buyerId: string | null; error?: string }> {
  if (requested) {
    if (!UUID_RE.test(requested)) {
      return { buyerId: null, error: await adminServerText("admin_api_posts_sold_buyer_uuid") };
    }
    return { buyerId: requested };
  }
  const existingSold =
    typeof before.sold_buyer_id === "string" && before.sold_buyer_id.trim()
      ? before.sold_buyer_id.trim()
      : "";
  if (existingSold) return { buyerId: existingSold };

  const reserved =
    typeof before.reserved_buyer_id === "string" && before.reserved_buyer_id.trim()
      ? before.reserved_buyer_id.trim()
      : "";
  if (reserved) return { buyerId: reserved };

  const { data: chats, error } = await sb
    .from("product_chats")
    .select("buyer_id")
    .eq("post_id", postId)
    .limit(50);
  if (error) return { buyerId: null, error: error.message };

  const ids = [
    ...new Set(
      (Array.isArray(chats) ? chats : [])
        .map((r: { buyer_id?: string | null }) =>
          typeof r.buyer_id === "string" ? r.buyer_id.trim() : ""
        )
        .filter(Boolean)
    ),
  ];
  if (ids.length === 1) return { buyerId: ids[0]! };
  if (ids.length === 0) {
    return {
      buyerId: null,
      error:
        await adminServerText("admin_api_posts_no_sold_buyer"),
    };
  }
  return {
    buyerId: null,
    error: await adminServerText("admin_api_posts_multi_buyer_sold", { n: ids.length }),
  };
}

/**
 * POST /api/admin/posts/[postId]/status — 기존 호출 호환 (설계 v2 §F-1-1).
 * body: { status, reason?, soldBuyerId?, expectedUpdatedAt? }
 * - hidden / deleted → 관리자 노출 조치 (admin_trade_post_moderate: 상태 + 감사 한 트랜잭션, 사유 필수)
 * - active (관리자 숨김 글) → 숨김 해제. 판매 단계는 보존된 값으로 돌아온다.
 * - active / reserved / sold (노출 중 글) → 판매 단계 정정. sold 는 구매자 확인 필수 (L4).
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ postId: string }> }
) {
  const admin = await requireTradeAdmin();
  if (!admin.ok) return admin.response;
  const sb = admin.sb;

  const { postId: rawId } = await params;
  const postId = typeof rawId === "string" ? rawId.trim() : "";
  if (!UUID_RE.test(postId)) {
    return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });
  }

  let body: { status?: string; reason?: string | null; soldBuyerId?: string | null; expectedUpdatedAt?: unknown };
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const status = typeof body.status === "string" ? body.status.trim() : "";
  if (!ALLOWED.has(status)) {
    return NextResponse.json({ ok: false, error: "invalid_status" }, { status: 400 });
  }
  const reason = normalizeCommunityAdminReason(body.reason);
  /** 화면이 불러온 시점의 수정 시각 (추가 감사 F1 — 화면이 오래된 채 정정하면 409) */
  const expectedUpdatedAt = readExpectedUpdatedAt(body.expectedUpdatedAt);
  if (expectedUpdatedAt && !Number.isFinite(Date.parse(expectedUpdatedAt))) {
    return NextResponse.json({ ok: false, error: "invalid_expected_updated_at" }, { status: 400 });
  }
  const soldBuyerRequested =
    typeof body.soldBuyerId === "string" && body.soldBuyerId.trim() ? body.soldBuyerId.trim() : null;

  const { data: beforeRow, error: readErr } = await sb
    .from("posts")
    .select("id, status, title, sold_buyer_id, reserved_buyer_id, seller_listing_state, moderation_state, owner_state, updated_at")
    .eq("id", postId)
    .maybeSingle();
  if (readErr) return NextResponse.json({ ok: false, error: readErr.message }, { status: 500 });
  if (!beforeRow) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const before = beforeRow as Record<string, unknown>;

  const moderationAction =
    status === "hidden"
      ? "hide"
      : status === "deleted"
        ? "delete"
        : status === "active" && before.moderation_state === "admin_hidden"
          ? "unhide"
          : null;
  if (moderationAction) {
    if (!reason) return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
    const res = await callTradeAdminRpc(sb, "admin_trade_post_moderate", {
      p_post_id: postId,
      p_actor_id: admin.userId,
      p_action: moderationAction,
      p_reason: reason,
      p_expected_updated_at: expectedUpdatedAt,
      ...tradeAuditMetaArgs(req),
    });
    if (!res.ok) return res.response;
    /** 설계 §1-3: 공개 자격 변경 방송 */
    await publishTradeListingVisibilityForModeration(postId, String(res.data.moderation_state ?? ""));
    invalidateTradePostDetailSharedCache([postId]);
    return NextResponse.json({ ok: true, status: res.data.status ?? null, moderationState: res.data.moderation_state ?? null });
  }

  // 판매 단계 정정 (노출 상태는 건드리지 않는다) — 재감사 v2 D-1: DB 함수 1번(글 + 기록 한 트랜잭션).
  // 판매중·예약으로 되돌리면 구매자 칸도 지운다. status·sold_at 은 DB 트리거가 계산한다.
  if (!reason) return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  let resolvedSoldBuyer: string | null = null;
  if (status === "sold") {
    const resolved = await resolveSoldBuyerId(
      sb,
      postId,
      before as { sold_buyer_id?: string | null; reserved_buyer_id?: string | null },
      soldBuyerRequested
    );
    if (!resolved.buyerId) {
      return NextResponse.json(
        { ok: false, error: resolved.error ?? await adminServerText("admin_api_posts_choose_buyer"), code: "need_sold_buyer" },
        { status: 400 }
      );
    }
    resolvedSoldBuyer = resolved.buyerId;
  }
  const stage = status === "sold" ? "completed" : status === "reserved" ? "reserved" : "inquiry";
  const res = await callTradeAdminRpc(sb, "admin_trade_post_set_stage", {
    p_post_id: postId,
    p_actor_id: admin.userId,
    p_stage: stage,
    p_buyer_id: resolvedSoldBuyer,
    p_reason: reason,
    p_action: null,
    // 화면을 연 때(없으면 이 요청이 읽은 때)의 수정 시각과 다르면 409 — 추가 감사 F1
    p_expected_updated_at: expectedUpdatedAt ?? (typeof before.updated_at === "string" ? before.updated_at : null),
    ...tradeAuditMetaArgs(req),
  });
  if (!res.ok) return res.response;

  invalidateTradePostDetailSharedCache([postId]);
  return NextResponse.json({ ok: true, soldBuyerId: resolvedSoldBuyer, status: res.data.status ?? null });
}
