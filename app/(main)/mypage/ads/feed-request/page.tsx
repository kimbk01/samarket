"use client";

import { handlePriceChanged, isPriceChangedError } from "@/lib/ads/handle-price-changed";
import { DibayPendingSpinner, DibaySpinner } from "@/components/ui/DibaySpinner";
import { resolveMyStickyCtaBodyClearanceClass } from "@/lib/mypage/my-sticky-cta-placement";
import { useBottomNavOccupiesClearance } from "@/lib/layout/bottom-nav-scroll-chrome-context";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { FeedAdFramePreview } from "@/components/ads/FeedAdBannerCarousel";
import { useAppBootProfile } from "@/components/app/AppBootProvider";
import { MyScreen } from "@/components/mypage/ds/MyScreen";
import { SupportContextProvider } from "@/components/support/SupportContextProvider";
import { buildMemberSupportContext } from "@/lib/support/support-context";
import { navigateToSupportCenter } from "@/lib/support/open-support-center";
import {
  FEED_AD_SLOT_GAP_MIN,
  FEED_AD_SLOT_GAP_MAX,
} from "@/lib/ads/feed-ad-slot-policy";
import type { FeedAdDomain, FeedAdPlacement } from "@/lib/ads/feed-ad-placement";
import {
  feedAdPlacementHumanLabel,
  isFeedAdCommunityTopicTargetAllowed,
} from "@/lib/ads/feed-ad-placement";
import { feedAdProductMatchesPlacement, type FeedAdProduct } from "@/lib/ads/feed-ad-products";
import {
  feedAdStandardPixelLabel,
} from "@/lib/ads/feed-ad-geometry";
import { checkFeedAdMemberImageFile } from "@/lib/ads/feed-ad-member-image-check";
import { FeedAdCommunityDevicePreview } from "@/components/ads/FeedAdCommunityCreativeEditor";
import { SingleImageWithSafeBand } from "@/components/ads/creative-upload/SingleImageWithSafeBand";
import { FEED_AD_SINGLE_IMAGE_SPEC, ratioLabel } from "@/components/ads/creative-upload/single-image-safe-band-model";
import {
  feedAdCommunitySlidesPairError,
  feedAdMemberCreativeCountError,
  type FeedAdCommunityCreativeKind,
  type FeedAdWideAnchor,
} from "@/lib/ads/feed-ad-community-card";
import { feedAdMemberErrorKey } from "@/lib/ads/feed-ad-member-error-key";
import { feedAdOpsStatusKey } from "@/lib/ads/feed-ad-ops-presentation";
import { feedAdUploadRejectMessage } from "@/lib/ads/feed-ad-upload-geometry";
import type { FeedAdMemberDisplayStatus } from "@/lib/ads/feed-ad-member-presentation";
import { FEED_AD_SAMPLE_ASSET } from "@/lib/ads/feed-ad-sample-assets";
import { normalizeSellerListingState } from "@/lib/products/seller-listing-state";
import { MyStickyCta } from "@/components/mypage/ds/MyStickyCta";
import { showMypageToast } from "@/lib/mypage/mypage-toast";
import { invalidateMypageSummary } from "@/lib/mypage/mypage-home-summary-client";
import { useMypageSubmitGuard } from "@/lib/mypage/use-mypage-submit-guard";
import { formatMypageDate, formatMypageMoney, formatMypagePoint } from "@/lib/mypage/format-mypage-date";
import { useReleaseDroppedBlobUrls } from "@/lib/media/use-release-dropped-blob-urls";
import { createPromotionAttemptKeyStore } from "@/lib/points/promotion-attempt-key";

type Cat = { id: string; name: string; nameEn: string | null };
type Topic = { id: string; slug: string; name: string; nameEn: string | null };
/** DS-3 · C-1 (2026-11-04): 「연결 없음」 없음 — 목적지 필수 */
/** none = 연결 없음 (그림만) — 라운지만 (DS-3 예외 · Owner 2026-12-01) */
type DestMode = "own_content" | "external_url" | "none";
type OwnKind = "community_post" | "trade_listing";

type CreativeState = {
  imageUrl: string;
  /** 라운지 배너 넓은 화면용(3.6:1, 선택 — v4 §4) — 거래는 쓰지 않음 */
  imageUrlWide: string;
  /** 라운지 배너 넓은 칸 안전 띠 위치 (v4 §4, 기본 가운데) */
  wideAnchor: FeedAdWideAnchor;
  previewUrl: string;
  headline: string;
  width: number | null;
  height: number | null;
  belowStandard: boolean;
};

type OwnCommunity = { id: string; title: string; createdAt: string };
type OwnTrade = {
  id: string;
  title: string;
  price: number;
  status: string;
  sellerListingState?: string;
  createdAt: string;
};

const EMPTY_CREATIVE: CreativeState = {
  imageUrl: "",
  imageUrlWide: "",
  wideAnchor: "center",
  previewUrl: "",
  headline: "",
  width: null,
  height: null,
  belowStandard: false,
};

function isTradeListingDestEligible(p: OwnTrade): boolean {
  const st = String(p.status ?? "").toLowerCase();
  if (st === "hidden" || st === "blinded" || st === "deleted" || st === "sold" || st === "inactive") {
    return false;
  }
  const ls = normalizeSellerListingState(p.sellerListingState, p.status);
  if (ls === "completed") return false;
  return st === "active" || st === "" || st === "available";
}

