import type { PostWithMeta } from "@/lib/posts/schema";
import type { PostsReadClients } from "@/lib/supabase/resolve-posts-read-clients";
import type { ChatRoomSource } from "@/lib/types/chat";
import { loadPostDetailShared } from "@/lib/posts/load-post-detail-shared";
import { loadTradeDetailRelatedBundle } from "./trade-related.service";
import { postAuthorUserId } from "@/lib/chats/resolve-author-nickname";
import { fetchBlockedAuthorIdsForViewerSb } from "@/lib/social/user-block-ssot";
import {
  mapProfileRowToPublicSeller,
  mapTestUserRowToPublicSeller,
  type PublicSellerProfileDTO,
} from "@/lib/users/map-profile-to-public-seller";
import {
  TRADE_SETTINGS_KEY,
  mergeTradeDetailOpsSettings,
} from "./trade-settings.service";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readAdminSettingShared } from "@/lib/admin-settings/admin-setting-shared-cache.server";
import { isPromotionLiveForTarget } from "@/lib/promotion/promotion-live-target";
import { isPostEligibleForPromotionBoost, TRADE_PROMOTION_PROJECTION } from "@/lib/promotion/trade-promotion-overlay";
import {
  readTradePromotionLiveShared,
  readTradeSellerPublicShared,
} from "@/lib/posts/trade-post-detail-shared.server";

/**
 * 거래 상세 RSC 계약 — 재발 방지
 *
 * - 첫 응답(`getItemDetailPageData`): 본문·판매자 프로필까지 **직렬+병렬 1차 블록**에서 완료.
 * - **related**(판매자 다른 글·유사·광고)는 **동일 페이지의 RSC `Suspense` 슬롯**에서 `getTradeDetailRelatedData` 로만 채운다(첫 바이트에서 related DB를 기다리지 않음). 클라 `/api/.../related` 단독 첫 페인트 금지 원칙은 동일.
 * - 거래방 시드·판매자 제안 RSC 선로드는 이 타입에 포함하지 않는다(핫패스 계약).
 * - related 슬롯은 본문과 **동일** `PostWithMeta` 를 `preloadedItem` 으로 넘겨 `loadPostDetailShared` 중복을 피한다.
 * - 상세 related 데이터는 RSC(스트림 슬롯 또는 번들)를 신뢰한다 (옛 `GET /api/posts/[postId]/related` 는 2026-11-12 제거).
 *
 * 상세 규칙: `.cursor/rules/trade-post-detail-chat-hot-path.mdc`
 */
export type TradeItemDetailPageData = {
  item: PostWithMeta;
  sellerProfile?: PublicSellerProfileDTO | null;
  sellerItems: PostWithMeta[];
  similarItems: PostWithMeta[];
  ads: PostWithMeta[];
  /** RSC 쿠키 세션 — 클라 `getCurrentUserIdForDb` 보다 앞서 소유자 UI 시드 */
  viewerUserId: string | null;
  /**
   * 로그인 뷰어 기준 거래방 시드 — 클라에서 `GET /api/chat/item/room-id` 1회 생략.
   * 비로그인이면 생략(undefined).
   */
  viewerTradeRoomBootstrap?: {
    viewerUserId: string;
    roomId: string | null;
    source: ChatRoomSource | null;
    messengerRoomId?: string | null;
  };
};

const SELLER_LIMIT_DEFAULT = 8;
const SIMILAR_LIMIT_DEFAULT = 8;
const ADS_LIMIT_DEFAULT = 8;

