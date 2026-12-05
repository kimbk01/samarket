"use client";

import { OVERLAY_Z_CLASS } from "@/lib/ui/dibay-overlay-contract";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { CategoryWithSettings } from "@/lib/categories/types";
import {
  USED_CAR_FORM_YEAR_MIN,
  getUsedCarFormYearMax,
  findMileagePresetKeyForDigits,
  resolveUsedCarSellKeysFromStoredCarModel,
  labelForUsedCarBodyTypeKey,
} from "@/lib/trade/used-car-form-catalog";
import { isUsedCarTradeWriteSkin, resolveTradeWriteSkinKey } from "@/lib/trade/resolve-trade-write-skin-key";
import { UsedCarSellFields } from "./generic/UsedCarSellFields";
import { UsedCarBuyFields } from "./generic/UsedCarBuyFields";
import {
  GenericTradeWriteFields,
  validateAdaptedCompositionValues,
} from "./generic/GenericTradeWriteFields";
import { JobsExtendedWriteFields } from "./generic/JobsExtendedWriteFields";
import { ExchangeExtendedWriteFields } from "./generic/ExchangeExtendedWriteFields";
import { resolveTradeCompositionForCategory } from "@/lib/trade/category-form/resolve-for-category";
import {
  filterTradePersistMetaByComposition,
  resolveUsedCarWriteTradeMode,
} from "@/lib/trade/category-form/filter-persist-meta-by-composition";
import { applyTradeBehaviorAdapter } from "@/lib/trade/category-form/behavior-adapters";
import { tradeFieldAdminLabel } from "@/lib/trade/category-form/field-admin-labels";
import type { TradeFieldValueBag } from "@/lib/trade/category-form/field-value-bridge";
import type { MessageKey } from "@/lib/i18n/messages";
import { resolveWriteCategoryUILabel } from "@/lib/i18n/trade-category-label-i18n";

type TradeWriteTranslate = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** 중고차(차량) 연식 — DB·표시 모두 4자리 연도 */
function getUsedCarYearFieldError(
  raw: string,
  mode: "buy" | "sell",
  t: TradeWriteTranslate
): string | null {
  const digits = raw.replace(/\D/g, "").slice(0, 4);
  if (digits.length === 0) {
    return mode === "buy" ? t("trade_write_err_year_buy") : t("trade_write_err_year_sell");
  }
  if (digits.length < 4) {
    return t("trade_write_err_year_digits");
  }
  const y = parseInt(digits, 10);
  const max = getUsedCarFormYearMax();
  if (y < USED_CAR_FORM_YEAR_MIN || y > max) {
    return t("trade_write_err_year_range", { min: USED_CAR_FORM_YEAR_MIN, max });
  }
  return null;
}

/** 사진 업로드 실패 안내 — 너무 큰 사진은 원인을 바로 알려 준다 (TM-04) */
function tradeWriteUploadFailureMessage(
  t: ReturnType<typeof useI18n>["t"],
  results: UploadPostImageResult[]
): string {
  /** 가입 진행 중 거절 — 창과 같은 문장만 (F2 2026-11-27, 설계 C2 §5-3) */
  if (isRegistrationRequiredUploadFailure(results)) return registrationGuidanceMessage();
  const failure = firstPostImageUploadFailure(results);
  if (failure?.reason === "file_too_large") return t("trade_write_err_upload_too_large");
  const partial = t("trade_write_err_upload_partial", {
    total: results.length,
    uploaded: results.filter((r) => r.ok).length,
  });
  /** 서버 오류 원문(failure.message)은 붙이지 않는다 — 재감사 2026-11-27 */
  return partial;
}

/** 업로드 실패 확인창 — 제목 1문장 + 설명 (팝업 문구 표준 §3-8). 실패 사유는 서버 코드 → 화면 언어 문구로 설명 끝에 둔다 (재감사 2026-11-27). */
function tradeWriteUploadFailureDialog(
  t: ReturnType<typeof useI18n>["t"],
  results: UploadPostImageResult[]
): { title: string; description: string } {
  const failure = firstPostImageUploadFailure(results);
  if (failure?.reason === "file_too_large") {
    return { title: t("popup_upload_too_large_title"), description: t("popup_upload_too_large_desc") };
  }
  const title = t("popup_upload_partial_title", {
    total: results.length,
    uploaded: results.filter((r) => r.ok).length,
  });
  const desc = t("popup_upload_partial_desc");
  /** 가입 진행 중 거절 — 창과 같은 문장(F2 2026-11-27) */
  if (failure?.reason === "registration_required" && failure.message) {
    return { title, description: `${desc} ${failure.message}` };
  }
  const code = failure?.reason === "network" ? "network" : failure?.code;
  return { title, description: code ? `${desc} ${postImageUploadErrorText({ code }, t)}` : desc };
}

function buildTradeMeta(
  skinKey: string,
  v: {
    neighborhood: string;
    buildingName: string;
    estateType: string;
    dealType: string;
    deposit: string;
    monthly: string;
    managementFee: string;
    hasPremium: boolean;
    areaSqm: string;
    roomCount: string;
    bathroomCount: string;
    moveInDate: string;
    carModel: string;
    carYear: string;
    mileage: string;
    carTrade: "buy" | "sell" | null;
    usedCarBodyTypeKey: string;
    carHasAccident: boolean;
    transmission: string;
    fuelType: string;
    mileageCap: string;
    withDriver: boolean;
    pickupLocation: string;
    availableFrom: string;
    dailyPrice: string;
    salary: string;
    workPlace: string;
    workType: string;
    currency: string;
    exchangeRate: string;
  }
): Record<string, unknown> {
  if (skinKey === "real-estate") {
    const o: Record<string, unknown> = {};
    if (v.neighborhood.trim()) o.neighborhood = v.neighborhood.trim();
    if (v.buildingName.trim()) o.building_name = v.buildingName.trim();
    if (v.estateType.trim()) o.estate_type = v.estateType.trim();
    if (v.dealType.trim()) o.deal_type = v.dealType.trim();
    /**
     * 감사 R1 (2026-11-22): 보증금·월세·관리비·권리금은 「임대」 칸이다(behavior-adapters `adaptRealEstate`).
     * 「판매」로 바꾸면 화면에서 사라지므로 저장하지 않는다 — 수정 저장은 빠진 키를 null 로 보내 지운다
     * (`withClearedTradeWriteMetaKeys`).
     */
    if (realEstateDealPersistScope(v.dealType).rentFields) {
      if (v.deposit.trim()) o.deposit = v.deposit.trim();
      if (v.monthly.trim()) o.monthly = v.monthly.trim();
      if (v.managementFee.trim()) o.management_fee = v.managementFee.trim();
      if (v.hasPremium) o.has_premium = true;
    }
    if (v.areaSqm.trim()) o.size_sq = v.areaSqm.trim();
    if (v.roomCount.trim()) o.room_count = v.roomCount.trim();
    if (v.bathroomCount.trim()) o.bathroom_count = v.bathroomCount.trim();
    if (v.moveInDate.trim()) o.move_in_date = v.moveInDate.trim();
    return o;
  }
  if (skinKey === "used-car") {
    const o: Record<string, unknown> = {};
    if (v.carTrade === "buy" || v.carTrade === "sell") o.car_trade = v.carTrade;
    if (v.carTrade === "buy" && v.usedCarBodyTypeKey.trim()) o.car_body_type = v.usedCarBodyTypeKey.trim();
    if (v.carModel.trim()) o.car_model = v.carModel.trim();
      if (v.carTrade === "sell") {
      if (v.carYear.trim()) o.car_year = v.carYear.replace(/\D/g, "").slice(0, 4);
      const mileageDigits = v.mileage.replace(/,/g, "").replace(/\D/g, "");
      if (mileageDigits) o.mileage = mileageDigits;
      o.has_accident = v.carHasAccident === true;
      if (v.transmission.trim()) o.transmission = v.transmission.trim();
      if (v.fuelType.trim()) o.fuel_type = v.fuelType.trim();
    }
    if (v.carTrade === "buy" && v.carYear.trim()) {
      o.car_year_max = v.carYear.replace(/\D/g, "").slice(0, 4);
    }
    return o;
  }
  if (skinKey === "rent-car") {
    const o: Record<string, unknown> = {};
    if (v.carModel.trim()) o.car_model = v.carModel.trim();
    if (v.carYear.trim()) o.car_year = v.carYear.replace(/\D/g, "").slice(0, 4);
    if (v.transmission.trim()) o.transmission = v.transmission.trim();
    if (v.fuelType.trim()) o.fuel_type = v.fuelType.trim();
    if (v.deposit.trim()) o.deposit = v.deposit.trim();
    if (v.mileageCap.trim()) o.mileage_cap = v.mileageCap.replace(/,/g, "").replace(/\D/g, "");
    if (v.withDriver) o.with_driver = true;
    if (v.pickupLocation.trim()) o.pickup_location = v.pickupLocation.trim();
    if (v.availableFrom.trim()) o.available_from = v.availableFrom.trim();
    if (v.dailyPrice.trim()) o.daily_price = v.dailyPrice.trim();
    return o;
  }
  return {};
}
import { createPost } from "@/lib/posts/createPost";
import { registrationGuidanceMessage } from "@/lib/auth/registration-guidance-fetch-gate.client";
import { tradeWriteErrorText } from "@/lib/trade/trade-api-error-text";
import { tradeLifecycleHintKey, type TradeLifecycleStatus } from "@/lib/trade/trade-lifecycle-policy";
import { updateTradePostFromCreatePayload } from "@/lib/posts/updateTradePost";
import type { OwnerEditPostSnapshot, TradePolicyClient } from "@/lib/posts/owner-edit-post-snapshot";
import { hydrateTradeWriteFormFromSnapshot } from "@/lib/posts/apply-owner-snapshot-to-trade-write-form";
import { normalizeTradeChatCallPolicy, type TradeChatCallPolicy } from "@/lib/trade/trade-chat-call-policy";
import {
  firstPostImageUploadFailure,
  isRegistrationRequiredUploadFailure,
  uploadPostImagesDetailed,
  type UploadPostImageResult,
} from "@/lib/posts/uploadPostImages";
import {
  keepUploadedTradeWriteImages,
  mergeTradeWriteImageUrlsInOrder,
} from "@/lib/posts/trade-write-image-order";
import {
  JOBS_WRITE_CONDITIONAL_META_KEYS,
  TRADE_WRITE_SKIN_META_KEYS,
  withClearedTradeWriteMetaKeys,
  withExplicitTradeMetaClears,
} from "@/lib/trade/category-form/trade-write-owned-meta-keys";
import {
  realEstateDealPersistScope,
  sanitizeAreaSqmInput,
} from "@/lib/trade/category-form/real-estate-deal-persist-scope";
import { labelForTradeOption } from "@/lib/trade/category-form/option-catalogs";
import { getCategoryHref } from "@/lib/categories/getCategoryHref";
import { resolveAddressFlowEntryPath } from "@/lib/addresses/mypage-addresses-return-to";
import { getCurrentUser, getCurrentUserIdForDb } from "@/lib/auth/get-current-user";
import { requireAuthAction } from "@/lib/auth/require-auth-action";
import {
  ensureClientAccessOrRedirectAsync,
  isSignupIncompleteError,
  redirectForBlockedAction,
} from "@/lib/auth/client-access-flow";
import { getAppSettings } from "@/lib/app-settings";
import { getCurrencyUnitLabel, formatPriceInput } from "@/lib/utils/format";
import { REGIONS } from "@/lib/products/form-options";
import { formatTradePostPublicCity } from "@/lib/posts/trade-post-public-city";
import { WriteScreenTier1Sync } from "../WriteScreenTier1Sync";
import { useWriteScreenEmbeddedTier1 } from "../useWriteScreenEmbeddedTier1";
import { AutoGrowTextarea } from "../shared/AutoGrowTextarea";
import { ImageUploader, type ImageUploadItem } from "../shared/ImageUploader";
import { TradeFrequentPhrasesSheet } from "../shared/TradeFrequentPhrasesSheet";
import {
  TradeDefaultLocationBlock,
  type TradeWriteAddressSsotSnapshot,
} from "../shared/TradeDefaultLocationBlock";
import { SubmitButton, TRADE_WRITE_FORM_ID } from "../shared/SubmitButton";
import { WriteTradeTopicSection, resolveTradeWriteCategoryId } from "../shared/WriteTradeTopicSection";
import { consumeTradeWriteRestoreAfterAddressFlag, peekTradeWriteRestoreAfterAddressFlag, setTradeWriteRestoreAfterAddressFlag } from "@/lib/posts/trade-write-address-return-flag";
import {
  clearTradeMeetSpotPickResult,
  clearTradeMeetSpotSessionNavigationState,
  consumeTradeMeetSpotPickResult,
  peekTradeMeetSpotPickResult,
  prepareTradeMeetSpotMapNavigation,
} from "@/lib/posts/trade-meet-spot-pick-storage";
import {
  tradeMeetSpotFromClientFields,
  tradeMeetSpotFromMetaSnapshot,
  buildTradeMeetSpotMetaForPersist,
  type TradeMeetSpotValue,
} from "@/lib/posts/trade-meet-spot-types";
import { inferTradeRegionCityFromMeetSpot } from "@/lib/posts/infer-trade-region-from-meet-spot";
import { PHILIFE_FB_TEXTAREA_CLASS } from "@/lib/philife/philife-flat-ui-classes";
import {
  buildTradeWriteFormSessionDraft,
  clearTradeWriteFormSessionDraft,
  collectTradeWriteDraftLocalPhotoIds,
  collectTradeWriteStoredDraftLocalPhotoIds,
  readDraftImageRefsFromFields,
  readTradeWriteDraftImageRefs,
  readTradeWriteFormPersistedDraft,
  TRADE_WRITE_DRAFT_AUTOSAVE_DEBOUNCE_MS,
  tradeWriteBuiltDraftLooksFilled,
  tradeWriteSessionDraftLooksFilled,
  writeTradeWriteFormSessionDraft,
  type TradeWriteFormSessionDraftBuildArgs,
  type TradeWriteFormSessionDraftV1,
} from "@/lib/posts/trade-write-form-session-draft";
import {
  clearTradeWriteMeetSpotStaging,
  peekTradeWriteMeetSpotStaging,
  persistTradeWriteMeetSpotStaging,
  scheduleClearTradeWriteMeetSpotStaging,
} from "@/lib/posts/trade-write-meet-spot-staging";
import {
  peekExchangeWriteMeetSpotStaging,
  peekJobsWriteMeetSpotStaging,
} from "@/lib/posts/jobs-exchange-write-meet-spot-staging";
import {
  clearTradeWriteDraftPhotosForCategory,
  deleteTradeWriteDraftPhotos,
  loadTradeWriteDraftImageItems,
  stashTradeWriteDraftPhoto,
  sweepTradeWriteDraftPhotos,
} from "@/lib/posts/trade-write-draft-photo-store";
import { MobileDualActionBottomSheet } from "@/components/ui/MobileConfirmBottomSheet";
import {
  TRADE_WRITE_DRAFT_DISCARDED_EVENT,
  discardTradeWriteStashedDraft,
  type TradeWriteDraftDiscardedDetail,
} from "@/lib/posts/trade-write-exit-cleanup";
import { invalidateHomePostsCache } from "@/lib/posts/getPostsForHome";
import { APP_TRADE_WRITE_FORM_FB_STACK_CLASS } from "@/lib/ui/app-content-layout";
import {
  TRADE_WRITE_FB_SECTION,
  TRADE_WRITE_FB_BLOCK_TITLE,
  TRADE_WRITE_FB_CONTROL,
  TRADE_WRITE_FB_CONTROL_ROW,
  TRADE_WRITE_FB_FIELD_HEAD,
  TRADE_WRITE_FB_FIELD_LABEL,
} from "@/lib/ui/trade-write-fb-ui";
import { TRADE_WRITE_PILL_ACTIVE, TRADE_WRITE_PILL_IDLE } from "./trade-write-classes";
import { useTradeWriteSheetOptional } from "@/contexts/TradeWriteSheetContext";
import { isClientSignupComplete } from "@/lib/auth/client-signup-gate";
import { markTradeWriteSheetGateDeparture } from "@/lib/posts/trade-write-sheet-open-marker";
import {
  hrefTradeMeetSpotPick,
  markTradeWriteSkipPersistedDraftPromptAfterMeetSpot,
  peekTradeWriteSkipPersistedDraftPromptAfterMeetSpot,
  resolveTradeMeetSpotReturnTo,
  scheduleClearTradeWriteSkipPersistedDraftPromptAfterMeetSpot,
} from "@/lib/navigation/trade-meet-spot-return-to";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { postImageUploadErrorText } from "@/lib/posts/post-image-upload-error-text";
import { dibayAlert } from "@/components/ui/dibay-overlay";
import type {
  TradeExtendedWriteController,
  TradeWriteChromeSlots,
  TradeWriteChromeState,
} from "@/lib/trade/category-form/extended-write-controller";
import { JOB_DESCRIPTION_MAX, JOB_TITLE_MAX, type JobListingKind } from "@/lib/jobs/form-options";
import {
  TRADE_MEET_SPOT_SCROLL_ANCHOR_ID,
  consumeTradeMeetSpotFocusOnReturn,
  markTradeMeetSpotFocusOnReturn,
  persistTradeMeetSpotReturnScrollPosition,
  restoreTradeMeetSpotReturnScrollPosition,
  scrollTradeMeetSpotAnchorIntoView,
} from "@/lib/posts/trade-meet-spot-anchor-scroll";
import { translateBy } from "@/lib/i18n/translate-by";
import { normalizeTradePriceCurrency, type TradePriceCurrency } from "@/lib/trade/trade-price-currency";
import { useMasterDefaultTradePriceCurrency } from "@/lib/trade/use-master-trade-price-currency";
import { TradePriceCurrencyRadio } from "@/components/write/trade/TradePriceCurrencyRadio";
import { useReleaseDroppedBlobUrls } from "@/lib/media/use-release-dropped-blob-urls";
import {
  settleTradeWriteDraftPhotoRestore,
  useTradeWriteDraftPhotoRestoreGuard,
} from "@/lib/posts/use-trade-write-draft-photo-restore-guard";

