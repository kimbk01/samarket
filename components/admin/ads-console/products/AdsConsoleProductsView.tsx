"use client";

/**
 * 광고·배너 › 상품·가격 — 설계 v4 6-6 「영역별 카드, 고객 화면 미리보기」 (Owner 「권장안대로 승인」 2026-12-01 · plan-v4.html 6-6 · 7-7).
 * 탭 5개: 정보공유(포인트) · 마켓(포인트) · DIPICK(Cash) · 팝업(Cash) · Partner(Cash). 카드 하나 = 자리(상품) 하나.
 * 카드: 머리(이름 · 판매 표시 · 판매 켜기/끄기) → 기간 줄(기간 · 금액 · 하루당 · 판매 · 빼기) → 「+ 기간 추가」 → 바닥(무료 연장 최대 · 결제 시점).
 * 오른쪽 = 회원·사장님 신청 화면과 같은 금액 표기로 그린 미리보기 (고치는 값 그대로).
 * 저장 = 버튼 하나(바뀐 칸 수) → 확인창(전→후 + 사유 필수) → 기존 쓰기 API(+ 기간 추가·빼기 API) 차례로.
 *   다른 관리자가 먼저 저장했으면(409) 바로 멈추고 새 값을 다시 읽는다 — 덮어쓰지 않는다.
 * 값은 DB 에서만 — 모양·바뀐 칸·요청은 `products-model.ts` (가격 상수 없음).
 */
import {
  ADS_CONSOLE_OUT_OF_SCOPE_ERROR,
  ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY,
  withAdsConsoleActionScope,
} from "@/lib/admin/ads-console/action-scope";
import { Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminTabs, resolveAdminTabValue, type AdminTabItem } from "@/components/admin/ui/AdminTabs";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminErrorState, AdminLoadingState, AdminResultBanner } from "@/components/admin/ui/AdminStateViews";
import { formatDeliveryAdPhpMinor } from "@/lib/stores/advertising/delivery-ad-commercial-labels";
import { formatMypagePoint } from "@/lib/mypage/format-mypage-date";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import {
  buildProductCards,
  DELIVERY_POLICY_EXTEND_KEY,
  initialProductsDraft,
  orderProductChanges,
  productCardPreviewPeriods,
  productCardSellingNow,
  productChangeRequest,
  productDraftChanges,
  productPerDayAmount,
  parseProductAmountInput,
  PRODUCTS_TABS_V4,
  setProductCardSelling,
  type DeliveryExtensionPolicyApi,
  type DeliveryPackageApi,
  type DeliveryPartnerConfigApi,
  type FeedAdProductApi,
  type MemberPromotionProductApi,
  type PopupPackageRow,
  type ProductCard,
  type ProductCardName,
  type ProductChange,
  type ProductDraftError,
  type ProductPeriodValue,
  type ProductsDraft,
  type ProductsTabV4,
} from "@/lib/admin/ads-console/c2/products-model";
import { formatAdsConsoleMoney } from "@/lib/admin/ads-console/display";
import { C2_PAY_TIMING_LABEL } from "@/lib/admin/ads-console/c2/labels";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { ADS_CONSOLE_PAGE_CLASS } from "@/components/admin/ads-console/AdsConsoleFilters";
import { AdsConsoleDomainLockNote } from "@/components/admin/ads-console/AdsConsoleDomainLockNote";
import { ADS_CONSOLE_LOCKED_PRODUCT_TABS, type AdsConsoleLockedDomain } from "@/lib/admin/ads-console/domain-lock";
import type { MessageKey } from "@/lib/i18n/messages";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";

type SourceState<T> = { data: T | null; error: { code: string | null; httpStatus?: number } | null };
type PartnerApi = DeliveryPartnerConfigApi;
type DeliveryCatalog = { packages: DeliveryPackageApi[]; extensionPolicy: DeliveryExtensionPolicyApi; partnerConfig: PartnerApi };
type SetDraft = (fn: (d: ProductsDraft) => ProductsDraft) => void;
type Money = (currency: "point" | "cash", amount: number | null) => string;

const FIELD = "h-8 w-20 rounded-ui-rect border bg-sam-surface px-2 text-[13px] text-sam-fg disabled:opacity-50";
const FIELD_OK = "border-sam-border";
const FIELD_BAD = "border-sam-danger";

const CARD_NAME_KEY: Record<ProductCardName, MessageKey> = {
  feed_topic: "ads_v4_e_card_feed_topic",
  feed_all: "ads_v4_e_card_feed_all",
  feed_trade: "ads_v4_e_card_feed_trade",
  promotion: "ads_v4_e_card_promotion",
  dipick_hero: "ads_v4_e_card_dipick_hero",
  dipick_home_middle: "ads_v4_e_card_dipick_home_middle",
  dipick_category_top: "ads_v4_e_card_dipick_category_top",
  dipick_search_top: "ads_v4_e_card_dipick_search_top",
  dipick_sponsored_home: "ads_v4_e_card_dipick_sponsored_home",
  dipick_sponsored_category: "ads_v4_e_card_dipick_sponsored_category",
  popup: "ads_v4_e_card_popup",
  partner: "ads_v4_e_card_partner",
};
const TAB_KEY: Record<ProductsTabV4, MessageKey> = {
  community: "ads_v4_e_tab_community",
  trade: "ads_v4_e_tab_trade",
  dipick: "ads_v4_e_tab_dipick",
  popup: "ads_v4_e_tab_popup",
  partner: "ads_v4_e_tab_partner",
};
const ERROR_KEY: Record<ProductDraftError["code"], MessageKey> = {
  invalid_days: "ads_v4_e_err_invalid_days",
  invalid_amount: "ads_v4_e_err_invalid_amount",
  duplicate_days: "ads_v4_e_err_duplicate_days",
  price_required: "ads_v4_e_err_price_required",
  invalid_extend: "ads_v4_e_err_invalid_extend",
  invalid_discount: "ads_v4_e_err_invalid_discount",
};
const isAmountError = (e: ProductDraftError | undefined) => Boolean(e && (e.code === "invalid_amount" || e.code === "price_required"));

