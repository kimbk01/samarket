"use client";

/**
 * 광고·배너 › 자리·순서 (광고 설계 v4 §6-7 · 결함 7-8 · 7-9 · 7-15 · Owner 「권장안대로 승인」 2026-12-01).
 * 모든 자리가 같은 틀: 왼쪽 자리 목록(도메인별 · 사용/최대) → 오른쪽 자리 머리(규격 줄 · 최대) · 지금 들어간 광고 표 · 앱에서 보이는 곳.
 *  - 어드민 순서 자리: 끌기 또는 위로/아래로 → 「순서 저장」(`POST /api/admin/ads-console/placements/order` — 표마다 숫자 방향 변환)
 *  - 무작위 자리: 「이 화면에 나오는 광고 = 주제 n + 전체 m → k자리」 · 어제/오늘 노출 · 「다시 섞어 보기」(고객 화면과 같은 함수)
 *  - 규칙 순서 자리: 표만 (순서는 규칙)
 * 자리 정의 = `lib/admin/ads-console/placements/placement-registry.ts`.
 */
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import Link from "next/link";
import { Suspense, useContext, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminErrorState, AdminLoadingState, AdminResultBanner } from "@/components/admin/ui/AdminStateViews";
import { ADS_CONSOLE_PAGE_CLASS } from "@/components/admin/ads-console/AdsConsoleFilters";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { ADMIN_WRITE_GUARD_PATHS } from "@/lib/admin/access/admin-write-guard-paths";
import { PlacementPhonePreview } from "@/components/admin/ads-console/placements/PlacementPhonePreview";
import { IntroPolicyPanel } from "@/components/admin/ads-console/placements/IntroPolicyPanel";
import {
  placementSpecParts,
  placementStatusKey,
  placementTargetLabel,
  useAdsPlacements,
} from "@/components/admin/ads-console/placements/use-ads-placements";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import { adsConsoleClassKey } from "@/lib/admin/ads-console/display";
import { adsConsoleIntroLocaleNoteKey } from "@/lib/admin/ads-console/intro-locale-note";
import {
  PLACEMENT_DOMAINS,
  PLACEMENT_DOMAIN_NAME_KEY,
  isPlacementSpotKey,
  placementNewAdHref,
  placementOrderNameKey,
  placementSpot,
  placementSpotsOfDomain,
  placementsHref,
  type PlacementSpot,
  type PlacementSpotKey,
} from "@/lib/admin/ads-console/placements/placement-registry";
import {
  placementRandomPreview,
  type PlacementItemView,
  type PlacementSpotView,
  type PlacementTargetView,
} from "@/lib/admin/ads-console/placements/placement-model";
import {
  dragPlacementItem,
  movePlacementItem,
  placementOrderChanged,
} from "@/lib/admin/ads-console/placements/placement-order";
import { AdsConsoleDomainLockNote } from "@/components/admin/ads-console/AdsConsoleDomainLockNote";
import { AdsConsoleLockContext, useAdsConsoleScopedHref } from "@/components/admin/ads-console/ads-console-lock-context";
import { ADS_CONSOLE_LOCKED_PATHS, ADS_CONSOLE_LOCKED_PLACEMENT_DOMAIN, type AdsConsoleLockedDomain } from "@/lib/admin/ads-console/domain-lock";

type T = ReturnType<typeof useI18n>["t"];
type Result = { ok: true; message: string } | { ok: false; code: string; message?: string } | null;

/**
 * 팝업·당겨서 새로고침: 앱 순서 = 필수 → 화면 지정 → 덜 본 것 → 어드민 순서(`popup-rotation.ts` · Owner PO-5 2026-11-17).
 * 어드민 순서는 앞 조건이 같을 때만 정한다 — 화면 안내도 그대로 말한다.
 */
export function placementAdminOrderBreaksTiesOnly(key: string): boolean {
  return key === "app_popup" || key === "app_ptr";
}