interface TradeWriteFormProps {
  category: CategoryWithSettings;
  onSuccess: (postId: string) => void;
  onCancel: () => void;
  /** 거래 시트·폼 취소 확인용 — 의미 있는 초안 여부(복원 대기 포함) */
  onMeaningfulTradeDraftChange?: (has: boolean) => void;
  /** `/write?category=` 단일 화면 — 상위에서 1단·카테고리를 쓸 때 폼 내부 1단 숨김 */
  suppressTier1Chrome?: boolean;
  /** `/products/[id]/edit` — 기존 글 수정 */
  editPostId?: string;
  ownerEditSnapshot?: OwnerEditPostSnapshot;
  /** GET owner-edit `tradePolicy` */
  tradePolicy?: TradePolicyClient | null;
  /** UI-3: ROOT select lives in 품목정보, not a first-screen gate */
  rootTopicSelect?: ReactNode;
  /** Ungated chrome seed when ROOT is chosen after photo/title */
  listingChromeSeed?: {
    images: ImageUploadItem[];
    title: string;
    description: string;
    price?: string;
    /** D2: 주제 고르기 전 고른 「나눔하기」 — 중고거래(일반) 폼에서만 이어받음 */
    isFreeShare?: boolean;
  };
  /**
   * Admin taxonomy preview — same renderer, no createPost / update write.
   * DO NOT use on member write surfaces.
   */
  previewOnly?: boolean;
}

/** 품목 칸 id → 화면 오류 키 (저장 검사·오류 지우기가 같은 표 · 재감사 2026-11-04 B-8) */
const USED_CAR_ERROR_KEY: Record<string, string> = {
  car_trade: "usedCarTrade",
  make: "carModel",
  model: "carModel",
  year: "carYear",
  mileage: "mileage",
  body_type: "usedCarBodyType",
  price: "price",
  description: "description",
};
const RENT_CAR_ERROR_KEY: Record<string, string> = {
  make: "carModel",
  model: "carModel",
  year: "carYear",
  daily_price: "price",
  pickup_location: "pickup_location",
  description: "description",
};

export function TradeWriteForm(props: TradeWriteFormProps) {
  /**
   * Composition WRITE entry SSOT: TradeCategoryWriteForm enters here once.
   * Profile bodies (jobs/exchange) mount inside TradeMarketplaceWriteFormInner by composition.profileId.
   */
  return <TradeMarketplaceWriteForm {...props} />;
}

function TradeMarketplaceWriteForm(props: TradeWriteFormProps) {
  return <TradeMarketplaceWriteFormInner {...props} />;
}

