"use client";

/**
 * 거래 게시물 상세 `/admin/products/[id]` (설계 v2 §C-3 · §F-1).
 * ① 요약(사진·판매 단계·노출·판매자·구매자) → ② 조치(수정·노출 조치·판매 단계 정정·판매 취소·강제 완료)
 * → ③ 탭(수정 이력·신고·거래 채팅·후기·홍보·조치 기록). 모든 조치는 사유 필수, 끝나면 다시 불러온다.
 * 재감사 v2: 상단 배지 노출 → 판매 단계(노출 아니면 회색) → 분쟁(B-3) · 채팅 수 = 거래 채팅 탭과 같은 `product_chats`(PD-2)
 * · 거래 채팅 탭 = `product_chats.trade_flow_status`(PD-1) · 후기 탭(PD-4) · 「채팅에서 보기」 = 마켓 거래 채팅방(G-6).
 */
import Link from "next/link";
import { adminCmRoomDetailHref } from "@/lib/admin-community-messenger/room-domain-links";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { translate, type MessageKey } from "@/lib/i18n/messages";
import { getRuntimeAppLanguage } from "@/lib/i18n/runtime-app-language";
import {
  CommunityActionSheet,
  CommunitySummaryCard,
  CommunityTabs,
  CommunityTimeCell,
  CommunityTimeline,
  type CommunitySheetResult,
  type CommunitySheetSettle,
} from "@/components/admin/community/kit/CommunityAdminKit";
import { useCommunityAdminJson } from "@/components/admin/community/members/use-community-admin-data";
import {
  AdminEmptyState,
  AdminErrorState,
  AdminLoadingState,
  AdminResultBanner,
} from "@/components/admin/ui/AdminStateViews";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import {
  TradeMemberCell,
  TradePostThumb,
  TradeStageBadge,
  TradeVisibilityBadges,
  formatTradePoints,
  formatTradePostPrice,
  formatTradePrice,
  isTradePostShown,
  tradeErrorText,
} from "@/components/admin/trade/kit/TradeAdminKit";
import { useTradeCategoryOptions } from "@/components/admin/trade/posts/TradePostsPage";
import {
  MODERATION_STATE_LABEL_KEYS,
  SELLER_STAGE_LABEL_KEYS,
  TRADE_POST_MODERATION_ACTION_LABEL_KEYS,
  allowedTradePostModerationActions,
  type TradePostModerationAction,
} from "@/lib/admin/trade-admin/trade-post-tabs";
import { readAdminReturnToFromSearch } from "@/lib/admin/admin-operation-return-context";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { COMMUNITY_ADMIN_REASON_MIN_LENGTH } from "@/lib/admin/community-admin/community-admin-reason";
import { ADMIN_DASHBOARD_REPORT_REASON_LABEL_KEYS } from "@/lib/admin-dashboard/report-reason-labels";
import { imageSanitizeViewerMediaUrl } from "@/lib/image/image-url";
import { formatAdminShortId } from "@/components/admin/ui/AdminTechId";
import { tradePromotionListingReasonLabel } from "@/lib/admin/trade-admin/trade-promotion-labels";
import { isTradeBoostOrderOngoing } from "@/lib/promotion/trade-boost-order-state";
import { getAdminCategories } from "@/lib/categories/admin/getAdminCategories";
import type { CategoryWithSettings } from "@/lib/categories/types";
import { resolveTradeCompositionForCategoryId } from "@/lib/trade/category-form/resolve-for-category";
import { getTradeOptionCatalog } from "@/lib/trade/category-form/option-catalogs";
import { tradeFieldAdminLabel } from "@/lib/trade/category-form/field-admin-labels";
import { REGIONS } from "@/lib/products/regions-data";
import { resolveTradeLguCityFromInternal } from "@/lib/trade/location/trade-lgu-city-rollup";
import { tradeAuditActionLabel, tradeAuditReasonText } from "@/lib/admin/trade-admin/trade-audit-action-labels";
import {
  ADMIN_TRADE_LOCATION_MAX_LENGTH,
  adminTradeMetaLabelKeyFor,
  adminTradeClearOnlyMetaKeys,
  adminTradeClearOnlyValueText,
  adminTradeLguForRegionCity,
  checkAdminTradeLocationConsistency,
  adminTradeEditMetaFields,
  adminTradeMetaKeyLabel,
  adminTradeMetaValueDisplay,
  adminTradeLguDisplayName,
  adminTradeRegionDisplayName,
  adminTradeCityDisplayName,
  buildAdminTradeEditColumnPatch,
  syncAdminTradePriceBackedPatch,
  adminTradeNumberOrNull,
  buildAdminTradeEditMetaPatch,
  buildAdminTradeLocationPatch,
  readAdminTradeEditValues,
  type AdminTradeEditField,
  type AdminTradeEditValues,
  type AdminTradeLocationValues,
} from "@/lib/admin/trade-admin/trade-post-edit-fields";

const LIST_PATH = "/admin/posts-management";
const FIELD =
  "w-full rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-1.5 text-[13px] text-sam-fg outline-none focus:border-sam-primary disabled:opacity-60";
type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

type Post = {
  id: string;
  user_id: string | null;
  title: string | null;
  content: string | null;
  price: number | null;
  is_free_share: boolean | null;
  is_price_offer: boolean | null;
  images: unknown;
  thumbnail_url: string | null;
  status: string | null;
  seller_listing_state: string | null;
  moderation_state: string | null;
  owner_state: string | null;
  moderation_reason: string | null;
  moderation_at: string | null;
  moderation_by_label: string | null;
  trade_category_id: string | null;
  category_name: string | null;
  trade_type: string | null;
  region_label: string | null;
  region?: string | null;
  city?: string | null;
  trade_lgu_id?: string | null;
  view_count: number | null;
  favorite_count: number | null;
  /** 실제 거래 채팅 수 (`product_chats`) — 읽기 실패면 null */
  chat_count: number | null;
  has_dispute?: boolean;
  seller_withdrawn?: boolean;
  meta?: unknown;
  sold_buyer_id: string | null;
  sold_buyer_label: string | null;
  reserved_buyer_id: string | null;
  reserved_buyer_label: string | null;
  seller_label: string | null;
  completed_at: string | null;
  created_at: string | null;
  updated_at: string | null;
};
type Revision = {
  id: string;
  editor_label: string | null;
  before_json: Record<string, unknown> | null;
  after_json: Record<string, unknown> | null;
  reason: string | null;
  created_at: string;
};
type Audit = {
  id: string;
  actor_label: string | null;
  actor_type?: string | null;
  target_type?: string | null;
  target_id?: string | null;
  action: string;
  after_json: Record<string, unknown> | null;
  created_at: string;
};
type Report = {
  id: string;
  reporter_id: string | null;
  reporter_label: string | null;
  reason_code: string | null;
  reason_text: string | null;
  is_open: boolean;
  created_at: string;
  resolved_at: string | null;
};
type Promotion = {
  id: string;
  order_status: string | null;
  point_cost: number | null;
  start_at: string | null;
  end_at: string | null;
  created_at: string;
  /** 글 상태 연동 이유 (재감사 B-5③) */
  paused_by?: string | null;
  end_reason_code?: string | null;
};
/** 거래 채팅 = `product_chats` 1행 (재감사 v2 B-3) */
type Room = {
  id: string;
  buyer_id: string | null;
  buyer_label: string | null;
  trade_flow_status: string | null;
  seller_completed_at: string | null;
  buyer_confirmed_at: string | null;
  community_messenger_room_id: string | null;
  last_message_at: string | null;
  created_at: string;
};
/** 후기 = `transaction_reviews` (product_id = 글, PD-4) */
type Review = {
  id: string;
  reviewer_id: string | null;
  reviewer_label: string | null;
  reviewee_id: string | null;
  reviewee_label: string | null;
  role_type: string | null;
  public_review_type: string | null;
  review_comment: string | null;
  is_hidden_by_admin: boolean | null;
  created_at: string;
};
type DetailResponse = {
  ok?: boolean;
  error?: string;
  post?: Post;
  revisions?: Revision[];
  audits?: Audit[];
  reports?: Report[];
  promotions?: Promotion[];
  rooms?: Room[];
  reviews?: Review[];
};

type Sheet =
  | { kind: "edit" }
  | { kind: "moderation"; action: TradePostModerationAction }
  | { kind: "stage" }
  | { kind: "cancel_sale" }
  | { kind: "force_complete" }
  | null;
type DetailTab = "revisions" | "reports" | "rooms" | "reviews" | "promotions" | "audits";

/** 거래 상태 라벨 — `product_chats.trade_flow_status` (기존 어드민 거래 상태 문구) */
const TRADE_FLOW_LABEL_KEYS: Record<string, MessageKey> = {
  chatting: "admin_trade_flow_status_chatting",
  seller_marked_done: "admin_trade_flow_status_seller_marked_done",
  buyer_confirmed: "admin_trade_flow_status_buyer_confirmed",
  review_completed: "admin_trade_flow_status_review_completed",
  dispute: "admin_trade_flow_status_dispute",
  archived: "admin_trade_flow_status_archived",
};
const TRADE_FLOW_TONE: Record<string, "progress" | "success" | "danger" | "neutral" | "waiting"> = {
  chatting: "progress",
  seller_marked_done: "waiting",
  buyer_confirmed: "success",
  review_completed: "success",
  dispute: "danger",
  archived: "neutral",
};
const REVIEW_TYPE_LABEL_KEYS: Record<string, MessageKey> = {
  good: "admin_review_public_good",
  normal: "admin_review_public_normal",
  bad: "admin_review_public_bad",
};
const REVIEW_ROLE_LABEL_KEYS: Record<string, MessageKey> = {
  buyer_to_seller: "admin_review_role_buyer_to_seller",
  seller_to_buyer: "admin_review_role_seller_to_buyer",
};
type Notice = { tone: "warn"; text: string } | null;

