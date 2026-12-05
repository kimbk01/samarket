"use client";

import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { DetailHeader } from "@/components/layout/sector-header";
import { SamarketThumbnail } from "@/components/common/SamarketThumbnail";
import { dispatchWrittenReviewUpdated } from "@/lib/mypage/written-review-events";
import {
  fetchMeStoreOrderDetailDeduped,
  invalidateMeStoreOrderClientCaches,
  invalidateStoreReviewsPublicClientCaches,
} from "@/lib/stores/store-delivery-api-client";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { StoreCommerceBottomActionShell } from "@/components/stores/commerce/StoreCommerceBottomActionShell";
import { APP_MAIN_COLUMN_CLASS } from "@/lib/ui/app-content-layout";
import {
  STORE_COMMERCE_ACTION_SUBMIT_FULL_CLASS,
} from "@/lib/stores/store-commerce-bottom-action-bar";
import {
  STORE_ORDER_REVIEW_FOOTER_CHROME_CLASS,
  STORE_ORDER_REVIEW_SCROLL_BODY_CLASS,
  resolveStoreOrderReviewScrollInnerClass,
} from "@/lib/stores/store-order-review-page-layout";
import {
  resolveStoreOrderReviewSubmitErrorKey,
  STORE_ORDER_REVIEW_VIEWPORT_SHELL_CLASS,
} from "@/lib/stores/store-order-review-form-errors";
import {
  StoreReviewThumbIcon,
  storeReviewThumbVoteButtonClass,
} from "@/components/stores/review/StoreReviewThumbIcon";
import { Star } from "lucide-react";
import { MobileConfirmBottomSheet } from "@/components/ui/MobileConfirmBottomSheet";
import { MyStateView } from "@/components/mypage/ds/MyStateView";
import {
  MY_STICKY_CTA_BAR_SURFACE_CLASS,
  MY_STICKY_CTA_PRIMARY_BUTTON_CLASS,
  MY_STICKY_CTA_ROW_CLASS,
} from "@/components/mypage/ds/MyStickyCta";
import { useMypageSubmitGuard } from "@/lib/mypage/use-mypage-submit-guard";
import { MYPAGE_BODY_COLUMN_CLASS } from "@/lib/ui/mypage-responsive-breakpoints";
import { useMypageUnsavedLeaveGuard } from "@/lib/mypage/use-mypage-unsaved-leave-guard";
import {
  prepareImageFileForFunctionUpload,
  readFunctionUploadJson,
} from "@/lib/media/client-image-upload-prepare";
import { BUYER_STORE_ORDERS_LIST_PATH, buyerStoreOrderDetailPath } from "@/lib/delivery/customer/buyer-store-order-routes";
import { noteAppReviewMoment } from "@/lib/app-review/note-app-review-moment";

/** S33 주문 정보 로딩 — 별 5 + 메뉴 행 2 + 사진 칸 1 + 입력 박스 */
function StoreOrderReviewSkeleton() {
  const bone = "bg-sam-border-soft/70 motion-safe:animate-pulse";
  return (
    <div aria-busy="true" data-testid="store-order-review-skeleton" className="space-y-6">
      <div className="flex justify-center gap-1.5 py-1">
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} className={`h-11 w-11 rounded-full ${bone}`} />
        ))}
      </div>
      <span className={`block h-36 w-full rounded-ui-rect ${bone}`} />
      <span className={`block h-20 w-20 rounded-ui-rect ${bone}`} />
      {[0, 1].map((i) => (
        <span key={i} data-skeleton-row="" className={`block h-14 w-full rounded-ui-rect ${bone}`} />
      ))}
    </div>
  );
}

type ItemRow = { id: string; product_id: string; product_title_snapshot: string; qty?: number };

function CameraIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" className="text-sam-muted" aria-hidden>
      <path
        d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2v11z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="13" r="4" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