function TradeMarketplaceWriteFormInner({
  category,
  onSuccess,
  onCancel,
  onMeaningfulTradeDraftChange,
  suppressTier1Chrome = false,
  editPostId,
  ownerEditSnapshot,
  tradePolicy = null,
  rootTopicSelect,
  listingChromeSeed,
  previewOnly = false,
}: TradeWriteFormProps) {
  const { t, language } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tradeWriteSheet = useTradeWriteSheetOptional();
  const tradeWriteSheetEpoch = tradeWriteSheet?.openEpoch ?? 0;
  const addressWriteSurfaceHref = useMemo(
    () =>
      resolveAddressFlowEntryPath(
        pathname ?? "",
        searchParams?.toString() ? `?${searchParams.toString()}` : ""
      ) || getCategoryHref(category),
    [pathname, searchParams, category]
  );
  const embeddedTier1 = useWriteScreenEmbeddedTier1();
  const categoryLabel = useMemo(
    () => resolveWriteCategoryUILabel(language, category),
    [language, category]
  );
  const appSettings = useMemo(() => getAppSettings(), []);
  const settings = category.settings;
  const hasPrice = settings?.has_price ?? true;
  const hasDirectDeal = settings?.has_direct_deal ?? true;
  const hasFreeShare = settings?.has_free_share ?? true;
  const maxProductImages = Math.max(1, appSettings.maxProductImages ?? 10);

  const [title, setTitle] = useState(() => listingChromeSeed?.title ?? "");
  const [description, setDescription] = useState(() => listingChromeSeed?.description ?? "");
  const [price, setPrice] = useState(() => listingChromeSeed?.price ?? "");
  /** D2: 시트에서 주제 고르기 전 누른 판매하기/나눔하기 — 중고거래(일반) 폼만 이어받는다(다른 주제는 이 줄이 없음) */
  const seededFreeShare =
    !editPostId &&
    listingChromeSeed?.isFreeShare === true &&
    resolveTradeWriteSkinKey(category.icon_key) === "general" &&
    hasFreeShare &&
    hasDirectDeal;
  const seededShareCategoryRef = useRef<string | null>(seededFreeShare ? category.id : null);
  const [isFreeShare, setIsFreeShare] = useState(seededFreeShare);
  /** 신규 글: 직거래 기본 — 나눔 선택 시 false 로 전환 */
  const [isDirectDeal, setIsDirectDeal] = useState(!seededFreeShare);
  const [region, setRegion] = useState("");
  const [city, setCity] = useState("");
  const [images, setImages] = useState<ImageUploadItem[]>(() => listingChromeSeed?.images ?? []);
  /**
   * P0-D Blob URL 주인 = 이 폼의 `images`. 부모 시트(WriteSheetFlowInner)가 넘긴 시드 사진 URL 은 「빌린 것」 —
   * 카테고리 전환으로 이 폼이 다시 마운트돼도 같은 시드를 쓰므로 여기서 해제하지 않는다(부모가 해제).
   */
  /**
   * GROUP 2-C (Owner 승인 2026-11-10) — 「새로 작성」은 예전 저장 초안만 버린다.
   * 주제 고르기 전 시트에서 넣은 입력(시드)은 마운트 때 값 그대로 되돌린다.
   */
  const [mountSeed] = useState(() => ({
    title: listingChromeSeed?.title ?? "",
    description: listingChromeSeed?.description ?? "",
    price: listingChromeSeed?.price ?? "",
    images: listingChromeSeed?.images ?? [],
    freeShare: seededFreeShare,
  }));
  const [borrowedSeedBlobUrls] = useState<ReadonlySet<string>>(
    () => new Set((listingChromeSeed?.images ?? []).map((i) => i.url).filter((u) => u.startsWith("blob:")))
  );
  useReleaseDroppedBlobUrls(
    images.map((i) => i.url),
    borrowedSeedBlobUrls
  );
  /** 기기 보관 사진(`localId`) — 보관이 끝난 시점의 최신 목록 확인용 */
  const imagesRef = useRef<ImageUploadItem[]>(images);
  useLayoutEffect(() => {
    imagesRef.current = images;
  }, [images]);
  /** 사진 보관 직후 — 디바운스 없이 초안 즉시 저장 */
  const photoStashFlushNowRef = useRef(false);
  const photoStashInFlightUrlsRef = useRef(new Set<string>());
  /** 초안 사진을 기기에서 불러오는 중 — 그동안 사진 없는 상태로 초안을 덮어쓰지 않는다 */
  const photoRestoreInFlightRef = useRef(false);
  const photoRestoreGuard = useTradeWriteDraftPhotoRestoreGuard();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  /** 자주 쓰는 문구 바텀시트 */
  const [frequentPhrasesOpen, setFrequentPhrasesOpen] = useState(false);
  const [descriptionAppend, setDescriptionAppend] = useState("");
  /** 거래 채팅 통화(메신저) — 판매자만 설정, 구매자에게 음성/영상 버튼 노출 */
  const [tradeChatCallPolicy, setTradeChatCallPolicy] = useState<TradeChatCallPolicy>("none");
  /** 일반 중고 — 거래 희망 장소(지도 선택, 주소록과 별도) */
  const [tradeMeetSpot, setTradeMeetSpot] = useState<TradeMeetSpotValue | null>(null);
  const [tradeAddressSsot, setTradeAddressSsot] = useState<TradeWriteAddressSsotSnapshot>({
    ready: false,
    missing: true,
    displayLine: null,
    regionId: "",
    cityId: "",
    tradeLguId: null,
    nationalStatus: "pending",
  });
  const coreLocked = Boolean(editPostId && tradePolicy && !tradePolicy.allowEditCore);
  /** 단계 안내 — 서버 문장(`tradePolicy.hint`) 대신 단계 코드로 키를 고른다 (재감사 2026-11-27) */
  const tradePolicyHintKey =
    tradePolicy?.hint && tradePolicy.lifecycleStatus
      ? tradeLifecycleHintKey(tradePolicy.lifecycleStatus as TradeLifecycleStatus)
      : null;
  const locationLocked = Boolean(
    editPostId && tradePolicy && tradePolicy.allowEditTradeLocation === false,
  );
  const showDescriptionAppend = Boolean(editPostId && tradePolicy?.allowAppendOnlyDescription);
  const skinKey = resolveTradeWriteSkinKey(category.icon_key);
  const isUsedCarSkin = skinKey === "used-car";
  const isRentCarSkin = skinKey === "rent-car";
  const tradeComposition = useMemo(
    () => resolveTradeCompositionForCategory(category),
    [category]
  );
  const compositionWriteFieldIds = useMemo(
    () => new Set(tradeComposition.fields.map((field) => field.id)),
    [tradeComposition]
  );
  const isJobsProfile = tradeComposition.profileId === "jobs";
  const isExchangeProfile = tradeComposition.profileId === "exchange";
  const isExtendedProfile = isJobsProfile || isExchangeProfile;
  const jobsControllerRef = useRef<TradeExtendedWriteController | null>(null);
  const exchangeControllerRef = useRef<TradeExtendedWriteController | null>(null);
  const [jobsSubmitting, setJobsSubmitting] = useState(false);
  const [exchangeSubmitting, setExchangeSubmitting] = useState(false);
  const registerJobsController = useCallback((controller: TradeExtendedWriteController | null) => {
    jobsControllerRef.current = controller;
  }, []);
  const registerExchangeController = useCallback((controller: TradeExtendedWriteController | null) => {
    exchangeControllerRef.current = controller;
  }, []);
  const [jobsListingKind, setJobsListingKind] = useState<JobListingKind>("hire");
  const [extendedChromeErrors, setExtendedChromeErrors] = useState<Record<string, string>>({});
  /**
   * D4 (Owner 2026-11-03): 저장 때 생긴 칸 오류를 그 칸을 고치면 바로 지운다 — 「내용을 입력해 주세요」가 입력 뒤에도 남던 결함.
   * 값이 바뀔 때만 실행(저장 버튼은 값을 바꾸지 않으므로 방금 생긴 오류는 그대로).
   */
  const clearFieldError = useCallback((key: string) => {
    const drop = (prev: Record<string, string>) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    };
    setErrors(drop);
    setExtendedChromeErrors(drop);
  }, []);
  useEffect(() => clearFieldError("title"), [title, clearFieldError]);
  useEffect(() => clearFieldError("description"), [description, clearFieldError]);
  useEffect(() => clearFieldError("price"), [price, clearFieldError]);
  useEffect(() => clearFieldError("images"), [images.length, clearFieldError]);
  useEffect(() => clearFieldError("location"), [tradeAddressSsot.tradeLguId, tradeAddressSsot.nationalStatus, clearFieldError]);
  /**
   * 중고차는 환전 폼과 같이 DB `has_location=false` 여도 거래 희망 장소·지도 플로우를 일반 중고와 동일하게 둔다.
   * (카테고리별 플래그만으로 블록이 숨겨지면 초안·픽 복귀가 동작하지 않음)
   */
  const hasLocation = isExtendedProfile || isUsedCarSkin || isRentCarSkin ? true : (settings?.has_location ?? true);
  /** 일반 제목 행·판매/나눔 — 부동산·중고차·렌터카는 전용 상단 필드 */
  const isGeneralTradeSkin = skinKey !== "real-estate" && skinKey !== "used-car" && skinKey !== "rent-car";

  // 거래 종류별 meta 필드
  const [neighborhood, setNeighborhood] = useState("");
  const [buildingName, setBuildingName] = useState("");
  const [estateType, setEstateType] = useState("");
  const [dealType, setDealType] = useState<"임대" | "판매">("임대");
  const [deposit, setDeposit] = useState("");
  const [monthly, setMonthly] = useState("");
  const [managementFee, setManagementFee] = useState("");
  const [hasPremium, setHasPremium] = useState(false);
  const [areaSqm, setAreaSqm] = useState("");
  const [roomCount, setRoomCount] = useState("");
  const [bathroomCount, setBathroomCount] = useState("");
  const [moveInDate, setMoveInDate] = useState("");
  const [carModel, setCarModel] = useState("");
  const [carYear, setCarYear] = useState("");
  const [mileage, setMileage] = useState("");
  /** 중고차: 삽니다(buy) / 팝니다(sell) — 신규 작성 기본은 팝니다 */
  const [usedCarTrade, setUsedCarTrade] = useState<"buy" | "sell" | null>(() =>
    isUsedCarTradeWriteSkin(category.icon_key) ? "sell" : null
  );
  const usedCarWriteTradeMode = useMemo(
    () =>
      isUsedCarSkin
        ? resolveUsedCarWriteTradeMode(compositionWriteFieldIds, usedCarTrade)
        : usedCarTrade,
    [isUsedCarSkin, compositionWriteFieldIds, usedCarTrade]
  );
  const [usedCarBrandKey, setUsedCarBrandKey] = useState("");
  const [usedCarModelKey, setUsedCarModelKey] = useState("");
  const [usedCarMileagePresetKey, setUsedCarMileagePresetKey] = useState("");
  /** 삽니다 — meta.car_body_type 키 */
  const [usedCarBodyTypeKey, setUsedCarBodyTypeKey] = useState("");
  const prevUsedCarTradeRef = useRef<"buy" | "sell" | null>(usedCarTrade);
  /** 팝니다: 사고 이력 있음 */
  const [carHasAccident, setCarHasAccident] = useState(false);
  const [transmission, setTransmission] = useState("");
  const [fuelType, setFuelType] = useState("");
  const [mileageCap, setMileageCap] = useState("");
  const [withDriver, setWithDriver] = useState(false);
  const [pickupLocation, setPickupLocation] = useState("");
  const [availableFrom, setAvailableFrom] = useState("");
  /** Dead path leftovers — Jobs/Exchange use dedicated forms; kept for draft hydrate shape only */
  const [salary, setSalary] = useState("");
  const [workPlace, setWorkPlace] = useState("");
  const [workType, setWorkType] = useState("");
  const [currency, setCurrency] = useState("");
  /**
   * 가격 통화 (한국 주소 지원 3단계) — 저장값(수정·임시저장) → 없으면 대표 주소 나라(한국 KRW · 그 밖 PHP).
   * 저장: meta.currency. 표시: `resolveTradePostCurrency`.
   */
  const masterDefaultCurrency = useMasterDefaultTradePriceCurrency();
  /**
   * 수정: 통화가 저장되지 않은 예전 글은 앱 기본 통화로 보이고(대표 주소 나라로 바꾸지 않음), 회원이 고르지 않으면 저장하지 않는다
   * (감사 2026-11-10: 한국 대표 회원이 예전 ₱ 글을 고치면 ₩ 로 바뀌던 결함).
   */
  const priceCurrency: TradePriceCurrency =
    normalizeTradePriceCurrency(currency) ??
    (editPostId ? normalizeTradePriceCurrency(appSettings.defaultCurrency) ?? "PHP" : masterDefaultCurrency);
  const writePriceCurrency = !editPostId || normalizeTradePriceCurrency(currency) != null;
  const currencyUnit = getCurrencyUnitLabel(priceCurrency, language);
  const [exchangeRate, setExchangeRate] = useState("");
  const [tradeTopicChildId, setTradeTopicChildId] = useState("");

  const realEstateAdaptedFields = useMemo(() => {
    if (skinKey !== "real-estate") return [];
    return applyTradeBehaviorAdapter(tradeComposition, { dealType });
  }, [skinKey, tradeComposition, dealType]);
  const usedCarAdaptedFields = useMemo(() => {
    if (skinKey !== "used-car") return [];
    return applyTradeBehaviorAdapter(tradeComposition, { carTrade: usedCarTrade });
  }, [skinKey, tradeComposition, usedCarTrade]);
  const rentCarAdaptedFields = useMemo(() => {
    if (skinKey !== "rent-car") return [];
    return applyTradeBehaviorAdapter(tradeComposition, {});
  }, [skinKey, tradeComposition]);
  const generalAdaptedFields = useMemo(() => {
    if (skinKey === "real-estate" || skinKey === "used-car" || skinKey === "rent-car") return [];
    return applyTradeBehaviorAdapter(tradeComposition, {});
  }, [skinKey, tradeComposition]);
  /**
   * 거래 I W-2 (2026-10-28): 사진 필수 = 주제 구성의 `images` 필드 required(중고거래·중고차·부동산·렌터카 true,
   * 일자리·환전 false) + 행동 규칙(중고차 「삽니다」는 false). 서버(`create`·`owner-trade-update`)도 같은 기준.
   */
  const tradeWriteImagesRequired = useMemo(() => {
    const adapted =
      skinKey === "used-car"
        ? usedCarAdaptedFields
        : skinKey === "real-estate"
          ? realEstateAdaptedFields
          : skinKey === "rent-car"
            ? rentCarAdaptedFields
            : generalAdaptedFields;
    const field = adapted.find((f) => f.id === "images");
    return Boolean(field && field.visible && field.effectiveRequired);
  }, [skinKey, usedCarAdaptedFields, realEstateAdaptedFields, rentCarAdaptedFields, generalAdaptedFields]);
  const realEstateFieldValues = useMemo((): TradeFieldValueBag => {
    if (skinKey !== "real-estate") return {};
    return {
      deal_type: dealType,
      estate_type: estateType,
      price,
      deposit,
      monthly,
      management_fee: managementFee,
      has_premium: hasPremium,
      floor_area: areaSqm,
      bedrooms: roomCount,
      bathrooms: bathroomCount,
      move_in_date: moveInDate,
      neighborhood,
      building_name: buildingName,
    };
  }, [
    skinKey,
    dealType,
    estateType,
    price,
    deposit,
    monthly,
    managementFee,
    hasPremium,
    areaSqm,
    roomCount,
    bathroomCount,
    moveInDate,
    neighborhood,
    buildingName,
  ]);
  const usedCarFieldValues = useMemo((): TradeFieldValueBag => {
    if (skinKey !== "used-car") return {};
    return {
      car_trade: usedCarTrade ?? "",
      make: carModel,
      model: carModel,
      year: carYear,
      mileage,
      body_type: usedCarBodyTypeKey,
      has_accident: carHasAccident,
      transmission,
      fuel_type: fuelType,
      price,
      title,
      description,
    };
  }, [
    skinKey,
    usedCarTrade,
    carModel,
    carYear,
    mileage,
    usedCarBodyTypeKey,
    carHasAccident,
    transmission,
    fuelType,
    price,
    title,
    description,
  ]);
  const generalFieldValues = useMemo((): TradeFieldValueBag => {
    if (skinKey === "real-estate" || skinKey === "used-car" || skinKey === "rent-car") return {};
    return {
      title,
      price,
      description,
      is_free_share: isFreeShare,
      is_price_offer: false,
    };
  }, [skinKey, title, price, description, isFreeShare]);
  const rentCarFieldValues = useMemo((): TradeFieldValueBag => {
    if (skinKey !== "rent-car") return {};
    return {
      make: carModel,
      model: carModel,
      year: carYear,
      daily_price: price,
      mileage_cap: mileageCap,
      with_driver: withDriver,
      deposit,
      pickup_location: pickupLocation,
      available_from: availableFrom,
      transmission,
      fuel_type: fuelType,
      description,
    };
  }, [
    skinKey,
    carModel,
    carYear,
    price,
    mileageCap,
    withDriver,
    deposit,
    pickupLocation,
    availableFrom,
    transmission,
    fuelType,
    description,
  ]);
  /**
   * 재감사 B-8: 품목 칸(부동산·중고차·렌터카·일반)을 고치면 그 칸 오류를 지운다 — D4 는 제목·내용·가격·사진·위치만 지웠다.
   * 바뀐 칸 id 와 화면 오류 키(위 표) 둘 다 지운다. 값이 바뀔 때만(저장 직후 생긴 오류는 그대로).
   */
  const compositionValuesForErrors =
    skinKey === "real-estate"
      ? realEstateFieldValues
      : skinKey === "used-car"
        ? usedCarFieldValues
        : skinKey === "rent-car"
          ? rentCarFieldValues
          : generalFieldValues;
  const prevCompositionValuesRef = useRef<TradeFieldValueBag | null>(null);
  useEffect(() => {
    const prev = prevCompositionValuesRef.current;
    prevCompositionValuesRef.current = compositionValuesForErrors;
    if (!prev || prev === compositionValuesForErrors) return;
    const keyMap = skinKey === "used-car" ? USED_CAR_ERROR_KEY : skinKey === "rent-car" ? RENT_CAR_ERROR_KEY : null;
    for (const id of Object.keys(compositionValuesForErrors)) {
      if (prev[id] === compositionValuesForErrors[id]) continue;
      clearFieldError(id);
      const mapped = keyMap?.[id];
      if (mapped) clearFieldError(mapped);
    }
  }, [compositionValuesForErrors, skinKey, clearFieldError]);
  const onRentCarCompositionChange = useCallback((fieldId: string, value: string | boolean) => {
    switch (fieldId) {
      case "daily_price":
        setPrice(String(value));
        break;
      case "mileage_cap":
        setMileageCap(String(value));
        break;
      case "with_driver":
        setWithDriver(value === true);
        break;
      case "deposit":
        setDeposit(String(value));
        break;
      case "pickup_location":
        setPickupLocation(String(value));
        break;
      case "available_from":
        setAvailableFrom(String(value));
        break;
      case "transmission":
        setTransmission(String(value));
        break;
      case "fuel_type":
        setFuelType(String(value));
        break;
      default:
        break;
    }
  }, []);
  const onRealEstateCompositionChange = useCallback((fieldId: string, value: string | boolean) => {
    switch (fieldId) {
      case "deal_type":
        setDealType(value === "판매" ? "판매" : "임대");
        break;
      case "estate_type":
        setEstateType(String(value));
        break;
      case "price":
        setPrice(String(value));
        break;
      case "deposit":
        setDeposit(String(value));
        break;
      case "monthly":
        setMonthly(String(value));
        break;
      case "management_fee":
        setManagementFee(String(value));
        break;
      case "has_premium":
        setHasPremium(value === true);
        break;
      case "floor_area":
        /** 감사 R7 (2026-11-22): 면적은 숫자(소수 한 자리까지)만 — 이전: 아무 글자나 저장됐다 */
        setAreaSqm(sanitizeAreaSqmInput(String(value)));
        break;
      case "bedrooms":
        setRoomCount(String(value).replace(/[^0-9]/g, ""));
        break;
      case "bathrooms":
        setBathroomCount(String(value).replace(/[^0-9]/g, ""));
        break;
      case "move_in_date":
        setMoveInDate(String(value));
        break;
      case "neighborhood":
        setNeighborhood(String(value));
        break;
      case "building_name":
        setBuildingName(String(value));
        break;
      default:
        break;
    }
  }, []);

  const prevWriteCategoryIdRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = prevWriteCategoryIdRef.current;
    prevWriteCategoryIdRef.current = category.id;
    if (prev === null) return;
    if (prev === category.id) return;
    setTradeTopicChildId("");
    if (!editPostId) setTradeChatCallPolicy("none");
  }, [category.id, editPostId]);

  const effectiveTradeRegionId = useMemo(() => {
    return region.trim();
  }, [region]);

  const effectiveTradeCityId = useMemo(() => {
    return city.trim();
  }, [city]);

  /** 신규 작성: 카테고리 바뀔 때마다 직거래·나눔 기본값(직거래 우선) — 수정 모드는 스냅샷이 덮어씀 */
  useEffect(() => {
    if (editPostId) return;
    if (isUsedCarSkin) return;
    /** 시트에서 넘겨받은 값은 처음 그 주제에서는 유지 */
    if (seededShareCategoryRef.current === category.id) return;
    setIsFreeShare(false);
    setIsDirectDeal(true);
  }, [category.id, editPostId, isUsedCarSkin]);

  /** 중고차로 들어올 때(또는 카테고리 전환) 미선택이면 팝니다 기본 */
  useEffect(() => {
    if (editPostId) return;
    if (!isUsedCarSkin) return;
    setUsedCarTrade((prev) => (prev === null ? "sell" : prev));
  }, [category.id, editPostId, isUsedCarSkin]);

  /** 렌터카: 저장된 car_model 문자열 → 브랜드/모델 키 복원 */
  useEffect(() => {
    if (!isRentCarSkin) return;
    const r = resolveUsedCarSellKeysFromStoredCarModel(carModel);
    setUsedCarBrandKey(r.brandKey);
    setUsedCarModelKey(r.modelKey);
  }, [isRentCarSkin, carModel]);

  /** 카테고리 설정상 한쪽만 허용일 때 상태 정합 */
  useEffect(() => {
    if (isUsedCarSkin) return;
    if (!hasFreeShare && hasDirectDeal) {
      setIsFreeShare(false);
      setIsDirectDeal(true);
    } else if (hasFreeShare && !hasDirectDeal) {
      setIsFreeShare(true);
      setIsDirectDeal(false);
    }
  }, [hasFreeShare, hasDirectDeal, isUsedCarSkin]);

  useEffect(() => {
    if (!isUsedCarSkin) return;
    const prev = prevUsedCarTradeRef.current;
    prevUsedCarTradeRef.current = usedCarTrade;
    if (usedCarTrade !== "sell") return;
    if (prev === "sell") return;
    const r = resolveUsedCarSellKeysFromStoredCarModel(carModel);
    setUsedCarBrandKey(r.brandKey);
    setUsedCarModelKey(r.modelKey);
    const md = mileage.replace(/\D/g, "");
    setUsedCarMileagePresetKey(md ? findMileagePresetKeyForDigits(md) : "");
  }, [isUsedCarSkin, usedCarTrade, carModel, mileage]);

  useEffect(() => {
    if (!isUsedCarSkin) return;
    if (usedCarTrade !== "buy") setUsedCarBodyTypeKey("");
  }, [isUsedCarSkin, usedCarTrade]);

  useEffect(() => {
    if (isUsedCarSkin) return;
    setUsedCarBrandKey("");
    setUsedCarModelKey("");
    setUsedCarMileagePresetKey("");
  }, [isUsedCarSkin]);

  const syncTradeRegionCity = useCallback((rid: string, cid: string) => {
    setRegion(rid);
    setCity(cid);
  }, []);

  const applyMeetSpotPick = useCallback((next: TradeMeetSpotValue) => {
    setTradeMeetSpot(next);
    const loc = inferTradeRegionCityFromMeetSpot(next);
    if (loc) syncTradeRegionCity(loc.regionId, loc.cityId);
  }, [syncTradeRegionCity]);

  const tradeDraftFlushRef = useRef<TradeWriteFormSessionDraftBuildArgs | null>(null);
  /** 확인 나가기·카테고리 이탈 등으로 저장소를 비운 뒤, 언마운트·디바운스 전에 재저장 방지 */
  const suppressDraftPersistenceRef = useRef(false);
  /** 글 등록·수정 성공 직후 — 폼 state는 아직 남아도 상위 blockingDraft 를 즉시 내림 */
  const [tradeWriteSucceededClearBlocking, setTradeWriteSucceededClearBlocking] = useState(false);

  const [draftResumeGate, setDraftResumeGate] = useState<"pending_choice" | "ready">("ready");
  const [resumeDraftSnapshot, setResumeDraftSnapshot] = useState<TradeWriteFormSessionDraftV1 | null>(null);

  const applyPersistedDraft = useCallback((d: TradeWriteFormSessionDraftV1) => {
    setTitle(d.title ?? "");
    setDescription(d.description ?? "");
    setPrice(d.price ?? "");
    setRegion(d.region ?? "");
    setCity(d.city ?? "");
    const isPhotoRestoreCurrent = photoRestoreGuard.begin();
    const refs =
      isUsedCarTradeWriteSkin(d.skinKey) && d.usedCarTrade === "buy" ? [] : readTradeWriteDraftImageRefs(d);
    const localIds = refs.flatMap((r) => ("localId" in r ? [r.localId] : []));
    if (localIds.length === 0) {
      photoRestoreInFlightRef.current = false;
      setImages(refs.flatMap((r) => ("url" in r ? [{ url: r.url }] : [])));
    } else {
      /** 기기 보관 사진을 불러온 뒤 원래 순서로 한 번에 적용 — 사라진 사진은 건너뜀 */
      photoRestoreInFlightRef.current = true;
      void loadTradeWriteDraftImageItems(d.categoryId, refs).then((next) => {
        // P0-D: 버려지는 결과(새 복원·초기화·화면 닫힘)의 URL 은 가드가 해제 — 목록에 안 들어가 주인 훅이 모른다.
        settleTradeWriteDraftPhotoRestore(isPhotoRestoreCurrent, next, (restored) => {
          photoRestoreInFlightRef.current = false;
          setImages(restored);
        });
      });
    }
    setIsFreeShare(d.isFreeShare === true);
    setIsDirectDeal(d.isDirectDeal !== false);
    setTradeTopicChildId(d.tradeTopicChildId ?? "");
    setNeighborhood(d.neighborhood ?? "");
    setBuildingName(d.buildingName ?? "");
    setEstateType(d.estateType ?? "");
    setDealType(d.dealType === "판매" ? "판매" : "임대");
    setDeposit(d.deposit ?? "");
    setMonthly(d.monthly ?? "");
    setManagementFee(d.managementFee ?? "");
    setHasPremium(d.hasPremium === true);
    setAreaSqm(d.areaSqm ?? "");
    setRoomCount(d.roomCount ?? "");
    setBathroomCount(d.bathroomCount ?? "");
    setMoveInDate(d.moveInDate ?? "");
    setCarModel(d.carModel ?? "");
    setCarYear(d.carYear ?? "");
    setMileage(d.mileage ?? "");
    const draftUsedCarSell = isUsedCarTradeWriteSkin(d.skinKey) && d.usedCarTrade === "sell";
    const draftUsedCarBuy = isUsedCarTradeWriteSkin(d.skinKey) && d.usedCarTrade === "buy";
    if (draftUsedCarSell) {
      setUsedCarBodyTypeKey("");
      if ((d.usedCarBrandKey ?? "").trim()) {
        setUsedCarBrandKey(d.usedCarBrandKey!.trim());
        setUsedCarModelKey((d.usedCarModelKey ?? "").trim());
      } else {
        const r = resolveUsedCarSellKeysFromStoredCarModel(d.carModel ?? "");
        setUsedCarBrandKey(r.brandKey);
        setUsedCarModelKey(r.modelKey);
      }
      if ((d.usedCarMileagePresetKey ?? "").trim()) {
        setUsedCarMileagePresetKey(d.usedCarMileagePresetKey!.trim());
      } else {
        const md = (d.mileage ?? "").replace(/\D/g, "");
        setUsedCarMileagePresetKey(md ? findMileagePresetKeyForDigits(md) : "");
      }
    } else if (draftUsedCarBuy) {
      setUsedCarBrandKey("");
      setUsedCarModelKey("");
      setUsedCarMileagePresetKey("");
      setUsedCarBodyTypeKey((d.usedCarBodyTypeKey ?? "").trim());
    } else {
      setUsedCarBrandKey("");
      setUsedCarModelKey("");
      setUsedCarMileagePresetKey("");
      setUsedCarBodyTypeKey("");
    }
    setUsedCarTrade(d.usedCarTrade === "buy" || d.usedCarTrade === "sell" ? d.usedCarTrade : null);
    setCarHasAccident(d.carHasAccident === true);
    setSalary(d.salary ?? "");
    setWorkPlace(d.workPlace ?? "");
    setWorkType(d.workType ?? "");
    setCurrency(d.currency ?? "");
    setExchangeRate(d.exchangeRate ?? "");
    setTradeChatCallPolicy(normalizeTradeChatCallPolicy(d.tradeChatCallPolicy));
    setDescriptionAppend(d.descriptionAppend ?? "");
    setTradeMeetSpot(tradeMeetSpotFromClientFields(d.tradeMeetSpot));
  }, [photoRestoreGuard]);

  /** 주소 관리·지도 복귀 시 즉시 복원 · 진짜 이탈 초안만 이어쓰기 확인 */
  useLayoutEffect(() => {
    if (isExtendedProfile) {
      setResumeDraftSnapshot(null);
      setDraftResumeGate("ready");
      return;
    }
    if (editPostId) return;
    const skipDraftPrompt = peekTradeWriteSkipPersistedDraftPromptAfterMeetSpot();
    const shouldRestore = peekTradeWriteRestoreAfterAddressFlag(category.id);
    const hasMeetSpotReturn = peekTradeMeetSpotPickResult() != null;
    const stagedForSubflow = peekTradeWriteMeetSpotStaging(category.id);
    if (skipDraftPrompt || shouldRestore || hasMeetSpotReturn || stagedForSubflow) {
      const staged = stagedForSubflow ?? peekTradeWriteMeetSpotStaging(category.id);
      if (staged) {
        applyPersistedDraft(staged);
        /** 적용한 스냅샷을 최신 초안으로 남기고 스테이징은 비운다 — 다음 진입에서 오래된 스냅샷이 덮지 않게 */
        writeTradeWriteFormSessionDraft(staged);
        scheduleClearTradeWriteMeetSpotStaging(category.id);
      } else {
        const d = readTradeWriteFormPersistedDraft(category.id);
        if (d) applyPersistedDraft(d);
      }
      if (peekTradeWriteRestoreAfterAddressFlag(category.id)) {
        consumeTradeWriteRestoreAfterAddressFlag(category.id);
      }
      setResumeDraftSnapshot(null);
      setDraftResumeGate("ready");
      if (skipDraftPrompt) {
        scheduleClearTradeWriteSkipPersistedDraftPromptAfterMeetSpot();
      }
      return;
    }
    const d = readTradeWriteFormPersistedDraft(category.id);
    if (!d) {
      setResumeDraftSnapshot(null);
      setDraftResumeGate("ready");
      return;
    }
    /** 세션·로컬에 남아 있으면 무조건 이어쓰기 선택지 — 마운트 시 지우지 않음(나가기 유지·카테고리 재선택 흐름과 동일) */
    setResumeDraftSnapshot(d);
    setDraftResumeGate("pending_choice");
  }, [isExtendedProfile, editPostId, category.id, applyPersistedDraft, pathname, tradeWriteSheetEpoch]);

  useEffect(() => {
    suppressDraftPersistenceRef.current = false;
    setTradeWriteSucceededClearBlocking(false);
  }, [category.id]);

  const assembleTradeWriteFlushPayload = useCallback(
    (workingImages: ImageUploadItem[]): TradeWriteFormSessionDraftBuildArgs => ({
      categoryId: category.id,
      skinKey,
      title,
      description,
      price,
      region,
      city,
      images: workingImages,
      isFreeShare,
      isPriceOfferEnabled: false,
      isDirectDeal,
      tradeTopicChildId,
      neighborhood,
      buildingName,
      estateType,
      dealType,
      deposit,
      monthly,
      managementFee,
      hasPremium,
      areaSqm,
      roomCount,
      bathroomCount,
      moveInDate,
      carModel,
      carYear,
      mileage,
      usedCarTrade,
      carHasAccident,
      salary,
      workPlace,
      workType,
      currency,
      exchangeRate,
      tradeChatCallPolicy,
      descriptionAppend,
      tradeMeetSpot,
      usedCarBrandKey,
      usedCarModelKey,
      usedCarMileagePresetKey,
      usedCarBodyTypeKey,
    }),
    [
      category.id,
      skinKey,
      title,
      description,
      price,
      region,
      city,
      isFreeShare,
      isDirectDeal,
      tradeTopicChildId,
      neighborhood,
      buildingName,
      estateType,
      dealType,
      deposit,
      monthly,
      managementFee,
      hasPremium,
      areaSqm,
      roomCount,
      bathroomCount,
      moveInDate,
      carModel,
      carYear,
      mileage,
      usedCarTrade,
      carHasAccident,
      salary,
      workPlace,
      workType,
      currency,
      exchangeRate,
      tradeChatCallPolicy,
      descriptionAppend,
      tradeMeetSpot,
      usedCarBrandKey,
      usedCarModelKey,
      usedCarMileagePresetKey,
      usedCarBodyTypeKey,
    ]
  );

  /** 미업로드 사진을 스토리지에 올린 뒤 URL 목록으로 맞춘다 — 초안·나가기 스냅샷 공통 */
  const uploadPendingTradeWriteImages = useCallback(async (): Promise<ImageUploadItem[]> => {
    const user = getCurrentUser();
    let workingImages = [...images];
    const files = workingImages.map((x) => x.file).filter((f): f is File => !!f);
    if (files.length === 0) return workingImages;
    if (!user?.id) {
      await dibayAlert({ title: t("popup_login_required_title"), description: t("popup_login_required_desc") });
      throw new Error("no-user");
    }
    const results = await uploadPostImagesDetailed(files);
    const uploaded = results.flatMap((r) => (r.ok ? [r.url] : []));
    if (uploaded.length !== files.length) {
      /** 가입 진행 중 거절은 「가입 이어하기」 창이 이미 떠 있다 — 실패 확인창을 겹치지 않는다 (F2) */
      if (!isRegistrationRequiredUploadFailure(results)) await dibayAlert(tradeWriteUploadFailureDialog(t, results));
      throw new Error("partial-upload");
    }
    let idx = 0;
    workingImages = workingImages.map((item) => {
      if (item.file) {
        const url = uploaded[idx++];
        return url ? { url } : item;
      }
      return item;
    });
    setImages(workingImages);
    return workingImages;
  }, [images]);

  const meaningfulTradeDraftForSheet = useMemo(() => {
    if (editPostId) return false;
    if (tradeWriteSucceededClearBlocking) return false;
    if (draftResumeGate === "pending_choice") return true;
    const flushPayload = assembleTradeWriteFlushPayload(images);
    return tradeWriteSessionDraftLooksFilled(flushPayload);
  }, [
    editPostId,
    draftResumeGate,
    category.id,
    skinKey,
    title,
    description,
    price,
    region,
    city,
    images,
    isFreeShare,
    isDirectDeal,
    tradeTopicChildId,
    neighborhood,
    buildingName,
    estateType,
    dealType,
    deposit,
    monthly,
    managementFee,
    hasPremium,
    areaSqm,
    roomCount,
    bathroomCount,
    moveInDate,
    carModel,
    carYear,
    mileage,
    usedCarTrade,
    usedCarBodyTypeKey,
    carHasAccident,
    salary,
    workPlace,
    workType,
    currency,
    exchangeRate,
    tradeChatCallPolicy,
    descriptionAppend,
    tradeMeetSpot,
    usedCarBrandKey,
    usedCarModelKey,
    usedCarMileagePresetKey,
    tradeWriteSucceededClearBlocking,
    assembleTradeWriteFlushPayload,
  ]);

  useEffect(() => {
    if (!onMeaningfulTradeDraftChange || isExtendedProfile) return;
    onMeaningfulTradeDraftChange(meaningfulTradeDraftForSheet);
    return () => onMeaningfulTradeDraftChange(false);
  }, [isExtendedProfile, meaningfulTradeDraftForSheet, onMeaningfulTradeDraftChange]);

  const handleResumePersistedDraft = useCallback(() => {
    if (!resumeDraftSnapshot) return;
    applyPersistedDraft(resumeDraftSnapshot);
    setResumeDraftSnapshot(null);
    setDraftResumeGate("ready");
  }, [resumeDraftSnapshot, applyPersistedDraft]);

  /**
   * 일반형 사진 변경 — 화면은 즉시 반영하고, 업로드 전 File 은 기기에 보관해 `localId` 를 붙인다.
   * 목록에서 빠진 사진(삭제·편집기 교체)의 보관본은 지운다. 수정·미리보기는 초안이 없으므로 보관하지 않는다.
   */
  const handleImagesChange = useCallback(
    (next: ImageUploadItem[]) => {
      setImages(next);
      if (editPostId || previewOnly) return;
      const nextIds = new Set(next.flatMap((x) => (x.localId ? [x.localId] : [])));
      const removed = images.flatMap((x) => (x.localId && !nextIds.has(x.localId) ? [x.localId] : []));
      if (removed.length > 0) void deleteTradeWriteDraftPhotos(removed);
      const inFlight = photoStashInFlightUrlsRef.current;
      const pending = next.filter((x) => x.file && !x.localId && !inFlight.has(x.url));
      if (pending.length === 0) return;
      for (const item of pending) inFlight.add(item.url);
      const categoryId = category.id;
      void (async () => {
        /** 한 장씩 — 큰 원본 여러 장을 동시에 쓰지 않는다 */
        for (const item of pending) {
          const localId = await stashTradeWriteDraftPhoto(categoryId, item.file!);
          inFlight.delete(item.url);
          if (!localId) continue;
          if (!imagesRef.current.some((x) => x.url === item.url && !x.localId)) {
            void deleteTradeWriteDraftPhotos([localId]);
            continue;
          }
          photoStashFlushNowRef.current = true;
          setImages((cur) => cur.map((x) => (x.url === item.url && !x.localId ? { ...x, localId } : x)));
        }
      })();
    },
    [images, editPostId, previewOnly, category.id]
  );

  /** 폼 마운트 1회 — 초안이 참조하지 않는 기기 보관 사진·다른 계정 사진 정리 */
  useEffect(() => {
    if (editPostId || previewOnly) return;
    const startedAt = Date.now();
    /** 일자리·환전은 자기 스테이징이 참조하는 사진만 보존 (D11) */
    const extendedStaged = isJobsProfile
      ? peekJobsWriteMeetSpotStaging(category.id)
      : isExchangeProfile
        ? peekExchangeWriteMeetSpotStaging(category.id)
        : null;
    const keep = new Set(
      isExtendedProfile
        ? extendedStaged
          ? readDraftImageRefsFromFields(extendedStaged).flatMap((r) => ("localId" in r ? [r.localId] : []))
          : []
        : [
            ...collectTradeWriteStoredDraftLocalPhotoIds(category.id),
            ...collectTradeWriteDraftLocalPhotoIds(peekTradeWriteMeetSpotStaging(category.id)),
          ]
    );
    void sweepTradeWriteDraftPhotos(category.id, keep, startedAt);
  }, [category.id, editPostId, previewOnly, isExtendedProfile, isJobsProfile, isExchangeProfile]);

  const sessionDraftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * 「새로 작성」— 저장소 비운 뒤 폼도 비움. 스토리지만 비우면 나가기 스냅샷이 메모리의 이미지·글로 초안을 다시 씀.
   * 단 주제 고르기 전 입력(mountSeed: 사진·제목·가격·설명·나눔)은 지우지 않고 그 값으로 되돌린다 (GROUP 2-C).
   */
  const handleDiscardPersistedDraft = useCallback(() => {
    if (editPostId) return;
    discardTradeWriteStashedDraft(category.id);
    tradeDraftFlushRef.current = null;
    suppressDraftPersistenceRef.current = false;

    setResumeDraftSnapshot(null);
    setDraftResumeGate("ready");

    setTitle(mountSeed.title);
    setDescription(mountSeed.description);
    setPrice(mountSeed.price);
    photoRestoreGuard.invalidate();
    photoRestoreInFlightRef.current = false;
    setImages(mountSeed.images);
    setErrors({});
    setDescriptionAppend("");
    setTradeChatCallPolicy("none");
    setTradeMeetSpot(null);
    setTradeTopicChildId("");
    setNeighborhood("");
    setBuildingName("");
    setEstateType("");
    setDealType("임대");
    setDeposit("");
    setMonthly("");
    setManagementFee("");
    setHasPremium(false);
    setAreaSqm("");
    setRoomCount("");
    setBathroomCount("");
    setMoveInDate("");
    setCarModel("");
    setCarYear("");
    setMileage("");
    setUsedCarBrandKey("");
    setUsedCarModelKey("");
    setUsedCarMileagePresetKey("");
    setUsedCarBodyTypeKey("");
    setUsedCarTrade(isUsedCarSkin ? "sell" : null);
    setCarHasAccident(false);
    setTransmission("");
    setFuelType("");
    setSalary("");
    setWorkPlace("");
    setWorkType("");
    setCurrency("");
    setExchangeRate("");
    setRegion("");
    setCity("");
    if (!isUsedCarSkin) {
      if (mountSeed.freeShare) {
        setIsFreeShare(true);
        setIsDirectDeal(false);
      } else if (!hasFreeShare && hasDirectDeal) {
        setIsFreeShare(false);
        setIsDirectDeal(true);
      } else if (hasFreeShare && !hasDirectDeal) {
        setIsFreeShare(true);
        setIsDirectDeal(false);
      } else {
        setIsFreeShare(false);
        setIsDirectDeal(true);
      }
    }
  }, [category.id, editPostId, hasDirectDeal, hasFreeShare, isUsedCarSkin, mountSeed, photoRestoreGuard]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<TradeWriteDraftDiscardedDetail>).detail;
      if (!detail?.categoryId || detail.categoryId !== category.id) return;
      suppressDraftPersistenceRef.current = true;
      tradeDraftFlushRef.current = null;
      if (sessionDraftTimerRef.current) {
        clearTimeout(sessionDraftTimerRef.current);
        sessionDraftTimerRef.current = null;
      }
    };
    window.addEventListener(TRADE_WRITE_DRAFT_DISCARDED_EVENT, handler as EventListener);
    return () => window.removeEventListener(TRADE_WRITE_DRAFT_DISCARDED_EVENT, handler as EventListener);
  }, [category.id]);

  useEffect(() => {
    /** 일자리·환전은 자기 스테이징에 저장 — 일반 초안을 만들지 않는다 */
    if (editPostId || isExtendedProfile) {
      tradeDraftFlushRef.current = null;
      return;
    }
    if (suppressDraftPersistenceRef.current) {
      tradeDraftFlushRef.current = null;
      return;
    }
    if (draftResumeGate === "pending_choice") {
      tradeDraftFlushRef.current = null;
      return;
    }
    if (tradeWriteSucceededClearBlocking) {
      tradeDraftFlushRef.current = null;
      return;
    }
    if (photoRestoreInFlightRef.current) {
      tradeDraftFlushRef.current = null;
      return;
    }
    const flushPayload = assembleTradeWriteFlushPayload(images);
    tradeDraftFlushRef.current = flushPayload;
    if (!tradeWriteBuiltDraftLooksFilled(flushPayload)) return;
    if (sessionDraftTimerRef.current) clearTimeout(sessionDraftTimerRef.current);
    if (photoStashFlushNowRef.current) {
      /** 사진 보관 직후 — 앱이 곧 종료돼도 초안에 남도록 즉시 저장 */
      photoStashFlushNowRef.current = false;
      sessionDraftTimerRef.current = null;
      writeTradeWriteFormSessionDraft(buildTradeWriteFormSessionDraft(flushPayload));
      return;
    }
    sessionDraftTimerRef.current = setTimeout(() => {
      sessionDraftTimerRef.current = null;
      if (suppressDraftPersistenceRef.current) return;
      writeTradeWriteFormSessionDraft(buildTradeWriteFormSessionDraft(flushPayload));
    }, TRADE_WRITE_DRAFT_AUTOSAVE_DEBOUNCE_MS);
    return () => {
      if (sessionDraftTimerRef.current) {
        clearTimeout(sessionDraftTimerRef.current);
        sessionDraftTimerRef.current = null;
      }
    };
  }, [
    editPostId,
    category.id,
    skinKey,
    title,
    description,
    price,
    region,
    city,
    images,
    isFreeShare,
    isDirectDeal,
    tradeTopicChildId,
    neighborhood,
    buildingName,
    estateType,
    dealType,
    deposit,
    monthly,
    managementFee,
    hasPremium,
    areaSqm,
    roomCount,
    bathroomCount,
    moveInDate,
    carModel,
    carYear,
    mileage,
    usedCarTrade,
    carHasAccident,
    salary,
    workPlace,
    workType,
    currency,
    exchangeRate,
    tradeChatCallPolicy,
    descriptionAppend,
    tradeMeetSpot,
    usedCarBrandKey,
    usedCarModelKey,
    usedCarMileagePresetKey,
    usedCarBodyTypeKey,
    draftResumeGate,
    tradeWriteSucceededClearBlocking,
    assembleTradeWriteFlushPayload,
    isExtendedProfile,
  ]);

  useEffect(() => {
    return () => {
      if (editPostId) return;
      if (tradeWriteSucceededClearBlocking) return;
      if (suppressDraftPersistenceRef.current) return;
      if (photoRestoreInFlightRef.current) return;
      const snap = tradeDraftFlushRef.current;
      if (!snap) return;
      if (!tradeWriteBuiltDraftLooksFilled(snap)) return;
      writeTradeWriteFormSessionDraft(buildTradeWriteFormSessionDraft(snap));
    };
  }, [editPostId, draftResumeGate, tradeWriteSucceededClearBlocking]);

  useEffect(() => {
    if (editPostId) return;
    const flush = () => {
      if (tradeWriteSucceededClearBlocking) return;
      if (suppressDraftPersistenceRef.current) return;
      if (photoRestoreInFlightRef.current) return;
      const snap = tradeDraftFlushRef.current;
      if (!snap || !tradeWriteBuiltDraftLooksFilled(snap)) return;
      writeTradeWriteFormSessionDraft(buildTradeWriteFormSessionDraft(snap));
    };
    window.addEventListener("beforeunload", flush);
    const onVis = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("beforeunload", flush);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [editPostId, tradeWriteSucceededClearBlocking]);

  /**
   * 업로드 없이 현재 필드를 세션 초안에 반영 — 거래 희망 장소 지도로 즉시 이동할 때 사용.
   * `forcePersist`: 지도·주소 이동 직전 등 looksFilled 와 무관하게 세션에 남길 때.
   */
  const flushTradeWriteSessionDraftSync = useCallback((forcePersist = false) => {
    if (editPostId) return;
    if (suppressDraftPersistenceRef.current) return;
    setTradeWriteRestoreAfterAddressFlag(category.id);
    const payload = assembleTradeWriteFlushPayload(images);
    tradeDraftFlushRef.current = payload;
    if (forcePersist || tradeWriteBuiltDraftLooksFilled(payload)) {
      const built = buildTradeWriteFormSessionDraft(payload);
      writeTradeWriteFormSessionDraft(built);
      persistTradeWriteMeetSpotStaging(category.id, built);
    }
  }, [editPostId, category.id, assembleTradeWriteFlushPayload, images]);

  /**
   * 나가기·시트 닫기 직전 — Jobs/환전과 같이 미업로드 사진을 올린 뒤 초안에 https URL로 남김.
   */
  const persistTradeWriteSnapshotBeforeLeaveAsync = useCallback(async () => {
    if (editPostId) return;
    /** 나가기만 한 경우에는 플래그 없음 → 재진입 시 이어쓰기/새로 작성 시트(중고·부동산·중고차 공통) */
    const workingImages = await uploadPendingTradeWriteImages();
    const payload = assembleTradeWriteFlushPayload(workingImages);
    tradeDraftFlushRef.current = payload;
    if (tradeWriteBuiltDraftLooksFilled(payload)) {
      writeTradeWriteFormSessionDraft(buildTradeWriteFormSessionDraft(payload));
    }
  }, [editPostId, category.id, uploadPendingTradeWriteImages, assembleTradeWriteFlushPayload]);

  useEffect(() => {
    /** 일자리·환전은 자식 폼이 같은 단일 ref 에 자기 스테이징 저장을 등록한다 — 덮어쓰지 않는다 */
    if (!tradeWriteSheet || isExtendedProfile) return;
    const ref = tradeWriteSheet.persistSnapshotBeforeLeaveRef;
    ref.current = async () => {
      if (editPostId) return;
      const prev = suppressDraftPersistenceRef.current;
      suppressDraftPersistenceRef.current = false;
      try {
        await persistTradeWriteSnapshotBeforeLeaveAsync();
      } finally {
        suppressDraftPersistenceRef.current = prev;
      }
    };
    return () => {
      ref.current = null;
    };
  }, [tradeWriteSheet, editPostId, isExtendedProfile, persistTradeWriteSnapshotBeforeLeaveAsync]);

  /**
   * 주소 관리 화면으로 가기 직전: 미업로드 사진을 스토리지에 올린 뒤 세션 초안 저장.
   */
  const handleBeforeNavigateToAddresses = useCallback(async () => {
    if (isExtendedProfile) {
      if (editPostId) return;
      const controller = isJobsProfile ? jobsControllerRef.current : exchangeControllerRef.current;
      const ok = await controller?.persistStagingIfNeeded({ markRestoreAfterSubflow: true });
      if (!ok) throw new Error("extended-staging-aborted");
      return;
    }
    if (editPostId) return;
    if (suppressDraftPersistenceRef.current) return;
    const payload = assembleTradeWriteFlushPayload(images);
    tradeDraftFlushRef.current = payload;
    const built = buildTradeWriteFormSessionDraft(payload);
    writeTradeWriteFormSessionDraft(built);
    persistTradeWriteMeetSpotStaging(category.id, built);
    setTradeWriteRestoreAfterAddressFlag(category.id);
    markTradeWriteSkipPersistedDraftPromptAfterMeetSpot();
    const workingImages = await uploadPendingTradeWriteImages();
    if (suppressDraftPersistenceRef.current) return;
    const uploadedPayload = assembleTradeWriteFlushPayload(workingImages);
    tradeDraftFlushRef.current = uploadedPayload;
    const uploadedBuilt = buildTradeWriteFormSessionDraft(uploadedPayload);
    writeTradeWriteFormSessionDraft(uploadedBuilt);
    persistTradeWriteMeetSpotStaging(category.id, uploadedBuilt);
  }, [
    isExtendedProfile,
    isJobsProfile,
    editPostId,
    category.id,
    uploadPendingTradeWriteImages,
    assembleTradeWriteFlushPayload,
  ]);

  useEffect(() => {
    if (!editPostId || !ownerEditSnapshot) return;
    const h = hydrateTradeWriteFormFromSnapshot(skinKey, ownerEditSnapshot);
    setTitle(h.title);
    setDescription(h.description);
    setPrice(h.price);
    setRegion(h.region);
    setCity(h.city);
    setImages(skinKey === "used-car" && h.usedCarTrade === "buy" ? [] : h.images);
    setIsFreeShare(h.isFreeShare);
    setIsDirectDeal(h.isDirectDeal);
    setTradeTopicChildId(h.tradeTopicChildId);
    setNeighborhood(h.neighborhood);
    setBuildingName(h.buildingName);
    setEstateType(h.estateType);
    setDealType(h.dealType);
    setDeposit(h.deposit);
    setMonthly(h.monthly);
    setManagementFee(h.managementFee);
    setHasPremium(h.hasPremium);
    setAreaSqm(h.areaSqm);
    setRoomCount(h.roomCount);
    setBathroomCount(h.bathroomCount);
    setMoveInDate(h.moveInDate);
    setCarModel(h.carModel);
    setCarYear(h.carYear.replace(/\D/g, "").slice(0, 4));
    {
      const mi = String(h.mileage ?? "").replace(/\D/g, "");
      setMileage(mi ? formatPriceInput(mi) : "");
    }
    setUsedCarTrade(h.usedCarTrade);
    setCarHasAccident(h.carHasAccident);
    setTransmission(h.transmission ?? "");
    setFuelType(h.fuelType ?? "");
    if (skinKey === "used-car" && h.usedCarTrade === "sell") {
      setUsedCarBrandKey(h.usedCarBrandKey ?? "");
      setUsedCarModelKey(h.usedCarModelKey ?? "");
      setUsedCarMileagePresetKey(h.usedCarMileagePresetKey ?? "");
      setUsedCarBodyTypeKey("");
    } else if (skinKey === "used-car" && h.usedCarTrade === "buy") {
      setUsedCarBrandKey("");
      setUsedCarModelKey("");
      setUsedCarMileagePresetKey("");
      setUsedCarBodyTypeKey((h.usedCarBodyTypeKey ?? "").trim());
    } else if (skinKey === "rent-car") {
      setUsedCarBrandKey(h.usedCarBrandKey ?? "");
      setUsedCarModelKey(h.usedCarModelKey ?? "");
      setUsedCarMileagePresetKey("");
      setUsedCarBodyTypeKey("");
      setMileageCap(h.mileageCap ?? "");
      setWithDriver(h.withDriver === true);
      setPickupLocation(h.pickupLocation ?? "");
      setAvailableFrom(h.availableFrom ?? "");
    } else {
      setUsedCarBrandKey("");
      setUsedCarModelKey("");
      setUsedCarMileagePresetKey("");
      setUsedCarBodyTypeKey("");
      setMileageCap("");
      setWithDriver(false);
      setPickupLocation("");
      setAvailableFrom("");
    }
    setSalary(h.salary);
    setWorkPlace(h.workPlace);
    setWorkType(h.workType);
    setCurrency(h.currency);
    setExchangeRate(h.exchangeRate);
    setTradeChatCallPolicy(h.tradeChatCallPolicy);
    const rawMeta = ownerEditSnapshot.meta;
    const ts =
      rawMeta && typeof rawMeta === "object" && rawMeta !== null
        ? (rawMeta as Record<string, unknown>).trade_meet_spot
        : null;
    setTradeMeetSpot(tradeMeetSpotFromMetaSnapshot(ts));
  }, [editPostId, ownerEditSnapshot, skinKey]);

  const validate = useCallback((): boolean => {
    const next: Record<string, string> = {};
    if (skinKey !== "real-estate" && !isUsedCarSkin && !isRentCarSkin && !title.trim()) next.title = t("trade_102");
    if (isUsedCarSkin && compositionWriteFieldIds.has("car_trade") && !usedCarTrade) {
      next.usedCarTrade = t("trade_write_err_pick_buy_sell");
    }
    if (isUsedCarSkin && usedCarWriteTradeMode === "buy") {
      if (compositionWriteFieldIds.has("body_type") && !usedCarBodyTypeKey.trim()) {
        next.usedCarBodyType = t("trade_write_err_body_type");
      }
      if (compositionWriteFieldIds.has("year")) {
        const yErr = getUsedCarYearFieldError(carYear, "buy", t);
        if (yErr) next.carYear = yErr;
      }
    } else if (isUsedCarSkin && usedCarWriteTradeMode === "sell") {
      if (compositionWriteFieldIds.has("year")) {
        const yErr = getUsedCarYearFieldError(carYear, "sell", t);
        if (yErr) next.carYear = yErr;
      }
      if (
        (compositionWriteFieldIds.has("make") || compositionWriteFieldIds.has("model")) &&
        !carModel.trim()
      ) {
        next.carModel = t("trade_write_err_brand_model");
      }
      if (compositionWriteFieldIds.has("mileage")) {
        const mileageDigits = mileage.replace(/\D/g, "");
        if (!mileageDigits) next.mileage = t("trade_write_err_mileage");
      }
    }
    if (!description.trim()) next.description = t("trade_write_err_content");
    const isRealEstateSale = skinKey === "real-estate" && dealType === "판매";
    const effectiveFreeShare = isUsedCarSkin || isRentCarSkin ? false : isFreeShare;
    if (hasPrice && !effectiveFreeShare && (skinKey !== "real-estate" || isRealEstateSale)) {
      const priceNum = price.trim() ? Number(price.replace(/,/g, "")) : NaN;
      if (!price.trim() || isNaN(priceNum) || priceNum < 0) {
        next.price = isRealEstateSale ? t("trade_write_err_sale_price") : t("trade_write_err_price");
      }
    }
    /** 거래 I E-1: 게시 후 수정은 위치가 고정(서버도 바꾸지 않음) — 대표 주소 검사를 하지 않는다 */
    if (
      hasLocation &&
      !locationLocked &&
      (tradeAddressSsot.nationalStatus !== "resolved" || !tradeAddressSsot.tradeLguId)
    ) {
      /** 거래 D W-1: 대표 주소는 있는데 시를 확정하지 못한 경우는 전용 안내 */
      next.location =
        tradeAddressSsot.ready && tradeAddressSsot.displayLine?.trim() && tradeAddressSsot.nationalStatus !== "pending"
          ? t("trade_write_err_address_city_missing")
          : t("trade_write_err_region_read");
    }
    if (hasLocation && !locationLocked && (!tradeAddressSsot.ready || tradeAddressSsot.missing) && !next.location) {
      next.location = t("trade_write_err_region_read");
    }
    if (tradeWriteImagesRequired && images.length === 0) {
      next.images = t("trade_write_err_photo_required");
    }
    if (skinKey === "real-estate") {
      const compErrs = validateAdaptedCompositionValues(
        realEstateAdaptedFields,
        realEstateFieldValues,
        (fieldId) => {
          const label = tradeFieldAdminLabel(fieldId, language === "en" ? "en" : "ko");
          return translateBy(language, "write_enter_label", { label });
        }
      );
      Object.assign(next, compErrs);
      if (compErrs.price) next.price = compErrs.price;
    }
    if (skinKey === "used-car") {
      const compErrs = validateAdaptedCompositionValues(
        usedCarAdaptedFields,
        usedCarFieldValues,
        (fieldId) => {
          const label = tradeFieldAdminLabel(fieldId, language === "en" ? "en" : "ko");
          return translateBy(language, "write_enter_label", { label });
        }
      );
      for (const [id, msg] of Object.entries(compErrs)) {
        const k = USED_CAR_ERROR_KEY[id] ?? id;
        if (!next[k]) next[k] = msg;
      }
    }
    if (skinKey === "rent-car") {
      if (
        (compositionWriteFieldIds.has("make") || compositionWriteFieldIds.has("model")) &&
        !carModel.trim()
      ) {
        next.carModel = t("trade_write_err_brand_model");
      }
      if (compositionWriteFieldIds.has("year")) {
        const yErr = getUsedCarYearFieldError(carYear, "sell", t);
        if (yErr) next.carYear = yErr;
      }
      const compErrs = validateAdaptedCompositionValues(
        rentCarAdaptedFields,
        rentCarFieldValues,
        (fieldId) => {
          const label = tradeFieldAdminLabel(fieldId, language === "en" ? "en" : "ko");
          return translateBy(language, "write_enter_label", { label });
        }
      );
      for (const [id, msg] of Object.entries(compErrs)) {
        const k = RENT_CAR_ERROR_KEY[id] ?? id;
        if (!next[k]) next[k] = msg;
        /** 재감사 B-8: 일일 요금 칸은 자기 id(`daily_price`)로 오류를 찾는다 — 화면에 보이도록 두 키 모두 */
        if (k !== id && !next[id]) next[id] = msg;
      }
    }
    if (skinKey !== "real-estate" && skinKey !== "used-car" && skinKey !== "rent-car") {
      const compErrs = validateAdaptedCompositionValues(
        generalAdaptedFields,
        generalFieldValues,
        (fieldId) => {
          const label = tradeFieldAdminLabel(fieldId, language === "en" ? "en" : "ko");
          return translateBy(language, "write_enter_label", { label });
        }
      );
      if (compErrs.title && !next.title) next.title = compErrs.title;
      /**
       * 감사 G1 (2026-11-22): 나눔·가격 없는 카테고리는 가격 칸이 화면에 없다 — 구성의 `price` 필수를 적용하면
       * 보이지 않는 오류로 등록·수정 저장이 조용히 막힌다. 가격 칸이 보일 때만 구성 필수를 적용한다.
       */
      if (compErrs.price && !next.price && hasPrice && !effectiveFreeShare) next.price = compErrs.price;
      if (compErrs.description && !next.description) next.description = compErrs.description;
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  }, [
    locationLocked,
    tradeWriteImagesRequired,
    images.length,
    title,
    description,
    price,
    hasPrice,
    hasLocation,
    isFreeShare,
    isUsedCarSkin,
    isRentCarSkin,
    usedCarTrade,
    usedCarWriteTradeMode,
    usedCarBodyTypeKey,
    carYear,
    carModel,
    mileage,
    mileageCap,
    withDriver,
    deposit,
    pickupLocation,
    availableFrom,
    transmission,
    fuelType,
    region,
    city,
    effectiveTradeRegionId,
    effectiveTradeCityId,
    skinKey,
    dealType,
    realEstateAdaptedFields,
    realEstateFieldValues,
    usedCarAdaptedFields,
    usedCarFieldValues,
    rentCarAdaptedFields,
    rentCarFieldValues,
    compositionWriteFieldIds,
    generalAdaptedFields,
    generalFieldValues,
    language,
    tradeAddressSsot,
    t,
  ]);

  /**
   * 등록 API 차단 응답 → 로그인 시트·동의·전화 인증 안내. 동의 미완은 (main) 밖 동의 화면으로 이동해
   * 시트 Provider 가 언마운트되므로, 이동 전에 시트 표시에 기록한다 (D5).
   */
  const redirectTradeWriteBlocked = useCallback(
    (error: string | null | undefined, next: string) => {
      if (tradeWriteSheet && isSignupIncompleteError(error)) markTradeWriteSheetGateDeparture();
      return redirectForBlockedAction(router, error, next);
    },
    [router, tradeWriteSheet]
  );

  const submitExtendedProfile = useCallback(
    async (
      controller: TradeExtendedWriteController | null,
      setExtendedSubmitting: React.Dispatch<React.SetStateAction<boolean>>
    ) => {
      if (!controller) return;
      if (previewOnly) {
        await dibayAlert({
          title: t("popup_trade_preview_only_title"),
          description: t("popup_trade_preview_only_desc"),
        });
        return;
      }
      if (!controller.validate()) return;
      setErrors({});
      setExtendedSubmitting(true);
      try {
        const pathFallback = controller.getSubmitErrorFallbackPath();
        if (editPostId) {
          if (!(await ensureClientAccessOrRedirectAsync(router, pathFallback))) {
            return;
          }
        } else {
          /**
           * D5 — 동의 미완이면 `requireAuthAction` 이 문서를 동의 화면으로 바꾼다(`location.assign`).
           * 그 전에 시트 표시에 기록해, 동의를 마치고 돌아오면 시트를 다시 연다.
           */
          const gateUser = getCurrentUser();
          if (tradeWriteSheet && gateUser?.id && !isClientSignupComplete(gateUser)) {
            markTradeWriteSheetGateDeparture();
          }
          if (!(await requireAuthAction("trade_create_item", async () => {}, { next: pathFallback }))) {
            return;
          }
        }

        const controllerImages = controller.getImages();
        const user = getCurrentUser();
        const files = controllerImages.map((item) => item.file).filter((f): f is File => !!f);
        let uploadResults: UploadPostImageResult[] = [];
        let createPreflight: { userId: string; phoneGatePassed: true } | undefined;

        if (editPostId) {
          uploadResults = files.length > 0 && user?.id ? await uploadPostImagesDetailed(files) : [];
        } else {
          const uploadPromise =
            files.length > 0 && user?.id
              ? uploadPostImagesDetailed(files)
              : Promise.resolve<UploadPostImageResult[]>([]);
          const [uploaded, preflightUserId] = await Promise.all([
            uploadPromise,
            getCurrentUserIdForDb(),
          ]);
          uploadResults = uploaded;
          if (!preflightUserId) {
            setErrors({ submit: t("trade_write_err_login") });
            return;
          }
          createPreflight = { userId: preflightUserId, phoneGatePassed: true };
        }

        const uploadedFileResults = uploadResults.flatMap((r) => (r.ok ? [r.url] : []));
        if (files.length > 0 && uploadedFileResults.length !== files.length) {
          /** 성공한 사진은 주소로 남겨 다시 등록할 때 실패한 사진만 올린다 */
          /** 현재 목록에 반영(업로드 중 붙은 기기 보관 localId 유지) — 업로드 시작 시점 목록으로 덮지 않는다 */
          const uploadedSnapshot = controllerImages;
          setImages((cur) => keepUploadedTradeWriteImages(cur, uploadedSnapshot, uploadResults));
          setErrors({ submit: tradeWriteUploadFailureMessage(t, uploadResults) });
          return;
        }

        const mergedImageUrls = mergeTradeWriteImageUrlsInOrder(controllerImages, uploadedFileResults);
        /** 수정 시 빈 배열을 넘겨야 기존 이미지가 DB에서 제거됨(undefined면 update가 images를 건드리지 않음) */
        const imageUrlsForSave = editPostId
          ? mergedImageUrls
          : mergedImageUrls.length > 0
            ? mergedImageUrls
            : undefined;
        const builtPayload = controller.buildPayload(imageUrlsForSave);
        /** 수정: 비운 필드·지운 거래 장소를 저장값에서도 삭제 (TM-05) */
        const payload =
          editPostId && builtPayload.meta && typeof builtPayload.meta === "object"
            ? {
                ...builtPayload,
                meta: withExplicitTradeMetaClears(builtPayload.meta as Record<string, unknown>, [
                  "trade_meet_spot",
                  /** 감사 J2: 일자리 조건부 키 — 해제·전환하면 지운다 */
                  ...(isJobsProfile ? JOBS_WRITE_CONDITIONAL_META_KEYS : []),
                ]),
              }
            : builtPayload;

        if (editPostId) {
          const res = await updateTradePostFromCreatePayload(editPostId, payload, {
            descriptionAppend: controller.getDescriptionAppend(),
          });
          if (res.ok) {
            controller.clearStagingAfterSuccess();
            invalidateHomePostsCache();
            onSuccess(editPostId);
          } else {
            if (redirectTradeWriteBlocked(res.blockedReason ?? res.error, pathFallback)) return;
            setErrors({ submit: tradeWriteErrorText({ code: res.error, status: res.status, json: { params: res.params } }, t) });
          }
          return;
        }

        const res = await createPost(payload, createPreflight);
        if (res.ok) {
          controller.clearStagingAfterSuccess();
          void clearTradeWriteDraftPhotosForCategory(category.id);
          invalidateHomePostsCache();
          onSuccess(res.id);
        } else {
          if (redirectTradeWriteBlocked(res.blockedReason ?? res.error, pathFallback)) return;
          setErrors({ submit: tradeWriteErrorText({ code: res.error, status: res.status, json: { params: res.params } }, t) });
        }
      } finally {
        setExtendedSubmitting(false);
      }
    },
    [editPostId, onSuccess, previewOnly, language, router, t, category.id, tradeWriteSheet, redirectTradeWriteBlocked, isJobsProfile]
  );

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (previewOnly) {
        await dibayAlert({
          title: t("popup_trade_preview_only_title"),
          description: t("popup_trade_preview_only_desc"),
        });
        return;
      }
      if (isJobsProfile) {
        await submitExtendedProfile(jobsControllerRef.current, setJobsSubmitting);
        return;
      }
      if (isExchangeProfile) {
        await submitExtendedProfile(exchangeControllerRef.current, setExchangeSubmitting);
        return;
      }
      if (!validate()) return;
      setSubmitting(true);
      try {
        const pathFallback =
          pathname || (editPostId ? `/products/${editPostId}/edit` : `/write/${category.slug}`);
        if (editPostId) {
          if (!(await ensureClientAccessOrRedirectAsync(router, pathFallback))) {
            return;
          }
        } else {
          /**
           * D5 — 동의 미완이면 `requireAuthAction` 이 문서를 동의 화면으로 바꾼다(`location.assign`).
           * 그 전에 시트 표시에 기록해, 동의를 마치고 돌아오면 시트를 다시 연다.
           */
          const gateUser = getCurrentUser();
          if (tradeWriteSheet && gateUser?.id && !isClientSignupComplete(gateUser)) {
            markTradeWriteSheetGateDeparture();
          }
          if (!(await requireAuthAction("trade_create_item", async () => {}, { next: pathFallback }))) {
            return;
          }
        }
        const user = getCurrentUser();
        const skipUsedCarBuyImages = isUsedCarSkin && usedCarWriteTradeMode === "buy";
        const files = skipUsedCarBuyImages
          ? []
          : images.map((item) => item.file).filter((f): f is File => !!f);
        let uploadResults: UploadPostImageResult[] = [];
        /** 신규 등록: 스토리지 업로드 + userId + 전화 게이트 병렬 → `createPost` 에서 프로필 API 중복 호출 생략 */
        let createPreflight: { userId: string; phoneGatePassed: true } | undefined;

        if (editPostId) {
          uploadResults = files.length > 0 && user?.id ? await uploadPostImagesDetailed(files) : [];
        } else {
          const uploadPromise =
            files.length > 0 && user?.id
              ? uploadPostImagesDetailed(files)
              : Promise.resolve<UploadPostImageResult[]>([]);
          const [uploaded, preflightUserId] = await Promise.all([
            uploadPromise,
            getCurrentUserIdForDb(),
          ]);
          uploadResults = uploaded;
          if (!preflightUserId) {
            setErrors({ submit: t("trade_write_err_login") });
            return;
          }
          createPreflight = { userId: preflightUserId, phoneGatePassed: true };
        }
        const uploadedFileResults = uploadResults.flatMap((r) => (r.ok ? [r.url] : []));
        if (files.length > 0 && uploadedFileResults.length !== files.length) {
          /** 성공한 사진은 주소로 남겨 다시 등록할 때 실패한 사진만 올린다 */
          /** 현재 목록에 반영(업로드 중 붙은 기기 보관 localId 유지) — 업로드 시작 시점 목록으로 덮지 않는다 */
          const uploadedSnapshot = images;
          setImages((cur) => keepUploadedTradeWriteImages(cur, uploadedSnapshot, uploadResults));
          setErrors({ submit: tradeWriteUploadFailureMessage(t, uploadResults) });
          return;
        }
        let mergedImageUrls = mergeTradeWriteImageUrlsInOrder(
          skipUsedCarBuyImages ? [] : images,
          uploadedFileResults
        );
        if (skipUsedCarBuyImages) {
          mergedImageUrls = editPostId ? [] : [];
        }
        /** 수정 시 빈 배열을 넘겨야 기존 이미지가 DB에서 제거됨(undefined면 update가 images를 건드리지 않음) */
        const imageUrlsForSave = editPostId
          ? mergedImageUrls
          : mergedImageUrls.length > 0
            ? mergedImageUrls
            : undefined;

        const submitFreeShare = isUsedCarSkin ? false : isFreeShare;
        /** 감사 R2 (2026-11-22): 부동산 「임대」는 매매가 칸이 없다 — 판매일 때 넣은 값이 `posts.price` 에 남지 않게 한다 */
        const realEstateDropsSalePrice =
          skinKey === "real-estate" && !realEstateDealPersistScope(dealType).salePrice;
        const priceToSend =
          hasPrice && !submitFreeShare && !realEstateDropsSalePrice && price.trim()
            ? Number(price.replace(/,/g, ""))
            : null;
        const submitRegion = effectiveTradeRegionId.trim();
        const submitCity = effectiveTradeCityId.trim();
        /**
         * 감사 R3 (2026-11-22): 부동산 「동네」는 작성자가 쓰는 칸(시드 neighborhood) — 입력값을 그대로 저장한다.
         * 비워 두었을 때만 거래 위치의 시 이름으로 채운다(예전 동작).
         */
        const derivedNeighborhood =
          skinKey === "real-estate" && !neighborhood.trim()
            ? REGIONS.find((r) => r.id === submitRegion)?.cities.find((c) => c.id === submitCity)?.name ?? ""
            : neighborhood;
        let meta = buildTradeMeta(skinKey, {
          neighborhood: derivedNeighborhood,
          buildingName,
          estateType,
          dealType,
          deposit,
          monthly,
          managementFee,
          hasPremium,
          areaSqm,
          roomCount,
          bathroomCount,
          moveInDate,
          carModel,
          carYear,
          mileage,
          carTrade: usedCarTrade,
          usedCarBodyTypeKey,
          carHasAccident,
          transmission,
          fuelType,
          mileageCap,
          withDriver,
          pickupLocation,
          availableFrom,
          dailyPrice: price,
          salary,
          workPlace,
          workType,
          currency,
          exchangeRate,
        });
        if (isDirectDeal && !isUsedCarSkin) meta = { ...meta, direct_deal: true };
        meta = {
          ...meta,
          trade_chat_call_policy: tradeChatCallPolicy,
          ...(writePriceCurrency ? { currency: priceCurrency } : {}),
        };
        if (hasLocation) {
          const meetMeta = buildTradeMeetSpotMetaForPersist(tradeMeetSpot);
          if (meetMeta) meta = { ...meta, ...meetMeta };
        }
        meta = filterTradePersistMetaByComposition(meta, tradeComposition);
        if (editPostId) {
          /** 수정: 화면에서 비운 필드·해제한 체크·지운 거래 장소를 저장값에서도 삭제 (TM-05) */
          const ownedKeys: string[] = [...(TRADE_WRITE_SKIN_META_KEYS[skinKey] ?? [])];
          if (!isUsedCarSkin) ownedKeys.push("direct_deal");
          if (hasLocation) ownedKeys.push("trade_meet_spot");
          meta = withClearedTradeWriteMetaKeys(meta, ownedKeys, tradeComposition);
        }
        const usedCarPostTitle =
          usedCarWriteTradeMode === "buy"
            ? t("trade_write_auto_title_buy", {
                detail: `${labelForUsedCarBodyTypeKey(usedCarBodyTypeKey, t)}${carModel.trim() ? ` · ${carModel.trim()}` : ""}`,
              })
            : usedCarWriteTradeMode === "sell"
              ? carModel.trim()
                ? t("trade_write_auto_title_sell", { detail: carModel.trim() })
                : t("trade_write_auto_title_sell_only")
              : "";
        /** 공개 지역(시) — 주소 단일 정의 2단계 D3: 부동산 자동 제목은 건물 이름 대신 시 */
        const locShort =
          formatTradePostPublicCity({
            tradeLguId: tradeAddressSsot.tradeLguId,
            region: submitRegion,
            city: submitCity,
          }) ?? "";
        /**
         * 감사 R8 (2026-11-22): 자동 제목의 거래 유형은 작성 화면 언어 라벨로(저장값 「임대」·「판매」를 그대로 넣지 않는다).
         * 제목은 작성자가 올린 글이라 저장 뒤에는 그대로 보인다.
         */
        const dt = dealType.trim()
          ? labelForTradeOption("real_estate_deal_type", dealType.trim(), language === "en" ? "en" : "ko")
          : "";
        const postTitle =
          skinKey === "real-estate"
            ? locShort
              ? dt
                ? `${locShort} · ${dt}`
                : locShort
              : dt || ""
            : isUsedCarSkin
              ? usedCarPostTitle
              : isRentCarSkin
                ? carModel.trim() || t("cat_skin_rent_car")
                : title.trim();
        const payload = {
          type: "trade" as const,
          categoryId: resolveTradeWriteCategoryId(category, tradeTopicChildId),
          title:
            postTitle ||
            (isUsedCarSkin
              ? usedCarPostTitle
              : isRentCarSkin
                ? carModel.trim() || t("cat_skin_rent_car")
                : title.trim()),
          content: description.trim(),
          price: priceToSend,
          isPriceOfferEnabled: false,
          isFreeShare: submitFreeShare,
          region: submitRegion || undefined,
          city: submitCity || undefined,
          tradeLguId: tradeAddressSsot.tradeLguId ?? undefined,
          tradeAddressId: tradeAddressSsot.addressId ?? undefined,
          barangay: undefined,
          imageUrls: imageUrlsForSave,
          meta,
        };
        if (editPostId) {
          const res = await updateTradePostFromCreatePayload(editPostId, payload, {
            descriptionAppend:
              showDescriptionAppend && descriptionAppend.trim()
                ? descriptionAppend.trim()
                : undefined,
          });
          if (res.ok) {
            tradeDraftFlushRef.current = null;
            clearTradeWriteFormSessionDraft(category.id);
            clearTradeWriteMeetSpotStaging(category.id);
            clearTradeMeetSpotSessionNavigationState();
            setTradeWriteSucceededClearBlocking(true);
            invalidateHomePostsCache();
            onSuccess(editPostId);
          } else {
            if (redirectTradeWriteBlocked(res.blockedReason ?? res.error, pathname || `/products/${editPostId}/edit`)) {
              return;
            }
            setErrors({ submit: tradeWriteErrorText({ code: res.error, status: res.status, json: { params: res.params } }, t) });
          }
        } else {
          const res = await createPost(payload, createPreflight);
          if (res.ok) {
            tradeDraftFlushRef.current = null;
            clearTradeWriteFormSessionDraft(category.id);
            void clearTradeWriteDraftPhotosForCategory(category.id);
            clearTradeWriteMeetSpotStaging(category.id);
            clearTradeMeetSpotSessionNavigationState();
            setTradeWriteSucceededClearBlocking(true);
            invalidateHomePostsCache();
            onSuccess(res.id);
          } else {
            if (redirectTradeWriteBlocked(res.blockedReason ?? res.error, pathname || `/write/${category.slug}`)) return;
            setErrors({ submit: tradeWriteErrorText({ code: res.error, status: res.status, json: { params: res.params } }, t) });
          }
        }
      } finally {
        setSubmitting(false);
      }
    },
    [
      category,
      tradeTopicChildId,
      skinKey,
      dealType,
      title,
      usedCarTrade,
      usedCarWriteTradeMode,
      description,
      price,
      hasPrice,
      isFreeShare,
      region,
      city,
      images,
      isDirectDeal,
      isUsedCarSkin,
      neighborhood,
      buildingName,
      estateType,
      deposit,
      monthly,
      managementFee,
      hasPremium,
      areaSqm,
      roomCount,
      bathroomCount,
      moveInDate,
      carModel,
      carYear,
      mileage,
      usedCarBodyTypeKey,
      carHasAccident,
      transmission,
      fuelType,
      salary,
      workPlace,
      workType,
      currency,
      exchangeRate,
      validate,
      onSuccess,
      router,
      pathname,
      editPostId,
      tradeWriteSheet,
      redirectTradeWriteBlocked,
      showDescriptionAppend,
      descriptionAppend,
      tradeChatCallPolicy,
      hasLocation,
      tradeAddressSsot,
      tradeMeetSpot,
      effectiveTradeRegionId,
      effectiveTradeCityId,
      t,
      isJobsProfile,
      isExchangeProfile,
      submitExtendedProfile,
      tradeComposition,
      previewOnly,
      language,
    ]
  );

  /**
   * 세션 초안은 https 이미지 URL만 저장한다. 업로드·초안 저장을 끝낸 뒤 라우팅한다.
   * `suppressDraftPersistenceRef`(폐기 이벤트 직후 등)가 켜져 있으면 주소/지도 저장 헬퍼가 조용히 빠져
   * 이미지·필드가 안 남을 수 있어, 지도 진입 직전에만 잠시 해제한다.
   */
  const handleBeforeMeetSpotPick = useCallback(async () => {
    /** 인라인 시트 상태에서는 거래 카테고리 경로로 복귀시키고 시트를 다시 열게 한다. */
    const returnTo = tradeWriteSheet ? getCategoryHref(category) : resolveTradeMeetSpotReturnTo();
    if (!editPostId) {
      const prevSuppress = suppressDraftPersistenceRef.current;
      suppressDraftPersistenceRef.current = false;
      try {
        try {
          await handleBeforeNavigateToAddresses();
        } catch {
          flushTradeWriteSessionDraftSync(true);
        }
      } finally {
        suppressDraftPersistenceRef.current = prevSuppress;
      }
    }
    prepareTradeMeetSpotMapNavigation(tradeMeetSpot);
    persistTradeMeetSpotReturnScrollPosition();
    markTradeMeetSpotFocusOnReturn();
    router.push(hrefTradeMeetSpotPick(returnTo));
  }, [
    editPostId,
    flushTradeWriteSessionDraftSync,
    handleBeforeNavigateToAddresses,
    router,
    category,
    tradeMeetSpot,
    tradeWriteSheet,
  ]);

  const pendingMeetSpotFocusRef = useRef(false);

  /** 시트 재오픈(`openEpoch`)·경로 변경 직후에도 1회 반영 — `useEffect`만 쓰면 시트 폼보다 늦을 수 있음 */
  useLayoutEffect(() => {
    const shouldFocusOnReturn = consumeTradeMeetSpotFocusOnReturn();
    const next = peekTradeMeetSpotPickResult();
    if (next) {
      applyMeetSpotPick(next);
      /** dev Strict Mode 이중 레이아웃 사이에 세션을 비우지 않도록 페인트 뒤 1회만 제거 */
      requestAnimationFrame(() => {
        clearTradeMeetSpotPickResult();
      });
    }
    /** 복귀 시 위치 블록 포커스를 최우선으로 하고, 그 외에는 기존 스크롤 복원 유지 */
    if (shouldFocusOnReturn) {
      pendingMeetSpotFocusRef.current = true;
    } else {
      restoreTradeMeetSpotReturnScrollPosition();
    }
  }, [pathname, tradeWriteSheetEpoch, category.id, applyMeetSpotPick]);

  useEffect(() => {
    if (!pendingMeetSpotFocusRef.current) return;
    const run = () => {
      scrollTradeMeetSpotAnchorIntoView();
    };
    requestAnimationFrame(() => {
      requestAnimationFrame(run);
    });
    const t = window.setTimeout(run, 140);
    pendingMeetSpotFocusRef.current = false;
    return () => window.clearTimeout(t);
  }, [tradeMeetSpot, tradeWriteSheetEpoch, pathname]);

  useEffect(() => {
    const onPageShow = () => {
      const next = consumeTradeMeetSpotPickResult();
      if (next) applyMeetSpotPick(next);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [applyMeetSpotPick]);

  const backHref = editPostId ? `/post/${editPostId}` : getCategoryHref(category);

  const tradeWriteHeaderTitle = useMemo(() => {
    if (editPostId) return `${categoryLabel} · ${t("trade_write_header_edit_suffix")}`;
    /** 작성 머리말 지역 = 공개 단계(시) — 주소 단일 정의 2단계 D4 (예전 동네표 「Manila · Makati」 대신) */
    const publicCity =
      hasLocation
        ? formatTradePostPublicCity({
            tradeLguId: tradeAddressSsot.tradeLguId,
            region: effectiveTradeRegionId,
            city: effectiveTradeCityId,
          })
        : null;
    if (publicCity) {
      return t("trade_write_header_post_in_region", { region: publicCity });
    }
    return `${categoryLabel} · ${t("trade_write_header_post_suffix")}`;
  }, [
    editPostId,
    categoryLabel,
    effectiveTradeRegionId,
    effectiveTradeCityId,
    hasLocation,
    tradeAddressSsot.tradeLguId,
    t,
  ]);

  const meetSpotDisplayLine = useMemo(() => {
    const fromMap = tradeMeetSpot?.displayLine?.trim();
    if (fromMap) return fromMap;
    return tradeAddressSsot.displayLine?.trim() ?? "";
  }, [tradeMeetSpot, tradeAddressSsot.displayLine]);

  const tradeLocationEl = hasLocation ? (
    <div id={TRADE_MEET_SPOT_SCROLL_ANCHOR_ID} className={locationLocked || coreLocked ? "pointer-events-none opacity-60" : ""}>
      <TradeDefaultLocationBlock
        category={category}
        editPostId={editPostId}
        region={region}
        city={city}
        onSyncRegionCity={syncTradeRegionCity}
        error={isExtendedProfile ? extendedChromeErrors.location || errors.location : errors.location}
        readOnly={locationLocked || coreLocked}
        onBeforeNavigateToAddresses={!editPostId ? handleBeforeNavigateToAddresses : undefined}
        tradeWriteRestore={
          !editPostId
            ? {
                surfaceHref: addressWriteSurfaceHref,
                categoryId: category.id,
                categoryKey: category.id,
                reopenSheet: Boolean(tradeWriteSheet),
              }
            : null
        }
        onAddressResolved={setTradeAddressSsot}
        fixedLocationLine={
          locationLocked
            ? formatTradePostPublicCity({ region, city })
            : undefined
        }
        meetSpotUi={hasLocation}
        meetSpotLine={meetSpotDisplayLine || null}
        meetSpotError={isExtendedProfile ? extendedChromeErrors.meetSpot || errors.meetSpot : errors.meetSpot}
        onBeforeMeetSpotPick={
          hasLocation && !locationLocked && !coreLocked ? () => void handleBeforeMeetSpotPick() : undefined
        }
        meetSpotHeading={
          isJobsProfile
            ? jobsListingKind === "work"
              ? t("jobs_write_meet_seeker")
              : t("jobs_write_meet_hire")
            : t("trade_write_location")
        }
        belowMeetSpotSlot={undefined}
        denseLayout
      />
    </div>
  ) : null;

  const listingTitlePreview = useMemo(() => {
    if (skinKey === "used-car") {
      if (usedCarWriteTradeMode === "buy") {
        return t("trade_write_auto_title_buy", {
          detail: `${labelForUsedCarBodyTypeKey(usedCarBodyTypeKey, t)}${carModel.trim() ? ` · ${carModel.trim()}` : ""}`,
        });
      }
      if (usedCarWriteTradeMode === "sell") {
        return carModel.trim()
          ? t("trade_write_auto_title_sell", { detail: carModel.trim() })
          : t("trade_write_auto_title_sell_only");
      }
      return "";
    }
    if (skinKey === "rent-car") {
      return carModel.trim() || t("cat_skin_rent_car");
    }
    return title;
  }, [
    skinKey,
    usedCarWriteTradeMode,
    usedCarBodyTypeKey,
    carModel,
    title,
    t,
  ]);

  const extendedChrome: TradeWriteChromeState = {
    title,
    setTitle,
    description,
    setDescription,
    descriptionAppend,
    setDescriptionAppend,
    images,
    setImages,
    region,
    city,
    setRegion,
    setCity,
    syncTradeRegionCity,
    tradeTopicChildId,
    setTradeTopicChildId,
    tradeMeetSpot,
    setTradeMeetSpot,
    tradeAddressSsot,
    setTradeAddressSsot,
    setChromeErrors: setExtendedChromeErrors,
  };

  const extendedImageMax = isJobsProfile ? Math.min(3, maxProductImages) : maxProductImages;
  const extendedImageLabel = isJobsProfile
    ? jobsListingKind === "work"
      ? t("jobs_write_photos_optional_label")
      : t("jobs_write_store_photos_label")
    : t("trade_write_photos");

  const extendedChromeSlots: TradeWriteChromeSlots = {
    images: (
      <ImageUploader
              allowReorder
          value={images}
          onChange={handleImagesChange}
          maxCount={extendedImageMax}
          label={extendedImageLabel}
          required={tradeWriteImagesRequired}
          disabled={coreLocked}
          compact={false}
          variant="trade"
        />
    ),
    topic: (
      <WriteTradeTopicSection
        category={category}
        value={tradeTopicChildId}
        onChange={setTradeTopicChildId}
        wrapperClassName={`${TRADE_WRITE_FB_SECTION} ${coreLocked ? "pointer-events-none opacity-60" : ""}`}
      />
    ),
    location: tradeLocationEl,
    title: isExchangeProfile ? null : (
      <section className={`${TRADE_WRITE_FB_SECTION} ${coreLocked ? "pointer-events-none opacity-60" : ""}`}>
        <h4 className={TRADE_WRITE_FB_FIELD_HEAD}>{t("trade_101")}</h4>
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          readOnly={coreLocked}
          placeholder={
            isJobsProfile
              ? jobsListingKind === "hire"
                ? t("jobs_write_title_ph_hire")
                : t("jobs_write_title_ph_work")
              : ""
          }
          maxLength={isJobsProfile ? JOB_TITLE_MAX : 100}
          className={`${TRADE_WRITE_FB_CONTROL} ${
            extendedChromeErrors.title ? "border-sam-danger bg-sam-danger-soft" : ""
          }`}
        />
        {extendedChromeErrors.title ? (
          <p className="mt-1 sam-text-body-secondary text-sam-danger">{extendedChromeErrors.title}</p>
        ) : null}
        {isJobsProfile ? (
          <p className="mt-1 sam-text-helper text-sam-muted">
            {title.length}/{JOB_TITLE_MAX}
          </p>
        ) : null}
      </section>
    ),
    description: (
      <section className={TRADE_WRITE_FB_SECTION}>
        <h4 className={TRADE_WRITE_FB_FIELD_HEAD}>
          {isJobsProfile
            ? jobsListingKind === "work"
              ? t("jobs_write_intro_label")
              : t("jobs_write_description_label")
            : t("trade_write_content")}{" "}
          {isJobsProfile ? (
            <span className="text-sam-danger">*</span>
          ) : (
            <span className="font-normal text-sam-muted">{t("trade_001")}</span>
          )}
        </h4>
        <AutoGrowTextarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          readOnly={coreLocked || showDescriptionAppend}
          placeholder={
            isJobsProfile ? (jobsListingKind === "work" ? t("trade_008") : t("trade_036")) : ""
          }
          maxLength={isJobsProfile ? JOB_DESCRIPTION_MAX : undefined}
          className={`w-full ${PHILIFE_FB_TEXTAREA_CLASS} mt-0.5 min-h-[100px] rounded-ui-rect border px-3 py-2.5 text-[15px] outline-none placeholder:text-sam-meta focus:border-sam-primary ${
            extendedChromeErrors.description ? "border-sam-danger bg-sam-danger-soft" : "border-sam-border bg-sam-surface"
          } ${showDescriptionAppend ? "bg-sam-app text-sam-fg" : "text-sam-fg"}`}
        />
        {!showDescriptionAppend ? (
          <>
            <button
              type="button"
              className="mt-1.5 rounded-ui-rect border border-sam-border bg-sam-surface-muted px-2 py-1 text-[11px] leading-snug text-sam-fg"
              onClick={() => setFrequentPhrasesOpen(true)}
            >
              {t("trade_write_frequent_phrases")}
            </button>
            <TradeFrequentPhrasesSheet
              open={frequentPhrasesOpen}
              onClose={() => setFrequentPhrasesOpen(false)}
              onPickPhrase={(text) => {
                setDescription((d) => (d.trim() ? `${d}\n\n${text}` : text));
              }}
            />
          </>
        ) : null}
        {isJobsProfile ? (
          <p className="mt-1 text-right sam-text-helper text-sam-muted">
            {description.length}/{JOB_DESCRIPTION_MAX}
          </p>
        ) : isExchangeProfile ? (
          <p className="mt-1 text-[12px] text-sam-muted">{t("trade_066")}</p>
        ) : null}
        {extendedChromeErrors.description ? (
          <p className="sam-text-body-secondary text-sam-danger">{extendedChromeErrors.description}</p>
        ) : null}
        {showDescriptionAppend ? (
          <div className="mt-2 border-t border-sam-border-soft pt-2">
            <label className={TRADE_WRITE_FB_FIELD_LABEL}>
              {isExchangeProfile ? t("trade_117") : t("trade_116")}
            </label>
            {isJobsProfile ? (
              <p className="mb-1 text-[12px] text-sam-muted">
                {jobsListingKind === "work" ? t("jobs_write_append_hint") : t("trade_045")}
              </p>
            ) : null}
            <AutoGrowTextarea
              value={descriptionAppend}
              onChange={(e) => setDescriptionAppend(e.target.value)}
              placeholder=""
              className={`mt-0.5 w-full ${PHILIFE_FB_TEXTAREA_CLASS} min-h-[84px] rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2.5 text-[15px] outline-none focus:border-sam-primary`}
            />
          </div>
        ) : null}
      </section>
    ),
  };

  const ui3ItemInfoHeader = (
    <div data-ui3-slot="item">
      {rootTopicSelect}
      {extendedChromeSlots.topic}
    </div>
  );

  return (
    <div
      className={
        embeddedTier1 || suppressTier1Chrome
          ? "flex w-full min-w-0 flex-col bg-sam-app pb-[calc(6rem+var(--safe-bottom))]"
          : "min-h-screen bg-sam-app pb-[calc(6rem+var(--safe-bottom))]"
      }
    >
      <MobileDualActionBottomSheet
        open={draftResumeGate === "pending_choice"}
        onClose={() => {}}
        title={t("popup_q_resume_draft")}
        secondaryLabel={t("popup_btn_start_new")}
        onSecondary={handleDiscardPersistedDraft}
        primaryLabel={t("popup_btn_resume")}
        onPrimary={handleResumePersistedDraft}
        primaryTone="primary"
        zIndexClass={OVERLAY_Z_CLASS.nested}
        ariaLabel={t("trade_write_draft_resume_aria")}
        interactionMode="blocking"
      />
      {!suppressTier1Chrome ? (
        <WriteScreenTier1Sync
          tier1Mode={embeddedTier1 ? "embedded" : "global"}
          title={tradeWriteHeaderTitle}
          backHref={backHref}
          onRequestClose={onCancel}
        />
      ) : null}
      {/* D2 (Owner 2026-11-03): 글쓰기 시트 안(주제 선택 칸을 넘겨받음)에서는 시트가 이미 좌우 여백을 준다 — 폼이 여백을 한 번 더 주면 주제를 고른 순간 화면이 좁아지며 밀린다. 시트 안에서는 여백 없이 같은 폭. */}
      <form
        id={TRADE_WRITE_FORM_ID}
        onSubmit={handleSubmit}
        className={rootTopicSelect != null ? "min-w-0 w-full max-w-full space-y-0" : APP_TRADE_WRITE_FORM_FB_STACK_CLASS}
      >
        {tradePolicyHintKey ? (
          <div className="rounded-ui-rect border border-sam-warning/15 bg-sam-warning-soft px-3 py-1.5 sam-text-body-secondary text-sam-warning">
            {t(tradePolicyHintKey)}
          </div>
        ) : null}
        {isJobsProfile ? (
          <>
            <div data-ui3-slot="photos">{extendedChromeSlots.images}</div>
            <div data-ui3-slot="title">{extendedChromeSlots.title}</div>
            <JobsExtendedWriteFields
              category={category}
              onSuccess={onSuccess}
              onCancel={onCancel}
              onMeaningfulTradeDraftChange={onMeaningfulTradeDraftChange}
              suppressTier1Chrome
              editPostId={editPostId}
              ownerEditSnapshot={ownerEditSnapshot}
              tradePolicy={tradePolicy}
              registerController={registerJobsController}
              chrome={extendedChrome}
              onListingKindChange={setJobsListingKind}
              itemInfoHeader={ui3ItemInfoHeader}
            />
            <div data-ui3-slot="description">{extendedChromeSlots.description}</div>
            <div data-ui3-slot="location">{extendedChromeSlots.location}</div>
          </>
        ) : isExchangeProfile ? (
          <>
            <div data-ui3-slot="photos">{extendedChromeSlots.images}</div>
            <ExchangeExtendedWriteFields
              category={category}
              onSuccess={onSuccess}
              onCancel={onCancel}
              onMeaningfulTradeDraftChange={onMeaningfulTradeDraftChange}
              suppressTier1Chrome
              editPostId={editPostId}
              ownerEditSnapshot={ownerEditSnapshot}
              tradePolicy={tradePolicy}
              registerController={registerExchangeController}
              chrome={extendedChrome}
              itemInfoHeader={ui3ItemInfoHeader}
            />
            <div data-ui3-slot="description">{extendedChromeSlots.description}</div>
            <div data-ui3-slot="location">{extendedChromeSlots.location}</div>
          </>
        ) : (
          <>
        <div data-ui3-slot="photos">
        {!(isUsedCarSkin && usedCarWriteTradeMode === "buy") ? (
            <ImageUploader
              allowReorder
              value={images}
              onChange={handleImagesChange}
              maxCount={maxProductImages}
              label={t("trade_write_photos")}
              required={tradeWriteImagesRequired}
              disabled={coreLocked}
              compact={false}
              variant="trade"
            />
        ) : null}
        {errors.images ? <p className="mt-1 text-[12px] text-sam-danger">{errors.images}</p> : null}
        </div>
        <section data-ui3-slot="title" className={`${TRADE_WRITE_FB_SECTION} ${coreLocked ? "pointer-events-none opacity-60" : ""}`}>
          <h4 className={TRADE_WRITE_FB_FIELD_HEAD}>
            {t("trade_write_title")}{skinKey === "used-car" || skinKey === "rent-car" ? null : (
              <> <span className="text-sam-danger">*</span></>
            )}
          </h4>
          {skinKey === "used-car" || skinKey === "rent-car" ? (
            <p className={`mt-0.5 min-h-[44px] ${TRADE_WRITE_FB_CONTROL} bg-sam-app text-sam-fg`}>
              {listingTitlePreview || " "}
            </p>
          ) : (
            <>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                readOnly={coreLocked}
                placeholder=""
                maxLength={100}
                className={`mt-0.5 w-full ${TRADE_WRITE_FB_CONTROL}`}
                aria-invalid={!!errors.title}
              />
              {errors.title ? <p className="mt-1 text-[12px] text-sam-danger">{errors.title}</p> : null}
            </>
          )}
        </section>
        <div data-ui3-slot="price">
        {(hasPrice || (hasFreeShare && !isUsedCarSkin && !isRentCarSkin)) &&
          skinKey !== "real-estate" &&
          skinKey !== "rent-car" &&
          !(isUsedCarSkin && usedCarWriteTradeMode === "buy") && (
          <section className={TRADE_WRITE_FB_SECTION}>
            {((hasFreeShare && !isUsedCarSkin) || (hasDirectDeal && !isUsedCarSkin)) && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pb-1">
                {hasFreeShare && hasDirectDeal && !isUsedCarSkin ? (
                  isGeneralTradeSkin ? (
                    <div role="radiogroup" aria-label={t("trade_014")} className="flex w-full gap-2">
                      <button
                        type="button"
                        className={`flex-1 rounded-full border px-4 py-2.5 sam-text-body font-medium transition ${!isFreeShare ? TRADE_WRITE_PILL_ACTIVE : TRADE_WRITE_PILL_IDLE}`}
                        onClick={() => {
                          setIsFreeShare(false);
                          setIsDirectDeal(true);
                        }}
                      >
                        {t("trade_write_sell_cta")}
                      </button>
                      <button
                        type="button"
                        className={`flex-1 rounded-full border px-4 py-2.5 sam-text-body font-medium transition ${isFreeShare ? TRADE_WRITE_PILL_ACTIVE : TRADE_WRITE_PILL_IDLE}`}
                        onClick={() => {
                          setIsFreeShare(true);
                          setIsDirectDeal(false);
                        }}
                      >
                        {t("trade_write_share_cta")}
                      </button>
                    </div>
                  ) : (
                  <div role="radiogroup" aria-label={t("trade_014")} className="flex flex-wrap gap-x-5 gap-y-2">
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="radio"
                        name="samarket-trade-share-mode"
                        className="border-sam-border text-sam-primary focus:ring-sam-primary/30"
                        checked={!isFreeShare}
                        onChange={() => {
                          setIsFreeShare(false);
                          setIsDirectDeal(true);
                        }}
                      />
                      <span className="sam-text-body text-sam-fg">{t("trade_108")}</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="radio"
                        name="samarket-trade-share-mode"
                        className="border-sam-border text-sam-primary focus:ring-sam-primary/30"
                        checked={isFreeShare}
                        onChange={() => {
                          setIsFreeShare(true);
                          setIsDirectDeal(false);
                        }}
                      />
                      <span className="sam-text-body text-sam-fg">{t("trade_050")}</span>
                    </label>
                  </div>
                  )
                ) : (
                  <>
                    {hasFreeShare && !isUsedCarSkin && (
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={isFreeShare}
                          onChange={(e) => setIsFreeShare(e.target.checked)}
                          className="rounded border-sam-border"
                        />
                        <span className="sam-text-body text-sam-fg">{t("trade_050")}</span>
                      </label>
                    )}
                    {hasDirectDeal && !isUsedCarSkin && (
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={isDirectDeal}
                          onChange={(e) => setIsDirectDeal(e.target.checked)}
                          className="rounded border-sam-border"
                        />
                        <span className="sam-text-body text-sam-fg">{t("trade_108")}</span>
                      </label>
                    )}
                  </>
                )}
              </div>
            )}
            {hasPrice && (!isFreeShare || isUsedCarSkin) && (
              <>
                <label
                  className={`${TRADE_WRITE_FB_FIELD_LABEL} ${!isUsedCarSkin && (hasFreeShare || hasDirectDeal) ? "mt-1" : ""}`}
                >
                  {t("trade_write_price")} <span className="text-sam-danger">*</span>
                </label>
                <TradePriceCurrencyRadio
                  value={priceCurrency}
                  onChange={(c) => setCurrency(c)}
                  disabled={coreLocked}
                />
                <div
                  className={`${TRADE_WRITE_FB_CONTROL_ROW} focus-within:ring-2 focus-within:ring-signature/20`}
                >
                  <span className="shrink-0 sam-text-body font-medium text-sam-muted">
                    {currencyUnit}
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={price}
                    onChange={(e) => setPrice(formatPriceInput(e.target.value))}
                    placeholder={t("trade_006")}
                    className="min-w-0 flex-1 border-0 bg-transparent p-0 sam-text-body text-sam-fg outline-none placeholder:text-sam-meta"
                    aria-invalid={!!errors.price}
                  />
                </div>
                {errors.price && <p className="mt-1 text-[12px] text-sam-danger">{errors.price}</p>}
              </>
            )}
          </section>
        )}
        {skinKey === "real-estate" ? (
          <section className={`${TRADE_WRITE_FB_SECTION} ${coreLocked ? "pointer-events-none opacity-60" : ""}`}>
            <TradePriceCurrencyRadio value={priceCurrency} onChange={(c) => setCurrency(c)} disabled={coreLocked} />
            <GenericTradeWriteFields
              fields={realEstateAdaptedFields.filter(
                (f) => f.id === "price" || f.id === "deposit" || f.id === "monthly"
              )}
              values={realEstateFieldValues}
              onChange={onRealEstateCompositionChange}
              errors={errors}
              disabled={coreLocked}
              currencyUnit={currencyUnit}
            />
          </section>
        ) : null}
        {skinKey === "rent-car" ? (
          <section className={`${TRADE_WRITE_FB_SECTION} ${coreLocked ? "pointer-events-none opacity-60" : ""}`}>
            <TradePriceCurrencyRadio value={priceCurrency} onChange={(c) => setCurrency(c)} disabled={coreLocked} />
            <GenericTradeWriteFields
              fields={rentCarAdaptedFields.filter((f) => f.id === "daily_price")}
              values={rentCarFieldValues}
              onChange={onRentCarCompositionChange}
              errors={errors}
              disabled={coreLocked}
              currencyUnit={currencyUnit}
            />
          </section>
        ) : null}
        {isUsedCarSkin && usedCarWriteTradeMode === "buy" ? (
          <section className={`${TRADE_WRITE_FB_SECTION} ${coreLocked ? "pointer-events-none opacity-60" : ""}`}>
            <TradePriceCurrencyRadio value={priceCurrency} onChange={(c) => setCurrency(c)} disabled={coreLocked} />
            <UsedCarBuyFields
              bodyTypeKey={usedCarBodyTypeKey}
              setBodyTypeKey={setUsedCarBodyTypeKey}
              carYear={carYear}
              setCarYear={setCarYear}
              price={price}
              setPrice={setPrice}
              currencyUnitLabel={currencyUnit}
              disabled={coreLocked}
              enabledFieldIds={compositionWriteFieldIds}
              fieldsSlot="price"
              errors={{
                bodyType: errors.usedCarBodyType,
                carYear: errors.carYear,
                price: errors.price,
              }}
            />
          </section>
        ) : null}
        </div>
        <div data-ui3-slot="item">
        {rootTopicSelect}
        {/* D3: 하위 주제가 있을 때만 칸을 그린다(빈 칸 결함) */}
        <WriteTradeTopicSection
          category={category}
          value={tradeTopicChildId}
          onChange={setTradeTopicChildId}
          compact
          wrapperClassName={`${TRADE_WRITE_FB_SECTION} ${coreLocked ? "pointer-events-none opacity-60" : ""}`}
        />
        {skinKey === "used-car" && compositionWriteFieldIds.has("car_trade") ? (
          <>
            <section className={`${TRADE_WRITE_FB_SECTION} ${coreLocked ? "pointer-events-none opacity-60" : ""}`}>
              <h4 className={TRADE_WRITE_FB_BLOCK_TITLE}>
                {t("trade_write_kind")} <span className="text-sam-danger">*</span>
              </h4>
              <div className="flex flex-wrap gap-3 pt-0.5">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={usedCarTrade === "sell"}
                    onChange={(e) => setUsedCarTrade(e.target.checked ? "sell" : null)}
                    className="h-4 w-4 rounded border-sam-border text-sam-primary focus:ring-sam-primary/30"
                  />
                  <span className="sam-text-body text-sam-fg">{t("trade_126")}</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={usedCarTrade === "buy"}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      if (checked) setImages([]);
                      setUsedCarTrade(checked ? "buy" : null);
                    }}
                    className="h-4 w-4 rounded border-sam-border text-sam-primary focus:ring-sam-primary/30"
                  />
                  <span className="sam-text-body text-sam-fg">{t("trade_071")}</span>
                </label>
              </div>
              {(errors.usedCarTrade || errors.title) && (
                <p className="mt-1.5 text-[12px] text-sam-danger">{errors.usedCarTrade || errors.title}</p>
              )}
            </section>
            {usedCarTrade === "buy" ? (
              <section className={`${TRADE_WRITE_FB_SECTION} ${coreLocked ? "pointer-events-none opacity-60" : ""}`}>
                <h4 className={TRADE_WRITE_FB_FIELD_HEAD}>
                  {t("trade_write_wanted_model")} <span className="font-normal text-sam-muted">{t("trade_001")}</span>
                </h4>
                <input
                  type="text"
                  value={carModel}
                  onChange={(e) => setCarModel(e.target.value)}
                  readOnly={coreLocked}
                  placeholder=""
                  maxLength={100}
                  className={`mt-0.5 w-full ${TRADE_WRITE_FB_CONTROL}`}
                />
              </section>
            ) : null}
          </>
        ) : null}
        {skinKey === "real-estate" && (
          <section className={`${TRADE_WRITE_FB_SECTION} ${coreLocked ? "pointer-events-none opacity-60" : ""}`}>
            <h4 className={TRADE_WRITE_FB_BLOCK_TITLE}>{t("trade_021")}</h4>
            <GenericTradeWriteFields
              fields={realEstateAdaptedFields}
              values={realEstateFieldValues}
              onChange={onRealEstateCompositionChange}
              errors={errors}
              disabled={coreLocked}
              currencyUnit={currencyUnit}
              skipFieldIds={["price", "deposit", "monthly"]}
            />
          </section>
        )}
        {skinKey === "used-car" && (
          <section className={`${TRADE_WRITE_FB_SECTION} ${coreLocked ? "pointer-events-none opacity-60" : ""}`}>
            <h4 className={TRADE_WRITE_FB_BLOCK_TITLE}>{t("trade_112")}</h4>
            {usedCarWriteTradeMode === "buy" ? (
              <UsedCarBuyFields
                bodyTypeKey={usedCarBodyTypeKey}
                setBodyTypeKey={setUsedCarBodyTypeKey}
                carYear={carYear}
                setCarYear={setCarYear}
                price={price}
                setPrice={setPrice}
                currencyUnitLabel={currencyUnit}
                disabled={coreLocked}
                enabledFieldIds={compositionWriteFieldIds}
                fieldsSlot="item"
                errors={{
                  bodyType: errors.usedCarBodyType,
                  carYear: errors.carYear,
                  price: errors.price,
                }}
              />
            ) : (
              <div className="space-y-2">
                <UsedCarSellFields
                  carModel={carModel}
                  setCarModel={setCarModel}
                  carYear={carYear}
                  setCarYear={setCarYear}
                  mileage={mileage}
                  setMileage={setMileage}
                  brandKey={usedCarBrandKey}
                  setBrandKey={setUsedCarBrandKey}
                  modelKey={usedCarModelKey}
                  setModelKey={setUsedCarModelKey}
                  mileagePresetKey={usedCarMileagePresetKey}
                  setMileagePresetKey={setUsedCarMileagePresetKey}
                  transmission={transmission}
                  setTransmission={setTransmission}
                  fuelType={fuelType}
                  setFuelType={setFuelType}
                  enabledFieldIds={compositionWriteFieldIds}
                  errors={{
                    carYear: errors.carYear,
                    carModel: errors.carModel,
                    mileage: errors.mileage,
                  }}
                />
                {compositionWriteFieldIds.has("has_accident") ? (
                <label className="flex cursor-pointer items-center gap-2 pt-0.5 whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={carHasAccident}
                    onChange={(e) => setCarHasAccident(e.target.checked)}
                    className="h-4 w-4 rounded border-sam-border text-sam-primary focus:ring-sam-primary/30"
                  />
                  <span className="sam-text-body-secondary text-sam-fg whitespace-nowrap">{t("trade_069")}</span>
                </label>
                ) : null}
              </div>
            )}
          </section>
        )}
        {skinKey === "rent-car" && (
          <section className={`${TRADE_WRITE_FB_SECTION} ${coreLocked ? "pointer-events-none opacity-60" : ""}`}>
            <h4 className={TRADE_WRITE_FB_BLOCK_TITLE}>{t("cat_skin_rent_car")}</h4>
            <div className="space-y-2">
              <UsedCarSellFields
                carModel={carModel}
                setCarModel={setCarModel}
                carYear={carYear}
                setCarYear={setCarYear}
                mileage={mileage}
                setMileage={setMileage}
                brandKey={usedCarBrandKey}
                setBrandKey={setUsedCarBrandKey}
                modelKey={usedCarModelKey}
                setModelKey={setUsedCarModelKey}
                mileagePresetKey={usedCarMileagePresetKey}
                setMileagePresetKey={setUsedCarMileagePresetKey}
                transmission={transmission}
                setTransmission={setTransmission}
                fuelType={fuelType}
                setFuelType={setFuelType}
                showMileage={false}
                enabledFieldIds={compositionWriteFieldIds}
                errors={{
                  carYear: errors.carYear,
                  carModel: errors.carModel,
                }}
              />
              <GenericTradeWriteFields
                fields={rentCarAdaptedFields}
                values={rentCarFieldValues}
                onChange={onRentCarCompositionChange}
                errors={errors}
                disabled={coreLocked}
                currencyUnit={currencyUnit}
                skipFieldIds={[
                  "make",
                  "model",
                  "year",
                  "transmission",
                  "fuel_type",
                  "images",
                  "description",
                  "location",
                  "daily_price",
                ]}
              />
            </div>
          </section>
        )}
        {isGeneralTradeSkin ? (
            <GenericTradeWriteFields
              wrapperClassName={`${TRADE_WRITE_FB_SECTION} ${coreLocked ? "pointer-events-none opacity-60" : ""}`}
              fields={generalAdaptedFields}
              values={generalFieldValues}
              onChange={(fieldId, value) => {
                if (fieldId === "title") setTitle(String(value));
                else if (fieldId === "price") setPrice(String(value));
                else if (fieldId === "description") setDescription(String(value));
                else if (fieldId === "is_free_share") setIsFreeShare(value === true);
              }}
              errors={errors}
              disabled={coreLocked}
              currencyUnit={currencyUnit}
              skipFieldIds={["title", "price", "description", "is_free_share", "is_price_offer"]}
            />
        ) : null}
        </div>
        <section data-ui3-slot="description" className={TRADE_WRITE_FB_SECTION}>
          <h4 className={TRADE_WRITE_FB_FIELD_HEAD}>
            {t("trade_write_content")} <span className="text-sam-danger">*</span>
          </h4>
          <AutoGrowTextarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            readOnly={coreLocked || showDescriptionAppend}
            placeholder=""
            className={`w-full ${PHILIFE_FB_TEXTAREA_CLASS} mt-0.5 min-h-[100px] rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2.5 text-[15px] text-sam-fg outline-none placeholder:text-sam-meta focus:border-sam-primary`}
            aria-invalid={!!errors.description}
          />
          {!showDescriptionAppend ? (
            <>
              <button
                type="button"
                className="mt-1.5 rounded-ui-rect border border-sam-border bg-sam-surface-muted px-2 py-1 text-[11px] leading-snug text-sam-fg"
                onClick={() => setFrequentPhrasesOpen(true)}
              >
                {t("trade_write_frequent_phrases")}
              </button>
              <TradeFrequentPhrasesSheet
                open={frequentPhrasesOpen}
                onClose={() => setFrequentPhrasesOpen(false)}
                onPickPhrase={(text) => {
                  setDescription((d) => (d.trim() ? `${d}\n\n${text}` : text));
                }}
              />
            </>
          ) : null}
          {errors.description && <p className="mt-1 text-[12px] text-sam-danger">{errors.description}</p>}
          {showDescriptionAppend ? (
            <div className="mt-2 border-t border-sam-border-soft pt-2">
              <label className={TRADE_WRITE_FB_FIELD_LABEL}>{t("trade_116")}</label>
              <AutoGrowTextarea
                value={descriptionAppend}
                onChange={(e) => setDescriptionAppend(e.target.value)}
                placeholder=""
                className={`mt-0.5 w-full ${PHILIFE_FB_TEXTAREA_CLASS} min-h-[84px] rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2.5 text-[15px] outline-none focus:border-sam-primary`}
              />
            </div>
          ) : null}
        </section>
        <div data-ui3-slot="location">{tradeLocationEl}</div>
        <section
          data-ui3-slot="call-policy"
          className={`${TRADE_WRITE_FB_SECTION} ${coreLocked ? "pointer-events-none opacity-60" : ""}`}
        >
          <h4 className={`${TRADE_WRITE_FB_FIELD_HEAD} font-normal text-sam-muted`}>{t("trade_016")}</h4>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-0.5">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="radio"
                name="trade_chat_call_policy"
                className="mt-0"
                checked={tradeChatCallPolicy === "none"}
                onChange={() => setTradeChatCallPolicy("none")}
              />
              <span className="sam-text-body font-medium text-sam-fg">{t("trade_062")}</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="radio"
                name="trade_chat_call_policy"
                className="mt-0"
                checked={tradeChatCallPolicy === "voice_only"}
                onChange={() => setTradeChatCallPolicy("voice_only")}
              />
              <span className="sam-text-body font-medium text-sam-fg">{t("trade_097")}</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="radio"
                name="trade_chat_call_policy"
                className="mt-0"
                checked={tradeChatCallPolicy === "voice_and_video"}
                onChange={() => setTradeChatCallPolicy("voice_and_video")}
              />
              <span className="sam-text-body font-medium text-sam-fg">{t("trade_096")}</span>
            </label>
          </div>
        </section>
          </>
        )}
        {errors.submit && (
          <p className="px-4 py-2 sam-text-body-secondary text-sam-danger">{errors.submit}</p>
        )}
        <div data-ui3-slot="submit">
        <SubmitButton
          formId={TRADE_WRITE_FORM_ID}
          label={editPostId ? t("trade_write_submit_edit") : t("trade_write_submit")}
          submitting={isJobsProfile ? jobsSubmitting : isExchangeProfile ? exchangeSubmitting : submitting}
          submittingLabel={editPostId ? t("trade_write_submitting_edit") : t("trade_write_submitting")}
          onCancel={onCancel}
        />
        </div>
      </form>
    </div>
  );
}