async function loadSellerPublicProfile(
  clients: PostsReadClients,
  userId: string
): Promise<PublicSellerProfileDTO | null> {
  const sellerId = userId.trim();
  if (!sellerId) return null;
  /** Member Identity SSOT — nickname + dibay_id (never display_name / username as authority) */
  const profileSelect =
    "id, nickname, dibay_id, avatar_url, trust_score, manner_score, manner_temperature";
  const fallbacks = [clients.serviceSb, clients.readSb].filter(Boolean);
  for (const sb of fallbacks) {
    const sbAny = sb as import("@supabase/supabase-js").SupabaseClient<any>;
    let { data: prof, error: profErr } = await sbAny
      .from("profiles")
      .select(profileSelect)
      .eq("id", sellerId)
      .maybeSingle();

    if (
      profErr &&
      /column|does not exist|schema cache|Could not find/i.test(String(profErr.message ?? ""))
    ) {
      const retry = await sbAny
        .from("profiles")
        .select("id, nickname, dibay_id, avatar_url")
        .eq("id", sellerId)
        .maybeSingle();
      prof = retry.data as typeof prof;
      profErr = retry.error;
    }

    if (!profErr && prof && typeof (prof as { id?: string }).id === "string") {
      const profile = mapProfileRowToPublicSeller(prof as Record<string, unknown>);
      if (!profile.id) break;
      return profile;
    }

    const { data: testRow } = await sbAny
      .from("test_users")
      .select("id, display_name, username")
      .eq("id", sellerId)
      .maybeSingle();
    if (testRow && typeof (testRow as { id?: string }).id === "string") {
      return mapTestUserRowToPublicSeller(testRow as Record<string, unknown>);
    }
  }
  return null;
}

async function loadTradeOpsSettings(clients: PostsReadClients) {
  const sb = clients.serviceSb ?? clients.readSb;
  /** 인스턴스 공유 캐시(관리자 거래 설정 저장 시 즉시 만료) — 실패 시 `sb` 로 직접 (최종 설계 단계 1) */
  const { data } = await readAdminSettingShared(TRADE_SETTINGS_KEY, sb as SupabaseClient);
  const raw = data?.value_json as Record<string, unknown> | null | undefined;
  return mergeTradeDetailOpsSettings(raw ?? {});
}

export async function getTradeDetailRelatedData(
  clients: PostsReadClients,
  input: {
    itemId: string;
    viewerUserId: string | null;
    sellerLimit?: number;
    similarLimit?: number;
    adsLimit?: number;
    /** `getItemDetailPageData` 등에서 이미 로드한 본문 — 중복 조회 제거·related 스냅샷 일치 */
    preloadedItem?: PostWithMeta | null;
  }
): Promise<{ sellerItems: PostWithMeta[]; similarItems: PostWithMeta[]; ads: PostWithMeta[] } | null> {
  const itemId = input.itemId.trim();
  if (!itemId) return null;
  const opsPromise = loadTradeOpsSettings(clients);
  const itemPromise =
    input.preloadedItem?.id?.trim() === itemId
      ? Promise.resolve(input.preloadedItem)
      : loadPostDetailShared(clients, itemId, input.viewerUserId);
  const [item, ops] = await Promise.all([itemPromise, opsPromise]);
  if (!item || item.type === "community") {
    return { sellerItems: [], similarItems: [], ads: [] };
  }
  const sellerId =
    (typeof item.user_id === "string" && item.user_id.trim() ? item.user_id.trim() : "") ||
    postAuthorUserId(item as unknown as Record<string, unknown>) ||
    "";
  const sellerNickname = typeof item.author_nickname === "string" ? item.author_nickname.trim() : "";
  const categoryId = item.category_id?.trim() ?? item.trade_category_id?.trim() ?? "";
  const regionId = item.region?.trim() ?? "";
  const sellerLimit = input.sellerLimit ?? ops.fallbackCount ?? SELLER_LIMIT_DEFAULT;
  const similarLimit = input.similarLimit ?? ops.similarCount ?? SIMILAR_LIMIT_DEFAULT;
  const adsLimit = input.adsLimit ?? ops.adsCount ?? ADS_LIMIT_DEFAULT;
  const viewerId = input.viewerUserId?.trim() ?? "";
  const [bundle, blocked] = await Promise.all([
    loadTradeDetailRelatedBundle(clients.readSb, {
      itemId,
      sellerId,
      sellerNickname,
      categoryId,
      regionId,
      sellerLimit,
      similarLimit,
      adsLimit,
      regionEnabled: ops.regionEnabled,
      regionRequired: ops.regionRequired,
      regionGroups: ops.regionGroups,
      completedVisibleDays: ops.completedVisibleDays,
    }),
    viewerId
      ? fetchBlockedAuthorIdsForViewerSb((clients.serviceSb ?? clients.readSb) as SupabaseClient<any>, viewerId)
      : Promise.resolve(new Set<string>()),
  ]);
  if (blocked.size === 0) return bundle;
  /** 목록·상세와 같은 기준 — 차단(양방향) 판매자 글은 비슷한 상품·광고에서도 뺀다 */
  const keep = (p: PostWithMeta) =>
    !blocked.has(postAuthorUserId(p as unknown as Record<string, unknown>) || String(p.user_id ?? "").trim());
  return {
    sellerItems: bundle.sellerItems.filter(keep),
    similarItems: bundle.similarItems.filter(keep),
    ads: bundle.ads.filter(keep),
  };
}