export function StoreOrderReviewForm({
  ordersHub = false,
  layout = "fullscreen",
  orderId: orderIdProp,
  onSubmittedSuccess,
  onDismiss,
}: {
  ordersHub?: boolean;
  /** fullscreen: 상단 X + 매장명 / inline: 폼만 / slide: 슬라이드 패널 본문 */
  layout?: "fullscreen" | "inline" | "slide";
  /** 라우트 params 대신 주문 id (슬라이드 패널) */
  orderId?: string;
  onSubmittedSuccess?: () => void;
  /** slide — 닫기·이미 작성됨 등 */
  onDismiss?: () => void;
}) {
  const { t } = useI18n();
  const onMypagePath = (usePathname() ?? "").startsWith("/mypage/");
  const params = useParams();
  const router = useRouter();
  const orderId =
    (typeof orderIdProp === "string" ? orderIdProp.trim() : "") ||
    (typeof params?.orderId === "string" ? params.orderId : "");
  /** S6 — 주문 상세·목록 정본은 내정보 주소 하나 (`buyer-store-order-routes`) */
  const detailHref = orderId ? buyerStoreOrderDetailPath(orderId) : BUYER_STORE_ORDERS_LIST_PATH;
  const listHref = BUYER_STORE_ORDERS_LIST_PATH;

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  /** 주문 정보 조회 실패 — "작성 불가" 안내와 구분해 오류+재시도 */
  const [loadFailed, setLoadFailed] = useState(false);
  const [storeName, setStoreName] = useState("");
  const [items, setItems] = useState<ItemRow[]>([]);
  const [canSubmit, setCanSubmit] = useState(false);
  const [hasReview, setHasReview] = useState(false);

  const [rating, setRating] = useState(5);
  const [content, setContent] = useState("");
  const [ownerOnly, setOwnerOnly] = useState(false);
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [itemVote, setItemVote] = useState<Record<string, "up" | "down">>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!orderId) {
      setLoading(false);
      setErr(t("mypage_comp_store_review_load_failed"));
      return;
    }
    setLoading(true);
    setErr(null);
    setLoadFailed(false);
    try {
      const { json } = await fetchMeStoreOrderDetailDeduped(orderId);
      const j = json as {
        ok?: boolean;
        error?: string;
        order?: { store_name?: string };
        items?: unknown;
        review?: { id?: string };
        can_submit_review?: boolean;
      };
      if (!j?.ok) {
        setErr(t("mypage_comp_store_review_load_failed"));
        setLoadFailed(true);
        return;
      }
      setStoreName(String(j.order?.store_name ?? ""));
      const raw = (j.items ?? []) as Record<string, unknown>[];
      setItems(
        raw
          .map((r) => ({
            id: String(r.id ?? ""),
            product_id: String(r.product_id ?? ""),
            product_title_snapshot: String(r.product_title_snapshot ?? ""),
            qty: typeof r.qty === "number" ? r.qty : Number(r.qty) || 1,
          }))
          .filter((row) => row.id.trim().length > 0)
      );
      setHasReview(!!j.review?.id);
      setCanSubmit(!!j.can_submit_review);
    } catch {
      setErr(t("mypage_comp_network_error"));
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, [orderId, t]);

  /** 제출 중복 방지 — 연타해도 POST 1회 */
  const submitGuard = useMypageSubmitGuard();
  /** 내정보 인라인 화면만 미저장 이탈 확인(T3) — 배달 허브·슬라이드 패널은 기존 동작 유지 */
  const leaveGuardEnabled = layout === "inline" && !ordersHub;
  const formDirty =
    content.trim().length > 0 || imageUrls.length > 0 || Object.keys(itemVote).length > 0 || ownerOnly;
  const leaveGuard = useMypageUnsavedLeaveGuard(leaveGuardEnabled && formDirty && !submitGuard.pending);

  useEffect(() => {
    void load();
  }, [load]);

  async function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files?.length || !orderId) return;
    const remain = 3 - imageUrls.length;
    if (remain <= 0) return;
    setUploadBusy(true);
    setErr(null);
    try {
      const toUpload = Array.from(files).slice(0, remain);
      const uploaded: string[] = [];
      for (const file of toUpload) {
        // IMG-02: 함수 본문 한도 아래로 먼저 축소 · 413(비 JSON)은 용량 안내
        const prepared = await prepareImageFileForFunctionUpload(file);
        if (!prepared.ok) {
          setErr(t("mypage_comp_store_review_upload_too_large"));
          break;
        }
        const fd = new FormData();
        fd.append("order_id", orderId);
        fd.append("file", prepared.file);
        const res = await fetch("/api/me/store-reviews/upload-image", {
          method: "POST",
          body: fd,
          credentials: "include",
        });
        const j = await readFunctionUploadJson<{ ok?: boolean; url?: string; error?: string }>(res);
        if (!res.ok || !j?.ok || !j.url) {
          setErr(
            t(
              j.error === "file_too_large"
                ? "mypage_comp_store_review_upload_too_large"
                : "mypage_comp_store_review_upload_failed"
            )
          );
          break;
        }
        uploaded.push(String(j.url));
      }
      // RV-03 — 업로드 중 × 로 지운 사진이 되살아나지 않게 현재 목록에 새 URL 만 덧붙인다(최대 3장)
      if (uploaded.length) setImageUrls((prev) => [...prev, ...uploaded].slice(0, 3));
    } catch {
      setErr(t("mypage_comp_store_review_upload_error"));
    } finally {
      setUploadBusy(false);
      e.target.value = "";
    }
  }

  function removeImage(i: number) {
    setImageUrls((prev) => prev.filter((_, idx) => idx !== i));
  }

  function setVote(lineId: string, v: "up" | "down") {
    setItemVote((prev) => {
      const cur = prev[lineId];
      const next = { ...prev };
      if (cur === v) delete next[lineId];
      else next[lineId] = v;
      return next;
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!orderId || !canSubmit) return;
    await submitGuard.run(() => submitOnce());
  }

  async function submitOnce() {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/me/store-reviews", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          order_id: orderId,
          rating,
          content: content.trim(),
          owner_only: ownerOnly,
          image_urls: imageUrls,
          item_feedback: itemVote,
        }),
      });
      const json = await res.json();
      if (!json?.ok) {
        const code = typeof json?.error === "string" ? json.error : "failed";
        setErr(t(resolveStoreOrderReviewSubmitErrorKey(code)));
        return;
      }
      // RV-02 · RV-04 — 주문 상세(「리뷰 쓰기」 CTA)·매장 리뷰 목록/요약 클라이언트 캐시가 작성 전 상태를 내지 않게
      invalidateMeStoreOrderClientCaches(orderId);
      invalidateStoreReviewsPublicClientCaches();
      dispatchWrittenReviewUpdated();
      /** 앱 스토어 리뷰 요청 — 좋은 순간(매장 리뷰 저장 성공 · 별점 무관 — Apple 「filtered feedback」 금지) */
      noteAppReviewMoment("store_review");
      if (onSubmittedSuccess) {
        onSubmittedSuccess();
        return;
      }
      router.replace(detailHref);
      router.refresh();
    } catch {
      setErr(t("mypage_comp_network_error"));
    } finally {
      setBusy(false);
    }
  }

  const headerTitle = storeName.trim() || t("mypage_comp_store_review_title_default");

  const submitDisabled = busy || uploadBusy || submitGuard.pending || content.trim().length < 5;
  const submitLabel = busy ? t("mypage_comp_store_review_submitting") : t("mypage_comp_store_review_submit");
  /** 내정보 주문 후기 — 내정보 공통 하단 버튼 바 모양(`MyStickyCta` SSOT). 주문 도메인 화면은 기존 커머스 바 */
  const reviewSubmitFooter = onMypagePath ? (
    <div
      className={`${STORE_ORDER_REVIEW_FOOTER_CHROME_CLASS} ${MY_STICKY_CTA_BAR_SURFACE_CLASS} pb-[var(--safe-bottom,0px)]`}
      data-store-review-submit=""
    >
      <div className={MY_STICKY_CTA_ROW_CLASS}>
        <button type="submit" disabled={submitDisabled} className={MY_STICKY_CTA_PRIMARY_BUTTON_CLASS}>
          {submitLabel}
        </button>
      </div>
    </div>
  ) : (
    <div className={STORE_ORDER_REVIEW_FOOTER_CHROME_CLASS}>
      <StoreCommerceBottomActionShell
        variant="review-submit"
        inline
        portal={false}
        dataAttribute="data-store-review-submit"
      >
        <div className={`${APP_MAIN_COLUMN_CLASS} w-full min-w-0 px-4 md:px-6`}>
          <button
            type="submit"
            disabled={busy || uploadBusy || submitGuard.pending || content.trim().length < 5}
            className={STORE_COMMERCE_ACTION_SUBMIT_FULL_CLASS}
          >
            {busy ? t("mypage_comp_store_review_submitting") : t("mypage_comp_store_review_submit")}
          </button>
        </div>
      </StoreCommerceBottomActionShell>
    </div>
  );

  const reviewFormFields = (
    <>
      <div className="flex justify-center gap-1.5 py-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => setRating(n)}
            className="flex h-11 w-11 items-center justify-center rounded-full transition-transform active:scale-95"
            aria-label={t("mypage_comp_store_review_rating_aria", { n })}
          >
            <Star
              className={`h-8 w-8 ${n <= rating ? "text-sam-warning" : "text-sam-meta"}`}
              strokeWidth={1.5}
              fill={n <= rating ? "currentColor" : "none"}
            />
          </button>
        ))}
      </div>

      <div>
        <textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          rows={6}
          maxLength={2000}
          placeholder={t("mypage_comp_store_review_placeholder")}
          className="w-full resize-none rounded-ui-rect border border-sam-border bg-sam-app/80 px-4 py-3 sam-text-body leading-relaxed text-sam-fg placeholder:text-sam-meta"
        />
      </div>

      <div>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          multiple
          onChange={(e) => void onPickFile(e)}
        />
        <div className="flex flex-wrap gap-2">
          {imageUrls.map((url, i) => (
            <div key={url} className="relative h-20 w-20 overflow-hidden rounded-ui-rect border border-sam-border bg-sam-surface-muted">
              <SamarketThumbnail
                src={url}
                fill
                roundedClassName="rounded-ui-rect"
                className="bg-sam-surface-muted"
              />
              <button
                type="button"
                onClick={() => removeImage(i)}
                className="absolute right-0 top-0 flex h-[var(--delivery-touch-min)] w-[var(--delivery-touch-min)] items-start justify-end p-0.5"
                aria-label={t("mypage_comp_store_review_photo_delete_aria")}
              >
                {/* UI-11 — 보이는 원은 24px 그대로, 터치 영역은 44px (썸네일 overflow 안이라 버튼 자체를 키움) */}
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-sam-fg/60 text-xs text-sam-surface" aria-hidden>
                  ×
                </span>
              </button>
            </div>
          ))}
          {imageUrls.length < 3 ? (
            <button
              type="button"
              disabled={uploadBusy}
              onClick={() => fileInputRef.current?.click()}
              className="flex h-20 w-20 flex-col items-center justify-center rounded-ui-rect border-2 border-dashed border-sam-border bg-sam-app text-sam-muted disabled:opacity-50"
            >
              <CameraIcon />
              <span className="mt-1 sam-text-xxs font-medium">{t("mypage_comp_store_review_photo")}</span>
            </button>
          ) : null}
        </div>
      </div>

      <label className="flex cursor-pointer items-start gap-3 rounded-ui-rect border border-sam-border-soft bg-sam-app/60 px-3 py-3">
        <input
          type="checkbox"
          checked={ownerOnly}
          onChange={(e) => setOwnerOnly(e.target.checked)}
          className="mt-0.5 h-4 w-4 rounded border-sam-border"
        />
        <span className="sam-text-body leading-snug text-sam-fg">{t("mypage_comp_store_review_owner_only")}</span>
      </label>
      <p className="-mt-4 sam-text-xxs leading-snug text-sam-muted">
        {t("mypage_comp_store_review_owner_only_hint")}
      </p>

      {items.length > 0 ? (
        <div className="space-y-3">
          <p className="sam-text-body font-semibold text-sam-fg">{t("mypage_comp_store_review_menu_heading")}</p>
          <ul className="space-y-3">
            {items.map((it) => {
              const v = itemVote[it.id];
              return (
                <li
                  key={it.id}
                  className="flex items-center justify-between gap-3 rounded-ui-rect border border-sam-border-soft bg-sam-surface px-3 py-3 shadow-sm"
                >
                  <span className="min-w-0 flex-1 sam-text-body font-medium text-sam-fg">
                    {it.product_title_snapshot}
                    {it.qty && it.qty > 1 ? (
                      <span className="ml-1 sam-text-helper font-normal text-sam-muted">×{it.qty}</span>
                    ) : null}
                  </span>
                  <div className="flex shrink-0 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setVote(it.id, "up")}
                      className={storeReviewThumbVoteButtonClass(v, "up")}
                      aria-label={t("mypage_comp_store_review_thumb_up_aria")}
                    >
                      <StoreReviewThumbIcon variant="up" className="h-5 w-5" filled={v === "up"} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setVote(it.id, "down")}
                      className={storeReviewThumbVoteButtonClass(v, "down")}
                      aria-label={t("mypage_comp_store_review_thumb_down_aria")}
                    >
                      <StoreReviewThumbIcon variant="down" className="h-5 w-5" filled={v === "down"} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <div className="rounded-ui-rect bg-sam-surface-muted px-3 py-3 sam-text-xxs leading-relaxed text-sam-muted">
        {t("mypage_comp_store_review_policy_hint")}
      </div>

      {err ? <p className="text-center text-sm text-sam-danger">{err}</p> : null}
    </>
  );

  const usesViewportLockedShell = layout === "slide" || layout === "inline";
  const viewportShellClass = usesViewportLockedShell
    ? STORE_ORDER_REVIEW_VIEWPORT_SHELL_CLASS
    : "flex min-h-0 min-w-0 w-full flex-1 flex-col overflow-hidden";

  const inlineScrollShell = (body: React.ReactNode) => (
    <div className={viewportShellClass}>
      <div className={STORE_ORDER_REVIEW_SCROLL_BODY_CLASS}>
        <div className={resolveStoreOrderReviewScrollInnerClass(ordersHub)}>{body}</div>
      </div>
    </div>
  );

  const reviewFormShell = (body: React.ReactNode) => (
    <form
      onSubmit={(e) => void submit(e)}
      className={`delivery-ui flex min-h-0 min-w-0 w-full flex-1 flex-col overflow-hidden${
        usesViewportLockedShell ? " h-full" : ""
      }`}
    >
      <div className={STORE_ORDER_REVIEW_SCROLL_BODY_CLASS}>
        <div className={`${resolveStoreOrderReviewScrollInnerClass(ordersHub)} space-y-6`}>{body}</div>
      </div>
      {reviewSubmitFooter}
    </form>
  );

  const shell = (body: React.ReactNode) => {
    if (layout === "inline" || layout === "slide") {
      return inlineScrollShell(body);
    }
    return (
      <div className="flex min-h-screen min-w-0 flex-col bg-sam-surface">
        <DetailHeader
          title={loading ? "…" : headerTitle}
          backHref={detailHref}
          preferHistoryBack={false}
          backVariant="close"
          backAriaLabel={t("mypage_comp_close")}
        />
        <div className={`${MYPAGE_BODY_COLUMN_CLASS} min-h-0 flex-1 pt-4`}>{body}</div>
      </div>
    );
  };

  if (loading) {
    return shell(<StoreOrderReviewSkeleton />);
  }
  if (loadFailed) {
    return shell(
      <MyStateView
        kind="error"
        error={{ message: err ?? t("mypage_comp_store_review_load_failed"), onRetry: () => load() }}
      />
    );
  }
  if (hasReview) {
    return shell(
      <div className="space-y-4 text-center text-sm text-sam-muted">
        <p>{t("mypage_comp_store_review_already")}</p>
        {layout === "slide" && onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            className="inline-block font-semibold text-signature underline"
          >
            {t("common_close")}
          </button>
        ) : (
          <Link href={detailHref} className="inline-block font-semibold text-signature underline">
            {t("mypage_comp_store_review_to_detail")}
          </Link>
        )}
      </div>
    );
  }
  if (!canSubmit) {
    return shell(
      <div className="space-y-4 text-center text-sm text-sam-muted">
        <p>{t("mypage_comp_store_review_after_complete")}</p>
        {layout === "slide" && onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            className="inline-block font-semibold text-signature underline"
          >
            {t("common_close")}
          </button>
        ) : (
          <>
            <Link href={detailHref} className="inline-block font-semibold text-signature underline">
              {t("mypage_comp_store_review_to_detail")}
            </Link>
            <div>
              <Link href={listHref} className="sam-text-body-secondary text-sam-muted underline">
                {t("mypage_comp_store_review_to_list")}
              </Link>
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <>
      {reviewFormShell(reviewFormFields)}
      {leaveGuardEnabled ? (
        <MobileConfirmBottomSheet
          open={leaveGuard.confirmOpen}
          onCancel={leaveGuard.stay}
          title={t("popup_unsaved_leave_title")}
          cancelLabel={t("popup_keep_editing")}
          confirmLabel={t("popup_cta_leave")}
          confirmTone="danger"
          onConfirm={leaveGuard.leave}
        />
      ) : null}
    </>
  );
}