const PROMOTION_STATUS_KO: Record<string, MessageKey> = {
  pending_review: "admin_trade_pd_promo_pending",
  active: "admin_trade_restrict_badge_active",
  paused: "admin_trade_promo_st_paused",
  ended: "admin_trade_promo_st_ended",
  expired: "admin_trade_promo_st_expired",
  rejected: "admin_trade_promo_st_rejected",
  cancelled: "admin_trade_promo_st_cancelled",
};

const EXTRA_ERROR_KEYS: Record<string, MessageKey> = {
  title_required: "admin_trade_post_detail_err_title_required",
  invalid_category: "admin_trade_post_detail_err_invalid_category",
  invalid_images: "admin_trade_post_detail_err_invalid_images",
  empty_patch: "admin_trade_post_detail_err_empty_patch",
  invalid_action: "admin_trade_post_detail_err_invalid_action",
  invalid_meta: "admin_trade_v2_d_err_invalid_meta_value",
  invalid_meta_key: "admin_trade_v2_d_err_invalid_meta_key",
  invalid_meta_value: "admin_trade_v2_d_err_invalid_meta_value",
  invalid_location: "admin_trade_v2_d_err_invalid_location",
  location_mismatch: "admin_trade_v2_e_location_mismatch",
};

function errorTextOf(code: string, status: number): string {
  const extra = EXTRA_ERROR_KEYS[code];
  if (extra) return translate(getRuntimeAppLanguage(), extra);
  if (/[가-힣]/.test(code)) return code;
  if (status >= 500 || status === 0) return tradeErrorText("server_error");
  return tradeErrorText(code);
}