export async function getItemDetailPageData(
  clients: PostsReadClients,
  input: {
    itemId: string;
    viewerUserId: string | null;
    sellerLimit?: number;
    similarLimit?: number;
    adsLimit?: number;
  }
): Promise<TradeItemDetailPageData | null> {
  // related 는 `loadTradeDetailRelatedBundle` 직접 호출 금지 — `getTradeDetailRelatedData` 로만 묶는다.
  // 첫 응답: 본문+판매자+구매자 제안만 await — related 는 `app/(main)/post/[id]/page.tsx` 의 RSC Suspense 슬롯에서
  // `getTradeDetailRelatedData` 로 스트리밍(클라 related 단독 의존 금지 계약 유지).

  const itemId = input.itemId.trim();
  if (!itemId) return null;

  const item = await loadPostDetailShared(clients, itemId, input.viewerUserId);
  if (!item) {
    return null;
  }

  const viewerId = input.viewerUserId?.trim() ?? "";

  if (item.type === "community") {
    return {
      item,
      sellerItems: [],
      similarItems: [],
      ads: [],
      viewerUserId: viewerId || null,
    };
  }

  const sellerId =
    (typeof item.user_id === "string" && item.user_id.trim() ? item.user_id.trim() : "") ||
    postAuthorUserId(item as unknown as Record<string, unknown>) ||
    "";

  /** Owner 결정 O-3: 광고 중이면 상세에도 「광고」 — 판매자 프로필과 동시에 읽어 첫 응답 시간을 늘리지 않는다 */
  /** 판매자 공개 정보·광고 여부는 보는 사람과 상관없다 → 공유 캐시(설계 2026-12-01 §4 1단계), 실패면 지금처럼 직접 */
  const [sellerProfile, promotionLive] = await Promise.all([
    readTradeSellerPublicShared(sellerId, (sb) =>
      loadSellerPublicProfile({ readSb: sb, serviceSb: sb, favoritesSb: sb }, sellerId)
    ).then((v) => (v === undefined ? loadSellerPublicProfile(clients, sellerId) : v)),
    isPostEligibleForPromotionBoost(item.status, item.seller_listing_state)
      ? readTradePromotionLiveShared(itemId).then((v) =>
          v === undefined
            ? isPromotionLiveForTarget((clients.serviceSb ?? clients.readSb) as SupabaseClient, {
                targetType: "product",
                targetId: itemId,
              })
            : v
        )
      : Promise.resolve(false),
  ]);
  const itemWithPromotion: PostWithMeta = promotionLive
    ? {
        ...item,
        meta: {
          ...(item.meta && typeof item.meta === "object" && !Array.isArray(item.meta) ? (item.meta as Record<string, unknown>) : {}),
          promotion_projection: TRADE_PROMOTION_PROJECTION,
        },
      }
    : item;

  const rel = {
    sellerItems: [] as PostWithMeta[],
    similarItems: [] as PostWithMeta[],
    ads: [] as PostWithMeta[],
  };

  return {
    item: itemWithPromotion,
    sellerProfile,
    sellerItems: rel.sellerItems,
    similarItems: rel.similarItems,
    ads: rel.ads,
    viewerUserId: viewerId || null,
  };
}
