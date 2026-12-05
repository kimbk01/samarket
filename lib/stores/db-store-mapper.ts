import type { BusinessProfile, BusinessProfileStatus } from "@/lib/types/business";
import type { BusinessProduct } from "@/lib/types/business";
import { splitStoreDescriptionAndKakao } from "@/lib/stores/split-store-description-kakao";
import { storeAddressRecord } from "@/lib/stores/store-location-label";
import { formatAddress } from "@/lib/addresses/address-format";

type RelEmbed = { name: string; slug: string } | { name: string; slug: string }[] | null;

function embedName(v: RelEmbed): string | null {
  if (v == null) return null;
  if (Array.isArray(v)) return v[0]?.name ?? null;
  return v.name ?? null;
}

export type StoreRow = {
  id: string;
  owner_user_id: string;
  /** 매장 신청 폼에서 제출한 표시명(프로필 닉네임과 다를 수 있음) */
  applicant_nickname?: string | null;
  store_name: string;
  /** `stores.store_kind` — 'sample' 이면 샘플 매장 (`isSampleStoreKind`) */
  store_kind?: string | null;
  slug: string;
  business_type: string | null;
  store_category_id?: string | null;
  store_topic_id?: string | null;
  store_categories?: RelEmbed;
  store_topics?: RelEmbed;
  description: string | null;
  kakao_id?: string | null;
  phone: string | null;
  email?: string | null;
  website_url?: string | null;
  is_open?: boolean | null;
  delivery_available?: boolean | null;
  /** CUT1 — store delivery radius SSOT (km). NULL → effective 10. */
  delivery_radius_km?: number | null;
  /** 품절 메뉴를 카테고리 하단으로 모을지 — `stores.menu_sold_out_bottom` */
  menu_sold_out_bottom?: boolean | null;
  /** 주문 메신저 방 음성 메시지 허용 — `stores.messenger_voice_messages_enabled` */
  messenger_voice_messages_enabled?: boolean | null;
  /** 주문 메신저 방 음성 통화 허용 — `stores.messenger_voice_calls_enabled` */
  messenger_voice_calls_enabled?: boolean | null;
  /** 주문 메신저 방 영상 통화 허용 — `stores.messenger_video_calls_enabled` */
  messenger_video_calls_enabled?: boolean | null;
  pickup_available?: boolean | null;
  reservation_available?: boolean | null;
  visit_available?: boolean | null;
  region: string | null;
  city: string | null;
  district: string | null;
  address_line1: string | null;
  address_line2: string | null;
  place_id?: string | null;
  formatted_address?: string | null;
  detail_address?: string | null;
  /** 주소 단일 정의 — 매장 바랑가이(공식 이름)·PSGC 코드·시 코드 */
  barangay?: string | null;
  barangay_code?: string | null;
  canonical_lgu_id?: string | null;
  lat?: number | null;
  lng?: number | null;
  profile_image_url: string | null;
  business_hours_json?: unknown;
  gallery_images_json?: unknown;
  approval_status: string;
  /** 관리자 허용 시 기본 정보에서 매장명·업종·세부 주제 수정 가능 */
  owner_can_edit_store_identity?: boolean | null;
  is_visible?: boolean;
  rejected_reason: string | null;
  revision_note?: string | null;
  /** 매장 신청 v2 — 매장 전용 전화 인증 시각 */
  phone_verified_at?: string | null;
  branch_name?: string | null;
  admin_internal_memo?: string | null;
  /** GET /api/me/stores 에서만 채워짐 */
  sales_permission?: { allowed_to_sell: boolean; sales_status: string } | null;
  created_at: string;
  updated_at: string;
  approved_at: string | null;
};

function mapApprovalToStatus(s: string): BusinessProfileStatus {
  if (s === "approved") return "active";
  if (s === "rejected") return "rejected";
  if (s === "suspended") return "paused";
  return "pending";
}

export function dbStoreToBusinessProfile(row: StoreRow): BusinessProfile {
  const { intro, kakao } = splitStoreDescriptionAndKakao(row.description, row.kakao_id ?? null);
  const catName = embedName(row.store_categories ?? null);
  const topicName = embedName(row.store_topics ?? null);
  const categoryLine =
    catName && topicName ? `${catName} · ${topicName}` : catName ?? row.business_type ?? "";
  /** 주소 단일 정의 2단계 — 매장 행 → 전체 단계 (설계 §5) */
  const addressRecord = storeAddressRecord(row);
  const addressFull = formatAddress(addressRecord, "full");
  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    ownerNickname: "",
    shopName: row.store_name,
    slug: row.slug,
    logoUrl: row.profile_image_url ?? "",
    description: intro ?? "",
    phone: row.phone ?? "",
    kakaoId: kakao ?? "",
    region: row.region ?? "",
    city: row.city ?? "",
    barangay: row.district ?? "",
    addressStreetLine: [addressFull.title, addressFull.address].filter(Boolean).join(", "),
    addressDetail: addressFull.detail ?? "",
    addressLabel: formatAddress(addressRecord, "oneLine") ?? "",
    category: categoryLine || row.business_type || "",
    storeCategoryName: catName,
    storeTopicName: topicName,
    isVisible: row.is_visible,
    approvalStatusRaw: row.approval_status,
    status: mapApprovalToStatus(row.approval_status),
    followerCount: 0,
    productCount: 0,
    reviewCount: 0,
    averageRating: 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    approvedAt: row.approved_at ?? "",
    adminMemo:
      (typeof row.admin_internal_memo === "string" && row.admin_internal_memo.trim()
        ? row.admin_internal_memo.trim()
        : undefined) ??
      (row.approval_status === "revision_requested"
        ? row.revision_note ?? "관리자 보완 요청"
        : row.rejected_reason ?? undefined),
  };
}

type ProductCatEmbed = { name: string; slug: string } | { name: string; slug: string }[] | null;

function embedProductCatName(v: ProductCatEmbed): string | null {
  if (v == null) return null;
  if (Array.isArray(v)) return v[0]?.name ?? null;
  return v.name ?? null;
}

export type StoreProductRow = {
  id: string;
  store_id: string;
  title: string;
  price: number | string;
  thumbnail_url: string | null;
  product_status: string;
  created_at: string;
  category_id?: string | null;
  item_type?: string | null;
  is_featured?: boolean | null;
  sort_order?: number | null;
  store_product_categories?: ProductCatEmbed;
};

export function dbStoreProductToBusinessProduct(
  row: StoreProductRow,
  businessProfileId: string
): BusinessProduct {
  const price =
    typeof row.price === "string" ? parseInt(row.price, 10) || 0 : row.price;
  return {
    id: row.id,
    businessProfileId,
    title: row.title,
    price,
    thumbnail: row.thumbnail_url ?? "",
    status: row.product_status,
    createdAt: row.created_at,
    menuGroupName: embedProductCatName(row.store_product_categories ?? null),
    isFeatured: !!row.is_featured,
    itemType: row.item_type ?? null,
    sortOrder: row.sort_order ?? 0,
  };
}