export default function MemberFeedAdRequestPage() {
  /** 하단탭 실제 마운트 기준 CTA 본문 여백 — 탭 있음/없음 safe 1회 (M-04) */
  const stickyCtaBodyClearanceClass = resolveMyStickyCtaBodyClearanceClass(useBottomNavOccupiesClearance());
  const { safeT, t, language } = useI18n();
  const router = useRouter();
  const en = language === "en";
  const pixelLabel = feedAdStandardPixelLabel();

  const [domain, setDomain] = useState<FeedAdDomain>("community");
  const [surface, setSurface] = useState<"home" | "targeted">("home");
  const [categoryId, setCategoryId] = useState("");
  const [topicSlug, setTopicSlug] = useState("");
  const [productId, setProductId] = useState("");
  const [catalog, setCatalog] = useState<FeedAdProduct[]>([]);
  const [balance, setBalance] = useState<number | null>(null);
  const [creatives, setCreatives] = useState<CreativeState[]>([{ ...EMPTY_CREATIVE }]);
  /** P0-D: 소재 미리보기 URL 주인 = 이 화면 — 교체·삭제·언마운트 시 빠진 URL 해제. */
  const isCreativePreviewOwnerMounted = useReleaseDroppedBlobUrls(creatives.map((c) => c.previewUrl));
  const [uploadSlot, setUploadSlot] = useState(0);
  const [showSample, setShowSample] = useState(false);
  const [currentBanner, setCurrentBanner] = useState<{
    requestId: string;
    displayStatus: FeedAdMemberDisplayStatus | string;
  } | null>(null);
  const [destMode, setDestMode] = useState<DestMode>("own_content");
  /** D-7 ①②: 남은 자리 안내(위치+업종/주제 · 서버 신청 재검사와 같은 함수) — null = 아직 모름 */
  const [poolRemaining, setPoolRemaining] = useState<{
    remaining: number;
    capacity: number;
    /** B-DB FB-12: 같은 위치·대상 검토 중 신청 수 (확인 못 하면 null) */
    pending: number | null;
  } | null>(null);
  const [destUrl, setDestUrl] = useState("");
  const [ownKind, setOwnKind] = useState<OwnKind>("community_post");
  const [ownId, setOwnId] = useState("");
  const [ownTitle, setOwnTitle] = useState("");
  const [ownCommunity, setOwnCommunity] = useState<OwnCommunity[]>([]);
  const [ownTrade, setOwnTrade] = useState<OwnTrade[]>([]);
  const [ownLoading, setOwnLoading] = useState(false);
  const [cats, setCats] = useState<Cat[]>([]);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState("");
  /** 연타해도 신청 1회 (S46 T3 제출 방지) */
  const submitGuard = useMypageSubmitGuard();
  const [imgWarn, setImgWarn] = useState("");

  /** FA-5: 미리보기 머리줄 = 고객 화면과 같은 광고주 이름(내 닉네임 · 없으면 「광고」만) */
  const myNickname = useAppBootProfile()?.nickname?.trim() || undefined;
  const placement: FeedAdPlacement = useMemo(() => {
    if (domain === "trade") return surface === "home" ? "TRADE_HOME" : "TRADE_CATEGORY";
    return surface === "home" ? "COMMUNITY_HOME" : "COMMUNITY_TOPIC";
  }, [domain, surface]);

  const sample = FEED_AD_SAMPLE_ASSET[domain];
  const density = domain === "community" ? "community" : "trade";

  /**
   * 광고 감사 FB-02 (2026-11-26): 광고하기 창에서 고른 기간이 신청 화면에서 바뀌던 결함.
   * - 늦게 도착한 이전 분야(첫 화면 = 커뮤니티) 응답은 버린다 — 요청 번호가 최신일 때만 반영.
   * - 주소로 넘어온 상품(`?productId=`)은 같은 분야 목록에 있으면 그대로 고른다.
   */
  const loadSeqRef = useRef(0);
  const prefillProductIdRef = useRef<string | null>(null);
  /**
   * R-72: 같은 신청 시도 = 같은 요청 키 — 응답이 끊긴 뒤 다시 눌러도 서버가 처음 신청을 돌려준다(보류 두 번 방지).
   * 서버가 결과를 확정해 돌려준 뒤(성공·4xx)에만 키를 버린다. 다른 결제 화면 4곳과 같은 저장소.
   */
  const attemptKeysRef = useRef(createPromotionAttemptKeyStore());
  /** R-30: 회원이 고른(또는 광고하기 창에서 넘어온) 상품이 지금 목록에 없음 */
  const [chosenProductGone, setChosenProductGone] = useState(false);
  /** R-54: 상품 목록을 불러오지 못함 */
  const [catalogLoadFailed, setCatalogLoadFailed] = useState(false);
  /** R-78: 잔액을 불러오지 못함 */
  const [balanceLoadFailed, setBalanceLoadFailed] = useState(false);
  /** R-38: 비동기 응답에서 지금 고른 상품을 읽기 위한 거울 — 고를 때마다 맞춘다 */
  const productIdRef = useRef<string>("");
  /** R-65: 회원이 직접 고른(또는 다른 화면에서 넘어온) 상품만 「고른 상품」 — 자동 선택은 아님 */
  const userChoseProductRef = useRef(false);
  useEffect(() => {
    productIdRef.current = productId;
  }, [productId]);
  const load = useCallback(async (): Promise<boolean | void> => {
    const seq = ++loadSeqRef.current;
    /** R-54: 상품 조회 실패(서버 503 · 네트워크)는 「고른 상품이 없어졌어요」가 아니라 「불러오지 못했어요 · 다시 시도」 — 고른 상품은 그대로 */
    const [prodRes, balRes, tgtRes] = await Promise.all([
      fetch(`/api/me/feed-ad-requests?domain=${domain}`, { credentials: "include", cache: "no-store" }).catch(() => null),
      fetch("/api/me/points", { credentials: "include", cache: "no-store" }).catch(() => null),
      fetch("/api/me/feed-ad-targets", { credentials: "include" }).catch(() => null),
    ]);
    const pj = (prodRes ? await prodRes.json().catch(() => ({})) : {}) as {
      ok?: boolean;
      catalog?: FeedAdProduct[];
      canCreateBanner?: boolean;
      currentBanner?: { requestId?: string; displayStatus?: string } | null;
    };
    if (seq !== loadSeqRef.current) return;
    if (!prodRes || !prodRes.ok || pj.ok === false || !Array.isArray(pj.catalog)) {
      setCatalogLoadFailed(true);
      return false;
    }
    setCatalogLoadFailed(false);
    const items = pj.catalog.filter((p) => p.domain === domain);
    const bj = (balRes && balRes.ok ? await balRes.json().catch(() => ({})) : {}) as { balance?: number; points?: number };
    if (seq !== loadSeqRef.current) return;
    /** R-78: 잔액 조회 실패 = 「잔액을 불러오지 못했어요 · 다시 시도」 · 잔액을 모르면 신청 버튼 끔 */
    setBalanceLoadFailed(!balRes || !balRes.ok || !Number.isFinite(Number(bj.balance ?? bj.points)));
    setCatalog(items);
    if (pj.canCreateBanner === false && pj.currentBanner?.requestId) {
      setCurrentBanner({
        requestId: String(pj.currentBanner.requestId),
        displayStatus: String(pj.currentBanner.displayStatus ?? "active"),
      });
    } else {
      setCurrentBanner(null);
    }
    const bal = Number(bj.balance ?? bj.points);
    const balN = Number.isFinite(bal) ? bal : null;
    setBalance(balN);
    const affordable = items.filter((p) => balN == null || p.pointCost <= balN);
    const preferred = affordable[0] ?? null;
    const prefill = prefillProductIdRef.current;
    /** R-30: 넘어온 상품 기억은 첫 응답에서 항상 지운다 — 나중에 다시 켜져도 회원이 직접 고른 상품을 덮지 않게 */
    prefillProductIdRef.current = null;
    /**
     * R-26: 회원이 고른 상품(광고하기 창에서 넘어온 것 포함)은 잔액이 모자라도 바꾸지 않는다 —
     * 고른 채로 「포인트 부족 · 충전」 안내를 보이고 신청 버튼은 잠근다(아래 canSubmit).
     * R-30: 고른 상품이 그새 꺼져 목록에 없으면 다른 상품을 대신 고르지 않는다 — 비워 두고 「다시 골라 주세요」.
     * 고른 상품이 없을 때만 살 수 있는 첫 상품을 미리 고른다.
     * R-38: 다음 값을 먼저 계산하고 상태 두 개를 따로 바꾼다(업데이터 안에서 다른 상태를 바꾸지 않음).
     */
    const want = prefill || (userChoseProductRef.current ? productIdRef.current : "");
    if (prefill) userChoseProductRef.current = true;
    const wantListed = Boolean(want) && items.some((p) => p.id === want);
    const nextProductId = wantListed ? want : want ? "" : (preferred?.id ?? "");
    setProductId(nextProductId);
    setChosenProductGone(Boolean(want) && !wantListed);
    if (tgtRes?.ok) {
      const tj = (await tgtRes.json().catch(() => ({}))) as {
        tradeCategories?: Cat[];
        communityTopics?: Topic[];
      };
      if (seq !== loadSeqRef.current) return;
      setCats(Array.isArray(tj.tradeCategories) ? tj.tradeCategories : []);
      const nextTopics = (Array.isArray(tj.communityTopics) ? tj.communityTopics : []).filter((t) =>
        isFeedAdCommunityTopicTargetAllowed(String(t.slug ?? ""))
      );
      setTopics(nextTopics);
      setTopicSlug((prev) => (prev && nextTopics.some((t) => t.slug === prev) ? prev : ""));
    }
  }, [domain]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadOwnContent = useCallback(async () => {
    setOwnLoading(true);
    try {
      const [cRes, tRes] = await Promise.all([
        fetch("/api/me/community-posts?limit=20", { credentials: "include", cache: "no-store" }),
        fetch("/api/my/posts", { credentials: "include", cache: "no-store" }),
      ]);
      const cj = (await cRes.json().catch(() => ({}))) as {
        posts?: { id?: string; title?: string; created_at?: string; createdAt?: string }[];
      };
      const tj = (await tRes.json().catch(() => ({}))) as { posts?: OwnTrade[] };
      setOwnCommunity(
        (Array.isArray(cj.posts) ? cj.posts : [])
          .map((p) => ({
            id: String(p.id ?? ""),
            title: String(p.title ?? "").trim() || t("mypage_ads_untitled"),
            createdAt: String(p.createdAt ?? p.created_at ?? ""),
          }))
          .filter((p) => p.id)
      );
      setOwnTrade(
        (Array.isArray(tj.posts) ? tj.posts : [])
          .filter(isTradeListingDestEligible)
          .map((p) => ({
            id: String(p.id),
            title: String(p.title ?? "").trim() || t("mypage_ads_untitled"),
            price: Number(p.price) || 0,
            status: String(p.status ?? "active"),
            sellerListingState: p.sellerListingState,
            createdAt: String(p.createdAt ?? ""),
          }))
      );
    } finally {
      setOwnLoading(false);
    }
  }, [t]);

  /**
   * 광고하기 창(시안 v3)에서 옴: `?domain=trade&targetPostId=…&productId=…` → 거래 · 내 글 연결 · 그 글 · 고른 기간을 미리 선택.
   * 주소 값은 미리 고르기만 한다 — 내 매물 목록에 있는 글일 때만 연결하고, 신청 검증은 서버 그대로.
   */
  const [prefillPostId, setPrefillPostId] = useState<string | null>(null);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const q = new URLSearchParams(window.location.search);
    if (q.get("domain") !== "trade") return;
    const pid = (q.get("productId") ?? "").trim();
    if (pid) {
      prefillProductIdRef.current = pid;
      setProductId(pid);
    }
    setDomain("trade");
    const target = (q.get("targetPostId") ?? "").trim();
    if (target) {
      setDestMode("own_content");
      setOwnKind("trade_listing");
      setPrefillPostId(target);
    }
  }, []);
  useEffect(() => {
    if (!prefillPostId) return;
    const hit = ownTrade.find((p) => p.id === prefillPostId);
    if (!hit) return;
    setOwnId(hit.id);
    setOwnTitle(hit.title);
    setPrefillPostId(null);
  }, [prefillPostId, ownTrade]);

  useEffect(() => {
    if (destMode === "own_content") void loadOwnContent();
  }, [destMode, loadOwnContent]);

  /** 라운지 상품 구분 (2026-11-30): 전체 배너 상품 = 「라운지 전체」 · 주제 배너 상품 = 「주제」 */
  const scopedCatalog = useMemo(
    () => catalog.filter((p) => feedAdProductMatchesPlacement(p, placement)),
    [catalog, placement]
  );
  useEffect(() => {
    // 나오는 곳을 바꾸면 그 곳에 맞는 상품으로 (지금 고른 상품이 맞지 않을 때만)
    if (!productId || scopedCatalog.some((p) => p.id === productId)) return;
    const next = scopedCatalog.find((p) => balance == null || p.pointCost <= balance) ?? scopedCatalog[0];
    setProductId(next?.id ?? "");
  }, [scopedCatalog, productId, balance]);
  const selected = scopedCatalog.find((p) => p.id === productId) ?? null;
  const affordableCatalog = useMemo(() => {
    if (balance == null) return scopedCatalog;
    return scopedCatalog.filter((p) => p.pointCost <= balance);
  }, [scopedCatalog, balance]);
  const allUnaffordable =
    balance != null && scopedCatalog.length > 0 && affordableCatalog.length === 0;

  /** D-7 ①: 위치·업종/주제가 바뀌면 남은 자리를 다시 묻는다 (`GET /api/me/feed-ad-requests?pool=`) */
  useEffect(() => {
    if (placement === "TRADE_CATEGORY" && !categoryId.trim()) {
      setPoolRemaining(null);
      return;
    }
    if (placement === "COMMUNITY_TOPIC" && !topicSlug.trim()) {
      setPoolRemaining(null);
      return;
    }
    let cancelled = false;
    const qs = new URLSearchParams({ pool: placement });
    if (placement === "TRADE_CATEGORY") qs.set("categoryId", categoryId.trim());
    if (placement === "COMMUNITY_TOPIC") qs.set("topicSlug", topicSlug.trim());
    fetch(`/api/me/feed-ad-requests?${qs.toString()}`, { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        const j = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          pool?: { remaining?: number; capacity?: number; pending?: number | null };
        };
        if (cancelled) return;
        if (res.ok && j.ok && j.pool && typeof j.pool.remaining === "number") {
          setPoolRemaining({
            remaining: j.pool.remaining,
            capacity: Number(j.pool.capacity ?? 3),
            pending: typeof j.pool.pending === "number" ? j.pool.pending : null,
          });
        } else {
          setPoolRemaining(null);
        }
      })
      .catch(() => {
        if (!cancelled) setPoolRemaining(null);
      });
    return () => {
      cancelled = true;
    };
  }, [placement, categoryId, topicSlug]);

  const selectedTopic = topics.find((tp) => tp.slug === topicSlug) ?? null;
  const selectedCat = cats.find((c) => c.id === categoryId) ?? null;

  const placementExplain = useMemo(() => {
    return t("mypage_ads_placement_explain", { min: FEED_AD_SLOT_GAP_MIN, max: FEED_AD_SLOT_GAP_MAX });
  }, [t]);

  const targetSummary = useMemo(() => {
    if (placement === "COMMUNITY_HOME") {
      return t("mypage_ads_community_home_feed");
    }
    if (placement === "COMMUNITY_TOPIC") {
      const name = selectedTopic
        ? en && selectedTopic.nameEn
          ? selectedTopic.nameEn
          : selectedTopic.name
        : t("mypage_ads_select_topic_paren");
      return t("mypage_ads_topic_feed", { name });
    }
    if (placement === "TRADE_HOME") {
      return t("mypage_ads_trade_home_feed");
    }
    const name = selectedCat
      ? en && selectedCat.nameEn
        ? selectedCat.nameEn
        : selectedCat.name
      : t("mypage_ads_select_category_paren");
    return t("mypage_ads_category_feed", { name });
  }, [placement, selectedTopic, selectedCat, en, t]);

  const destSummary = useMemo(() => {
    if (destMode === "external_url") return destUrl.trim() || t("mypage_ads_external_url");
    if (destMode === "none") return t("feed_ad_dest_none_image_only");
    if (!ownId) return t("mypage_ads_own_content_select");
    const kindLabel =
      ownKind === "community_post"
        ? t("mypage_ads_my_community_post")
        : t("mypage_ads_my_trade_listing");
    return `${kindLabel} — "${ownTitle || ownId}"`;
  }, [destMode, destUrl, ownId, ownKind, ownTitle, t]);

  const afterBalance =
    balance != null && selected ? Math.max(0, balance - selected.pointCost) : null;

  const upload = async (file: File, slotIndex: number, kind?: FeedAdCommunityCreativeKind) => {
    setUploading(true);
    setUploadSlot(slotIndex);
    setErr("");
    setImgWarn("");
    try {
      // 라운지 배너 2종: 종류별 비율·최소 크기 (서버와 같은 함수)
      const check = await checkFeedAdMemberImageFile(file, kind ?? "standard");
      if (!check.ok) {
        if (check.error === "file_too_large") {
          setErr(
            safeT("feed_ad_req_file_too_large")
          );
        } else if (check.error === "invalid_type") {
          setErr(
            safeT("feed_ad_req_invalid_type")
          );
        } else if (check.error === "aspect_mismatch" || check.error === "below_min_pixels") {
          // FA-3: 3:1 · 최소 1200×400 — 서버와 같은 거부 문구
          setErr(feedAdUploadRejectMessage(check.error, en ? "en" : "ko", kind ?? "standard"));
        } else {
          setErr(
            safeT("feed_ad_req_upload_failed")
          );
        }
        return;
      }
      if (check.belowStandard) {
        setImgWarn(
          t("mypage_ads_image_below_standard", { pixel: pixelLabel, width: check.width, height: check.height })
        );
      }
      const fd = new FormData();
      fd.set("file", file);
      if (kind) fd.set("creativeKind", kind);
      const res = await fetch("/api/me/feed-ad-requests/upload", { method: "POST", body: fd });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        url?: string;
        error?: string;
        message?: string;
      };
      if (!res.ok || !j.ok || !j.url) {
        // FA-3: 서버 거부 사유(비율·최소 크기·읽기 실패)는 같은 문구 함수로 — 오류 코드값은 보이지 않는다
        const geomCode =
          j.error === "aspect_mismatch" || j.error === "below_min_pixels" || j.error === "image_decode_failed"
            ? j.error
            : null;
        setErr(
          geomCode
            ? feedAdUploadRejectMessage(geomCode, en ? "en" : "ko", kind ?? "standard")
            : safeT("feed_ad_req_upload_failed")
        );
        return;
      }
      if (kind === "wide") {
        // 와이드형은 미리보기도 올린 주소로 (blob 미리보기를 만들지 않는다)
        const wideUrl = j.url;
        setCreatives((prev) => {
          const next = [...prev];
          while (next.length <= slotIndex) next.push({ ...EMPTY_CREATIVE });
          next[slotIndex] = { ...(next[slotIndex] ?? EMPTY_CREATIVE), imageUrlWide: wideUrl };
          return next.slice(0, 3);
        });
        return;
      }
      // P0-D: 업로드 응답 전에 화면이 닫혔으면 미리보기 URL 을 만들지 않는다 — 목록에 못 들어가 주인 훅이 해제하지 못한다.
      if (!isCreativePreviewOwnerMounted()) return;
      const preview = URL.createObjectURL(file);
      setCreatives((prev) => {
        const next = [...prev];
        while (next.length <= slotIndex) next.push({ ...EMPTY_CREATIVE });
        const prevSlot = next[slotIndex] ?? EMPTY_CREATIVE;
        next[slotIndex] = {
          imageUrl: j.url!,
          imageUrlWide: prevSlot.imageUrlWide,
          wideAnchor: prevSlot.wideAnchor,
          previewUrl: preview,
          headline: prevSlot.headline,
          width: check.width,
          height: check.height,
          belowStandard: check.belowStandard,
        };
        return next.slice(0, 3);
      });
      setShowSample(false);
    } finally {
      setUploading(false);
    }
  };

  const submit = async () => {
    if (!selected || busy || allUnaffordable) return;
    /** R-65: 신청에 쓴 상품은 「고른 상품」 — 가격 변경 뒤 다시 읽어도 다른 상품으로 바뀌지 않게 */
    userChoseProductRef.current = true;
    if (balance != null && selected.pointCost > balance) {
      setErr(t("points_ui_insufficient"));
      return;
    }
    if (!creatives.some((c) => c.imageUrl.trim())) {
      setErr(
        safeT("feed_ad_req_need_image")
      );
      return;
    }
    // 결함 7-12 (v4): 라운지 = 그림 1장 — 여러 장이면 말없이 버리지 않고 막는다 (서버도 같은 함수)
    if (feedAdMemberCreativeCountError(domain, creatives.filter((c) => c.imageUrl.trim()).length) === "creatives_max_one") {
      setErr(t("ads_v4_d_one_image_only"));
      return;
    }
    // v4 §4: 라운지 필수 = 2:1 한 장 · 넓은 화면용은 선택 (서버도 같은 함수로 막는다)
    if (feedAdCommunitySlidesPairError(domain, creatives)) {
      setErr(t("ads_v4_d_main_first", { ratio: ratioLabel(FEED_AD_SINGLE_IMAGE_SPEC.ratio) }));
      return;
    }
    if (placement === "TRADE_CATEGORY" && !categoryId.trim()) {
      setErr(
        safeT("feed_ad_req_need_category")
      );
      return;
    }
    if (placement === "COMMUNITY_TOPIC" && !topicSlug.trim()) {
      setErr(
        safeT("feed_ad_req_need_topic")
      );
      return;
    }
    /** FB-05: 서버와 같은 규칙 — https 만 (예전 화면은 http 도 통과시켜 서버에서 「신청 실패」) */
    if (destMode === "external_url" && !/^https:\/\//i.test(destUrl.trim())) {
      setErr(
        safeT("feed_ad_req_need_https")
      );
      return;
    }
    if (destMode === "own_content" && !ownId.trim()) {
      setErr(
        safeT("feed_ad_req_need_own")
      );
      return;
    }

    setBusy(true);
    setErr("");
    let status: number | null = null;
    try {
      const idem = attemptKeysRef.current.keyFor(`feed-banner:${domain}:${placement}`, selected.id);

      let destinationType: string = "";
      let destinationId = "";
      let destinationUrl = "";
      if (destMode === "external_url") {
        destinationType = "external_url";
        destinationUrl = destUrl.trim();
      } else if (destMode === "own_content") {
        destinationType = ownKind;
        destinationId = ownId.trim();
      } else if (destMode === "none" && domain === "community") {
        destinationType = "none";
      }

      const res = await fetch("/api/me/feed-ad-requests", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idem,
        },
        body: JSON.stringify({
          productId: selected.id,
          /** FB-01: 화면에 보인 금액·기간 — 서버 값과 다르면 보류 없이 409 price_changed */
          expectedPointCost: selected.pointCost,
          expectedDurationDays: selected.durationDays,
          placement,
          targetCategoryId: categoryId || undefined,
          targetTopicSlug: topicSlug || undefined,
          destinationType,
          destinationId: destinationId || undefined,
          destinationUrl: destinationUrl || undefined,
          creatives: creatives
            .filter((c) => c.imageUrl.trim())
            .slice(0, 3)
            .map((c) => ({
              imageUrl: c.imageUrl,
              imageUrlWide: domain === "community" ? c.imageUrlWide : undefined,
              wideAnchor: domain === "community" ? c.wideAnchor : undefined,
              headline: c.headline,
            })),
          idempotencyKey: idem,
        }),
      });
      status = res.status;
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      /** 성공 응답인데 본문을 못 읽음 = 결과를 모름 → 키 유지 */
      if (res.ok && typeof j.ok !== "boolean") status = null;
      if (!res.ok || !j.ok) {
        if (res.status >= 500 || status == null) {
          /** R-72: 5xx·본문 없음 = 결과를 모름 → 같은 키로 다시 확인 */
          const unknownMsg = t("feed_ad_req_result_unknown");
          setErr(j.error ? t(feedAdMemberErrorKey(j.error)) : unknownMsg);
          return;
        }
        const code = j.error ?? "failed";
        /** FB-04: 실패 이유 → 문구 키 단일 정의 (서버는 코드만) */
        const msg = t(feedAdMemberErrorKey(code));
        if (isPriceChangedError(code)) {
          /** X-2 공용 처리: 새 금액·기간을 다시 읽은 뒤, 성공했을 때만 「금액이 바뀌었어요」 (실패면 「불러오지 못했어요」가 남음) */
          await handlePriceChanged({
            reload: load,
            notify: () => {
              setErr(msg);
              showMypageToast(msg, "error");
            },
          });
          return;
        }
        if (code === "capacity_full") setPoolRemaining((p) => (p ? { ...p, remaining: 0 } : { remaining: 0, capacity: 3, pending: null }));
        setErr(msg);
        showMypageToast(msg, "error");
        return;
      }
      showMypageToast(t("mypage_oa_ad_request_submitted"), "success");
      invalidateMypageSummary();
      // 신청 후 내 광고 — [대기] 탭 선택
      router.push("/mypage/ads?tab=pending");
    } catch {
      /** R-72: 응답을 못 받음(네트워크 끊김) = 결과를 모름 — 키를 유지하고 안내 */
      status = null;
      setErr(t("feed_ad_req_result_unknown"));
    } finally {
      attemptKeysRef.current.settleIfFinal(status);
      setBusy(false);
    }
  };

  const filledCreatives = creatives.filter((c) => c.imageUrl.trim());
  const canSubmit =
    !busy &&
    !catalogLoadFailed &&
    !uploading &&
    !currentBanner &&
    Boolean(selected) &&
    filledCreatives.length >= 1 &&
    !allUnaffordable &&
    /** R-78: 잔액을 모르면 신청하지 않는다(예전: 잔액 모름 = 통과) */
    !balanceLoadFailed &&
    balance != null &&
    selected != null &&
    selected.pointCost <= balance &&
    (placement !== "TRADE_CATEGORY" || Boolean(categoryId.trim())) &&
    (placement !== "COMMUNITY_TOPIC" || Boolean(topicSlug.trim())) &&
    (destMode !== "own_content" || Boolean(ownId.trim())) &&
    (destMode !== "external_url" || /^https:\/\//i.test(destUrl.trim())) &&
    // D-7 ②: 가득 차면 신청 버튼을 막는다 (서버도 보류 전에 다시 센다)
    !(poolRemaining != null && poolRemaining.remaining <= 0);

  if (currentBanner) {
    /** FB-08·R-29: 내 광고 화면과 같은 상태 이름(같은 상태 판정) — 문구는 카탈로그 키로 */
    const statusLabel = t(feedAdOpsStatusKey(currentBanner.displayStatus));
    return (
      <MyScreen title={safeT("feed_ad_req_title")} backHref={"/mypage/ads"} template="form">
      <div className="space-y-4">
          <p className="sam-text-body text-sam-fg">
            {safeT("feed_ad_req_current_exists")}
          </p>
          <p className="sam-text-helper text-sam-muted" data-testid="feed-ad-current-status">
            {statusLabel}
          </p>
          <Link
            href="/mypage/ads#feed-ad-status"
            className="block w-full rounded-ui-rect bg-signature px-4 py-2.5 text-center sam-text-body font-semibold text-white"
          >
            {safeT("revenue_hub_banner_manage_cta")}
          </Link>
        </div>
    </MyScreen>
    );
  }

  return (
    <SupportContextProvider
      value={buildMemberSupportContext({
        enabled: true,
        category: "AD",
        sourceSurface: "mypage_feed_ad_request",
      })}
    >
    <MyScreen title={safeT("feed_ad_req_title")} backHref={"/mypage/ads"} template="form">
      <div className={`space-y-4 ${stickyCtaBodyClearanceClass}`}>
        <section className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
          <h2 className="sam-text-body font-semibold">
            {safeT("feed_ad_req_domain")}
          </h2>
          <div className="flex gap-2">
            {(["community", "trade"] as const).map((d) => (
              <button
                key={d}
                type="button"
                className={`flex-1 rounded-ui-rect border px-3 py-2 ${
                  domain === d ? "border-sam-primary bg-sam-primary/5" : "border-sam-border"
                }`}
                onClick={() => {
                  /** R-65: 분야를 바꾸면 이전 분야 상품·선택·실패 표시를 비운다(이전 분야 상품을 「고른 상품」으로 보지 않음) */
                  if (d !== domain) {
                    // 연결 없음은 라운지만 — 마켓으로 바꾸면 연결 고르기로 되돌린다
                    if (d !== "community" && destMode === "none") setDestMode("own_content");
                    setCatalog([]);
                    setProductId("");
                    userChoseProductRef.current = false;
                    setChosenProductGone(false);
                    setCatalogLoadFailed(false);
                  }
                  setDomain(d);
                  setSurface("home");
                  setCategoryId("");
                  setTopicSlug("");
                  setShowSample(true);
                }}
              >
                {d === "trade"
                  ? safeT("feed_ad_req_trade")
                  : safeT("feed_ad_req_community")}
              </button>
            ))}
          </div>
        </section>

        <section className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
          <h2 className="sam-text-body font-semibold">
            {safeT("feed_ad_req_place")}
          </h2>
          <div className="flex flex-col gap-2">
            <label className="flex items-center gap-2 rounded-ui-rect border border-sam-border px-3 py-2">
              <input
                type="radio"
                name="surface"
                checked={surface === "home"}
                onChange={() => {
                  setSurface("home");
                  setCategoryId("");
                  setTopicSlug("");
                }}
              />
              <span>
                {domain === "trade"
                  ? safeT("feed_ad_req_trade_home")
                  : safeT("feed_ad_req_community_home")}
              </span>
            </label>
            <label className="flex items-center gap-2 rounded-ui-rect border border-sam-border px-3 py-2">
              <input
                type="radio"
                name="surface"
                checked={surface === "targeted"}
                onChange={() => setSurface("targeted")}
              />
              <span>
                {domain === "trade"
                  ? safeT("feed_ad_req_trade_cat_feed")
                  : safeT("feed_ad_req_community_topic_feed")}
              </span>
            </label>
          </div>
          {surface === "targeted" && domain === "trade" ? (
            <label className="block space-y-1">
              <span className="sam-text-helper font-medium">
                {safeT("feed_ad_req_pick_category")}
              </span>
              <select
                className="w-full rounded-ui-rect border border-sam-border px-3 py-2"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                required
              >
                <option value="">{t("mypage_ads_select_category")}</option>
                {cats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {en && c.nameEn ? c.nameEn : c.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {surface === "targeted" && domain === "community" ? (
            <label className="block space-y-1">
              <span className="sam-text-helper font-medium">
                {safeT("feed_ad_req_pick_topic")}
              </span>
              <select
                className="w-full rounded-ui-rect border border-sam-border px-3 py-2"
                value={topicSlug}
                onChange={(e) => setTopicSlug(e.target.value)}
                required
              >
                <option value="">{t("mypage_ads_select_topic")}</option>
                {topics.map((tp) => (
                  <option key={tp.slug} value={tp.slug}>
                    {en && tp.nameEn ? tp.nameEn : tp.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <p className="sam-text-helper text-sam-muted" data-testid="feed-ad-slot-explain">
            {placementExplain}
          </p>
          {/* D-7 ①: 남은 자리 N (안내용 · 최종 판정은 승인 때) */}
          {poolRemaining ? (
            <p
              data-testid="feed-ad-pool-remaining"
              data-remaining={String(poolRemaining.remaining)}
              className={`sam-text-helper font-medium ${poolRemaining.remaining > 0 ? "text-sam-fg" : "text-sam-danger"}`}
            >
              {poolRemaining.remaining > 0
                ? t("mypage_ads_spots_left", { remaining: poolRemaining.remaining, capacity: poolRemaining.capacity })
                : t("mypage_ads_spot_full_apply_later")}
            </p>
          ) : null}
          {/* B-DB FB-12: 검토 중 신청 수 — 자리는 승인 때 잡히므로 남은 자리와 따로 보인다 */}
          {poolRemaining && (poolRemaining.pending ?? 0) > 0 ? (
            <p
              data-testid="feed-ad-pool-pending"
              data-pending={String(poolRemaining.pending)}
              className="sam-text-helper text-sam-muted"
            >
              {t("mypage_ads_pool_pending_review", { count: String(poolRemaining.pending) })}
            </p>
          ) : null}
          <p className="sam-text-helper text-sam-muted" data-testid="feed-ad-pool-refund-note">
            {t("mypage_ads_pool_refund_note")}
          </p>
        </section>

        <section className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
          <h2 className="sam-text-body font-semibold">
            {safeT("feed_ad_req_images")}
          </h2>
          <p className="sam-text-helper text-sam-muted">
            {safeT("feed_ad_req_pixel")}
          </p>
          <p className="sam-text-helper text-sam-muted">
            JPG · PNG · WebP · {t("mypage_ads_image_limits")}
          </p>

          {/* 견본은 거래 3:1 배너 기준 — 라운지 배너(그림 2종)는 아래 칸의 안전 영역 틀로 안내 */}
          {density === "trade" ? (
          <div className="space-y-2">
            <p className="sam-text-helper font-medium">
              {safeT("feed_ad_req_sample_title")}
            </p>
            <button
              type="button"
              className="sam-text-helper text-sam-primary underline"
              onClick={() => setShowSample((v) => !v)}
            >
              {showSample
                ? safeT("feed_ad_req_sample_hide")
                : safeT("feed_ad_req_sample_show")}
            </button>
            {showSample ? (
              <div data-testid="feed-ad-sample-preview">
                <FeedAdFramePreview
                  advertiserName={myNickname}
                  density={density}
                  imageUrl={sample.path}
                  headline={en ? sample.headlineEn : sample.headlineKo}
                  alt={t("mypage_ads_sample_banner")}
                />
                <p className="mt-1 sam-text-helper text-sam-muted">
                  {sample.widthPx} × {sample.heightPx} px
                </p>
              </div>
            ) : null}
          </div>
          ) : null}

          {creatives.map((slot, idx) => (
            <div key={`creative-slot-${idx}`} className="space-y-2 rounded-ui-rect border border-sam-border-soft p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="sam-text-helper font-medium">
                  {idx === 0
                    ? t("mypage_ads_image_n_required", { n: idx + 1 })
                    : t("mypage_ads_image_n", { n: idx + 1 })}
                </p>
                {slot.imageUrl && creatives.length > 1 ? (
                  <button
                    type="button"
                    className="sam-text-helper text-sam-warning"
                    onClick={() => {
                      setCreatives((prev) => {
                        const next = prev.filter((_, i) => i !== idx);
                        return next.length > 0 ? next : [{ ...EMPTY_CREATIVE }];
                      });
                    }}
                  >
                    {t("mypage_ads_remove")}
                  </button>
                ) : null}
              </div>
              {density === "community" ? (
                <>
                  {/* 광고 설계 v4 §4: 그림 1장 필수 + 넓은 화면 안전 띠 · 넓은 화면용은 선택 (어드민 등록과 같은 부품) */}
                  <SingleImageWithSafeBand
                    spec={FEED_AD_SINGLE_IMAGE_SPEC}
                    uploadPath="feed-ad"
                    uploader="member"
                    disabled={uploading || busy}
                    advertiserName={myNickname ?? ""}
                    value={{ mainUrl: slot.imageUrl || null, wideUrl: slot.imageUrlWide || null, wideAnchor: slot.wideAnchor }}
                    onChange={(v) => {
                      setCreatives((prev) =>
                        prev.map((c, i) =>
                          i === idx
                            ? {
                                ...c,
                                imageUrl: v.mainUrl ?? "",
                                // 부품이 올린 주소를 그대로 미리보기에 쓴다 (blob 미리보기 없음)
                                previewUrl: v.mainUrl && v.mainUrl !== c.imageUrl ? "" : c.previewUrl,
                                imageUrlWide: v.wideUrl ?? "",
                                wideAnchor: v.wideAnchor ?? "center",
                              }
                            : c
                        )
                      );
                      if (v.mainUrl) setShowSample(false);
                    }}
                  />
                  <input
                    className="w-full rounded-ui-rect border border-sam-border px-2 py-1 sam-text-helper"
                    placeholder={t("mypage_ads_headline_optional")}
                    value={slot.headline}
                    onChange={(e) => {
                      const v = e.target.value;
                      setCreatives((prev) => prev.map((c, i) => (i === idx ? { ...c, headline: v } : c)));
                    }}
                  />
                </>
              ) : (
                <>
              <label className="block cursor-pointer rounded-ui-rect border border-dashed border-sam-border px-3 py-3 text-center sam-text-helper">
                {uploading && uploadSlot === idx
                  ? <DibaySpinner size="sm" label={t("common_loading")} />
                  : slot.imageUrl
                    ? t("mypage_ads_replace_image")
                    : safeT("feed_ad_req_pick_image")}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  disabled={uploading}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void upload(f, idx);
                    e.target.value = "";
                  }}
                />
              </label>
              {slot.imageUrl ? (
                <div className="space-y-2" data-testid={idx === 0 ? "feed-ad-member-preview" : `feed-ad-member-preview-${idx}`}>
                  <FeedAdFramePreview
                    advertiserName={myNickname}
                    density={density}
                    imageUrl={slot.previewUrl || slot.imageUrl}
                    headline={slot.headline}
                  />
                  {slot.width != null && slot.height != null ? (
                    <p className="sam-text-helper text-sam-muted">
                      {t("mypage_ads_current")}: {slot.width} × {slot.height} px
                    </p>
                  ) : null}
                  <input
                    className="w-full rounded-ui-rect border border-sam-border px-2 py-1 sam-text-helper"
                    placeholder={t("mypage_ads_headline_optional")}
                    value={slot.headline}
                    onChange={(e) => {
                      const v = e.target.value;
                      setCreatives((prev) =>
                        prev.map((c, i) => (i === idx ? { ...c, headline: v } : c))
                      );
                    }}
                  />
                </div>
              ) : null}
                </>
              )}
            </div>
          ))}

          {imgWarn ? <p className="sam-text-helper text-sam-warning">{imgWarn}</p> : null}

          {/* 라운지 배너 = 그림 1장만 (Owner 「1배너당 1개만」 2026-11-30) */}
          {density === "trade" && creatives.length < 3 && creatives.some((c) => c.imageUrl.trim()) ? (
            <button
              type="button"
              className="w-full rounded-ui-rect border border-dashed border-sam-border px-3 py-2 sam-text-helper text-sam-primary"
              onClick={() => setCreatives((prev) => [...prev, { ...EMPTY_CREATIVE }].slice(0, 3))}
              data-testid="feed-ad-add-creative"
            >
              {t("mypage_ads_add_image", { count: creatives.length })}
            </button>
          ) : null}
        </section>

        <section className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
          <h2 className="sam-text-body font-semibold">
            {safeT("feed_ad_req_dest")}
          </h2>
          <div className="flex flex-col gap-2">
            {(
              [
                ["own_content", t("mypage_ads_dest_my_post_listing")],
                ["external_url", t("mypage_ads_dest_external_link")],
                // DS-3 예외 (Owner 2026-12-01): 라운지만 「연결 없음 (그림만)」
                ...(domain === "community" ? ([["none", t("feed_ad_dest_none_image_only")]] as const) : []),
              ] as ReadonlyArray<readonly [DestMode, string]>
            ).map(([mode, label]) => (
              <label
                key={mode}
                className={`flex items-center gap-2 rounded-ui-rect border px-3 py-2 ${
                  destMode === mode ? "border-sam-primary bg-sam-primary/5" : "border-sam-border"
                }`}
              >
                <input
                  type="radio"
                  name="dest"
                  checked={destMode === mode}
                  onChange={() => {
                    setDestMode(mode);
                    setDestUrl("");
                    setOwnId("");
                    setOwnTitle("");
                    setOwnKind(domain === "trade" ? "trade_listing" : "community_post");
                  }}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
          {destMode === "external_url" ? (
            <input
              className="w-full rounded-ui-rect border border-sam-border px-3 py-2"
              value={destUrl}
              onChange={(e) => setDestUrl(e.target.value)}
              placeholder="https://…"
              inputMode="url"
            />
          ) : null}
          {destMode === "own_content" ? (
            <div className="space-y-2" data-testid="feed-ad-own-picker">
              <div className="flex gap-2">
                <button
                  type="button"
                  className={`flex-1 rounded-ui-rect border px-2 py-1.5 sam-text-helper ${
                    ownKind === "community_post"
                      ? "border-sam-primary bg-sam-primary/5"
                      : "border-sam-border"
                  }`}
                  onClick={() => {
                    setOwnKind("community_post");
                    setOwnId("");
                    setOwnTitle("");
                  }}
                >
                  {t("mypage_ads_community")}
                </button>
                <button
                  type="button"
                  className={`flex-1 rounded-ui-rect border px-2 py-1.5 sam-text-helper ${
                    ownKind === "trade_listing"
                      ? "border-sam-primary bg-sam-primary/5"
                      : "border-sam-border"
                  }`}
                  onClick={() => {
                    setOwnKind("trade_listing");
                    setOwnId("");
                    setOwnTitle("");
                  }}
                >
                  {t("mypage_ads_trade")}
                </button>
              </div>
              {ownLoading ? (
                <DibayPendingSpinner layout="inline" />
              ) : ownKind === "community_post" ? (
                ownCommunity.length === 0 ? (
                  <p className="sam-text-helper text-sam-muted">
                    {t("mypage_ads_no_eligible_community_posts")}
                  </p>
                ) : (
                  <ul className="max-h-56 space-y-1 overflow-y-auto">
                    {ownCommunity.map((p) => (
                      <li key={p.id}>
                        <button
                          type="button"
                          className={`w-full rounded-ui-rect border px-3 py-2 text-left ${
                            ownId === p.id
                              ? "border-sam-primary bg-sam-primary/5"
                              : "border-sam-border"
                          }`}
                          onClick={() => {
                            setOwnId(p.id);
                            setOwnTitle(p.title);
                          }}
                        >
                          <span className="line-clamp-2 sam-text-body">{p.title}</span>
                          {p.createdAt ? (
                            <span className="block sam-text-helper text-sam-muted">
                              {formatMypageDate(p.createdAt, { lang: language })}
                            </span>
                          ) : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                )
              ) : ownTrade.length === 0 ? (
                <p className="sam-text-helper text-sam-muted">
                  {t("mypage_ads_no_eligible_trade_listings")}
                </p>
              ) : (
                <ul className="max-h-56 space-y-1 overflow-y-auto">
                  {ownTrade.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        className={`w-full rounded-ui-rect border px-3 py-2 text-left ${
                          ownId === p.id
                            ? "border-sam-primary bg-sam-primary/5"
                            : "border-sam-border"
                        }`}
                        onClick={() => {
                          setOwnId(p.id);
                          setOwnTitle(p.title);
                        }}
                      >
                        <span className="line-clamp-2 sam-text-body">{p.title}</span>
                        <span className="block sam-text-helper text-sam-muted">
                          {formatMypageMoney(p.price)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </section>

        <section className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
          <h2 className="sam-text-body font-semibold">
            {safeT("feed_ad_req_product")}
          </h2>
          {catalogLoadFailed ? (
            <div className="rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2" role="status" data-testid="feed-ad-catalog-failed">
              <p className="sam-text-helper text-sam-muted">{t("feed_ad_products_load_failed")}</p>
              <button
                type="button"
                className="mt-2 min-h-11 rounded-ui-rect border border-sam-border bg-sam-surface px-4 sam-text-body font-semibold text-sam-fg"
                onClick={() => void load()}
              >
                {t("common_retry")}
              </button>
            </div>
          ) : null}
          {balanceLoadFailed && !catalogLoadFailed ? (
            <div className="rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2" role="status" data-testid="feed-ad-balance-failed">
              <p className="sam-text-helper text-sam-muted">{t("feed_ad_req_balance_failed")}</p>
              <button
                type="button"
                className="mt-2 min-h-11 rounded-ui-rect border border-sam-border bg-sam-surface px-4 sam-text-body font-semibold text-sam-fg"
                onClick={() => void load()}
              >
                {t("common_retry")}
              </button>
            </div>
          ) : null}
          {chosenProductGone ? (
            <p className="sam-text-helper font-medium text-sam-warning" role="status" data-testid="feed-ad-product-gone">
              {t("feed_ad_req_product_gone")}
            </p>
          ) : null}
          <p className="sam-text-body font-medium" data-testid="feed-ad-balance">
            {safeT("feed_ad_req_my_points")}
            {": "}
            {balance == null ? "—" : formatMypagePoint(balance, { lang: language })}
          </p>
          <div className="space-y-2">
            {scopedCatalog.map((p) => {
              const unaffordable = balance != null && p.pointCost > balance;
              const shortfall =
                balance != null && unaffordable ? p.pointCost - balance : null;
              const after = balance != null && !unaffordable ? balance - p.pointCost : null;
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={unaffordable}
                  aria-disabled={unaffordable}
                  onClick={() => {
                    if (!unaffordable) {
                      setProductId(p.id);
                      userChoseProductRef.current = true;
                      setChosenProductGone(false);
                    }
                  }}
                  data-testid={`feed-ad-product-${p.id}`}
                  className={`relative w-full overflow-hidden rounded-ui-rect border px-3 py-2 text-left disabled:cursor-not-allowed ${
                    productId === p.id
                      ? "border-sam-primary bg-sam-primary/5"
                      : "border-sam-border"
                  }`}
                  style={
                    unaffordable
                      ? {
                          backgroundImage:
                            "repeating-linear-gradient(-45deg, transparent, transparent 6px, rgba(0,0,0,0.06) 6px, rgba(0,0,0,0.06) 12px)",
                        }
                      : undefined
                  }
                >
                  <div className="flex justify-between gap-2">
                    <span className="font-medium text-sam-fg">
                      {t("mypage_ads_days", { n: p.durationDays })} · {formatMypagePoint(p.pointCost, { lang: language })}
                    </span>
                    {unaffordable ? (
                      <span className="sam-text-helper font-medium text-sam-warning">
                        {t("mypage_ads_insufficient_points")}
                      </span>
                    ) : null}
                  </div>
                  {balance != null ? (
                    <p className="sam-text-helper text-sam-muted">
                      {t("mypage_ads_current")} {formatMypagePoint(balance, { lang: language })}
                      {" · "}
                      {t("mypage_ads_required")} {formatMypagePoint(p.pointCost, { lang: language })}
                      {shortfall != null
                        ? ` · ${t("mypage_ads_short")} ${formatMypagePoint(shortfall, { lang: language })}`
                        : after != null
                          ? ` · ${t("mypage_ads_after")} ${formatMypagePoint(after, { lang: language })}`
                          : ""}
                    </p>
                  ) : null}
                </button>
              );
            })}
          </div>
          {allUnaffordable || (balance != null && catalog.some((p) => p.pointCost > balance)) ? (
            <div className="space-y-2 rounded-ui-rect border border-sam-border-soft p-3">
              <p className="sam-text-helper text-sam-muted">
                {safeT("feed_ad_req_need_charge")}
              </p>
              <Link
                href="/mypage/points/charge"
                className="inline-flex w-full items-center justify-center rounded-ui-rect bg-signature px-4 py-2.5 sam-text-body font-medium text-white"
                data-testid="feed-ad-charge-cta"
              >
                {safeT("feed_ad_req_charge_cta")}
              </Link>
              <button
                type="button"
                className="inline-flex min-h-11 w-full touch-manipulation items-center justify-center rounded-ui-rect border border-sam-border px-4 py-2 sam-text-helper text-sam-fg"
                data-testid="feed-ad-inquiry-cta"
                onClick={() => {
                  navigateToSupportCenter(
                    buildMemberSupportContext({
                      enabled: true,
                      category: "AD",
                      sourceSurface: "mypage_ads_feed_request",
                    })
                  );
                }}
              >
                {safeT("feed_ad_req_ask_admin")}
              </button>
            </div>
          ) : null}
        </section>

        <section className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
          <h2 className="sam-text-body font-semibold">
            {safeT("feed_ad_req_preview")}
          </h2>
          {filledCreatives.length > 0 && density === "community" ? (
            // 라운지 배너 = 글 카드 1칸 — 기기별 그림 선택을 대표 기기로 보여 준다
            <div className="space-y-2" data-testid="feed-ad-final-preview">
              <FeedAdCommunityDevicePreview
                mobileUrl={filledCreatives[0]!.previewUrl || filledCreatives[0]!.imageUrl}
                wideUrl={filledCreatives[0]!.imageUrlWide}
                wideAnchor={filledCreatives[0]!.wideAnchor}
                advertiserName={myNickname ?? ""}
                deviceIds={["phone-375", "ipad-mini-portrait-744", "ipad-portrait-820", "windows-1920"]}
              />
            </div>
          ) : filledCreatives.length > 0 ? (
            <div className="space-y-2" data-testid="feed-ad-final-preview">
              {filledCreatives.map((c, i) => (
                <FeedAdFramePreview
                  advertiserName={myNickname}
                  key={`final-prev-${i}`}
                  density={density}
                  imageUrl={c.previewUrl || c.imageUrl}
                  headline={c.headline}
                />
              ))}
              {filledCreatives.length >= 2 ? (
                <p className="sam-text-helper text-sam-muted">
                  {t("mypage_ads_images_auto_slide", { count: filledCreatives.length })}
                </p>
              ) : null}
            </div>
          ) : showSample && density === "trade" ? (
            <FeedAdFramePreview
              advertiserName={myNickname}
              density={density}
              imageUrl={sample.path}
              headline={en ? sample.headlineEn : sample.headlineKo}
            />
          ) : (
            <p className="sam-text-helper text-sam-muted">
              {safeT("feed_ad_req_preview_empty")}
            </p>
          )}

          <dl
            className="mt-2 space-y-1 rounded-ui-rect border border-sam-border-soft p-3 sam-text-helper"
            data-testid="feed-ad-final-summary"
          >
            <div className="flex justify-between gap-2">
              <dt className="text-sam-muted">{t("mypage_ads_ad_area")}</dt>
              <dd className="font-medium">
                {domain === "trade" ? t("mypage_ads_trade") : t("mypage_ads_community")}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-sam-muted">{t("mypage_ads_placement")}</dt>
              <dd className="max-w-[60%] text-right font-medium">{targetSummary}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-sam-muted">{t("mypage_ads_images")}</dt>
              <dd className="font-medium">
                {filledCreatives.length > 0
                  ? t("mypage_ads_images_count", { count: filledCreatives.length })
                  : pixelLabel}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-sam-muted">{t("mypage_ads_destination")}</dt>
              <dd className="max-w-[60%] text-right font-medium">{destSummary}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-sam-muted">{t("mypage_ads_period")}</dt>
              <dd className="font-medium">
                {selected
                  ? t("mypage_ads_days", { n: selected.durationDays })
                  : "—"}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-sam-muted">{t("mypage_ads_use_point")}</dt>
              <dd className="font-medium">
                {selected ? formatMypagePoint(selected.pointCost, { lang: language }) : "—"}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-sam-muted">{t("mypage_ads_current_point")}</dt>
              <dd className="font-medium">
                {balance == null ? "—" : formatMypagePoint(balance, { lang: language })}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-sam-muted">{t("mypage_ads_after_submit")}</dt>
              <dd className="font-medium">
                {afterBalance == null ? "—" : formatMypagePoint(afterBalance, { lang: language })}
              </dd>
            </div>
            <p className="pt-1 text-sam-muted">
              {feedAdPlacementHumanLabel(placement, en ? "en" : "ko")}
            </p>
          </dl>

          <p className="sam-text-helper text-sam-muted">
            {safeT("feed_ad_req_hold_note")}
          </p>
        </section>

        {err ? (
          <p role="alert" className="rounded-ui-rect bg-sam-warning-soft px-3 py-2 sam-text-body-secondary text-sam-fg">
            {err}
          </p>
        ) : null}
      </div>

      {/* S46 T3 — 하단 고정 [광고 신청] (제출 방지: 진행 중 비활성+스피너, 계약 testid 유지) */}
      <MyStickyCta
        dirty={canSubmit}
        primary={{
          label: safeT("feed_ad_req_submit"),
          onPress: () => void submitGuard.run(() => submit()),
          loading: busy || submitGuard.pending,
          disabled: busy || submitGuard.pending,
          testId: "feed-ad-submit",
        }}
      />
    </MyScreen>
    </SupportContextProvider>
  );
}