async function getJson<T>(url: string): Promise<{ ok: true; json: T } | { ok: false; code: string | null; httpStatus: number }> {
  try {
    const res = await fetch(url, { credentials: "include", cache: "no-store" });
    const j = (await res.json().catch(() => ({}))) as T & { ok?: boolean; error?: string };
    if (!res.ok || j.ok === false) return { ok: false, code: j.error ?? null, httpStatus: res.status };
    return { ok: true, json: j };
  } catch {
    return { ok: false, code: "network_error", httpStatus: 0 };
  }
}

async function loadDeliveryCatalog(): Promise<SourceState<DeliveryCatalog>> {
  const d = await getJson<{
    catalog?: { packages?: DeliveryPackageApi[]; extensionPolicy?: DeliveryExtensionPolicyApi; partnerConfig?: PartnerApi };
  }>("/api/admin/delivery-ads/commercial");
  return d.ok
    ? {
        data: {
          packages: d.json.catalog?.packages ?? [],
          extensionPolicy: d.json.catalog?.extensionPolicy ?? null,
          partnerConfig: d.json.catalog?.partnerConfig ?? null,
        },
        error: null,
      }
    : { data: null, error: { code: d.code, httpStatus: d.httpStatus } };
}

/**
 * `lockedDomain` = 범위판(`/admin/community/ads/products`) — 그 도메인 상품 탭(카드)만 보이고 탭 줄은 숨긴다(주소 `?tab=` 무시).
 * 저장할 바뀐 값도 그 탭 카드에서만 나온다. 없으면 공통 화면 동작 그대로.
 */
export function AdsConsoleProductsView({
  popupPackages,
  lockedDomain,
}: {
  popupPackages: PopupPackageRow[] | null;
  lockedDomain?: AdsConsoleLockedDomain;
}) {
  return (
    <Suspense fallback={null}>
      <ProductsInner initialPopupPackages={popupPackages} lockedDomain={lockedDomain} />
    </Suspense>
  );
}