/** 조치 요청 — 시트 결과(오류 문구는 운영자 문구로) + 응답 JSON (경고 플래그·오류 코드) */
async function tradeActionFetch(
  url: string,
  method: "POST" | "PATCH",
  body: Record<string, unknown>
): Promise<{ result: CommunitySheetResult; json: Record<string, unknown> }> {
  try {
    const res = await fetch(url, {
      method,
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.ok && json.ok !== false) return { result: { ok: true }, json };
    const raw = String(json.code ?? json.error ?? `http_${res.status}`);
    /** D-6: 「이미 {상태}」는 운영자 문구로 바로 보여 준다(새로고침 안내 대신) */
    const alreadyInState = raw === "already_admin_hidden" || raw === "already_admin_deleted" || raw === "already_visible";
    const keep =
      !alreadyInState && (res.status === 403 || res.status === 404 || res.status === 409 || raw === "stale_state");
    return { result: { ok: false, status: res.status, code: keep ? raw : errorTextOf(raw, res.status) }, json };
  } catch {
    return { result: { ok: false, status: 0, code: tradeErrorText("server_error") }, json: {} };
  }
}

function warningsOf(t: Translate, json: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (json.sideEffectWarning) out.push(t("admin_trade_pd_warn_notify_failed"));
  if (json.auditWarning) out.push(t("admin_trade_pd_warn_audit_failed"));
  return out;
}

function pht(iso: string | null | undefined): string {
  return iso ? `${formatAdminManilaDateTime(iso)} PHT` : "—";
}

function imagesOf(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.map((x) => String(x ?? "")).filter(Boolean) : [];
}

function stageGroup(stage: string | null | undefined): "active" | "reserved" | "sold" {
  if (stage === "completed") return "sold";
  if (stage === "reserved") return "reserved";
  return "active";
}

function shortMember(t: Translate, id: string): string {
  return t("admin_trade_pd_member_short", { id: formatAdminShortId(id) });
}

/* ───────── 사진 ───────── */

function TradeImageGallery({ images, size = 112 }: { images: string[]; size?: number }) {
  const { t } = useI18n();
  if (images.length === 0) return <p className="text-[13px] text-sam-muted">{t("admin_trade_post_detail_no_photos")}</p>;
  return (
    <ul className="flex flex-wrap gap-2">
      {images.map((u, i) => {
        const href = imageSanitizeViewerMediaUrl(u);
        const thumb = <TradePostThumb post={{ images: [u] }} size={size} />;
        return (
          <li key={`${u}-${i}`} className="relative">
            {href ? (
              <a href={href} target="_blank" rel="noreferrer" title={t("admin_trade_post_detail_view_original")}>
                {thumb}
              </a>
            ) : (
              thumb
            )}
            {i === 0 ? (
              <span className="absolute left-1 top-1 rounded-ui-rect bg-sam-fg/80 px-1.5 py-0.5 text-[12px] font-semibold text-sam-surface">
                {t("admin_trade_post_cover_badge")}
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/* ───────── 메인 ───────── */

export function TradePostDetailPage({ postId }: { postId: string }) {
  const { language, t } = useI18n();
  const ko = language !== "en";
  const id = postId.trim();
  const sp = useSearchParams();
  const backHref = readAdminReturnToFromSearch(sp) ?? LIST_PATH;
  const selfHref = useMemo(() => {
    const qs = sp.toString();
    return `/admin/products/${encodeURIComponent(id)}${qs ? `?${qs}` : ""}`;
  }, [id, sp]);

  const { state, reload } = useCommunityAdminJson<DetailResponse>(id ? `/api/admin/trade/posts/${encodeURIComponent(id)}` : null);
  const data = state.data;
  const post = data?.post ?? null;
  const categories = useTradeCategoryOptions();

  const [banner, setBanner] = useState<{ ok: true; message: string } | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [tab, setTab] = useState<DetailTab>("revisions");
  const lastJson = useRef<Record<string, unknown>>({});

  // 수정 폼
  const [editing, setEditing] = useState(false);
  const [eTitle, setETitle] = useState("");
  const [eContent, setEContent] = useState("");
  const [ePrice, setEPrice] = useState("");
  const [eFree, setEFree] = useState(false);
  const [eOffer, setEOffer] = useState(false);
  const [eCategory, setECategory] = useState("");
  const [eImages, setEImages] = useState<string[]>([]);
  /** D-2 주제별 칸 — 손댄 칸만 (안 손댄 칸은 글의 현재 값) */
  const [eMetaEdits, setEMetaEdits] = useState<AdminTradeEditValues>({});
  const [eLoc, setELoc] = useState<AdminTradeLocationValues>({ region: "", city: "", trade_lgu_id: "" });
  const [eLguLabel, setELguLabel] = useState<string | null>(null);
  /** 추가 감사 F4 — 지우기만 가능한 칸(일자리 조건부 칸 · 거래 희망 장소) 중 지우기로 표시한 키 */
  const [eClears, setEClears] = useState<string[]>([]);
  /** 주제 칸 구성 — 수정을 열 때만 불러온다 (고객 글쓰기와 같은 category_settings.field_composition) */
  const [catRows, setCatRows] = useState<CategoryWithSettings[] | null>(null);
  useEffect(() => {
    if (!editing || catRows !== null) return;
    let alive = true;
    void getAdminCategories().then((rows) => {
      if (alive) setCatRows(rows);
    });
    return () => {
      alive = false;
    };
  }, [editing, catRows]);

  // 판매 단계 정정 · 강제 완료 입력
  const [stage, setStage] = useState<"active" | "reserved" | "sold">("active");
  const [buyerId, setBuyerId] = useState("");
  const [needBuyer, setNeedBuyer] = useState(false);
  const [buyers, setBuyers] = useState<string[] | null>(null);

  const resetForm = (p: Post) => {
    setETitle(String(p.title ?? ""));
    setEContent(String(p.content ?? ""));
    setEPrice(p.price == null ? "" : String(p.price));
    setEFree(p.is_free_share === true);
    setEOffer(p.is_price_offer === true);
    setECategory(String(p.trade_category_id ?? ""));
    setEImages(imagesOf(p.images));
    setEMetaEdits({});
    setELoc(locationOf(p));
    setELguLabel(null);
    setEClears([]);
  };

  const editCategoryId = eCategory || String(post?.trade_category_id ?? "");
  const composition = useMemo(() => {
    if (!catRows || !editCategoryId) return null;
    return resolveTradeCompositionForCategoryId(editCategoryId, new Map(catRows.map((c) => [c.id, c])));
  }, [catRows, editCategoryId]);
  const metaFields = useMemo(() => adminTradeEditMetaFields(composition), [composition]);
  const metaInitial = useMemo(
    () => (post ? readAdminTradeEditValues(metaFields, post.meta, post as unknown as Record<string, unknown>) : {}),
    [metaFields, post]
  );
  const metaCurrent = useMemo(() => ({ ...metaInitial, ...eMetaEdits }), [metaInitial, eMetaEdits]);
  /** 지우기만 가능한 칸 중 이 글에 값이 있는 것 (주제를 바꾸면 그 주제 기준) */
  const clearOnlyRows = useMemo(() => {
    const meta = (post?.meta && typeof post.meta === "object" ? post.meta : {}) as Record<string, unknown>;
    return [...adminTradeClearOnlyMetaKeys(composition)]
      .map((key) => ({ key, raw: meta[key], value: adminTradeClearOnlyValueText(meta[key]) }))
      .filter((r): r is { key: string; raw: unknown; value: NonNullable<typeof r.value> } => r.value != null);
  }, [composition, post]);

  const { patch, priceConflict } = useMemo(() => {
    if (!post) return { patch: {} as Record<string, unknown>, priceConflict: false };
    const out: Record<string, unknown> = {};
    if (eTitle.trim() !== String(post.title ?? "").trim()) out.title = eTitle.trim();
    if (eContent !== String(post.content ?? "")) out.content = eContent;
    const priceNow = post.price == null ? "" : String(post.price);
    if (ePrice.trim() !== priceNow) out.price = adminTradeNumberOrNull(ePrice);
    if (eFree !== (post.is_free_share === true)) out.is_free_share = eFree;
    if (eOffer !== (post.is_price_offer === true)) out.is_price_offer = eOffer;
    if (eCategory && eCategory !== String(post.trade_category_id ?? "")) out.trade_category_id = eCategory;
    if (JSON.stringify(eImages) !== JSON.stringify(imagesOf(post.images))) out.images = eImages;
    const metaPatch = buildAdminTradeEditMetaPatch(metaFields, metaInitial, metaCurrent);
    const clears = eClears.filter((k) => clearOnlyRows.some((r) => r.key === k));
    if (metaPatch || clears.length) {
      out.meta = { ...(metaPatch ?? {}), ...Object.fromEntries(clears.map((k) => [k, null])) };
    }
    // meta 와 같은 값을 담는 열(급여 종류·급여·가격)도 같이 — 가격을 위에서 직접 바꿨으면 그 값을 쓴다
    for (const [k, v] of Object.entries(buildAdminTradeEditColumnPatch(metaFields, metaInitial, metaCurrent))) {
      if (!(k in out)) out[k] = v;
    }
    Object.assign(out, buildAdminTradeLocationPatch(locationOf(post), eLoc));
    // 가격 열을 같이 쓰는 칸(일일 요금·환전 금액)과 위쪽 가격을 하나로 맞춘다 — 둘을 다르게 바꾸면 저장 막음
    const sync = syncAdminTradePriceBackedPatch(metaFields, metaInitial, metaCurrent, out);
    return { patch: out, priceConflict: sync.conflict };
  }, [post, eTitle, eContent, ePrice, eFree, eOffer, eCategory, eImages, metaFields, metaInitial, metaCurrent, eLoc, eClears, clearOnlyRows]);
  const dirty = Object.keys(patch).length > 0;
  // 주제 칸 구성을 다 불러온 뒤에만 저장 — 불러오기 전에 가격만 바꾸면 가격 칸(일일 요금 등)이 맞춰지지 않는다
  const editValid =
    catRows !== null &&
    eTitle.trim().length > 0 &&
    (ePrice.trim() === "" || adminTradeNumberOrNull(ePrice) !== null) &&
    !priceConflict &&
    // F5: 지역·동네와 시·군이 다르면 저장 막음 (지역을 건드렸을 때만 — 옛 자유 입력 글은 그대로 저장 가능)
    (!("region" in patch || "city" in patch || "trade_lgu_id" in patch) || checkAdminTradeLocationConsistency(eLoc).ok);

  // 구매자 후보 — 거래완료·예약중 정정(M4)·강제 완료 시트에서만 불러온다
  const buyerSheetOpen = (sheet?.kind === "stage" && (stage === "sold" || stage === "reserved")) || sheet?.kind === "force_complete";
  useEffect(() => {
    if (!buyerSheetOpen || buyers !== null || !id) return;
    let alive = true;
    void (async () => {
      try {
        const res = await fetch(`/api/admin/posts/${encodeURIComponent(id)}/buyers`, { credentials: "include", cache: "no-store" });
        const json = (await res.json().catch(() => ({}))) as { ok?: boolean; uniqueBuyerIds?: string[] };
        if (alive) setBuyers(res.ok && Array.isArray(json.uniqueBuyerIds) ? json.uniqueBuyerIds : []);
      } catch {
        if (alive) setBuyers([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [buyerSheetOpen, buyers, id]);

  const buyerLabelOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of data?.rooms ?? []) if (r.buyer_id && r.buyer_label) m.set(r.buyer_id, r.buyer_label);
    if (post?.reserved_buyer_id && post.reserved_buyer_label) m.set(post.reserved_buyer_id, post.reserved_buyer_label);
    if (post?.sold_buyer_id && post.sold_buyer_label) m.set(post.sold_buyer_id, post.sold_buyer_label);
    return (bid: string) => m.get(bid) ?? shortMember(t, bid);
  }, [data?.rooms, post, t]);

  const openSheet = (s: Sheet) => {
    setBuyerId("");
    setNeedBuyer(false);
    setBuyers(null);
    if (s?.kind === "stage" && post) {
      const cur = stageGroup(post.seller_listing_state);
      setStage(cur === "active" ? "reserved" : "active");
    }
    setSheet(s);
  };

  const onSettled = (kind: CommunitySheetSettle, okMessage: string, opts: { closeEdit?: boolean } = {}) => {
    const json = lastJson.current;
    setSheet(null);
    if (kind === "done") {
      setBanner({ ok: true, message: okMessage });
      setNotice(null);
      setWarnings(warningsOf(t, json));
      if (opts.closeEdit) setEditing(false);
    } else if (kind === "stale") {
      setBanner(null);
      setNotice({ tone: "warn", text: t("admin_trade_pd_stale") });
      setEditing(false);
    } else {
      setBanner(null);
      setNotice({ tone: "warn", text: t("admin_trade_pd_gone") });
    }
    reload();
  };

  const run = async (url: string, method: "POST" | "PATCH", body: Record<string, unknown>) => {
    const { result, json } = await tradeActionFetch(url, method, body);
    lastJson.current = json;
    return { result, json };
  };

  if (!id) return <AdminEmptyState ko={ko} message={t("admin_trade_pd_not_found")} />;
  if (state.status === "error") {
    return (
      <div className="space-y-3">
        <BackLink href={backHref} />
        <AdminErrorState ko={ko} code={state.code} httpStatus={state.httpStatus} onRetry={reload} />
      </div>
    );
  }
  if (!post) {
    return (
      <div className="space-y-3">
        <BackLink href={backHref} />
        <AdminLoadingState ko={ko} />
      </div>
    );
  }

  const images = imagesOf(post.images);
  const shown = isTradePostShown(post);
  const modState = String(post.moderation_state ?? "visible");
  const stageNow = stageGroup(post.seller_listing_state);
  const modActions = allowedTradePostModerationActions(modState);
  const promotionRunning = (data?.promotions ?? []).some((p) =>
    isTradeBoostOrderOngoing({ orderStatus: p.order_status, startAt: p.start_at, endAt: p.end_at })
  );
  const canCancelSale = post.seller_listing_state === "reserved" || post.seller_listing_state === "completed" || post.seller_listing_state === "negotiating";
  const canForceComplete = post.seller_listing_state !== "completed";
  const expected = post.updated_at ?? undefined;
  const postApi = `/api/admin/trade/posts/${encodeURIComponent(id)}`;
  const legacyApi = `/api/admin/posts/${encodeURIComponent(id)}`;
  const busy = state.status === "loading";
  const reasonCfg = { minLength: COMMUNITY_ADMIN_REASON_MIN_LENGTH, placeholder: t("admin_trade_pd_reason_ph") };

  const summaryRows: { label: string; value: ReactNode }[] = [
    {
      label: t("admin_trade_member_th_price"),
      value: formatTradePostPrice(post) + (post.is_price_offer ? ` · ${t("admin_trade_pd_price_offer_on")}` : ""),
    },
    { label: t("admin_trade_posts_th_visibility"), value: <TradeVisibilityBadges moderationState={post.moderation_state} ownerState={post.owner_state} /> },
    { label: t("admin_trade_posts_th_stage"), value: <TradeStageBadge value={post.seller_listing_state} muted={!shown} /> },
    {
      label: t("admin_trade_th_seller"),
      value: post.seller_withdrawn ? (
        <AdminToneBadge tone="danger">{t("admin_trade_v2_b_withdrawn_badge")}</AdminToneBadge>
      ) : (
        <TradeMemberCell userId={post.user_id} label={post.seller_label} returnTo={selfHref} />
      ),
    },
    { label: t("admin_trade_points_th_type"), value: post.trade_type === "job" ? t("admin_trade_posts_job_badge") : t("admin_trade_posts_type_product") },
    { label: t("common_region"), value: post.region_label ?? "—" },
    { label: t("admin_trade_v2_b_th_topic"), value: post.category_name ?? "—" },
    {
      label: t("admin_trade_pd_views_favs_chats"),
      value: `${post.view_count ?? 0} · ${post.favorite_count ?? 0} · ${post.chat_count == null ? "—" : post.chat_count}`,
    },
    { label: t("admin_trade_th_created"), value: pht(post.created_at) },
    { label: t("admin_trade_posts_th_updated"), value: pht(post.updated_at) },
  ];
  if (post.reserved_buyer_id) {
    summaryRows.push({
      label: t("admin_trade_pd_reserved_buyer"),
      value: <TradeMemberCell userId={post.reserved_buyer_id} label={post.reserved_buyer_label} returnTo={selfHref} />,
    });
  }
  if (post.sold_buyer_id || post.seller_listing_state === "completed") {
    summaryRows.push({
      label: t("admin_trade_pd_sold_buyer"),
      value: post.sold_buyer_id ? (
        <TradeMemberCell userId={post.sold_buyer_id} label={post.sold_buyer_label} returnTo={selfHref} />
      ) : (
        "—"
      ),
    });
    summaryRows.push({ label: t("admin_trade_pd_completed_at"), value: post.completed_at ? pht(post.completed_at) : t("admin_trade_pd_completed_at_none") });
  }
  if (modState !== "visible") {
    summaryRows.push({ label: t("admin_trade_dash_admin_actions"), value: MODERATION_STATE_LABEL_KEYS[modState] ? t(MODERATION_STATE_LABEL_KEYS[modState]) : "—" });
    summaryRows.push({ label: t("admin_trade_pd_action_reason"), value: post.moderation_reason?.trim() || "—" });
    summaryRows.push({ label: t("admin_trade_audit_actor"), value: post.moderation_by_label ?? "—" });
    summaryRows.push({ label: t("admin_trade_pd_handled_at"), value: pht(post.moderation_at) });
  }

  const targetRows = [
    { label: t("admin_trade_audit_post"), value: post.title?.trim() || t("admin_trade_posts_no_title") },
    { label: t("admin_trade_posts_th_stage"), value: SELLER_STAGE_LABEL_KEYS[String(post.seller_listing_state ?? "")] ? t(SELLER_STAGE_LABEL_KEYS[String(post.seller_listing_state ?? "")]) : "—" },
    { label: t("admin_trade_posts_th_visibility"), value: <TradeVisibilityBadges moderationState={post.moderation_state} ownerState={post.owner_state} /> },
  ];

  const buyerPicker = (required: boolean, kind: "sold" | "reserved" = "sold") => (
    <label className="block">
      <span className="sam-text-helper font-medium text-sam-fg">
        {kind === "reserved"
          ? t("admin_trade_f_reserved_buyer_field")
          : t(required ? "admin_trade_post_detail_buyer_required" : "admin_trade_post_detail_buyer")}
      </span>
      <select value={buyerId} onChange={(e) => setBuyerId(e.target.value)} className={`mt-1 ${FIELD}`}>
        <option value="">
          {required
            ? t("admin_trade_pd_pick_buyer")
            : kind === "reserved"
              ? t("admin_trade_f_reserved_buyer_keep")
              : t("admin_trade_pd_buyer_auto")}
        </option>
        {(buyers ?? []).map((b) => (
          <option key={b} value={b}>
            {buyerLabelOf(b)}
          </option>
        ))}
      </select>
      {buyers === null ? <span className="mt-1 block sam-text-xxs text-sam-muted">{t("admin_trade_post_detail_buyers_loading")}</span> : null}
      {buyers !== null && buyers.length === 0 ? (
        <span className="mt-1 block sam-text-xxs text-sam-muted">{t("admin_trade_post_detail_no_buyers")}</span>
      ) : null}
    </label>
  );

  const counts: Record<DetailTab, number> = {
    revisions: data?.revisions?.length ?? 0,
    reports: data?.reports?.length ?? 0,
    rooms: post.chat_count ?? data?.rooms?.length ?? 0,
    reviews: data?.reviews?.length ?? 0,
    promotions: data?.promotions?.length ?? 0,
    audits: data?.audits?.length ?? 0,
  };

  return (
    <div data-trade-admin-post-detail="1" className="space-y-3">
      <BackLink href={backHref} />

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="sam-text-page-title font-semibold text-sam-fg [overflow-wrap:anywhere]">
            {post.title?.trim() || t("admin_trade_posts_no_title")}
          </h1>
          <p className="mt-1 sam-text-body text-sam-muted">{formatTradePostPrice(post)}</p>
          {/* 재감사 v2: 노출 → 판매 단계(노출 아니면 회색) → 분쟁 */}
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            <TradeVisibilityBadges moderationState={post.moderation_state} ownerState={post.owner_state} />
            <TradeStageBadge value={post.seller_listing_state} muted={!shown} />
            {post.has_dispute ? <AdminToneBadge tone="danger">{t("admin_trade_flow_status_dispute")}</AdminToneBadge> : null}
          </div>
        </div>
        <AdminActionButton variant="secondary" onClick={reload} disabled={busy}>
          {busy ? t("common_loading") : t("admin_trade_dash_refresh")}
        </AdminActionButton>
      </header>

      <AdminResultBanner ko={ko} result={banner} onClose={() => setBanner(null)} />
      {warnings.length > 0 ? (
        <p role="alert" className="text-[12px] font-medium text-sam-warning">
          {warnings.join(" · ")}
        </p>
      ) : null}
      {notice ? (
        <div role="status" className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 text-[13px] text-sam-fg">
          {notice.text}
        </div>
      ) : null}

      <section className="space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-3">
        <TradeImageGallery images={images} />
        <CommunitySummaryCard rows={summaryRows} />
        <div className="flex flex-wrap gap-2">
          <AdminActionButton
            variant="secondary"
            disabled={editing || busy}
            onClick={() => {
              resetForm(post);
              setEditing(true);
            }}
          >
            {t("admin_trade_post_edit")}
          </AdminActionButton>
          {modState === "admin_deleted" ? (
            /** D-6: 삭제 글에는 「숨김」이 없다 — 삭제 취소가 곧 관리자 숨김으로 돌리는 것 */
            <p className="w-full text-[13px] text-sam-muted" data-trade-admin-deleted-guide="">
              {t("admin_trade_post_admin_deleted_hint")}
            </p>
          ) : null}
          {modActions.map((a) => (
            <AdminActionButton
              key={a}
              variant={a === "delete" || a === "hide" ? "danger" : "secondary"}
              disabled={busy}
              onClick={() => openSheet({ kind: "moderation", action: a })}
            >
              {t(TRADE_POST_MODERATION_ACTION_LABEL_KEYS[a])}
            </AdminActionButton>
          ))}
          <AdminActionButton variant="secondary" disabled={busy} onClick={() => openSheet({ kind: "stage" })}>
            {t("admin_trade_post_fix_sale_stage")}
          </AdminActionButton>
          {canCancelSale ? (
            <AdminActionButton variant="danger" disabled={busy} onClick={() => openSheet({ kind: "cancel_sale" })}>
              {t("admin_trade_post_cancel_sale")}
            </AdminActionButton>
          ) : null}
          {canForceComplete ? (
            <AdminActionButton variant="secondary" disabled={busy} onClick={() => openSheet({ kind: "force_complete" })}>
              {t("admin_trade_post_force_complete")}
            </AdminActionButton>
          ) : null}
        </div>
      </section>

      {editing ? (
        <section className="space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-3">
          <h2 className="text-[14px] font-semibold text-sam-fg">{t("admin_trade_post_detail_edit_content")}</h2>
          <label className="block text-[12px] font-medium text-sam-muted">
            {t("admin_trade_post_field_title")}
            <input value={eTitle} onChange={(e) => setETitle(e.target.value)} maxLength={200} className={`mt-1 ${FIELD}`} />
          </label>
          <label className="block text-[12px] font-medium text-sam-muted">
            {t("admin_trade_post_field_body")}
            <textarea value={eContent} onChange={(e) => setEContent(e.target.value)} rows={8} className={`mt-1 ${FIELD}`} />
          </label>
          <div className="flex flex-wrap items-end gap-3">
            <label className="block text-[12px] font-medium text-sam-muted">
              {t("admin_trade_post_field_price_php")}
              <input
                inputMode="numeric"
                value={ePrice}
                onChange={(e) => setEPrice(e.target.value.replace(/[^0-9.]/g, ""))}
                className={`mt-1 w-36 ${FIELD}`}
              />
            </label>
            <label className="flex items-center gap-1.5 text-[13px] text-sam-fg">
              <input type="checkbox" checked={eFree} onChange={(e) => setEFree(e.target.checked)} />
              {t("admin_trade_post_field_free_share")}
            </label>
            <label className="flex items-center gap-1.5 text-[13px] text-sam-fg">
              <input type="checkbox" checked={eOffer} onChange={(e) => setEOffer(e.target.checked)} />
              {t("admin_trade_post_field_accept_offers")}
            </label>
            <label className="block min-w-[12rem] text-[12px] font-medium text-sam-muted">
              {t("admin_trade_v2_b_th_topic")}
              <select value={eCategory} onChange={(e) => setECategory(e.target.value)} className={`mt-1 ${FIELD}`}>
                {!eCategory ? <option value="">{t("admin_trade_post_detail_select_placeholder")}</option> : null}
                {eCategory && !categories.some((c) => c.id === eCategory) ? (
                  <option value={eCategory}>{post.category_name ?? t("admin_trade_pd_current_category")}</option>
                ) : null}
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.active ? c.name : t("admin_trade_posts_category_inactive", { name: c.name })}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <TradeEditMetaFields
            loading={catRows === null}
            fields={metaFields}
            values={metaCurrent}
            onChange={(fid, v) => setEMetaEdits((m) => ({ ...m, [fid]: v }))}
          />
          <TradeEditClearOnlyFields
            profileId={composition?.profileId ?? null}
            rows={clearOnlyRows}
            cleared={eClears}
            onToggle={(key) => setEClears((c) => (c.includes(key) ? c.filter((x) => x !== key) : [...c, key]))}
          />
          <TradeEditLocation
            value={eLoc}
            currentLguLabel={eLguLabel ?? (eLoc.trade_lgu_id === (post.trade_lgu_id ?? "") ? post.region_label : null)}
            onChange={(next, lguLabel) => {
              setELoc(next);
              if (lguLabel !== undefined) setELguLabel(lguLabel);
            }}
          />
          <div>
            <p className="text-[12px] font-medium text-sam-muted">{t("admin_trade_post_detail_photos_count", { n: eImages.length })}</p>
            {eImages.length === 0 ? (
              <p className="mt-1 text-[13px] text-sam-muted">{t("admin_trade_post_detail_no_photos_edit")}</p>
            ) : (
              <ul className="mt-1 flex flex-wrap gap-3">
                {eImages.map((u, i) => (
                  <li key={`${u}-${i}`} className="flex flex-col items-center gap-1">
                    <span className="relative">
                      <TradePostThumb post={{ images: [u] }} size={88} />
                      {i === 0 ? (
                        <span className="absolute left-1 top-1 rounded-ui-rect bg-sam-fg/80 px-1.5 py-0.5 text-[12px] font-semibold text-sam-surface">
                          {t("admin_trade_post_cover_badge")}
                        </span>
                      ) : null}
                    </span>
                    <span className="flex gap-1">
                      {i > 0 ? (
                        <AdminActionButton
                          variant="ghost"
                          size="sm"
                          onClick={() => setEImages((arr) => [arr[i]!, ...arr.filter((_, j) => j !== i)])}
                        >
                          {t("admin_trade_post_make_cover")}
                        </AdminActionButton>
                      ) : null}
                      <AdminActionButton
                        variant="ghost"
                        size="sm"
                        onClick={() => setEImages((arr) => arr.filter((_, j) => j !== i))}
                      >
                        {t("admin_trade_post_image_delete")}
                      </AdminActionButton>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <AdminActionButton
              variant="secondary"
              onClick={() => {
                resetForm(post);
                setEditing(false);
              }}
            >
              {t("admin_trade_post_edit_cancel")}
            </AdminActionButton>
            <AdminActionButton variant="primary" disabled={!dirty || !editValid || busy} onClick={() => openSheet({ kind: "edit" })}>
              {t("admin_trade_post_edit_save")}
            </AdminActionButton>
          </div>
          {priceConflict ? <p className="sam-text-helper text-sam-danger">{t("admin_trade_v2_d_price_conflict")}</p> : null}
        </section>
      ) : null}

      <CommunityTabs
        tabs={[
          { value: "revisions", label: t("admin_trade_pd_tab_revisions"), count: counts.revisions },
          { value: "reports", label: t("common_report"), count: counts.reports },
          { value: "rooms", label: t("admin_trade_audit_target_chat"), count: counts.rooms },
          { value: "reviews", label: t("admin_trade_v2_b_tab_reviews"), count: counts.reviews },
          { value: "promotions", label: t("admin_trade_audit_target_promotion"), count: counts.promotions },
          { value: "audits", label: t("admin_trade_pd_tab_audits"), count: counts.audits },
        ]}
        value={tab}
        onChange={(v) => setTab(v as DetailTab)}
      />
      <section className="rounded-ui-rect border border-sam-border bg-sam-surface p-3">
        {tab === "revisions" ? (
          <RevisionsTab revisions={data?.revisions ?? []} categoryName={(cid) => categories.find((c) => c.id === cid)?.name ?? null} />
        ) : tab === "reports" ? (
          <ReportsTab postId={id} reports={data?.reports ?? []} selfHref={selfHref} />
        ) : tab === "rooms" ? (
          <RoomsTab postId={id} rooms={data?.rooms ?? []} selfHref={selfHref} />
        ) : tab === "reviews" ? (
          <ReviewsTab reviews={data?.reviews ?? []} selfHref={selfHref} />
        ) : tab === "promotions" ? (
          <PromotionsTab sellerId={post?.user_id ?? null} promotions={data?.promotions ?? []} />
        ) : (
          <CommunityTimeline
            items={(data?.audits ?? []).map((a) => ({
              id: a.id,
              at: a.created_at,
              actor: a.actor_label ?? "—",
              // 최종 감사 D10: 운영 기록 화면과 같은 조치 이름표(`trade-audit-action-labels`)
              action: tradeAuditActionLabel(t, a.action, a),
              reason: tradeAuditReasonText(t, a),
            }))}
          />
        )}
      </section>

      {/* ───── 시트 ───── */}
      {sheet?.kind === "edit" ? (
        <CommunityActionSheet
          title={t("admin_trade_post_detail_save_edit")}
          rows={[
            ...targetRows.slice(0, 1),
            { label: t("admin_trade_pd_changed_fields"), value: changedFieldText(t, patch, ko ? "ko" : "en", composition?.profileId ?? null) },
          ]}
          notice={
            "trade_category_id" in patch ? `${t("admin_trade_pd_edit_notice")} ${t("admin_trade_f_topic_change_notice")}` : t("admin_trade_pd_edit_notice")
          }
          reason={reasonCfg}
          ready={dirty && editValid}
          confirmLabel={t("common_save")}
          onClose={() => setSheet(null)}
          onSubmit={async (reason) => (await run(postApi, "PATCH", { patch, reason, expectedUpdatedAt: expected })).result}
          onSettled={(k) => onSettled(k, t("admin_trade_pd_edit_saved"), { closeEdit: true })}
        />
      ) : null}

      {sheet?.kind === "moderation" ? (
        <CommunityActionSheet
          title={t("admin_trade_posts_sheet_title", { action: t(TRADE_POST_MODERATION_ACTION_LABEL_KEYS[sheet.action]) })}
          rows={targetRows}
          notice={
            /** D-7: 진행 중(노출·일시정지·심사 중) 상위노출이 있으면 삭제 = 광고 종료·환급 없음(트리거 `listing_admin_deleted`) */
            sheet.action === "delete" && promotionRunning
              ? `${t(MODERATION_NOTICE.delete)} ${t("admin_trade_pd_delete_promo_notice")}`
              : t(MODERATION_NOTICE[sheet.action])
          }
          reason={reasonCfg}
          destructive={sheet.action === "delete" || sheet.action === "hide"}
          confirmLabel={t(TRADE_POST_MODERATION_ACTION_LABEL_KEYS[sheet.action])}
          onClose={() => setSheet(null)}
          onSubmit={async (reason) =>
            (await run(`${postApi}/moderation`, "POST", { action: sheet.action, reason, expectedUpdatedAt: expected })).result
          }
          onSettled={(k) => onSettled(k, t("admin_trade_reports_decided", { action: t(TRADE_POST_MODERATION_ACTION_LABEL_KEYS[sheet.action]) }))}
        />
      ) : null}

      {sheet?.kind === "stage" ? (
        <CommunityActionSheet
          title={t("admin_trade_post_detail_fix_stage")}
          rows={targetRows}
          notice={t("admin_trade_pd_stage_notice")}
          reason={reasonCfg}
          // 재감사: 이미 예약중이면 예약 구매자만 바꾸는 정정도 허용
          ready={
            (stage !== stageNow || (stage === "reserved" && Boolean(buyerId))) &&
            (!needBuyer || stage !== "sold" || Boolean(buyerId))
          }
          confirmLabel={t("admin_trade_pd_fix_btn")}
          onClose={() => setSheet(null)}
          onSubmit={async (reason) => {
            // 화면을 연 때의 수정 시각 — 그사이 다른 관리자가 바꿨으면 409 (추가 감사 F1)
            const body: Record<string, unknown> = { status: stage, reason, expectedUpdatedAt: expected };
            // 거래완료 = 판매 확정 구매자 · 예약중 = 예약 구매자 (M4 — 같은 후보 칸)
            if ((stage === "sold" || stage === "reserved") && buyerId) body.soldBuyerId = buyerId;
            const { result, json } = await run(`${legacyApi}/status`, "POST", body);
            if (!result.ok && json.code === "need_sold_buyer") setNeedBuyer(true);
            return result;
          }}
          onSettled={(k) => onSettled(k, t("admin_trade_pd_stage_fixed"))}
        >
          <fieldset className="space-y-1">
            <legend className="sam-text-helper font-medium text-sam-fg">{t("admin_trade_post_detail_new_stage")}</legend>
            {(
              [
                ["active", "admin_trade_regions_th_selling"],
                ["reserved", "admin_trade_regions_th_reserved"],
                ["sold", "admin_trade_regions_th_sold"],
              ] as const
            ).map(([v, l]) => (
              <label key={v} className="flex items-center gap-2 text-[13px] text-sam-fg">
                <input
                  type="radio"
                  name="trade-stage"
                  checked={stage === v}
                  disabled={v === stageNow && v !== "reserved"}
                  onChange={() => {
                    // 재감사: 단계를 바꾸면 앞에서 고른 구매자를 비운다(거래완료 구매자가 예약 구매자로 넘어가지 않게)
                    setStage(v);
                    setBuyerId("");
                    setNeedBuyer(false);
                  }}
                />
                {t(l)}
                {v === stageNow ? <span className="text-sam-muted">{t("admin_trade_post_detail_current_mark")}</span> : null}
              </label>
            ))}
          </fieldset>
          {stage === "sold" ? buyerPicker(needBuyer) : stage === "reserved" ? buyerPicker(false, "reserved") : null}
        </CommunityActionSheet>
      ) : null}

      {sheet?.kind === "cancel_sale" ? (
        <CommunityActionSheet
          title={t("admin_trade_post_detail_cancel_sale")}
          rows={targetRows}
          notice={
            modState === "visible"
              ? t("admin_trade_f_cancel_notice_hide")
              : t("admin_trade_f_cancel_notice")
          }
          reason={reasonCfg}
          destructive
          confirmLabel={t("admin_trade_post_detail_cancel_sale")}
          onClose={() => setSheet(null)}
          onSubmit={async (reason) => (await run(`${legacyApi}/trade-override`, "POST", { action: "cancel_sale", reason, expectedUpdatedAt: expected })).result}
          onSettled={(k) => onSettled(k, t("admin_trade_pd_sale_cancelled"))}
        />
      ) : null}

      {sheet?.kind === "force_complete" ? (
        <CommunityActionSheet
          title={t("admin_trade_post_detail_force_complete")}
          rows={targetRows}
          notice={t("admin_trade_f_force_notice")}
          reason={reasonCfg}
          ready={!needBuyer || Boolean(buyerId)}
          confirmLabel={t("admin_trade_post_detail_force_complete")}
          onClose={() => setSheet(null)}
          onSubmit={async (reason) => {
            const body: Record<string, unknown> = { action: "force_complete", reason, expectedUpdatedAt: expected };
            if (buyerId) body.buyerId = buyerId;
            const { result, json } = await run(`${legacyApi}/trade-override`, "POST", body);
            if (!result.ok && json.code === "need_sold_buyer") setNeedBuyer(true);
            return result;
          }}
          onSettled={(k) => onSettled(k, t("admin_trade_pd_force_done"))}
        >
          {buyerPicker(needBuyer)}
        </CommunityActionSheet>
      ) : null}
    </div>
  );
}

const MODERATION_NOTICE: Record<TradePostModerationAction, MessageKey> = {
  hide: "admin_trade_pd_notice_hide",
  unhide: "admin_trade_pd_notice_unhide",
  delete: "admin_trade_pd_notice_delete",
  undelete: "admin_trade_pd_notice_undelete",
};

const FIELD_LABEL: Record<string, MessageKey> = {
  title: "admin_trade_member_th_title",
  content: "admin_trade_pd_field_content",
  price: "admin_trade_member_th_price",
  trade_category_id: "admin_trade_audit_target_category",
  images: "admin_trade_pd_field_images",
  thumbnail_url: "admin_trade_pd_field_thumbnail",
  is_price_offer: "admin_trade_pd_field_price_offer",
  is_free_share: "admin_trade_kit_free_share",
  meta: "admin_trade_v2_d_edit_fields_title",
  region: "admin_trade_v2_d_field_region",
  city: "admin_trade_v2_d_field_city",
  trade_lgu_id: "admin_trade_v2_d_field_lgu",
  // 최종 감사 E2: 급여 칸·거래 종류도 이름으로 (예전: 「pay_type, pay_amount」 그대로)
  pay_type: "admin_trade_f_field_pay_type",
  pay_amount: "admin_trade_f_field_pay_amount",
  trade_type: "admin_trade_f_field_trade_type",
};

function locationOf(p: Post): AdminTradeLocationValues {
  return { region: String(p.region ?? ""), city: String(p.city ?? ""), trade_lgu_id: String(p.trade_lgu_id ?? "") };
}

/** 확인 시트 「바뀐 칸」 — 주제별 칸은 칸 이름까지 */
function changedFieldText(t: Translate, patch: Record<string, unknown>, lang: "ko" | "en", profileId: string | null): string {
  const parts: string[] = [];
  for (const k of Object.keys(patch)) {
    if (k === "meta" && patch.meta && typeof patch.meta === "object") {
      for (const mk of Object.keys(patch.meta as Record<string, unknown>)) parts.push(tradeMetaKeyText(t, mk, lang, profileId));
    } else {
      parts.push(FIELD_LABEL[k] ? t(FIELD_LABEL[k]) : k);
    }
  }
  return parts.join(", ") || "—";
}

/** meta 키 → 화면 이름 — 칸 정의에 있으면 칸 이름, 일자리 조건부 키는 고객 상세와 같은 문구 (F4) */
function tradeMetaKeyText(t: Translate, key: string, lang: "ko" | "en", profileId?: string | null): string {
  const labelKey = adminTradeMetaLabelKeyFor(key, profileId);
  return labelKey ? t(labelKey as MessageKey) : adminTradeMetaKeyLabel(key, lang);
}

/* ───────── 수정 — 지우기만 가능한 칸 (추가 감사 F4) ───────── */

function TradeEditClearOnlyFields({
  rows,
  cleared,
  onToggle,
  profileId,
}: {
  profileId: string | null;
  rows: { key: string; raw: unknown; value: { kind: "text"; text: string } | { kind: "bool"; value: boolean } }[];
  cleared: string[];
  onToggle: (key: string) => void;
}) {
  const { language, t } = useI18n();
  const lang = language === "en" ? "en" : "ko";
  if (rows.length === 0) return null;
  return (
    <div className="space-y-2 border-t border-sam-border-soft pt-3" data-trade-admin-edit-clear-only="">
      <p className="text-[13px] font-semibold text-sam-fg">{t("admin_trade_v2_e_clear_only_title")}</p>
      <p className="text-[12px] text-sam-muted">{t("admin_trade_v2_e_clear_only_hint")}</p>
      <ul className="divide-y divide-sam-border-soft rounded-ui-rect border border-sam-border">
        {rows.map((r) => {
          const on = cleared.includes(r.key);
          return (
            <li key={r.key} className="flex items-center justify-between gap-3 px-3 py-2 text-[13px]">
              <span className={on ? "text-sam-muted line-through" : "text-sam-fg"}>
                <span className="text-sam-muted">{tradeMetaKeyText(t, r.key, lang, profileId)}: </span>
                {/* 최종 감사 E1: 일자리 선택지 코드(morning·mon·male·tl)를 고객 일자리 상세와 같은 이름으로 */}
                {adminTradeMetaValueDisplay(r.key, r.raw, lang) ??
                  (r.value.kind === "bool" ? t(r.value.value ? "ui_jobs_value_yes" : "ui_jobs_value_no") : r.value.text)}
              </span>
              <AdminActionButton size="sm" variant={on ? "secondary" : "danger"} onClick={() => onToggle(r.key)}>
                {on ? t("admin_trade_v2_e_clear_only_undo") : t("admin_trade_v2_e_clear_only_clear")}
              </AdminActionButton>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ───────── 수정 — 주제별 칸 (D-2) ───────── */

function TradeEditMetaFields({
  loading,
  fields,
  values,
  onChange,
}: {
  loading: boolean;
  fields: AdminTradeEditField[];
  values: AdminTradeEditValues;
  onChange: (fieldId: string, value: string | boolean) => void;
}) {
  const { language, t } = useI18n();
  const lang = language === "en" ? "en" : "ko";
  return (
    <div className="space-y-2 border-t border-sam-border-soft pt-3" data-trade-admin-edit-meta="">
      <p className="text-[13px] font-semibold text-sam-fg">{t("admin_trade_v2_d_edit_fields_title")}</p>
      {loading ? (
        <p className="text-[13px] text-sam-muted">{t("common_loading")}</p>
      ) : fields.length === 0 ? (
        <p className="text-[13px] text-sam-muted">{t("admin_trade_v2_d_edit_fields_none")}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map((f) => {
            const label = tradeFieldAdminLabel(f.id, lang);
            const raw = values[f.id];
            if (f.widget === "boolean") {
              return (
                <label key={f.id} className="flex items-center gap-1.5 text-[13px] text-sam-fg">
                  <input type="checkbox" checked={raw === true} onChange={(e) => onChange(f.id, e.target.checked)} />
                  {label}
                </label>
              );
            }
            const str = typeof raw === "string" ? raw : "";
            const options = f.widget === "select" ? getTradeOptionCatalog(f.optionCatalogId) : [];
            if (f.widget === "select" && options.length > 0) {
              return (
                <label key={f.id} className="block text-[12px] font-medium text-sam-muted">
                  {label}
                  <select value={str} onChange={(e) => onChange(f.id, e.target.value)} className={`mt-1 ${FIELD}`}>
                    <option value="">{t("admin_trade_v2_d_edit_select_none")}</option>
                    {str && !options.some((o) => o.value === str) ? <option value={str}>{str}</option> : null}
                    {options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {lang === "en" ? o.labelEn : o.labelKo}
                      </option>
                    ))}
                  </select>
                </label>
              );
            }
            const numeric = f.widget === "money" || f.widget === "number" || f.widget === "year";
            return (
              <label key={f.id} className="block text-[12px] font-medium text-sam-muted">
                {label}
                {f.widget === "textarea" ? (
                  <textarea value={str} onChange={(e) => onChange(f.id, e.target.value)} rows={3} className={`mt-1 ${FIELD}`} />
                ) : (
                  <input
                    value={str}
                    inputMode={numeric ? "numeric" : undefined}
                    maxLength={f.widget === "year" ? 4 : 200}
                    onChange={(e) =>
                      onChange(
                        f.id,
                        f.widget === "year"
                          ? e.target.value.replace(/\D/g, "")
                          : numeric
                            ? e.target.value.replace(/[^0-9.,]/g, "")
                            : e.target.value
                      )
                    }
                    className={`mt-1 ${FIELD}`}
                  />
                )}
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ───────── 수정 — 글 지역 (D-2) ───────── */

type LguHit = { canonicalId: string; displayName: string; provinceName: string | null };

function TradeEditLocation({
  value,
  currentLguLabel,
  onChange,
}: {
  value: AdminTradeLocationValues;
  currentLguLabel: string | null;
  onChange: (next: AdminTradeLocationValues, lguLabel?: string | null) => void;
}) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<LguHit[] | null>(null);
  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) {
      setHits(null);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const res = await fetch(`/api/trade/national-lgu?q=${encodeURIComponent(query)}&limit=20`, { cache: "no-store" });
          const json = (await res.json().catch(() => ({}))) as { results?: LguHit[] };
          if (alive) setHits(res.ok && Array.isArray(json.results) ? json.results : []);
        } catch {
          if (alive) setHits([]);
        }
      })();
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [q]);

  const region = REGIONS.find((r) => r.id === value.region) ?? null;
  return (
    <div className="space-y-2 border-t border-sam-border-soft pt-3" data-trade-admin-edit-location="">
      <p className="text-[13px] font-semibold text-sam-fg">{t("admin_trade_v2_d_edit_location_title")}</p>
      <p className="text-[12px] text-sam-muted">{t("admin_trade_v2_d_edit_location_hint")}</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block min-w-[10rem] text-[12px] font-medium text-sam-muted">
          {t("admin_trade_v2_d_field_region")}
          <select
            value={value.region}
            onChange={(e) => onChange({ ...value, region: e.target.value, city: "" })}
            className={`mt-1 ${FIELD}`}
          >
            <option value="">{t("admin_trade_v2_d_edit_select_none")}</option>
            {value.region && !region ? <option value={value.region}>{value.region}</option> : null}
            {REGIONS.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block min-w-[12rem] text-[12px] font-medium text-sam-muted">
          {t("admin_trade_v2_d_field_city")}
          <select
            value={value.city}
            onChange={(e) => {
              // 추가 감사 F5: 동네를 고르면 앱 목록 지역 계산과 같은 표로 시·군도 맞춘다
              const city = e.target.value;
              const lgu = adminTradeLguForRegionCity(value.region, city);
              if (lgu) onChange({ ...value, city, trade_lgu_id: lgu }, resolveTradeLguCityFromInternal(value.region, city)?.displayName ?? null);
              else onChange({ ...value, city });
            }}
            className={`mt-1 ${FIELD}`}
          >
            <option value="">{t("admin_trade_v2_d_edit_select_none")}</option>
            {value.city && !region?.cities.some((c) => c.id === value.city) ? (
              <option value={value.city}>{value.city}</option>
            ) : null}
            {(region?.cities ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!checkAdminTradeLocationConsistency(value).ok ? (
        <p className="text-[12px] text-sam-danger" role="alert" data-trade-admin-location-mismatch="">
          {t("admin_trade_v2_e_location_mismatch")}
        </p>
      ) : null}
      <div className="space-y-1">
        <p className="text-[12px] font-medium text-sam-muted">
          {t("admin_trade_v2_d_field_lgu")} ·{" "}
          {t("admin_trade_v2_d_edit_lgu_current", { name: currentLguLabel ?? (value.trade_lgu_id || "—") })}
        </p>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          maxLength={ADMIN_TRADE_LOCATION_MAX_LENGTH}
          placeholder={t("admin_trade_v2_d_edit_lgu_search")}
          className={`max-w-xs ${FIELD}`}
        />
        {hits === null ? null : hits.length === 0 ? (
          <p className="text-[12px] text-sam-muted">{t("admin_trade_v2_d_edit_lgu_no_results")}</p>
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {hits.map((h) => {
              const label = h.provinceName ? `${h.displayName} · ${h.provinceName}` : h.displayName;
              return (
                <li key={h.canonicalId}>
                  <AdminActionButton
                    variant={h.canonicalId === value.trade_lgu_id ? "primary" : "secondary"}
                    size="sm"
                    onClick={() => {
                      onChange({ ...value, trade_lgu_id: h.canonicalId }, label);
                      setQ("");
                    }}
                  >
                    {label}
                  </AdminActionButton>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

function BackLink({ href }: { href: string }) {
  const { t } = useI18n();
  return (
    <Link href={href} className="inline-block text-[13px] font-medium text-sam-muted hover:text-sam-fg">
      {t("admin_trade_back_to_list")}
    </Link>
  );
}

/* ───────── 탭 ───────── */

function fieldValueText(
  t: Translate,
  key: string,
  v: unknown,
  categoryName: (id: string) => string | null,
  lang: "ko" | "en",
  row: Record<string, unknown>
): string {
  if (v === null || v === undefined || v === "") return "—";
  if (key === "is_price_offer" || key === "is_free_share") return v === true ? t("admin_trade_pd_yes") : t("admin_trade_pd_no");
  if (key === "price" || key === "pay_amount") return formatTradePrice(v);
  // 최종 감사 E2: 지역·동네·시·군·급여 종류·거래 종류는 이름으로 (표에 없는 옛 자유 입력만 원래 값)
  if (key === "region") return adminTradeRegionDisplayName(String(v)) ?? String(v);
  if (key === "city") return adminTradeCityDisplayName(String(row.region ?? ""), String(v)) ?? String(v);
  if (key === "trade_lgu_id") return adminTradeLguDisplayName(String(v)) ?? String(v);
  if (key === "pay_type") return adminTradeMetaValueDisplay("pay_type", v, lang) ?? String(v);
  if (key === "trade_type") return v === "job" ? t("admin_trade_posts_job_badge") : t("admin_trade_posts_type_product");
  if (key === "trade_category_id") return categoryName(String(v)) ?? t("admin_trade_pd_other_category");
  if (key === "images") return t("admin_trade_pd_photo_count", { n: Array.isArray(v) ? v.length : 0 });
  if (key === "thumbnail_url") return t("admin_trade_pd_field_images");
  const s = String(v);
  return s.length > 300 ? `${s.slice(0, 300)}…` : s;
}

function metaBag(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** 수정 이력 칸 값 — 선택지 이름·예/아니오·장소 표시 주소 (최종 감사 E1·E2: 원래 코드·JSON 을 보이지 않는다) */
function metaValueText(key: string, v: unknown, lang: "ko" | "en"): string {
  return adminTradeMetaValueDisplay(key, v, lang) ?? "—";
}

/** 수정 이력 — 주제별 칸은 바뀐 칸만 칸 이름과 함께 */
function MetaRevisionDiff({ before, after }: { before: unknown; after: unknown }) {
  const { language, t } = useI18n();
  const lang = language === "en" ? "en" : "ko";
  const b = metaBag(before);
  const a = metaBag(after);
  /** 일자리 글(구인·구직 구분 칸이 있음)이면 거래 희망 장소 = 「이동 가능 지역」 */
  const profileId = "listing_kind" in b || "listing_kind" in a ? "jobs" : null;
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter(
    (k) => JSON.stringify(b[k] ?? null) !== JSON.stringify(a[k] ?? null)
  );
  return (
    <ul className="space-y-0.5">
      {keys.map((k) => (
        <li key={k}>
          <span className="text-sam-muted">{tradeMetaKeyText(t, k, lang, profileId)}: </span>
          <span className="text-sam-muted line-through">{metaValueText(k, b[k], lang)}</span>
          <span className="mx-1 text-sam-muted">→</span>
          <span className="text-sam-fg">{metaValueText(k, a[k], lang)}</span>
        </li>
      ))}
    </ul>
  );
}

function RevisionsTab({ revisions, categoryName }: { revisions: Revision[]; categoryName: (id: string) => string | null }) {
  const { language, t } = useI18n();
  const lang = language === "en" ? "en" : "ko";
  if (revisions.length === 0) return <p className="text-[13px] text-sam-muted">{t("admin_trade_post_detail_no_revisions")}</p>;
  return (
    <ol className="space-y-2">
      {revisions.map((r) => {
        const before = r.before_json ?? {};
        const after = r.after_json ?? {};
        const keys = Object.keys(FIELD_LABEL).filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null));
        return (
          <li key={r.id} className="rounded-ui-rect border border-sam-border-soft px-3 py-2 text-[13px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-sam-fg">{keys.map((k) => t(FIELD_LABEL[k])).join(", ") || t("admin_trade_post_detail_no_changes")}</span>
              <span className="text-sam-muted">
                {pht(r.created_at)} · {r.editor_label ?? "—"}
              </span>
            </div>
            {r.reason ? <p className="mt-1 whitespace-pre-wrap text-sam-muted">{t("admin_trade_post_detail_reason", { reason: r.reason })}</p> : null}
            {keys.length > 0 ? (
              <dl className="mt-2 space-y-1">
                {keys.map((k) => {
                  const imgsChanged = k === "images";
                  const sameCount =
                    imgsChanged &&
                    Array.isArray(before[k]) &&
                    Array.isArray(after[k]) &&
                    (before[k] as unknown[]).length === (after[k] as unknown[]).length;
                  return (
                    <div key={k} className="grid grid-cols-[5rem_1fr] gap-2">
                      <dt className="text-sam-muted">{t(FIELD_LABEL[k])}</dt>
                      <dd className="min-w-0 [overflow-wrap:anywhere]">
                        {k === "thumbnail_url" ? (
                          t("admin_trade_pd_thumb_changed")
                        ) : k === "meta" ? (
                          <MetaRevisionDiff before={before[k]} after={after[k]} />
                        ) : sameCount ? (
                          t("admin_trade_pd_photo_order_changed")
                        ) : (
                          <>
                            <span className="whitespace-pre-wrap text-sam-muted line-through">
                              {fieldValueText(t, k, before[k], categoryName, lang, before)}
                            </span>
                            <span className="mx-1 text-sam-muted">→</span>
                            <span className="whitespace-pre-wrap text-sam-fg">{fieldValueText(t, k, after[k], categoryName, lang, after)}</span>
                          </>
                        )}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function ReportsTab({ postId, reports, selfHref }: { postId: string; reports: Report[]; selfHref: string }) {
  const { t } = useI18n();
  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <AdminActionLink href={`/admin/trade/reports?targetId=${encodeURIComponent(postId)}`} variant="secondary">
          {t("admin_trade_post_view_in_reports")}
        </AdminActionLink>
      </div>
      {reports.length === 0 ? (
        <p className="text-[13px] text-sam-muted">{t("admin_trade_post_detail_no_reports")}</p>
      ) : (
        <ul className="space-y-2">
          {reports.map((r) => (
            <li key={r.id} className="rounded-ui-rect border border-sam-border-soft px-3 py-2 text-[13px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <AdminToneBadge tone={r.is_open ? "warning" : "neutral"}>{r.is_open ? t("admin_trade_reports_st_pending") : t("admin_trade_reports_st_done")}</AdminToneBadge>
                  <span className="font-medium text-sam-fg">
                    {t(ADMIN_DASHBOARD_REPORT_REASON_LABEL_KEYS[String(r.reason_code ?? "")] ?? "admin_trade_audit_target_other")}
                  </span>
                </span>
                <span className="text-sam-muted">
                  <CommunityTimeCell iso={r.created_at} /> ·{" "}
                  <TradeMemberCell userId={r.reporter_id} label={r.reporter_label} returnTo={selfHref} />
                </span>
              </div>
              {r.reason_text ? <p className="mt-1 whitespace-pre-wrap text-sam-muted">{r.reason_text}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RoomsTab({ postId, rooms, selfHref }: { postId: string; rooms: Room[]; selfHref: string }) {
  const { t } = useI18n();
  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        {/* G-6: 마켓 › 거래 채팅방 (메신저 메뉴 주소 아님) */}
        <AdminActionLink href={`/admin/chats/trade?postId=${encodeURIComponent(postId)}`} variant="secondary">
          {t("admin_trade_v2_b_view_in_chats")}
        </AdminActionLink>
      </div>
      {rooms.length === 0 ? (
        <p className="text-[13px] text-sam-muted">{t("admin_trade_post_detail_no_rooms")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-sam-border-soft text-sam-muted">
                <th className="px-2 py-1.5 font-medium">{t("admin_trade_v2_b_th_counterpart")}</th>
                <th className="px-2 py-1.5 font-medium">{t("admin_trade_v2_b_th_flow")}</th>
                <th className="px-2 py-1.5 font-medium">{t("admin_trade_v2_b_th_seller_done")}</th>
                <th className="px-2 py-1.5 font-medium">{t("admin_trade_v2_b_th_buyer_confirmed")}</th>
                <th className="px-2 py-1.5 font-medium" />
              </tr>
            </thead>
            <tbody>
              {rooms.map((r) => {
                const flow = String(r.trade_flow_status ?? "");
                const flowKey = TRADE_FLOW_LABEL_KEYS[flow];
                /** 거래 진행이 있었던 줄만 거래 내역 (대화 중·보관은 채팅방만 — 시안) */
                const hasDeal = Boolean(flow) && flow !== "chatting" && flow !== "archived";
                return (
                  <tr key={r.id} className="border-b border-sam-border-soft">
                    <td className="px-2 py-2">
                      <TradeMemberCell userId={r.buyer_id} label={r.buyer_label} returnTo={selfHref} />
                    </td>
                    <td className="px-2 py-2">
                      <AdminToneBadge tone={TRADE_FLOW_TONE[flow] ?? "neutral"}>{flowKey ? t(flowKey) : "—"}</AdminToneBadge>
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-sam-muted">{r.seller_completed_at ? pht(r.seller_completed_at) : "—"}</td>
                    <td className="whitespace-nowrap px-2 py-2 text-sam-muted">{r.buyer_confirmed_at ? pht(r.buyer_confirmed_at) : "—"}</td>
                    <td className="px-2 py-2">
                      <span className="flex flex-wrap justify-end gap-1">
                        {r.community_messenger_room_id ? (
                          <AdminActionLink
                            href={adminCmRoomDetailHref(r.community_messenger_room_id)}
                            variant="ghost"
                            size="sm"
                          >
                            {t("admin_trade_v2_b_open_room")}
                          </AdminActionLink>
                        ) : null}
                        {hasDeal ? (
                          <AdminActionLink href={`/admin/trade-flow?postId=${encodeURIComponent(postId)}`} variant="ghost" size="sm">
                            {t("admin_trade_v2_b_deal_history")}
                          </AdminActionLink>
                        ) : null}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ReviewsTab({ reviews, selfHref }: { reviews: Review[]; selfHref: string }) {
  const { t } = useI18n();
  if (reviews.length === 0) return <p className="text-[13px] text-sam-muted">{t("admin_trade_v2_b_no_reviews")}</p>;
  return (
    <ul className="divide-y divide-sam-border-soft text-[13px]">
      {reviews.map((r) => {
        const typeKey = REVIEW_TYPE_LABEL_KEYS[String(r.public_review_type ?? "")];
        const roleKey = REVIEW_ROLE_LABEL_KEYS[String(r.role_type ?? "")];
        return (
          <li key={r.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
            <span className="min-w-0 space-y-1">
              <span className="flex flex-wrap items-center gap-2">
                <AdminToneBadge tone={r.is_hidden_by_admin ? "warning" : "success"}>
                  {r.is_hidden_by_admin ? t("admin_trade_v2_b_review_hidden") : t("admin_trade_v2_b_review_public")}
                </AdminToneBadge>
                {typeKey ? <span className="font-medium text-sam-fg">{t(typeKey)}</span> : null}
                {roleKey ? <span className="text-sam-muted">{t(roleKey)}</span> : null}
              </span>
              <span className="flex flex-wrap items-center gap-1 text-sam-muted">
                <TradeMemberCell userId={r.reviewer_id} label={r.reviewer_label} returnTo={selfHref} />
                <span>→</span>
                <TradeMemberCell userId={r.reviewee_id} label={r.reviewee_label} returnTo={selfHref} />
                <span>·</span>
                <CommunityTimeCell iso={r.created_at} />
              </span>
              {r.review_comment ? <p className="whitespace-pre-wrap text-sam-muted">{r.review_comment}</p> : null}
            </span>
            <AdminActionLink href={`/admin/reviews/${encodeURIComponent(r.id)}`} variant="ghost" size="sm">
              {t("admin_trade_v2_b_review_open")}
            </AdminActionLink>
          </li>
        );
      })}
    </ul>
  );
}

function PromotionsTab({ sellerId, promotions }: { sellerId: string | null; promotions: Promotion[] }) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <AdminActionLink
          href={`/admin/advertising/ads?group=promotion&domain=trade${sellerId ? `&advertiser=${encodeURIComponent(sellerId)}` : ""}`}
          variant="secondary"
        >
          {t("admin_trade_post_view_in_promotions")}
        </AdminActionLink>
      </div>
      {promotions.length === 0 ? (
        <p className="text-[13px] text-sam-muted">{t("admin_trade_post_detail_no_promotions")}</p>
      ) : (
        <ul className="divide-y divide-sam-border-soft text-[13px]">
          {promotions.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="flex items-center gap-2">
                <AdminToneBadge tone={p.order_status === "active" ? "success" : "neutral"}>
                  {t(PROMOTION_STATUS_KO[String(p.order_status ?? "")] ?? "admin_trade_audit_target_other")}
                </AdminToneBadge>
                <span className="text-sam-fg">{formatTradePoints(p.point_cost)}</span>
                {tradePromotionListingReasonLabel(p, ko) ? (
                  <span className="text-sam-muted">{tradePromotionListingReasonLabel(p, ko)}</span>
                ) : null}
              </span>
              <span className="text-sam-muted">
                {p.start_at ? `${pht(p.start_at)} ~ ${p.end_at ? pht(p.end_at) : "—"}` : t("admin_trade_promo_requested_at", { date: pht(p.created_at) })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