/**
 * `lockedDomain` = 범위판(`/admin/community/ads/placements`) — 그 도메인 자리만 보이고, 다른 도메인 자리 키(`?spot=`)는 그 도메인 첫 자리로.
 * 자리·대상·「빈 자리 → 등록」 링크는 범위판 주소로. 없으면 공통 화면 동작 그대로.
 */
export function AdsConsolePlacementsView({ lockedDomain }: { lockedDomain?: AdsConsoleLockedDomain } = {}) {
  return (
    <AdsConsoleLockContext.Provider value={lockedDomain ?? null}>
      <Suspense fallback={null}>
        <PlacementsInner lockedDomain={lockedDomain} />
      </Suspense>
    </AdsConsoleLockContext.Provider>
  );
}

function usageText(t: T, view: PlacementSpotView | undefined, spot: PlacementSpot): string {
  if (spot.notSold && !view?.used) return t("ads_v4_c_not_sold");
  if (!view) return "—";
  if (view.max == null) return formatAdminNumber(view.used);
  if (spot.max.per === "target") return `${formatAdminNumber(view.used)} / ${t("ads_v4_c_spec_max_each", { n: view.max })}`;
  return `${formatAdminNumber(view.used)} / ${formatAdminNumber(view.max)}`;
}

function PlacementsInner({ lockedDomain }: { lockedDomain?: AdsConsoleLockedDomain }) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const sp = useSearchParams();
  const rawSpot = sp?.get("spot");
  // 범위판 = 그 범위 자리 도메인 하나 (배달 범위 = dipick 자리 · 어드민 감사 6단계)
  const lockedSpotDomain = lockedDomain ? ADS_CONSOLE_LOCKED_PLACEMENT_DOMAIN[lockedDomain] : null;
  const domains = lockedSpotDomain ? [lockedSpotDomain] : PLACEMENT_DOMAINS;
  const lockedPaths = lockedDomain ? ADS_CONSOLE_LOCKED_PATHS[lockedDomain] : null;
  const spotKey: PlacementSpotKey =
    isPlacementSpotKey(rawSpot) && (!lockedSpotDomain || placementSpot(rawSpot).domain === lockedSpotDomain)
      ? rawSpot
      : lockedSpotDomain
        ? (placementSpotsOfDomain(lockedSpotDomain)[0]?.key ?? "community_feed_all")
        : "community_feed_all";
  const targetKey = sp?.get("target") ?? null;
  const { data, error, loading, reload } = useAdsPlacements();
  const viewByKey = useMemo(() => new Map((data?.spots ?? []).map((s) => [s.key, s])), [data]);

  return (
    <div className={ADS_CONSOLE_PAGE_CLASS} data-ads-console-placements="1">
      <AdminPageHeader titleKey="ads_console_c2_placements_title" descriptionKey="ads_v4_c_placements_desc" />
      {lockedDomain ? <AdsConsoleDomainLockNote domain={lockedDomain} /> : null}
      {data?.at ? <p className="text-[12px] text-sam-muted">{t("ads_v4_c_as_of", { time: formatAdminManilaDateTime(data.at) })}</p> : null}
      {loading && !data ? <AdminLoadingState ko={ko} /> : null}
      {error ? <AdminErrorState ko={ko} code={error.code} httpStatus={error.status} onRetry={() => void reload()} /> : null}
      <div className="grid gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
        <nav aria-label={t("ads_v4_c_placements_list_aria")} className="space-y-3" data-ads-placements-nav="1">
          {domains.map((d) => (
            <section key={d}>
              <h2 className="mb-1 text-[12px] font-semibold text-sam-muted">{t(PLACEMENT_DOMAIN_NAME_KEY[d])}</h2>
              <ul className="space-y-0.5">
                {placementSpotsOfDomain(d).map((s) => {
                  const v = viewByKey.get(s.key);
                  const on = s.key === spotKey;
                  return (
                    <li key={s.key}>
                      <Link
                        href={placementsHref(s.key, null, lockedPaths?.placements)}
                        aria-current={on ? "page" : undefined}
                        data-ads-placements-spot={s.key}
                        className={`flex items-center justify-between gap-2 rounded-ui-rect px-2 py-1.5 text-[13px] ${
                          on ? "bg-sam-primary-soft font-semibold text-sam-primary" : "text-sam-fg hover:bg-sam-surface-muted"
                        }`}
                      >
                        <span className="truncate">{t(s.nameKey)}</span>
                        <span className="shrink-0 text-[12px] text-sam-muted">
                          {v?.switchOff ? t("ads_v4_c_switch_off") : usageText(t, v, s)}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </nav>
        {data ? (
          <SpotPanel
            key={`${spotKey}|${targetKey ?? ""}|${data.at}`}
            spot={placementSpot(spotKey)}
            view={viewByKey.get(spotKey) ?? null}
            targetKey={targetKey}
            homeRevision={data.homeRevision}
            onReload={reload}
            lockedPaths={lockedPaths}
          />
        ) : null}
      </div>
    </div>
  );
}

function SpotPanel({
  spot,
  view,
  targetKey,
  homeRevision,
  onReload,
  lockedPaths,
}: {
  spot: PlacementSpot;
  view: PlacementSpotView | null;
  targetKey: string | null;
  homeRevision: string | null;
  onReload: () => Promise<void>;
  /** 범위판 주소 묶음 — 없으면 공통 주소 */
  lockedPaths?: { placements: string; newAd: string } | null;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const targets = view?.targets ?? [];
  const target = targets.find((x) => x.key === targetKey) ?? targets[0] ?? null;
  const max = target?.max ?? view?.max ?? spot.max.value;
  const spec = placementSpecParts(spot, t, t(placementAdminOrderBreaksTiesOnly(spot.key) ? "ads_v4_c_order_admin_tie" : placementOrderNameKey(spot)), max);
  const free = target && max != null ? Math.max(0, max - target.used) : 0;
  const newHref = placementNewAdHref(spot.key, target?.key || null, lockedPaths?.newAd);
  const off = Boolean(view?.switchOff || target?.switchOff);

  return (
    <section className="min-w-0 space-y-3" data-ads-placements-panel={spot.key}>
      <header className="space-y-1 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[16px] font-semibold text-sam-fg">
            {t(PLACEMENT_DOMAIN_NAME_KEY[spot.domain])} {t(spot.nameKey)}
          </h2>
          {off ? (
            <span className="rounded-full bg-sam-warning-soft px-2 py-0.5 text-[12px] font-semibold text-sam-fg" data-ads-placements-switch-off="1">
              {t("ads_v4_c_switch_off")}
            </span>
          ) : null}
          {spot.notSold ? (
            <span className="rounded-full bg-sam-surface-muted px-2 py-0.5 text-[12px] text-sam-muted">{t("ads_v4_c_not_sold")}</span>
          ) : null}
        </div>
        <p className="text-[13px] text-sam-muted" data-ads-placements-spec="1">
          {spec.join(" · ")}
        </p>
        {target?.capacitySetting ? <CapacityEditor spot={spot} target={target} onSaved={onReload} /> : null}
      </header>

      {spot.key === "app_intro" ? <IntroPolicyPanel /> : null}

      {targets.length > 1 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("ads_v4_c_target_pick")}>
          {targets.map((x) => (
            <AdminChipButton
              key={x.key}
              selected={x.key === target?.key}
              count={x.items.length}
              onClick={() => router.replace(placementsHref(spot.key, x.key, lockedPaths?.placements))}
            >
              {placementTargetLabel(x, t)}
              {x.switchOff ? ` · ${t("ads_v4_c_switch_off")}` : ""}
            </AdminChipButton>
          ))}
        </div>
      ) : null}

      {off ? <p className="text-[13px] text-sam-warning">{t("ads_v4_c_switch_off_note")}</p> : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_240px]">
        <div className="min-w-0 space-y-3">
          {target ? (
            spot.orderMode === "admin" ? (
              <OrderTable spot={spot} target={target} homeRevision={homeRevision} onSaved={onReload} />
            ) : spot.orderMode === "random" ? (
              <RandomPanel spot={spot} target={target} />
            ) : (
              <StaticTable target={target} />
            )
          ) : (
            <p className="text-[13px] text-sam-muted">{t("ads_v4_c_empty_spot")}</p>
          )}
          {spot.orderMode === "policy" ? <p className="text-[12px] text-sam-muted">{t("ads_v4_c_policy_order_note")}</p> : null}
          {free > 0 ? (
            <AdminActionLink href={newHref} variant="ghost" size="sm" data-ads-placements-empty-slots={free}>
              {t("ads_v4_c_empty_slots", { n: free })}
            </AdminActionLink>
          ) : max == null ? (
            <AdminActionLink href={newHref} variant="ghost" size="sm">
              {t("ads_v4_c_register_here")}
            </AdminActionLink>
          ) : null}
        </div>
        <PlacementPhonePreview spot={spot.key} items={target?.items ?? []} />
      </div>
    </section>
  );
}

function Thumb({ url }: { url: string | null }) {
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element -- 어드민 썸네일
    <img src={url} alt="" className="h-9 w-16 rounded-ui-rect object-cover" />
  ) : (
    <span className="block h-9 w-16 rounded-ui-rect bg-sam-surface-muted" />
  );
}

function AdCells({ item }: { item: PlacementItemView }) {
  const scoped = useAdsConsoleScopedHref();
  // 광고 감사 2026-12-01: 언어 한정 인트로는 「노출 중」만으로는 영어(한국어) 사용자에게 안 나오는 걸 알 수 없었다
  const introNote = adsConsoleIntroLocaleNoteKey(item);
  const { t } = useI18n();
  const period =
    item.startAt || item.endAt
      ? `${item.startAt ? formatAdminManilaDateTime(item.startAt) : ""} ~ ${item.endAt ? formatAdminManilaDateTime(item.endAt) : ""}`
      : t("ads_v4_c_period_open");
  return (
    <>
      <td className="py-2 pr-2">
        <Thumb url={item.imageUrl} />
      </td>
      <td className="py-2 pr-2">
        <Link href={scoped(item.detailHref)} className="font-medium text-sam-fg hover:underline">
          {item.title ?? "—"}
        </Link>
      </td>
      <td className="py-2 pr-2 text-sam-muted">
        {t(adsConsoleClassKey(item.advertiserClass))}
        {item.advertiserName ? ` · ${item.advertiserName}` : ""}
      </td>
      <td className="py-2 pr-2 text-sam-muted">{period}</td>
      <td className="py-2 pr-2">
        {t(placementStatusKey(item.status))}
        {introNote ? (
          <span className="block text-[12px] text-sam-warning" data-ads-console-intro-locale={item.introLocale ?? ""}>
            {t(introNote)}
          </span>
        ) : null}
      </td>
    </>
  );
}

function TableHead({ withOrder }: { withOrder: boolean }) {
  const { t } = useI18n();
  return (
    <thead>
      <tr className="text-left text-[12px] text-sam-muted">
        {withOrder ? <th className="py-2 pr-2 font-medium">{t("ads_v4_c_col_order")}</th> : null}
        <th className="py-2 pr-2 font-medium">{t("ads_v4_c_col_image")}</th>
        <th className="py-2 pr-2 font-medium">{t("ads_v4_c_col_ad")}</th>
        <th className="py-2 pr-2 font-medium">{t("ads_v4_c_col_advertiser")}</th>
        <th className="py-2 pr-2 font-medium">{t("ads_v4_c_col_period")}</th>
        <th className="py-2 pr-2 font-medium">{t("ads_v4_c_col_status")}</th>
        {withOrder ? <th className="py-2 font-medium" /> : null}
      </tr>
    </thead>
  );
}

function StaticTable({ target }: { target: PlacementTargetView }) {
  const { t } = useI18n();
  if (target.items.length === 0) return <p className="text-[13px] text-sam-muted">{t("ads_v4_c_empty_spot")}</p>;
  return (
    <AdminManagementTableViewport className="px-3">
      <table className="w-full min-w-[560px] text-[13px]" data-ads-placements-table="policy">
        <TableHead withOrder={false} />
        <tbody>
          {target.items.map((it) => (
            <tr key={`${it.kind}:${it.id}`} className="border-t border-sam-border-soft">
              <AdCells item={it} />
            </tr>
          ))}
        </tbody>
      </table>
    </AdminManagementTableViewport>
  );
}

function OrderTable({
  spot,
  target,
  homeRevision,
  onSaved,
}: {
  spot: PlacementSpot;
  target: PlacementTargetView;
  homeRevision: string | null;
  onSaved: () => Promise<void>;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  /** 범위판(정보 공유) — 서버가 자리 도메인을 다시 확인 (5단계 D1) */
  const lockedScope = useContext(AdsConsoleLockContext);
  const [order, setOrder] = useState<PlacementItemView[]>(target.items);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const changed = placementOrderChanged(target.items, order);
  /** DIPICK 자리 순서 = business 키 (접근표 `/admin/advertising/placements` action · 서버 순서 저장과 같은 키). 그 밖 자리는 서버가 표마다 판정 */
  const routeAction = useAdminRouteAction("/admin/advertising/placements");
  const blocked = spot.orderStore?.table === "store_banner_ad_campaigns" && !routeAction.loading && !routeAction.allowed;

  const save = async () => {
    if (blocked) return;
    const confirmed = await confirmAdminAction({
      ko,
      action: "save",
      title: t("ads_v4_c_order_confirm_title"),
      description: t(placementAdminOrderBreaksTiesOnly(spot.key) ? "ads_v4_c_order_confirm_body_tie" : "ads_v4_c_order_confirm_body", {
        spot: t(spot.nameKey),
        n: order.length,
      }),
      confirmLabel: t("ads_v4_c_order_save"),
    });
    if (!confirmed.ok) return;
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch("/api/admin/ads-console/placements/order", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          spot: spot.key,
          target: target.key,
          revision: spot.key === "app_home_banner" ? homeRevision : null,
          items: order.map((it) => ({ id: it.id, expected: spot.key === "app_intro" ? it.revision : it.orderValue })),
          ...(lockedScope ? { scope: lockedScope } : {}),
        }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && j.ok) {
        setResult({ ok: true, message: t("ads_v4_c_order_saved") });
        await onSaved();
        return;
      }
      if (res.status === 409) {
        setResult({ ok: false, code: "stale_order", message: t("ads_v4_c_order_stale") });
        await onSaved();
        return;
      }
      setResult({
        ok: false,
        code: j.error ?? "save_failed",
        message: res.status === 403 ? t("ads_v4_c_order_forbidden") : t("ads_v4_c_order_save_failed"),
      });
    } catch {
      setResult({ ok: false, code: "network_error", message: t("ads_v4_c_order_save_failed") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <AdminResultBanner ko={ko} result={result} onClose={() => setResult(null)} />
      {placementAdminOrderBreaksTiesOnly(spot.key) ? (
        <p className="text-[12px] text-sam-muted">{t("ads_v4_c_popup_order_note")}</p>
      ) : null}
      {order.length === 0 ? (
        <p className="text-[13px] text-sam-muted">{t("ads_v4_c_empty_spot")}</p>
      ) : (
        <AdminManagementTableViewport className="px-3">
          <table className="w-full min-w-[640px] text-[13px]" data-ads-placements-table="admin">
            <TableHead withOrder />
            <tbody>
              {order.map((it, i) => (
                <tr
                  key={`${it.kind}:${it.id}`}
                  className={`border-t border-sam-border-soft ${dragFrom === i ? "opacity-50" : ""}`}
                  draggable={!busy}
                  onDragStart={() => setDragFrom(i)}
                  onDragEnd={() => setDragFrom(null)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragFrom != null) setOrder((cur) => dragPlacementItem(cur, dragFrom, i));
                    setDragFrom(null);
                  }}
                  data-ads-placements-row={i + 1}
                >
                  <td className="cursor-grab py-2 pr-2 text-sam-muted">
                    <span aria-hidden>⠿</span> {i + 1}
                  </td>
                  <AdCells item={it} />
                  <td className="whitespace-nowrap py-2">
                    <AdminActionButton
                      variant="quiet"
                      size="sm"
                      disabled={busy || i === 0}
                      onClick={() => setOrder((cur) => movePlacementItem(cur, i, -1))}
                    >
                      {t("ads_v4_c_move_up")}
                    </AdminActionButton>
                    <AdminActionButton
                      variant="quiet"
                      size="sm"
                      disabled={busy || i === order.length - 1}
                      onClick={() => setOrder((cur) => movePlacementItem(cur, i, 1))}
                    >
                      {t("ads_v4_c_move_down")}
                    </AdminActionButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </AdminManagementTableViewport>
      )}
      {order.length > 1 ? (
        <div>
          <div className="flex flex-wrap gap-2">
            <AdminActionButton
              variant="primary"
              disabled={!changed || busy || blocked}
              onClick={() => void save()}
              data-ads-placements-save="1"
            >
              {t("ads_v4_c_order_save")}
            </AdminActionButton>
            <AdminActionButton variant="secondary" disabled={!changed || busy} onClick={() => setOrder(target.items)}>
              {t("ads_v4_c_order_reset")}
            </AdminActionButton>
          </div>
          {blocked ? (
            <p className="mt-1 text-[12px] text-sam-muted">{routeAction.reason ?? t("ads_v4_c_order_forbidden")}</p>
          ) : !changed ? (
            <p className="mt-1 text-[12px] text-sam-muted">{t("ads_v4_c_order_disabled_reason")}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function RandomPanel({ spot, target }: { spot: PlacementSpot; target: PlacementTargetView }) {
  const { t } = useI18n();
  const scoped = useAdsConsoleScopedHref();
  const [seed, setSeed] = useState("admin-preview");
  const slots = useMemo(() => placementRandomPreview(target.items, seed), [target.items, seed]);
  const c = target.combined;
  const isTopic = spot.key === "community_feed_topic";
  const total = target.items.length;
  return (
    <div className="space-y-2" data-ads-placements-random="1">
      <p className="text-[14px] font-medium text-sam-fg" data-ads-placements-combined={c ? `${c.topic}+${c.all}` : String(total)}>
        {isTopic && c
          ? t("ads_v4_c_random_combined", { topic: c.topic, all: c.all, total: c.total, slots: c.slots })
          : t("ads_v4_c_random_count", { total, slots: c?.slots ?? slots.length })}
      </p>
      {isTopic && c?.topicMax != null && c.allMax != null ? (
        <p className="text-[12px] text-sam-muted">
          {t("ads_v4_c_random_max_combined", { topic: c.topicMax, all: c.allMax, total: c.topicMax + c.allMax })}
        </p>
      ) : null}
      {total === 0 ? (
        <p className="text-[13px] text-sam-muted">{t("ads_v4_c_random_none")}</p>
      ) : (
        <AdminManagementTableViewport className="px-3">
          <table className="w-full min-w-[520px] text-[13px]" data-ads-placements-table="random">
            <thead>
              <tr className="text-left text-[12px] text-sam-muted">
                <th className="py-2 pr-2 font-medium">{t("ads_v4_c_col_image")}</th>
                <th className="py-2 pr-2 font-medium">{t("ads_v4_c_col_ad")}</th>
                <th className="py-2 pr-2 font-medium">{t("ads_v4_c_col_source")}</th>
                <th className="py-2 pr-2 font-medium">{t("ads_v4_c_col_yesterday")}</th>
                <th className="py-2 pr-2 font-medium">{t("ads_v4_c_col_today")}</th>
              </tr>
            </thead>
            <tbody>
              {target.items.map((it) => (
                <tr key={`${it.kind}:${it.id}`} className="border-t border-sam-border-soft">
                  <td className="py-2 pr-2">
                    <Thumb url={it.imageUrl} />
                  </td>
                  <td className="py-2 pr-2">
                    <Link href={scoped(it.detailHref)} className="font-medium text-sam-fg hover:underline">
                      {it.title ?? "—"}
                    </Link>
                    {it.fairnessWarning ? (
                      <span className="ml-2 text-[12px] font-semibold text-sam-warning">{t("ads_v4_c_fairness_warn")}</span>
                    ) : null}
                  </td>
                  <td className="py-2 pr-2 text-sam-muted">
                    {it.source === "topic" ? t("ads_v4_c_source_topic") : it.source === "all" ? t("ads_v4_c_source_all") : "—"}
                  </td>
                  <td className="py-2 pr-2">{it.impressionsYesterday == null ? "—" : formatAdminNumber(it.impressionsYesterday)}</td>
                  <td className="py-2 pr-2">{it.impressionsToday == null ? "—" : formatAdminNumber(it.impressionsToday)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </AdminManagementTableViewport>
      )}
      {total > 0 ? (
        <div className="space-y-1 rounded-ui-rect border border-sam-border-soft bg-sam-surface-muted p-3" data-ads-placements-shuffle="1">
          <AdminActionButton variant="secondary" size="sm" onClick={() => setSeed(`admin-preview-${Date.now()}`)}>
            {t("ads_v4_c_random_reshuffle")}
          </AdminActionButton>
          {slots.map((slot, i) => (
            <p key={i} className="text-[13px] text-sam-fg">
              {t("ads_v4_c_random_slot_line", { n: i + 1, names: slot.map((s) => s.title ?? "—").join(" → ") })}
            </p>
          ))}
        </div>
      ) : null}
      <p className="text-[12px] text-sam-muted">{t("ads_v4_c_random_hint")}</p>
    </div>
  );
}

function CapacityEditor({
  spot,
  target,
  onSaved,
}: {
  spot: PlacementSpot;
  target: PlacementTargetView;
  onSaved: () => Promise<void>;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [value, setValue] = useState(String(target.max ?? ""));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const n = Math.floor(Number(value));
  const valid = Number.isFinite(n) && n >= 1 && n <= 30;
  const changed = valid && n !== target.max;
  const setting = target.capacitySetting!;

  const save = async () => {
    const confirmed = await confirmAdminAction({
      ko,
      action: "save",
      title: t("ads_v4_c_max_confirm_title"),
      description: t("ads_v4_c_max_confirm_body", {
        spot: `${t(spot.nameKey)}${setting.target ? ` · ${placementTargetLabel(target, t)}` : ""}`,
        before: target.max ?? "—",
        after: n,
      }),
      confirmLabel: t("ads_v4_c_max_save"),
    });
    if (!confirmed.ok) return;
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch("/api/admin/feed-ads/lounge-slots", {
        method: "PATCH",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ placement: setting.placement, target: setting.target, capacity: n }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && j.ok) {
        setResult({ ok: true, message: t("ads_v4_c_max_saved") });
        await onSaved();
      } else {
        setResult({ ok: false, code: j.error ?? "save_failed" });
      }
    } catch {
      setResult({ ok: false, code: "network_error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-1 pt-1" data-ads-placements-capacity={setting.placement}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-[13px] text-sam-fg" htmlFor="ads-placements-capacity">
          {t("ads_v4_c_max_label")}
        </label>
        <input
          id="ads-placements-capacity"
          type="number"
          min={1}
          max={30}
          inputMode="numeric"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="h-8 w-20 rounded-ui-rect border border-sam-border bg-sam-surface px-2 text-[13px]"
        />
        {/* 상한 저장 = feed-ads/lounge-slots PATCH (ads 키) — 화면 버튼 판정(셋 중 하나)보다 좁아 이 버튼만 같은 키로 판정 */}
        <AdminGuardedButton
          guardPath={ADMIN_WRITE_GUARD_PATHS.loungeSlotsWrite}
          variant="secondary"
          size="sm"
          disabled={!changed || busy}
          onClick={() => void save()}
        >
          {t("ads_v4_c_max_save")}
        </AdminGuardedButton>
      </div>
      {!valid ? <p className="text-[12px] text-sam-danger">{t("ads_v4_c_max_invalid")}</p> : null}
      <AdminResultBanner ko={ko} result={result} onClose={() => setResult(null)} />
    </div>
  );
}
