import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import {
  callTradeAdminRpc,
  notifyTradePostOwnerAfterAdminAction,
  readJsonBody,
  tradeAuditMetaArgs,
} from "@/lib/admin/trade-admin/trade-admin-rpc";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import { communityAdminUuidOrNull } from "@/lib/admin/community-admin/community-admin-period";
import {
  resolveTradePostLguIds,
  tradePostCompletedAt,
  TRADE_ADMIN_OPEN_REPORT_STATUSES,
  TRADE_POST_SELLER_WITHDRAWN_COLUMN,
  type TradePostChatStats,
} from "@/lib/admin/trade-admin/trade-posts-query";
import {
  formatAdminMemberLabel,
  loadAdminMemberIdentityMap,
} from "@/lib/admin-community/member-identity";
import { adminServerText } from "@/lib/i18n/admin-server-language";
import { invalidateTradePostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";
import { loadResolvedTradeCompositionByCategoryId } from "@/lib/trade/category-form/load-composition-for-filter";
import {
  adminTradeAllowedMetaKeys,
  adminTradeClearOnlyMetaKeys,
  adminTradeStaleMetaClears,
  adminTradeTradeTypeForComposition,
  ADMIN_TRADE_LOCATION_KEYS,
  checkAdminTradeLocationConsistency,
  checkAdminTradeLocationPatch,
  checkAdminTradePayColumnsPatch,
  checkAdminTradeMetaPatch,
  checkAdminTradeScalarPatch,
} from "@/lib/admin/trade-admin/trade-post-edit-fields";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DETAIL_SELECT =
  "id, user_id, title, content, price, is_free_share, is_price_offer, images, thumbnail_url, status, seller_listing_state, " +
  "moderation_state, owner_state, moderation_reason, moderation_by, moderation_at, owner_state_at, region, city, trade_lgu_id, " +
  "trade_category_id, trade_type, view_count, favorite_count, sold_buyer_id, reserved_buyer_id, sold_at, meta, created_at, updated_at, " +
  // 최종 감사 B1: 탈퇴 판매자 = DB 계산 열 (예전: profiles 를 따로 1번 읽음)
  TRADE_POST_SELLER_WITHDRAWN_COLUMN;

/** 거래 채팅 탭 = `product_chats` (재감사 v2 B-3·PD-1 — 옛 `chat_rooms` 아님) */
const ROOM_SELECT =
  "id, buyer_id, seller_id, trade_flow_status, seller_completed_at, buyer_confirmed_at, community_messenger_room_id, last_message_at, created_at";
const ROOM_LIMIT = 200;

/**
 * GET /api/admin/trade/posts/[id] — 게시물 상세 + 관련 이력 (설계 v2 §C-3)
 * 재감사 v2: post.chat_count = `product_chats` 행 수(B-2·PD-2) · post.has_dispute(B-3) · post.seller_withdrawn(B-1)
 *            · rooms = product_chats · reviews = transaction_reviews(product_id = 글, PD-4)
 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const admin = await requireTradeAdmin();
  if (!admin.ok) return admin.response;
  const sb = admin.sb;
  const id = communityAdminUuidOrNull((await ctx.params).id);
  if (!id) return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });

  const { data: post, error } = await sb.from("posts").select(DETAIL_SELECT).eq("id", id).maybeSingle();
  if (error) return internalErrorResponse("load_failed", "[/api/admin/trade/posts/[id] GET]", error);
  if (!post) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const p = post as unknown as Record<string, unknown>;

  const soldBuyer = p.sold_buyer_id ? String(p.sold_buyer_id) : null;
  /** 최종 감사 §5: 시·군 이름도 같은 병렬 묶음 안에서 (예전: 묶음 뒤 1번 더 기다림) */
  const lguLookup = (async () => {
    const lguId = (await resolveTradePostLguIds(sb, [p as { id: unknown }])).get(id) ?? null;
    if (!lguId) return { lguId: null, displayName: null };
    const { data } = await sb.from("trade_national_lgu").select("display_name").eq("canonical_id", lguId).maybeSingle();
    return { lguId, displayName: (data as { display_name?: string } | null)?.display_name ?? null };
  })();
  const [revs, audits, reps, promos, rooms, cat, lgu, reviews] = await Promise.all([
    sb
      .from("trade_post_revisions")
      .select("id, editor_id, before_json, after_json, reason, created_at")
      .eq("post_id", id)
      .order("created_at", { ascending: false })
      .limit(50),
    sb
      .from("audit_logs")
      .select("id, actor_id, actor_type, target_type, target_id, action, before_json, after_json, created_at")
      .in("target_type", ["trade_post", "post"])
      .eq("target_id", id)
      .order("created_at", { ascending: false })
      .limit(100),
    sb
      .from("reports")
      .select("id, reporter_id, reason_code, reason_text, status, created_at, resolved_at")
      .or(`product_id.eq.${id},target_id.eq.${id}`)
      .order("created_at", { ascending: false })
      .limit(50),
    sb
      .from("point_promotion_orders")
      .select("id, order_status, placement, point_cost, start_at, end_at, created_at, paused_by, end_reason_code")
      .eq("domain", "trade")
      .eq("target_id", id)
      .order("created_at", { ascending: false })
      .limit(20),
    sb
      .from("product_chats")
      .select(ROOM_SELECT, { count: "exact" })
      .eq("post_id", id)
      .order("created_at", { ascending: false })
      .limit(ROOM_LIMIT),
    p.trade_category_id
      ? sb.from("categories").select("id, name, is_active").eq("id", String(p.trade_category_id)).maybeSingle()
      : Promise.resolve({ data: null }),
    lguLookup,
    sb
      .from("transaction_reviews")
      .select("id, room_id, reviewer_id, reviewee_id, role_type, public_review_type, review_comment, is_hidden_by_admin, created_at")
      .eq("product_id", id)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  const revRows = (revs.data ?? []) as Record<string, unknown>[];
  const auditRows = (audits.data ?? []) as Record<string, unknown>[];
  const repRows = (reps.data ?? []) as Record<string, unknown>[];
  const roomRows = rooms.error ? [] : ((rooms.data ?? []) as Record<string, unknown>[]);
  const reviewRows = reviews.error ? [] : ((reviews.data ?? []) as Record<string, unknown>[]);
  /** 실제 거래 채팅 수 — 읽기 실패면 null (화면 「—」) */
  const chatCount = rooms.error ? null : typeof rooms.count === "number" ? rooms.count : roomRows.length;
  const identities = await loadAdminMemberIdentityMap(sb, [
    String(p.user_id ?? ""),
    soldBuyer ?? "",
    String(p.reserved_buyer_id ?? ""),
    String(p.moderation_by ?? ""),
    ...revRows.map((r) => String(r.editor_id ?? "")),
    ...auditRows.map((r) => String(r.actor_id ?? "")),
    ...repRows.map((r) => String(r.reporter_id ?? "")),
    ...roomRows.map((r) => String(r.buyer_id ?? "")),
    ...reviewRows.map((r) => String(r.reviewer_id ?? "")),
    ...reviewRows.map((r) => String(r.reviewee_id ?? "")),
  ]);
  const label = (uid: unknown) => (uid ? formatAdminMemberLabel(identities.get(String(uid))) : null);
  const systemLabel = await adminServerText("admin_api_actor_system");
  const completedAt = await loadDetailCompletedAt(sb, p, roomRows, chatCount);

  return NextResponse.json({
    ok: true,
    post: {
      ...p,
      seller_label: label(p.user_id),
      sold_buyer_label: label(soldBuyer),
      reserved_buyer_label: label(p.reserved_buyer_id),
      moderation_by_label: label(p.moderation_by),
      category_name: (cat.data as { name?: string } | null)?.name ?? null,
      lgu_id: lgu.lguId,
      region_label: lgu.displayName,
      completed_at: completedAt,
      chat_count: chatCount,
      has_dispute: roomRows.some((r) => r.trade_flow_status === "dispute"),
      seller_withdrawn: p[TRADE_POST_SELLER_WITHDRAWN_COLUMN] === true,
    },
    revisions: revRows.map((r) => ({ ...r, editor_label: label(r.editor_id) })),
    audits: auditRows.map((r) => ({ ...r, actor_label: r.actor_type === "system" ? systemLabel : label(r.actor_id) })),
    reports: repRows.map((r) => ({
      ...r,
      reporter_label: label(r.reporter_id),
      is_open: (TRADE_ADMIN_OPEN_REPORT_STATUSES as readonly string[]).includes(String(r.status)),
    })),
    promotions: promos.data ?? [],
    rooms: roomRows.map((r) => ({ ...r, buyer_label: label(r.buyer_id) })),
    reviews: reviewRows.map((r) => ({
      ...r,
      reviewer_label: label(r.reviewer_id),
      reviewee_label: label(r.reviewee_id),
    })),
  });
}

/**
 * 완료 시각 = 목록과 같은 함수 `tradePostCompletedAt` (최종 감사 D11): `posts.sold_at` → 없으면 구매자 거래 채팅의 판매자 완료 시각.
 * 판매자 완료 시각은 이미 읽은 거래 채팅 줄에서 찾는다. 줄이 잘렸고(200개 초과) 구매자 줄이 없을 때만 1번 더 읽는다.
 */
async function loadDetailCompletedAt(
  sb: SupabaseClient,
  p: Record<string, unknown>,
  roomRows: Record<string, unknown>[],
  chatCount: number | null
): Promise<string | null> {
  const stats: TradePostChatStats = { chatCount: roomRows.length, hasDispute: false, sellerCompletedAtByBuyer: new Map() };
  for (const r of roomRows) {
    const buyer = typeof r.buyer_id === "string" ? r.buyer_id : "";
    const at = typeof r.seller_completed_at === "string" ? r.seller_completed_at : "";
    if (!buyer || !at) continue;
    const prev = stats.sellerCompletedAtByBuyer.get(buyer);
    if (!prev || prev < at) stats.sellerCompletedAtByBuyer.set(buyer, at);
  }
  const soldBuyer = typeof p.sold_buyer_id === "string" ? p.sold_buyer_id : "";
  const needMore =
    p.seller_listing_state === "completed" &&
    !p.sold_at &&
    soldBuyer &&
    !stats.sellerCompletedAtByBuyer.has(soldBuyer) &&
    typeof chatCount === "number" &&
    chatCount > roomRows.length;
  if (needMore) {
    const { data } = await sb
      .from("product_chats")
      .select("seller_completed_at")
      .eq("post_id", String(p.id))
      .eq("buyer_id", soldBuyer)
      .not("seller_completed_at", "is", null)
      .order("seller_completed_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const at = (data as { seller_completed_at?: string | null } | null)?.seller_completed_at;
    if (at) stats.sellerCompletedAtByBuyer.set(soldBuyer, at);
  }
  return tradePostCompletedAt(p, stats);
}

/**
 * PATCH /api/admin/trade/posts/[id] — 관리자 내용 수정 (설계 v2 §F-1-3)
 * body: { patch: { title?, content?, price?, trade_category_id?, images?, thumbnail_url?, is_price_offer?, is_free_share?,
 *                  meta?, region?, city?, trade_lgu_id?, pay_type?, pay_amount? },
 *         reason, expectedUpdatedAt }
 * 재감사 v2 D-2: meta 는 그 글 주제(같은 패치의 trade_category_id 가 있으면 새 주제)의 글쓰기 칸 키만 —
 * 고객 글쓰기와 같은 칸 구성(`loadResolvedTradeCompositionByCategoryId`)으로 거른다. 모르는 키 → 400 invalid_meta_key.
 * 수정 전 값은 trade_post_revisions, 처리 기록은 audit_logs — 같은 트랜잭션.
 */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const admin = await requireTradeAdmin();
  if (!admin.ok) return admin.response;
  const id = communityAdminUuidOrNull((await ctx.params).id);
  if (!id) return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });
  const body = await readJsonBody(req);
  if (!body) return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  const reason = normalizeCommunityAdminReason(body.reason);
  if (!reason) return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  const expected = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt.trim() : "";
  if (!expected) return NextResponse.json({ ok: false, error: "expected_updated_at_required" }, { status: 400 });
  // 최종 감사 E5: 시각 형식이 틀리면 DB 형 변환 오류(500) 대신 400
  if (!Number.isFinite(Date.parse(expected))) {
    return NextResponse.json({ ok: false, error: "invalid_expected_updated_at" }, { status: 400 });
  }
  const patch = body.patch;
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    return NextResponse.json({ ok: false, error: "empty_patch" }, { status: 400 });
  }
  /** 보낼 패치 — 거래 종류(trade_type)는 화면 값을 받지 않고 서버가 새 주제로 정한다 (D12) */
  const p: Record<string, unknown> = { ...(patch as Record<string, unknown>) };
  delete p.trade_type;
  const scalar = checkAdminTradeScalarPatch(p);
  if (!scalar.ok) return NextResponse.json({ ok: false, error: scalar.error, key: scalar.key }, { status: 400 });
  const loc = checkAdminTradeLocationPatch(p);
  if (!loc.ok) return NextResponse.json({ ok: false, error: loc.error, key: loc.key }, { status: 400 });
  const pay = checkAdminTradePayColumnsPatch(p);
  if (!pay.ok) return NextResponse.json({ ok: false, error: pay.error, key: pay.key }, { status: 400 });

  const touchesLocation = ADMIN_TRADE_LOCATION_KEYS.some((k) => k in p);
  const touchesTopic = typeof p.trade_category_id === "string";
  if (touchesLocation || touchesTopic || "meta" in p) {
    // 글 1번만 읽는다 (최종 감사 §5 — 예전: 지역·칸을 같이 바꾸면 2번)
    const { data: row, error: rowErr } = await admin.sb
      .from("posts")
      .select("trade_category_id, meta, region, city, trade_lgu_id")
      .eq("id", id)
      .maybeSingle();
    if (rowErr) return NextResponse.json({ ok: false, error: "server_error" }, { status: 500 });
    if (!row) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    const cur = row as Record<string, unknown>;

    // 추가 감사 F5: 지역·동네·시·군 중 하나라도 바꾸면 저장 뒤 값이 서로 맞는지 (앱 목록 지역 계산과 같은 표)
    if (touchesLocation) {
      const pick = (k: (typeof ADMIN_TRADE_LOCATION_KEYS)[number]) => String((k in p ? p[k] : cur[k]) ?? "");
      const consistent = checkAdminTradeLocationConsistency({ region: pick("region"), city: pick("city"), trade_lgu_id: pick("trade_lgu_id") });
      if (!consistent.ok) return NextResponse.json({ ok: false, error: consistent.error, key: consistent.key }, { status: 400 });
    }

    const currentCat = String(cur.trade_category_id ?? "").trim() || null;
    const nextCat = touchesTopic && String(p.trade_category_id).trim() ? String(p.trade_category_id).trim() : currentCat;
    const topicChanged = nextCat !== currentCat;
    if ("meta" in p || topicChanged) {
      const [nextComp, currentComp] = await Promise.all([
        loadResolvedTradeCompositionByCategoryId(admin.sb, nextCat),
        topicChanged ? loadResolvedTradeCompositionByCategoryId(admin.sb, currentCat) : Promise.resolve(null),
      ]);
      const allowedNext = adminTradeAllowedMetaKeys(nextComp);
      const allowedCurrent = topicChanged ? adminTradeAllowedMetaKeys(currentComp) : allowedNext;
      // 추가 감사 F4: 일자리 조건부 칸 · 거래 희망 장소는 지우기(null)만
      const clearOnly = new Set([
        ...adminTradeClearOnlyMetaKeys(nextComp),
        ...(topicChanged ? adminTradeClearOnlyMetaKeys(currentComp) : []),
      ]);
      // 재감사: 주제 칸 구성을 못 읽으면 거래 종류·옛 칸 정리를 추측하지 않고 막는다
      if (topicChanged && (!nextComp || (currentCat && !currentComp))) {
        return NextResponse.json({ ok: false, error: "composition_read_failed" }, { status: 500 });
      }
      if (topicChanged) {
        // 최종 감사 D12: 옛 주제에만 있던 칸은 지우고(null), 거래 종류를 새 주제에 맞춘다 — 목록 일괄 변경·상세 저장 공통
        const clientMeta = p.meta && typeof p.meta === "object" && !Array.isArray(p.meta) ? (p.meta as Record<string, unknown>) : {};
        const stale = adminTradeStaleMetaClears(cur.meta, currentComp, nextComp);
        if ("meta" in p || Object.keys(stale).length > 0) p.meta = { ...stale, ...clientMeta };
        p.trade_type = adminTradeTradeTypeForComposition(nextComp);
        // 일자리 → 물품으로 옮기면 일자리 급여 열도 비운다(meta 와 같은 값을 담는 열 — 화면이 직접 보냈으면 그 값)
        if (p.trade_type === "product" && currentComp?.profileId === "jobs") {
          if (!("pay_type" in p)) p.pay_type = null;
          if (!("pay_amount" in p)) p.pay_amount = null;
        }
      }
      if ("meta" in p) {
        const metaCheck = checkAdminTradeMetaPatch(p.meta, allowedNext, allowedCurrent, clearOnly);
        if (!metaCheck.ok) {
          return NextResponse.json({ ok: false, error: metaCheck.error, key: metaCheck.key }, { status: 400 });
        }
      }
    }
  }

  const res = await callTradeAdminRpc(admin.sb, "admin_trade_post_edit", {
    p_post_id: id,
    p_actor_id: admin.userId,
    p_patch: p,
    p_reason: reason,
    p_expected_updated_at: expected,
    ...tradeAuditMetaArgs(req),
  });
  if (!res.ok) return res.response;
  const notified = await notifyTradePostOwnerAfterAdminAction(admin.sb, {
    postId: id,
    kind: "edited",
    reason,
    dedupeId: `edit:${String(res.data.updated_at ?? Date.now())}`,
  });
  invalidateTradePostDetailSharedCache([id]);
  return NextResponse.json({ ok: true, updatedAt: res.data.updated_at ?? null, ...(notified ? {} : { sideEffectWarning: true }) });
}