function ProductsInner({
  initialPopupPackages,
  lockedDomain,
}: {
  initialPopupPackages: PopupPackageRow[] | null;
  lockedDomain?: AdsConsoleLockedDomain;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const lang = ko ? "ko" : "en";
  const sp = useSearchParams();
  const [promo, setPromo] = useState<SourceState<MemberPromotionProductApi[]>>({ data: null, error: null });
  const [feed, setFeed] = useState<SourceState<FeedAdProductApi[]>>({ data: null, error: null });
  const [delivery, setDelivery] = useState<SourceState<DeliveryCatalog>>({ data: null, error: null });
  const [popupPackages, setPopupPackages] = useState<PopupPackageRow[] | null>(initialPopupPackages);
  const [loading, setLoading] = useState(true);
  const [loadSeq, setLoadSeq] = useState(0);
  const [draft, setDraft] = useState<ProductsDraft>({ rows: {}, added: [], extend: {}, partner: null });
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: true; message: string } | { ok: false; code: string; message?: string } | null>(null);
  /**
   * 쓰기 권한 = 각 상품 쓰기 API 와 같은 키 (화면 확인 = 서버 확인 · 설계 v4 7-7):
   * 피드 배너 = ads · 상위노출 = 거래(커뮤니티 상품은 서버가 커뮤니티 홍보 권한도 본다) · DIPICK·Partner = business ·
   * 매장 팝업 = ads (예전에는 배달 가격 화면 키(business)로 확인해 서버(ads)와 달랐다).
   */
  const feedWrite = useAdminWriteGuard("/admin/feed-ad-products");
  const promoWrite = useAdminWriteGuard("/admin/trade-ad-policies");
  const cashWrite = useAdminWriteGuard("/admin/delivery-ads/commercial-settings");
  const popupWrite = useAdminWriteGuard("/admin/platform-popup");

  const load = useCallback(async () => {
    setLoading(true);
    const [p, f, d, pp] = await Promise.all([
      getJson<{ products?: MemberPromotionProductApi[] }>("/api/admin/member-promotion-products"),
      getJson<{ products?: FeedAdProductApi[] }>("/api/admin/feed-ad-products"),
      loadDeliveryCatalog(),
      getJson<{ packages?: PopupPackageRow[] }>("/api/admin/ads-console/popup-packages"),
    ]);
    setPromo(p.ok ? { data: p.json.products ?? [], error: null } : { data: null, error: { code: p.code, httpStatus: p.httpStatus } });
    setFeed(f.ok ? { data: f.json.products ?? [], error: null } : { data: null, error: { code: f.code, httpStatus: f.httpStatus } });
    setDelivery(d);
    // 팝업 상품을 못 읽으면 처음 서버가 넘긴 값을 그대로 둔다 (null = 「확인 못 함」)
    if (pp.ok) setPopupPackages(pp.json.packages ?? []);
    setLoading(false);
    setLoadSeq((n) => n + 1);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const cards = useMemo(() => {
    const all = buildProductCards({
      memberPromotion: promo.data ?? [],
      feed: feed.data ?? [],
      packages: delivery.data?.packages ?? [],
      extension: delivery.data?.extensionPolicy ?? null,
      partner: delivery.data?.partnerConfig ?? null,
      popupPackages,
    });
    // 범위판 = 그 범위 탭 카드만 (바뀐 값·저장도 이 카드에서만 · 배달 = DIPICK·매장 팝업 — 어드민 감사 6단계)
    return lockedDomain ? all.filter((c) => (ADS_CONSOLE_LOCKED_PRODUCT_TABS[lockedDomain] as readonly string[]).includes(c.tab)) : all;
  }, [promo.data, feed.data, delivery.data, popupPackages, lockedDomain]);

  // 새로 읽을 때마다 고치는 값을 DB 값으로 되돌린다 (저장 뒤 · 409 뒤 포함)
  useEffect(() => {
    if (loadSeq > 0) setDraft(initialProductsDraft(cards));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 읽기가 끝났을 때만
  }, [loadSeq]);

  const { changes, errors } = useMemo(() => productDraftChanges(cards, draft), [cards, draft]);
  const errorByRow = useMemo(() => {
    const m = new Map<string, ProductDraftError>();
    for (const e of errors) m.set(e.rowKey ?? `card:${e.cardKey}`, e);
    return m;
  }, [errors]);

  const tabOf = (cardKey: string) => (cardKey === DELIVERY_POLICY_EXTEND_KEY ? "dipick" : cardKey.split(":")[0]);
  // 범위판 = 그 범위 탭만 (탭이 하나면 탭 줄을 숨긴다)
  const lockedTabs = lockedDomain ? ADS_CONSOLE_LOCKED_PRODUCT_TABS[lockedDomain] : null;
  const tabs: AdminTabItem[] = (lockedTabs ?? PRODUCTS_TABS_V4).map((id) => ({
    id,
    label: t(TAB_KEY[id]),
    count: changes.filter((c) => tabOf(c.cardKey) === id).length || null,
  }));
  const defaultTab: ProductsTabV4 = lockedTabs?.[0] ?? "community";
  const tab = (
    lockedTabs && lockedTabs.length === 1 ? lockedTabs[0] : resolveAdminTabValue(sp?.get("tab"), tabs, defaultTab)
  ) as ProductsTabV4;
  const tabCards = cards.filter((c) => c.tab === tab);
  const previewCard = tabCards.find((c) => c.key === previewKey) ?? tabCards[0] ?? null;
  const errorsForTab = tab === "dipick" || tab === "partner" ? [delivery.error] : tab === "popup" ? [] : [promo.error, feed.error];

  const lastChanged = useMemo(() => {
    const all = tabCards.flatMap((c) => c.rows.map((r) => r.expectedUpdatedAt)).filter((v): v is string => Boolean(v));
    return all.length ? [...all].sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null : null;
  }, [tabCards]);

  const money: Money = (currency, amount) => (amount == null ? "—" : formatAdsConsoleMoney(currency, amount, lang) ?? "—");
  const cardByKey = (key: string) => cards.find((c) => c.key === key) ?? null;
  const sellingText = (on: boolean) => t(on ? "ads_v4_e_tag_selling" : "ads_v4_e_tag_not_selling");
  const valueText = (card: ProductCard | null, v: ProductPeriodValue) =>
    t("ads_v4_e_confirm_value", { days: v.days, amount: money(card?.currency ?? "point", v.amount), selling: sellingText(v.active) });

  const changeLine = (c: ProductChange): string => {
    const card = cardByKey(c.cardKey);
    const name = card ? t(CARD_NAME_KEY[card.name]) : "";
    switch (c.op) {
      case "update": {
        const lines: string[] = [];
        const periodChanged = c.before.days !== c.after.days || c.before.amount !== c.after.amount || c.before.active !== c.after.active;
        if (periodChanged) lines.push(t("ads_v4_e_confirm_update", { name, before: valueText(card, c.before), after: valueText(card, c.after) }));
        if (c.extendAfter != null) lines.push(t("ads_v4_e_confirm_extend", { name, before: c.extendBefore ?? "—", after: c.extendAfter }));
        return lines.join("\n");
      }
      case "add":
        return t("ads_v4_e_confirm_add", { name, after: valueText(card, c.after) });
      case "remove":
        return t("ads_v4_e_confirm_remove", { name, before: valueText(card, c.before) });
      case "extension":
        return t("ads_v4_e_confirm_extension_policy", { before: c.before ?? "—", after: c.after });
      case "partner":
        return t("ads_v4_e_confirm_partner", {
          beforeFee: formatDeliveryAdPhpMinor(c.before.fee),
          beforePct: c.before.discount ?? "—",
          beforeSelling: sellingText(c.before.active),
          afterFee: formatDeliveryAdPhpMinor(c.after.fee),
          afterPct: c.after.discount,
          afterSelling: sellingText(c.after.active),
        });
      default:
        return "";
    }
  };

  const guardForChange = (c: ProductChange) => {
    if (c.op === "extension" || c.op === "partner") return cashWrite;
    const source = c.op === "add" ? c.template.source : c.row.source;
    if (source === "feed") return feedWrite;
    if (source === "member_promotion") return promoWrite;
    if (source === "popup_package") return popupWrite;
    return cashWrite;
  };

  /** S6 — 바뀐 항목 중 하나라도 쓰기 권한이 없으면 저장을 끄고 그 권한 이유를 보인다 (서버 처리기와 같은 키) */
  const blockedWrite = changes.map(guardForChange).find((g) => !g.allowed) ?? null;

  const save = async () => {
    if (busy || changes.length === 0) return;
    if (errors.length) {
      setResult({ ok: false, code: "invalid_input", message: t("ads_v4_e_err_fix_first") });
      return;
    }
    if (blockedWrite) return;
    const ordered = orderProductChanges(changes);
    const confirmed = await confirmAdminAction({
      ko,
      action: "pointPolicySave",
      title: t("ads_v4_e_confirm_title"),
      description: [...ordered.map(changeLine), t("ads_v4_e_confirm_note")].filter(Boolean).join("\n"),
      confirmLabel: t("ads_v4_e_confirm_ok"),
      reasonPlaceholder: t("ads_v4_e_reason_ph"),
    });
    if (!confirmed.ok) return;
    const reason = (confirmed.reason ?? "").trim();
    if (!reason) {
      setResult({ ok: false, code: "reason_required" });
      return;
    }
    setBusy(true);
    let done = 0;
    try {
      // Partner·연장 정책도 처음 읽은 값(version · updated_at)을 함께 보낸다 — 다르면 서버가 409 (덮어쓰기 없음)
      for (const c of ordered) {
        const req = productChangeRequest(c, { reason, extension: delivery.data?.extensionPolicy ?? null });
        if (!req) {
          setResult({ ok: false, code: "save_failed", message: t("ads_v4_e_partial_failed", { n: done }) });
          await load();
          return;
        }
        const res = await fetch(req.url, {
          method: req.method,
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          // 범위판(정보 공유) — 서버가 상품 domain 칸을 다시 확인 (5단계 D1 · 범위 밖 403 out_of_scope)
          body: JSON.stringify(withAdsConsoleActionScope(req.body, lockedDomain)),
        });
        const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (!res.ok || j.ok === false) {
          // 409 = 다른 관리자가 먼저 저장 · 산 기록 있음 → 바로 멈추고 새 값을 다시 읽는다 (덮어쓰지 않음)
          const code = j.error ?? "save_failed";
          const message =
            code === ADS_CONSOLE_OUT_OF_SCOPE_ERROR
              ? t(ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY)
              : code === "in_use"
                ? t("ads_v4_e_in_use", { n: done })
                : res.status === 409
                  ? t("ads_v4_e_stale", { n: done })
                  : done > 0
                    ? t("ads_v4_e_partial_failed", { n: done })
                    : undefined;
          setResult({ ok: false, code, message });
          await load();
          return;
        }
        done += 1;
      }
      setResult({ ok: true, message: t("ads_v4_e_saved") });
      await load();
    } catch {
      setResult({ ok: false, code: "network_error", message: done > 0 ? t("ads_v4_e_partial_failed", { n: done }) : undefined });
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={ADS_CONSOLE_PAGE_CLASS} data-ads-console-products="v4">
      <AdminPageHeader titleKey="ads_console_c2_products_title" descriptionKey="ads_v4_e_desc" />
      {lockedDomain ? <AdsConsoleDomainLockNote domain={lockedDomain} /> : null}
      {!lockedTabs || lockedTabs.length > 1 ? (
        <AdminTabs tabs={tabs} ariaLabel={t("ads_console_c2_products_title")} defaultValue={defaultTab} />
      ) : null}
      <AdminResultBanner ko={ko} result={result} onClose={() => setResult(null)} />
      {errorsForTab.map((e, i) =>
        e ? <AdminErrorState key={i} ko={ko} code={e.code} httpStatus={e.httpStatus} onRetry={() => void load()} /> : null
      )}
      {lastChanged ? (
        <p className="text-[12px] text-sam-muted" data-ads-products-last-changed="1">
          {t("ads_v4_e_last_changed", { at: formatAdminManilaDateTime(lastChanged) })}
        </p>
      ) : null}
      {loading && loadSeq === 0 ? (
        <AdminLoadingState ko={ko} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="flex min-w-0 flex-col gap-3">
            {tabCards.map((card) => (
              <ProductCardView
                key={card.key}
                card={card}
                draft={draft}
                setDraft={setDraft}
                errorByRow={errorByRow}
                busy={busy}
                popupUnknown={card.name === "popup" && popupPackages == null}
                onFocus={() => setPreviewKey(card.key)}
                active={previewCard?.key === card.key}
                money={money}
              />
            ))}
            <div className="flex flex-col gap-1" data-ads-products-save-bar="1">
              <div className="flex flex-wrap items-center gap-2">
                <AdminActionButton
                  variant="primary"
                  disabled={busy || changes.length === 0 || Boolean(blockedWrite)}
                  title={blockedWrite?.buttonProps.title}
                  aria-description={blockedWrite?.buttonProps["aria-description"]}
                  data-admin-permission-denied={blockedWrite?.buttonProps["data-admin-permission-denied"]}
                  onClick={() => void save()}
                  data-ads-products-save="1"
                >
                  {t("ads_v4_e_btn_save", { n: changes.length })}
                </AdminActionButton>
                <AdminActionButton variant="secondary" disabled={busy || changes.length === 0} onClick={() => setDraft(initialProductsDraft(cards))}>
                  {t("ads_v4_e_btn_revert")}
                </AdminActionButton>
              </div>
              {changes.length === 0 ? <p className="text-[12px] text-sam-muted">{t("ads_v4_e_save_disabled_reason")}</p> : null}
              {blockedWrite?.buttonProps.title ? (
                <p className="text-[12px] text-sam-muted" data-admin-permission-reason="1">
                  {blockedWrite.buttonProps.title}
                </p>
              ) : null}
              {errors.length ? <p className="text-[12px] text-sam-danger">{t("ads_v4_e_err_fix_first")}</p> : null}
            </div>
          </div>
          {previewCard ? <ProductPreview card={previewCard} draft={draft} /> : null}
        </div>
      )}
    </div>
  );
}

function ProductCardView({
  card,
  draft,
  setDraft,
  errorByRow,
  busy,
  popupUnknown,
  onFocus,
  active,
  money,
}: {
  card: ProductCard;
  draft: ProductsDraft;
  setDraft: SetDraft;
  errorByRow: Map<string, ProductDraftError>;
  busy: boolean;
  popupUnknown: boolean;
  onFocus: () => void;
  active: boolean;
  money: Money;
}) {
  const { t } = useI18n();
  const selling = productCardSellingNow(card, draft);
  const name = t(CARD_NAME_KEY[card.name]);
  const errText = (e: ProductDraftError | undefined) => (e ? t(ERROR_KEY[e.code], { max: card.maxDays }) : null);
  const periodLockKey: MessageKey | null =
    card.periodLock === "promotion_fixed_periods"
      ? "ads_v4_e_lock_promotion_fixed"
      : card.periodLock === "operator_only_no_purchase"
        ? "ads_v4_e_lock_operator_only"
        : popupUnknown
          ? "ads_v4_e_lock_popup_unknown"
          : null;
  const sellLockKey: MessageKey | null =
    card.sellLock === "search_top_not_sold"
      ? "ads_v4_e_lock_search_top"
      : card.sellLock === "operator_only_no_purchase"
        ? "ads_v4_e_lock_operator_only"
        : null;
  const canAdd = Boolean(card.addTemplate) && !card.periodLock;
  const tag = card.operatorOnly ? t("ads_v4_e_tag_operator_only") : t(selling ? "ads_v4_e_tag_selling" : "ads_v4_e_tag_not_selling");
  const turnOn = !selling;

  const setRow = (key: string, patch: Partial<ProductsDraft["rows"][string]>) =>
    setDraft((d) => ({ ...d, rows: { ...d.rows, [key]: { ...d.rows[key], ...patch } } }));
  const setAdded = (tempId: string, patch: Partial<ProductsDraft["added"][number]>) =>
    setDraft((d) => ({ ...d, added: d.added.map((a) => (a.tempId === tempId ? { ...a, ...patch } : a)) }));
  const perDay = (daysRaw: string, amountRaw: string) => {
    const days = /^\d+$/.test(daysRaw.trim()) ? Number(daysRaw) : null;
    const v = productPerDayAmount(parseProductAmountInput(card.currency, amountRaw), days);
    return v == null ? "—" : money(card.currency, v);
  };

  const extendInput = (key: string, value: string, bad: ProductDraftError | undefined, suffix: ReactNode) => (
    <label className="inline-flex items-center gap-1">
      {t("ads_v4_e_extend_max")}
      <input
        className={`${FIELD} w-16 ${bad ? FIELD_BAD : FIELD_OK}`}
        inputMode="numeric"
        value={value}
        disabled={busy}
        onChange={(ev) => {
          const v = ev.target.value;
          setDraft((d) => ({ ...d, extend: { ...d.extend, [key]: v } }));
        }}
        aria-label={t("ads_v4_e_extend_max")}
        data-ads-products-extend-max={key}
      />
      {suffix}
      {bad ? <span className="text-sam-danger">{errText(bad)}</span> : null}
    </label>
  );
  const e = card.extend;
  const extendNode =
    e.kind === "feed"
      ? extendInput(card.key, draft.extend[card.key] ?? String(e.value), errorByRow.get(`card:${card.key}`), t("ads_v4_e_days_unit"))
      : e.kind === "delivery_policy"
        ? e.enabled
          ? extendInput(
              DELIVERY_POLICY_EXTEND_KEY,
              draft.extend[DELIVERY_POLICY_EXTEND_KEY] ?? String(e.value ?? ""),
              errorByRow.get(`card:${DELIVERY_POLICY_EXTEND_KEY}`),
              `${t("ads_v4_e_days_unit")} · ${t("ads_v4_e_extend_dipick_shared")}`
            )
          : <span>{t("ads_v4_e_extend_off")}</span>
        : e.kind === "fixed"
          ? <span>{t("ads_v4_e_extend_fixed", { n: e.value })}</span>
          : null;

  const periodRow = (input: {
    key: string;
    rowAttr: Record<string, string>;
    days: string;
    amount: string;
    activeOn: boolean;
    removed: boolean;
    daysLocked: boolean;
    sellDisabled: boolean;
    onDays: (v: string) => void;
    onAmount: (v: string) => void;
    onActive: (v: boolean) => void;
    action: ReactNode;
  }) => {
    const err = errorByRow.get(input.key);
    return (
      <tr key={input.key} className="border-t border-sam-border align-top" {...input.rowAttr}>
        <td className="py-1.5 pr-2">
          <input
            className={`${FIELD} w-16 ${err && !isAmountError(err) ? FIELD_BAD : FIELD_OK}`}
            inputMode="numeric"
            value={input.days}
            disabled={busy || input.removed || input.daysLocked}
            onChange={(ev) => input.onDays(ev.target.value)}
            aria-label={t("ads_v4_e_col_period")}
          />{" "}
          {t("ads_v4_e_days_unit")}
        </td>
        <td className="py-1.5 pr-2">
          <input
            className={`${FIELD} ${isAmountError(err) ? FIELD_BAD : FIELD_OK}`}
            inputMode="numeric"
            value={input.amount}
            disabled={busy || input.removed}
            onChange={(ev) => input.onAmount(ev.target.value)}
            aria-label={t("ads_v4_e_col_amount")}
          />
          {err ? <p className="mt-0.5 text-[12px] text-sam-danger">{errText(err)}</p> : null}
        </td>
        <td className="py-1.5 pr-2 text-sam-muted">{input.removed ? "—" : perDay(input.days, input.amount)}</td>
        <td className="py-1.5 pr-2">
          <input
            type="checkbox"
            checked={input.activeOn}
            disabled={busy || input.removed || input.sellDisabled}
            onChange={(ev) => input.onActive(ev.target.checked)}
            aria-label={t("ads_v4_e_col_selling")}
          />
        </td>
        <td className="py-1.5 text-right">{input.action}</td>
      </tr>
    );
  };

  const addedRows = draft.added.filter((a) => a.cardKey === card.key);

  return (
    <section
      className={`rounded-ui-rect border bg-sam-surface p-3 ${active ? "border-sam-primary" : "border-sam-border"}`}
      data-ads-products-card={card.key}
      onFocusCapture={onFocus}
      onClick={onFocus}
    >
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="text-[14px] font-semibold text-sam-fg">{name}</h2>
        <span
          className={`rounded-full px-2 py-0.5 text-[12px] ${selling ? "bg-sam-success-soft text-sam-fg" : "bg-sam-app text-sam-muted"}`}
          data-ads-products-card-tag={card.operatorOnly ? "operator_only" : selling ? "selling" : "not_selling"}
        >
          {tag}
        </span>
        <span className="ml-auto" />
        <AdminActionButton
          size="sm"
          variant="secondary"
          disabled={busy || (turnOn && Boolean(card.sellLock))}
          onClick={() => setDraft((d) => setProductCardSelling(d, card, turnOn))}
          data-ads-products-sell-toggle={card.key}
        >
          {card.operatorOnly ? t("ads_v4_e_btn_sell_start") : t(turnOn ? "ads_v4_e_btn_sell_on" : "ads_v4_e_btn_sell_off")}
        </AdminActionButton>
      </header>
      {turnOn && sellLockKey ? <p className="mt-1 text-right text-[12px] text-sam-muted">{t(sellLockKey)}</p> : null}
      {card.confirmBeforeSelling && !selling ? <p className="mt-1 text-[12px] text-sam-muted">{t("ads_v4_e_confirm_before_selling")}</p> : null}

      {card.name === "partner" ? (
        <PartnerFields card={card} draft={draft} setDraft={setDraft} errorByRow={errorByRow} busy={busy} />
      ) : (
        <AdminManagementTableViewport frame="none" className="mt-2">
          <table className="w-full min-w-[30rem] border-collapse text-left text-[13px]">
            <thead className="text-[12px] text-sam-muted">
              <tr>
                <th className="py-1 pr-2 font-semibold">{t("ads_v4_e_col_period")}</th>
                <th className="py-1 pr-2 font-semibold">{t("ads_v4_e_col_amount")}</th>
                <th className="py-1 pr-2 font-semibold">{t("ads_v4_e_col_per_day")}</th>
                <th className="py-1 pr-2 font-semibold">{t("ads_v4_e_col_selling")}</th>
                <th className="py-1" />
              </tr>
            </thead>
            <tbody>
              {card.rows.map((r) => {
                const d = draft.rows[r.key];
                if (!d) return null;
                return periodRow({
                  key: r.key,
                  rowAttr: { "data-ads-products-row": r.key },
                  days: d.days,
                  amount: d.amount,
                  activeOn: d.active,
                  removed: d.removed,
                  daysLocked: Boolean(card.periodLock),
                  sellDisabled: !d.active && Boolean(card.sellLock),
                  onDays: (v) => setRow(r.key, { days: v }),
                  onAmount: (v) => setRow(r.key, { amount: v }),
                  onActive: (v) => setRow(r.key, { active: v }),
                  action: d.removed ? (
                    <span className="inline-flex items-center gap-2">
                      <span className="text-[12px] text-sam-muted">{t("ads_v4_e_removed_row")}</span>
                      <AdminActionButton size="sm" variant="secondary" disabled={busy} onClick={() => setRow(r.key, { removed: false })}>
                        {t("ads_v4_e_btn_restore")}
                      </AdminActionButton>
                    </span>
                  ) : (
                    <AdminActionButton
                      size="sm"
                      variant="secondary"
                      className="text-sam-danger"
                      disabled={busy || Boolean(card.periodLock)}
                      onClick={() => setRow(r.key, { removed: true })}
                      data-ads-products-remove={r.key}
                    >
                      {t("ads_v4_e_btn_remove")}
                    </AdminActionButton>
                  ),
                });
              })}
              {addedRows.map((a) =>
                periodRow({
                  key: a.tempId,
                  rowAttr: { "data-ads-products-added-row": a.tempId },
                  days: a.days,
                  amount: a.amount,
                  activeOn: a.active,
                  removed: false,
                  daysLocked: false,
                  sellDisabled: Boolean(card.sellLock),
                  onDays: (v) => setAdded(a.tempId, { days: v }),
                  onAmount: (v) => setAdded(a.tempId, { amount: v }),
                  onActive: (v) => setAdded(a.tempId, { active: v }),
                  action: (
                    <AdminActionButton
                      size="sm"
                      variant="secondary"
                      className="text-sam-danger"
                      disabled={busy}
                      onClick={() => setDraft((d) => ({ ...d, added: d.added.filter((x) => x.tempId !== a.tempId) }))}
                    >
                      {t("ads_v4_e_btn_remove")}
                    </AdminActionButton>
                  ),
                })
              )}
              {card.rows.length === 0 && addedRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-2 text-[12px] text-sam-muted">
                    {t(card.operatorOnly ? "ads_v4_e_preview_operator_only" : "ads_v4_e_no_periods")}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </AdminManagementTableViewport>
      )}

      {card.name !== "partner" ? (
        <div className="mt-2 flex flex-col gap-1">
          <div>
            <AdminActionButton
              size="sm"
              variant="secondary"
              disabled={busy || !canAdd}
              onClick={() =>
                setDraft((d) => ({
                  ...d,
                  added: [...d.added, { tempId: `new:${card.key}:${d.added.length}:${Date.now()}`, cardKey: card.key, days: "", amount: "", active: false }],
                }))
              }
              data-ads-products-add={card.key}
            >
              {t("ads_v4_e_btn_add_period")}
            </AdminActionButton>
          </div>
          {!canAdd && periodLockKey ? <p className="text-[12px] text-sam-muted">{t(periodLockKey)}</p> : null}
        </div>
      ) : null}

      <footer className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-sam-border pt-2 text-[12px] text-sam-muted">
        {extendNode}
        <span>{t(C2_PAY_TIMING_LABEL[card.payTiming])}</span>
      </footer>
    </section>
  );
}

function PartnerFields({
  card,
  draft,
  setDraft,
  errorByRow,
  busy,
}: {
  card: ProductCard;
  draft: ProductsDraft;
  setDraft: SetDraft;
  errorByRow: Map<string, ProductDraftError>;
  busy: boolean;
}) {
  const { t } = useI18n();
  const p = draft.partner;
  const row = card.rows[0];
  if (!p || !row) return <p className="mt-2 text-[12px] text-sam-muted">{t("ads_v4_e_no_periods")}</p>;
  const err = errorByRow.get(row.key);
  const setPartner = (patch: Partial<NonNullable<ProductsDraft["partner"]>>) =>
    setDraft((d) => (d.partner ? { ...d, partner: { ...d.partner, ...patch } } : d));
  return (
    <div className="mt-2 flex flex-col gap-2 text-[13px]" data-ads-products-partner="1">
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-1">
          {t("ads_v4_e_partner_fee")}
          <input
            className={`${FIELD} w-24 ${err?.code === "invalid_amount" ? FIELD_BAD : FIELD_OK}`}
            inputMode="numeric"
            value={p.fee}
            disabled={busy}
            onChange={(ev) => setPartner({ fee: ev.target.value })}
          />
        </label>
        <label className="inline-flex items-center gap-1">
          {t("ads_v4_e_partner_discount")}
          <input
            className={`${FIELD} w-16 ${err?.code === "invalid_discount" ? FIELD_BAD : FIELD_OK}`}
            inputMode="numeric"
            value={p.discount}
            disabled={busy}
            onChange={(ev) => setPartner({ discount: ev.target.value })}
          />
        </label>
      </div>
      {err ? <p className="text-[12px] text-sam-danger">{t(ERROR_KEY[err.code], { max: 0 })}</p> : null}
      <p className="text-[12px] text-sam-muted">{t("ads_v4_e_partner_note")}</p>
    </div>
  );
}

/**
 * 고객 화면 미리보기 — 회원 신청 화면(`formatMypagePoint` · 「n일」) · 사장님 신청 화면(`DeliveryAdOwnerPackageCardGrid` 와 같은
 * 문구 키·₱ 표기·하루 평균)과 같은 표기. 사장님 부품을 그대로 넣지 않는다(어드민 글자·버튼 규칙 — 사장님 화면 모양은 그대로 둔다).
 */
function ProductPreview({ card, draft }: { card: ProductCard; draft: ProductsDraft }) {
  const { t, language } = useI18n();
  const periods = productCardPreviewPeriods(card, draft);
  const [picked, setPicked] = useState<string>("");
  const selected = periods.some((p) => p.key === picked) ? picked : periods[0]?.key ?? "";
  const name = t(CARD_NAME_KEY[card.name]);

  let body: ReactNode;
  if (card.operatorOnly) {
    body = <p className="text-[13px] text-sam-muted">{t("ads_v4_e_preview_operator_only")}</p>;
  } else if (card.preview === "member_feed" || card.preview === "member_promotion") {
    body = (
      <div className="flex flex-col gap-1.5">
        <p className="text-[13px] font-semibold text-sam-fg">{t("ads_v4_e_preview_pick_period")}</p>
        {periods.length === 0 ? (
          <p className="text-[13px] text-sam-muted">{t("ads_v4_e_preview_member_empty")}</p>
        ) : (
          periods.map((p) => (
            <div
              key={p.key}
              className={`rounded-ui-rect border px-3 py-2 text-[14px] ${p.key === selected ? "border-sam-primary text-sam-primary" : "border-sam-border text-sam-fg"}`}
            >
              {t("mypage_ads_days", { n: p.days })} · {formatMypagePoint(p.amount, { lang: language })}
            </div>
          ))
        )}
        <p className="text-[12px] text-sam-muted">
          {t(card.preview === "member_promotion" ? "ads_v4_e_preview_points_instant" : "ads_v4_e_preview_points_on_approval")}
        </p>
      </div>
    );
  } else if (card.preview === "owner_package") {
    body = (
      <div className="flex flex-col gap-1.5">
        {periods.length === 0 ? (
          <p className="text-[13px] text-sam-muted" data-owner-ads-packages="preparing">
            {t("owner_ads_package_sale_preparing")}
          </p>
        ) : (
          <div className="grid grid-cols-3 gap-2" data-ads-products-owner-preview="">
            {periods.map((p) => (
              <AdminChipButton
                key={p.key}
                selected={p.key === selected}
                onClick={() => setPicked(p.key)}
                className="h-auto! min-h-[96px] flex-col justify-center rounded-ui-rect! px-2! py-2 text-center whitespace-normal!"
                data-owner-ads-package-id={p.key}
              >
                <span className="text-[12px] font-semibold">{t("owner_ads_period_duration_days", { days: p.days })}</span>
                <span className="text-[16px] font-bold tabular-nums">{formatDeliveryAdPhpMinor(p.amount)}</span>
                {p.days > 0 && p.amount > 0 ? (
                  <span className="text-[12px] font-normal tabular-nums text-sam-muted">
                    {t("owner_ads_package_daily_avg", { amount: formatDeliveryAdPhpMinor(Math.round(p.amount / p.days)) })}
                  </span>
                ) : null}
              </AdminChipButton>
            ))}
          </div>
        )}
        <p className="text-[12px] text-sam-muted">{t("ads_v4_e_preview_cash_on_submit")}</p>
      </div>
    );
  } else if (card.preview === "owner_popup") {
    body = (
      <div className="flex flex-col gap-1.5">
        {periods.length === 0 ? (
          <p className="text-[13px] text-sam-muted">{t("ads_v4_e_preview_member_empty")}</p>
        ) : (
          periods.map((p) => (
            <div
              key={p.key}
              className={`rounded-ui-rect border px-3 py-2 text-[14px] tabular-nums ${p.key === selected ? "border-sam-primary" : "border-sam-border"}`}
            >
              {formatDeliveryAdPhpMinor(p.amount)} · {p.days}d
            </div>
          ))
        )}
        <p className="text-[12px] text-sam-muted">{t("ads_v4_e_preview_cash_on_submit")}</p>
      </div>
    );
  } else {
    const p = draft.partner;
    const fee = p ? parseProductAmountInput("cash", p.fee) : null;
    body =
      p && p.active ? (
        <p className="text-[14px] text-sam-fg">{t("ads_v4_e_preview_partner", { fee: formatDeliveryAdPhpMinor(fee), pct: p.discount || "0" })}</p>
      ) : (
        <p className="text-[13px] text-sam-muted">{t("ads_v4_e_preview_partner_closed")}</p>
      );
  }

  return (
    <aside className="h-fit rounded-ui-rect border border-sam-border bg-sam-app p-3 lg:sticky lg:top-4" data-ads-products-preview={card.key}>
      <h2 className="mb-2 text-[13px] font-semibold text-sam-muted">{t("ads_v4_e_preview_title", { name })}</h2>
      {body}
    </aside>
  );
}
