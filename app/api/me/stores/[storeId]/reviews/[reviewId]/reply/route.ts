import { NextRequest, NextResponse } from "next/server";
import { getRouteUserId } from "@/lib/auth/get-route-user-id";
import { getStoreIfOwner, getStoreIfOwnerForOperationalWrite } from "@/lib/stores/owner-product-gate";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { appendUserNotification } from "@/lib/notifications/append-user-notification";
import { loadNotificationUserLanguage } from "@/lib/notifications/notification-user-language";
import { notifySafeT } from "@/lib/notifications/notify-safe-translate";
import { BUYER_STORE_ORDERS_LIST_PATH, buyerStoreOrderDetailPath } from "@/lib/delivery/customer/buyer-store-order-routes";
import { invalidateBuyerStoreOrdersListSnapshot } from "@/lib/delivery/customer/buyer-store-orders-list-snapshot-cache";
import { invalidateStoreOrderDetailSnapshot } from "@/lib/stores/store-order-detail-snapshot-cache";
import { keepAliveAfterResponse } from "@/lib/push/keep-alive-after-response";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import { guardBannedWords } from "@/lib/community-feed/banned-word-guard.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PatchBody = {
  /** 빈 문자열이면 답글 삭제(null 저장) */
  reply?: string;
};

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ storeId: string; reviewId: string }> }
) {
  const userId = await getRouteUserId();
  if (!userId) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const { storeId, reviewId } = await context.params;
  const sid = typeof storeId === "string" ? storeId.trim() : "";
  const rid = typeof reviewId === "string" ? reviewId.trim() : "";
  if (!sid || !rid) {
    return NextResponse.json({ ok: false, error: "missing_ids" }, { status: 400 });
  }

  let body: PatchBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const replyRaw = String(body.reply ?? "");
  const reply = replyRaw.trim();
  const isDelete = reply === "";

  if (!isDelete && reply.length > 2000) {
    return NextResponse.json({ ok: false, error: "invalid_reply" }, { status: 400 });
  }

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const gate = await getStoreIfOwnerForOperationalWrite(sb, userId, sid);
  if (gate.ok && !isDelete) {
    const filtered = await guardBannedWords({
      userId,
      surface: "store_review_reply",
      texts: [reply],
      acceptLanguage: req.headers.get("accept-language"),
    });
    if (!filtered.ok) {
      return NextResponse.json({ ok: false, error: filtered.error, code: filtered.code }, { status: filtered.status });
    }
  }
  if (!gate.ok) {
    return NextResponse.json({ ok: false, error: gate.error }, { status: gate.status });
  }

  const { data: row, error: getErr } = await sb
    .from("store_reviews")
    .select("id, order_id, store_id, buyer_user_id, owner_reply_content")
    .eq("id", rid)
    .eq("store_id", sid)
    .maybeSingle();

  if (getErr || !row) {
    return NextResponse.json({ ok: false, error: "review_not_found" }, { status: 404 });
  }

  const now = new Date().toISOString();
  const isFirstReply = !row.owner_reply_content;

  const updatePayload: Record<string, unknown> = {
    owner_reply_content: isDelete ? null : reply,
    owner_reply_owner_user_id: isDelete ? null : userId,
  };

  if (isDelete) {
    // 삭제 시 날짜도 초기화
    updatePayload.owner_reply_created_at = null;
    updatePayload.owner_reply_updated_at = null;
  } else if (isFirstReply) {
    // 최초 작성: created_at 설정
    updatePayload.owner_reply_created_at = now;
    updatePayload.owner_reply_updated_at = null;
  } else {
    // 수정: updated_at만 갱신
    updatePayload.owner_reply_updated_at = now;
  }

  const { error: upErr } = await sb
    .from("store_reviews")
    .update(updatePayload)
    .eq("id", rid)
    .eq("store_id", sid);

  if (upErr) {
    // owner_reply_updated_at 컬럼 미적용 환경 대비 재시도
    if (upErr.message?.includes("owner_reply_updated_at")) {
      const fallbackPayload = { ...updatePayload };
      delete fallbackPayload.owner_reply_updated_at;
      const { error: retryErr } = await sb
        .from("store_reviews")
        .update(fallbackPayload)
        .eq("id", rid)
        .eq("store_id", sid);
      if (retryErr) {
        return internalErrorResponse("save_failed", "[/api/me/stores/[storeId]/reviews/[reviewId]/reply PATCH]", retryErr, 500);
      }
    } else {
      return internalErrorResponse("save_failed", "[/api/me/stores/[storeId]/reviews/[reviewId]/reply PATCH]", upErr, 500);
    }
  }

  const buyerUserId = String((row as Record<string, unknown>).buyer_user_id ?? "").trim();
  const orderId = String((row as Record<string, unknown>).order_id ?? "").trim();
  if (orderId && buyerUserId) {
    invalidateStoreOrderDetailSnapshot(orderId, buyerUserId, "store_review_owner_reply");
    invalidateBuyerStoreOrdersListSnapshot(buyerUserId, "store_review_owner_reply");
  }

  // 최초 댓글 작성 시 리뷰 작성자에게 알림 (삭제·수정은 알림 없음)
  if (!isDelete && isFirstReply) {
    if (buyerUserId) {
      // OPS-10 — 주문자 언어로 제목·본문 (관리자 매장 결정 알림과 같은 loadNotificationUserLanguage + notifySafeT).
      const language = await loadNotificationUserLanguage(sb, buyerUserId);
      const excerpt = reply.length > 80 ? `${reply.slice(0, 79)}…` : reply;
      keepAliveAfterResponse(appendUserNotification(sb, {
        user_id: buyerUserId,
        notification_type: "review",
        title: notifySafeT(language, "notify_store_review_owner_reply_title"),
        body: notifySafeT(language, "notify_store_review_owner_reply_body", { vars: { reply: excerpt } }),
        // Buyer-facing CTA: the reviewed order card (owner review console is owner-only).
        link_url: orderId ? buyerStoreOrderDetailPath(orderId) : BUYER_STORE_ORDERS_LIST_PATH,
        domain: "store",
        ref_id: rid,
        sender_id: userId,
        // 알림 항목 SSOT (Owner 승인 2026-11-02) — 어드민 「내 리뷰에 사장님 답글」 항목
        meta: { kind: "store_review_reply", store_id: sid, review_id: rid },
        push_kind: "delivery",
        dedupe_key: `owner_reply_${rid}`,
      }).catch(() => {}));
    }
  }

  return NextResponse.json({ ok: true, deleted: isDelete });
}
