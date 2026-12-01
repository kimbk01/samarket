import { POSTS_TABLE_READ, POSTS_TABLE_WRITE } from "@/lib/posts/posts-db-tables";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PATCH /api/posts/[postId]/owner-trade-update
 * 본인 trade 글 수정 — 거래 라이프사이클·카테고리별 핵심 필드 검증 (클라이언트와 동일 규칙)
 */
import { isTradeImagesRequiredServer } from "@/lib/trade/category-form/trade-images-required";
import { TRADE_POST_MAX_IMAGES, filterOwnPostImageUrls } from "@/lib/posts/own-post-image-url";
import { sanitizeTradeMetaCurrency } from "@/lib/trade/trade-price-currency";
import { normalizeTradePriceForSave } from "@/lib/posts/trade-price-server-validation";
import { checkTradeRequiredFieldsOnUpdate } from "@/lib/trade/category-form/server-required-fields.server";
import { dropTradeMetaClears } from "@/lib/trade/category-form/trade-write-owned-meta-keys";
import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedUserId } from "@/lib/auth/api-session";
import { assertTradeActivityAllowed } from "@/lib/trade/trade-activity-restriction";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { guardBannedWords } from "@/lib/community-feed/banned-word-guard.server";
import { assertVerifiedMemberForAction } from "@/lib/auth/member-access";
import { PHONE_VERIFICATION_REQUIRED_MESSAGE } from "@/lib/auth/member-access-constants";
import {
  allowAnyPostUpdate,
  allowEditCoreFields,
  allowEditTradeLocationSnapshot,
  allowsCancelledPartialEdit,
  allowsRestrictedPartialEdit,
  deriveTradeLifecycleStatus,
  flattenPostForTradeCompare,
  mergeTradePostFromPatch,
  resolveTradeKindFromCategory,
  validateRestrictedMetaPatch,
} from "@/lib/trade/trade-lifecycle-policy";
import type { TradeJobColumnPayload } from "@/lib/posts/trade-job-db-fields";
import { tradeJobColumnsForInsert } from "@/lib/posts/trade-job-db-fields";
import { assertActiveTradeNationalLgu } from "@/lib/trade/location/national/assert-active-trade-national-lgu";
import { resolveTradePostLocationForUser } from "@/lib/trade/location/resolve-trade-post-location.server";
import { invalidateTradePostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";

type PatchBody = {
  categoryId?: string;
  title?: string;
  content?: string;
  price?: number | null;
  region?: string;
  city?: string;
  tradeLguId?: string;
  /** 서버가 이 주소(없으면 대표 주소)로 위치를 정한다(주소 SSOT) */
  tradeAddressId?: string;
  barangay?: string;
  imageUrls?: string[] | null;
  meta?: Record<string, unknown> | null;
  isFreeShare?: boolean;
  isPriceOfferEnabled?: boolean;
  /** 본문 append 전용 (협의·진행 단계) */
  descriptionAppend?: string | null;
  tradeJob?: TradeJobColumnPayload | null;
};

/** 언어 재감사 2026-11-27: 서버 문장·DB 원문 대신 오류 코드만 보낸다 — 화면은 `resolveOwnerPostApiErrorText` */
function ownerTradeUpdateFail(code: string, status: number) {
  return NextResponse.json({ ok: false, error: code, code }, { status });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ postId: string }> }
) {
  const auth = await requireAuthenticatedUserId();
  if (!auth.ok) return auth.response;
  const userId = auth.userId;

  let sb: ReturnType<typeof getSupabaseServer>;
  try {
    sb = getSupabaseServer();
  } catch {
    return ownerTradeUpdateFail("server_unconfigured", 500);
  }

  // 거래 활동 제한(글 수정) — 설계 v2 §C-5
  const restricted = await assertTradeActivityAllowed(userId, "post", sb as import("@supabase/supabase-js").SupabaseClient);
  if (restricted) return restricted;

  const { postId } = await params;
  const id = typeof postId === "string" ? postId.trim() : "";
  if (!id) {
    return ownerTradeUpdateFail("post_id_required", 400);
  }

  const access = await assertVerifiedMemberForAction(sb as any, userId);
  if (!access.ok) {
    return ownerTradeUpdateFail(
      access.error === PHONE_VERIFICATION_REQUIRED_MESSAGE ? "phone_verification_required" : "member_action_restricted",
      access.status
    );
  }

  let body: PatchBody;
  try {
    body = (await req.json()) as PatchBody;
  } catch {
    return ownerTradeUpdateFail("invalid_json", 400);
  }

  const sbAny = sb as import("@supabase/supabase-js").SupabaseClient;
  let { data: row, error: fetchErr } = await sbAny
    .from(POSTS_TABLE_READ)
    .select(
      "id, user_id, trade_category_id, title, content, price, region, city, trade_lgu_id, images, thumbnail_url, meta, status, seller_listing_state, is_free_share, is_price_offer"
    )
    .eq("id", id)
    .maybeSingle();

  if (fetchErr && /seller_listing_state/i.test(String(fetchErr.message))) {
    const r2 = await sbAny
      .from(POSTS_TABLE_READ)
      .select(
        "id, user_id, trade_category_id, title, content, price, region, city, trade_lgu_id, images, thumbnail_url, meta, status, is_free_share, is_price_offer"
      )
      .eq("id", id)
      .maybeSingle();
    row = r2.data ? ({ ...r2.data, seller_listing_state: null } as typeof row) : null;
    fetchErr = r2.error;
  }

  if (fetchErr) {
    console.error("[owner-trade-update] post lookup", fetchErr.message);
    return ownerTradeUpdateFail("post_lookup_failed", 500);
  }
  if (!row) {
    return ownerTradeUpdateFail("post_not_found", 404);
  }

  const owner = String((row as { user_id?: string }).user_id ?? "");
  if (!owner || owner !== userId) {
    return ownerTradeUpdateFail("not_owner", 403);
  }

  const lifecycle = deriveTradeLifecycleStatus({
    status: (row as { status?: string }).status,
    seller_listing_state: (row as { seller_listing_state?: string | null }).seller_listing_state,
    meta: (row as { meta?: Record<string, unknown> | null }).meta,
  });

  if (!allowAnyPostUpdate(lifecycle)) {
    return ownerTradeUpdateFail("trade_lifecycle_locked", 403);
  }

  const catId = String((row as { trade_category_id?: string }).trade_category_id ?? "").trim();
  let catSlug = "market";
  let catIcon = "";
  if (catId) {
    const { data: cat } = await sbAny.from("categories").select("slug, icon_key").eq("id", catId).maybeSingle();
    if (cat) {
      catSlug = String((cat as { slug?: string }).slug ?? "market");
      catIcon = String((cat as { icon_key?: string }).icon_key ?? "");
    }
  }
  const tradeKind = resolveTradeKindFromCategory({ slug: catSlug, icon_key: catIcon });

  const before = flattenPostForTradeCompare(row as Record<string, unknown>);
  /** 제한 수정 단계: 필드 삭제(null) 요청은 무시하고 기존 값 유지 */
  const restrictedMetaBody0 =
    !allowEditCoreFields(lifecycle) && body.meta && typeof body.meta === "object"
      ? { ...body, meta: dropTradeMetaClears(body.meta) }
      : body;
  /** 가격 통화(meta.currency) — PHP·KRW 만 (한국 주소 지원 3단계) */
  const restrictedMetaBody =
    restrictedMetaBody0.meta && typeof restrictedMetaBody0.meta === "object"
      ? { ...restrictedMetaBody0, meta: sanitizeTradeMetaCurrency(restrictedMetaBody0.meta as Record<string, unknown>) }
      : restrictedMetaBody0;
  /**
   * 이미지 = 자사 Storage 의 작성자 폴더만 (TM-22) — 단, **이 글에 이미 붙어 있던 사진은 그대로 유지**한다
   * (P-4 I8: 관리자·예전 경로 사진이 저장할 때 조용히 빠지던 문제). 새로 넣는 사진만 작성자 폴더 제한을 받는다.
   */
  const existingImageUrls = new Set(
    (Array.isArray((row as { images?: unknown }).images) ? ((row as { images: unknown[] }).images) : [])
      .filter((u): u is string => typeof u === "string" && u.trim().length > 0)
      .map((u) => u.trim())
  );
  const patchBody = Array.isArray(restrictedMetaBody.imageUrls)
    ? {
        ...restrictedMetaBody,
        imageUrls: restrictedMetaBody.imageUrls.filter(
          (u: unknown) =>
            typeof u === "string" &&
            (existingImageUrls.has(u.trim()) || (filterOwnPostImageUrls([u], userId)?.length ?? 0) > 0)
        ).slice(0, TRADE_POST_MAX_IMAGES),
      }
    : restrictedMetaBody;
  let proposed = mergeTradePostFromPatch(before, patchBody, tradeKind);

  if (allowEditCoreFields(lifecycle)) {
    if (!allowEditTradeLocationSnapshot(lifecycle)) {
      const beforeMeta =
        before.meta && typeof before.meta === "object" ? { ...before.meta } : {};
      const proposedMeta =
        proposed.meta && typeof proposed.meta === "object" ? { ...proposed.meta } : {};
      if ("trade_meet_spot" in beforeMeta) {
        proposedMeta.trade_meet_spot = beforeMeta.trade_meet_spot;
      } else {
        delete proposedMeta.trade_meet_spot;
      }
      proposed = {
        ...proposed,
        region: before.region,
        city: before.city,
        trade_lgu_id: before.trade_lgu_id,
        meta: proposedMeta,
      };
    } else {
      /**
       * 거래 글 위치 SSOT: 위치를 바꿀 수 있는 단계(임시저장)에서 **화면이 주소를 골라 보낸 경우에만** 서버가 그 주소 행으로 다시 정한다.
       * 주소를 보내지 않은 수정은 글의 기존 위치를 그대로 둔다(M2 2026-11-09 — 이전: 주소 없이도 대표 주소로 바꿈).
       * 화면 region/city/tradeLguId 값은 어느 경우에도 쓰지 않는다.
       */
      const addressId = typeof body.tradeAddressId === "string" ? body.tradeAddressId.trim() : "";
      const loc = addressId
        ? await resolveTradePostLocationForUser(
            sb as import("@supabase/supabase-js").SupabaseClient,
            userId,
            addressId,
          ).catch(() => null)
        : null;
      /** 보낸 주소가 없어졌으면(대표 주소로 대체된 결과) 쓰지 않는다 — 고른 주소 그대로일 때만 */
      const locForAddress = loc && loc.addressId === addressId ? loc : null;
      proposed = locForAddress
        ? { ...proposed, region: locForAddress.region, city: locForAddress.city, trade_lgu_id: locForAddress.tradeLguId }
        : { ...proposed, region: before.region, city: before.city, trade_lgu_id: before.trade_lgu_id };
      const lguGate = assertActiveTradeNationalLgu(proposed.trade_lgu_id ?? "");
      if (!lguGate.ok) {
        return ownerTradeUpdateFail("trade_lgu_id_invalid", 400);
      }
    }
  } else if (allowsRestrictedPartialEdit(lifecycle) || allowsCancelledPartialEdit(lifecycle)) {
    const v = validateRestrictedMetaPatch(tradeKind, before, proposed);
    if (!v.ok) {
      /** 재감사 2026-11-27: 핵심 조건 잠금(`trade_core_locked`)과 본문 추가만 허용(`trade_content_append_only`)을 구분해 보낸다 */
      return ownerTradeUpdateFail(v.error, 403);
    }
  } else {
    return ownerTradeUpdateFail("trade_lifecycle_locked", 403);
  }

  /** 거래 I W-2: 사진을 보낸 수정에서 사진 필수 주제인데 0장이면 저장하지 않는다(화면과 같은 기준) */
  if (Array.isArray(body.imageUrls)) {
    const proposedImageCount = Array.isArray(proposed.images) ? proposed.images.length : 0;
    if (
      proposedImageCount === 0 &&
      (await isTradeImagesRequiredServer(
        sbAny,
        String(proposed.trade_category_id ?? "").trim() || catId,
        (proposed.meta as Record<string, unknown> | null) ?? null
      ))
    ) {
      return ownerTradeUpdateFail("trade_photo_required", 400);
    }
  }

  const filtered = await guardBannedWords({
    userId,
    surface: "trade_post",
    texts: [
      typeof body.title === "string" ? body.title : null,
      typeof body.content === "string" ? body.content : null,
    ],
    acceptLanguage: req.headers.get("accept-language"),
  });
  if (!filtered.ok) {
    return ownerTradeUpdateFail(filtered.code, filtered.status);
  }

  /**
   * 감사 G2: 가격은 0 이상 유한한 숫자만(NaN 은 DB 오류 500 이었다).
   * 수정에서는 값을 바꾸지 않고 검사만 한다 — 제한 단계 잠금 검사(위) 뒤에 값을 고치면 잠금을 우회하게 된다.
   */
  const priceCheck = normalizeTradePriceForSave(proposed.price, false);
  if (!priceCheck.ok) {
    return ownerTradeUpdateFail(priceCheck.code, 400);
  }

  const now = new Date().toISOString();
  const patchDb: Record<string, unknown> = {
    trade_category_id: proposed.trade_category_id,
    title: proposed.title,
    content: proposed.content,
    price: proposed.price,
    region: proposed.region,
    city: proposed.city,
    trade_lgu_id: proposed.trade_lgu_id,
    images: proposed.images,
    thumbnail_url: proposed.thumbnail_url,
    meta: proposed.meta,
    is_free_share: proposed.is_free_share,
    is_price_offer: proposed.is_price_offer,
    updated_at: now,
  };

  if (tradeKind === "job" && body.tradeJob && typeof body.tradeJob === "object") {
    Object.assign(patchDb, tradeJobColumnsForInsert(body.tradeJob));
  }

  /**
   * 서버 필수 칸 검사(설계 `trade-server-required-fields-design-2026-11-22.md` §4-2):
   * 이번 수정으로 새로 비게 된 칸만 본다. 1단계는 로그만.
   */
  {
    const beforeRow = row as Record<string, unknown>;
    const blocked = await checkTradeRequiredFieldsOnUpdate(
      sbAny,
      String(patchDb.trade_category_id ?? beforeRow.trade_category_id ?? ""),
      beforeRow,
      { ...beforeRow, ...patchDb },
      { userId, acceptLanguage: req.headers.get("accept-language") }
    );
    if (blocked) return blocked;
  }

  const { error: updErr } = await sbAny.from(POSTS_TABLE_WRITE).update(patchDb).eq("id", id).eq("user_id", userId);

  if (updErr) {
    console.error("[owner-trade-update] update", updErr.message);
    return ownerTradeUpdateFail("save_failed", 500);
  }

  invalidateTradePostDetailSharedCache([id]);
  return NextResponse.json({
    ok: true,
    tradeLifecycleStatus: lifecycle,
  });
}
