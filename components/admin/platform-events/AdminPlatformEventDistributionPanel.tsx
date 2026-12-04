"use client";

import { ADS_CONSOLE_OUT_OF_SCOPE_ERROR, ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY } from "@/lib/admin/ads-console/action-scope";
import { useCallback, useEffect, useMemo, useState } from "react";
import { adsConsoleScopedHref, type AdsConsoleLockedDomain } from "@/lib/admin/ads-console/domain-lock";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { adminErrorMessage } from "@/lib/admin/ui/admin-error-message";
import { useAdminToast } from "@/components/admin/ui/admin-toast-store";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { ADMIN_WRITE_GUARD_PATHS } from "@/lib/admin/access/admin-write-guard-paths";
import { AdminErrorState } from "@/components/admin/ui/AdminStateViews";
import { adminSafeErrorCode, type AdminLoadFailure } from "@/lib/admin/admin-load-failure";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";
import {
  eventBannerPlacementLabel,
  isEventBannerPlacement,
  isEventBannerPlacementPresentationCompatible,
  normalizeEventBannerPresentation,
  type EventBannerPlacement,
  type EventBannerPresentation,
} from "@/lib/platform-promotion-distribution/banner-presentation";
import type { PromotionDistributionToggleDraft } from "@/lib/platform-promotion-distribution/types";
import { emptyDistributionToggles } from "@/lib/platform-promotion-distribution/types";
import {
  distributionBellLifecycleNotice,
  distributionPushLifecycleNotice,
} from "@/lib/admin/promotion-ownership-visibility";
import { translateBy } from "@/lib/i18n/translate-by";

type Props = {
  eventId: string;
  eventTitle: string;
  eventStatus?: string | null;
  eventStartsAt?: string | null;
  eventEndsAt?: string | null;
  /** 예전 팝업 편집 칸용 값 — 팝업 편집이 광고·배너로 옮겨 이 화면은 쓰지 않는다 (호출부 호환으로 남김). */
  benefitTitle?: string;
  benefitBody?: string | null;
  heroImageUrl?: string | null;
  /** 범위판(정보 공유 이벤트) — 알림 상세 링크·이동을 범위판 주소로. 없으면 공통 동작 그대로 */
  lockedDomain?: AdsConsoleLockedDomain;
  /** 어드민 감사 5단계 PR8 — 목록 `?domain=` 에서 온 배너 자리 첫 값 (저장된 배너 설정이 있으면 그 값) */
  defaultBannerPlacement?: EventBannerPlacement;
};

type ChannelSaveResult = {
  ok: boolean;
  error?: string;
  action?: string;
  channelRefId?: string | null;
  /** D-06: 이 저장으로 노출 중 팝업이 재검토로 내려감 */
  revertedToReview?: boolean;
};

/**
 * 팝업 = 광고·배너 › 팝업 한 곳 (플랫폼 감사 v3 §3-1 · Owner 「권장안대로 진행」 2026-12-02).
 * 이 화면은 팝업을 만들거나 바꾸지 않는다 — 연결된 팝업이 있으면 그 상세, 없으면 팝업 목록으로 보낸다.
 */
function popupConsoleHref(channelRefId: string | null): string {
  return channelRefId
    ? `/admin/advertising/ads/popup_admin/${encodeURIComponent(channelRefId)}`
    : "/admin/advertising/ads?group=popup";
}

/** 이벤트 배너 관리 = 광고·배너 › 자리·순서 · 이벤트 배너 (광고 설계 v4 7-19) */
const EVENT_BANNERS_CONSOLE_HREF = "/admin/advertising/placements?spot=app_event_banner";

function channelSummaryLabel(
  enabled: boolean,
  status: string | undefined,
  lang: "ko" | "en"
): string {
  if (!enabled) return translateBy(lang, "admin_off");
  if (status === "active") return translateBy(lang, "admin_topics_col_active");
  if (status === "configured" || status === "draft") {
    return translateBy(lang, "admin_configured_inactive");
  }
  if (status === "disabled") return translateBy(lang, "admin_disabled");
  return translateBy(lang, "admin_auth_secret_configured");
}

/**
 * Operator-facing distribution panel.
 * Independent channel toggles — not a developer settings dump.
 */
export function AdminPlatformEventDistributionPanel({
  eventId,
  eventTitle,
  eventStatus = null,
  eventStartsAt = null,
  eventEndsAt = null,
  lockedDomain,
  defaultBannerPlacement,
}: Props) {
  const { t, safeT, language } = useI18n();
  const lang = language;
  const router = useRouter();
  const [toggles, setToggles] = useState<PromotionDistributionToggleDraft>(emptyDistributionToggles);
  const [channelStatuses, setChannelStatuses] = useState<
    Partial<Record<"popup" | "banner" | "push" | "bell", string>>
  >({});
  const [pushTitle, setPushTitle] = useState("");
  /** EVENT-02: last saved Push config — "Push 보내기" is disabled while edits are unsaved. */
  const [savedPush, setSavedPush] = useState<{ enabled: boolean; title: string; body: string } | null>(
    null
  );
  const [pushBody, setPushBody] = useState("");
  const [bellTitle, setBellTitle] = useState("");
  const [bellBody, setBellBody] = useState("");
  // 설계 v3 §6-3 (2026-12-01): 이벤트 배너 = 마켓 홈·정보공유 위 큰 그림(HERO) 1장만 — 피드 사이(INLINE)는 앱 공개 후보에서 빠진다
  const [bannerPresentation, setBannerPresentation] =
    useState<EventBannerPresentation>("HERO_BANNER");
  /** 이미 저장된 옛 INLINE 배포 — 고르기는 유지(끄기·HERO 로 바꾸기용), 새로 켜기는 막는다 */
  const [savedBannerInline, setSavedBannerInline] = useState(false);
  const [bannerPlacement, setBannerPlacement] = useState<EventBannerPlacement>(defaultBannerPlacement ?? "TRADE_HOME");
  const [bannerImageUrl, setBannerImageUrl] = useState("");
  /** 라운지(커뮤니티) 인라인 배너 와이드형(3.6:1) — bannerImageUrl 은 모바일형(2:1) (2026-11-30) */
  const [bannerImageUrlWide, setBannerImageUrlWide] = useState("");
  const [bannerHeadline, setBannerHeadline] = useState("");
  const [popupChannelRefId, setPopupChannelRefId] = useState<string | null>(null);
  const [pushChannelRefId, setPushChannelRefId] = useState<string | null>(null);
  const [bellChannelRefId, setBellChannelRefId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  /** G-18: 노출 설정 저장(distribution PUT) = ads 키. Push 실제 발송은 서버 manage 가드 그대로. */
  /** 조치 실패 = 공용 토스트 · 처음 읽기 실패만 화면 자리에 AdminErrorState (재감사 v2 §6-12) */
  const toast = useAdminToast();
  const [loadErr, setLoadErr] = useState<AdminLoadFailure | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [channelResults, setChannelResults] = useState<Record<
    string,
    ChannelSaveResult
  > | null>(null);

  const bannerCompatOk = useMemo(
    () => isEventBannerPlacementPresentationCompatible(bannerPlacement, bannerPresentation),
    [bannerPlacement, bannerPresentation]
  );

  const inlineDensity = bannerPlacement.startsWith("COMMUNITY") ? "community" : "trade";

  const pushLifecycle = distributionPushLifecycleNotice({
    enabled: toggles.push,
    channelRefId: pushChannelRefId,
    distributionStatus: channelStatuses.push ?? null,
    eventPublication: { status: eventStatus, startsAt: eventStartsAt, endsAt: eventEndsAt },
    lang,
  });
  const bellLifecycle = distributionBellLifecycleNotice({
    enabled: toggles.bell,
    channelRefId: bellChannelRefId,
    distributionStatus: channelStatuses.bell ?? null,
    lang,
  });

  const load = useCallback(async () => {
    setLoading(true);
    setLoadErr(null);
    try {
      const res = await fetch(
        `/api/admin/platform-events/${encodeURIComponent(eventId)}/distribution`,
        { credentials: "same-origin" }
      );
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        toggles?: PromotionDistributionToggleDraft;
        rows?: Array<{
          channel: string;
          status?: string;
          enabled?: boolean;
          config?: Record<string, unknown>;
          channelRefId?: string | null;
        }>;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setLoadErr({ code: adminSafeErrorCode(json.error, "load_failed"), httpStatus: res.status });
        return;
      }
      if (json.toggles) setToggles(json.toggles);
      const nextStatuses: Partial<Record<"popup" | "banner" | "push" | "bell", string>> = {};
      let nextPopupRef: string | null = null;
      let nextPushRef: string | null = null;
      let nextBellRef: string | null = null;
      let nextSavedPushTitle = "";
      let nextSavedPushBody = "";
      for (const row of json.rows ?? []) {
        const cfg = row.config ?? {};
        const ch = row.channel as "popup" | "banner" | "push" | "bell";
        if (ch === "popup" || ch === "banner" || ch === "push" || ch === "bell") {
          nextStatuses[ch] = row.status ?? (row.enabled ? "configured" : "disabled");
        }
        if (row.channel === "push") {
          setPushTitle(String(cfg.title ?? ""));
          setPushBody(String(cfg.body ?? ""));
          nextSavedPushTitle = String(cfg.title ?? "");
          nextSavedPushBody = String(cfg.body ?? "");
          nextPushRef = row.channelRefId ? String(row.channelRefId) : null;
        }
        if (row.channel === "bell") {
          setBellTitle(String(cfg.title ?? ""));
          setBellBody(String(cfg.body ?? ""));
          nextBellRef = row.channelRefId ? String(row.channelRefId) : null;
        }
        if (row.channel === "banner") {
          const savedPresentation = normalizeEventBannerPresentation(String(cfg.presentation ?? ""));
          setBannerPresentation(savedPresentation);
          setSavedBannerInline(savedPresentation === "INLINE_BANNER" && Boolean(row.channelRefId));
          const nextPlacement = String(cfg.placement ?? "TRADE_HOME");
          setBannerPlacement(
            isEventBannerPlacement(nextPlacement) ? nextPlacement : "TRADE_HOME"
          );
          setBannerImageUrl(String(cfg.imageUrl ?? ""));
          setBannerImageUrlWide(String(cfg.imageUrlWide ?? ""));
          setBannerHeadline(String(cfg.headline ?? ""));
        }
        if (row.channel === "popup") {
          nextPopupRef = row.channelRefId ? String(row.channelRefId) : null;
        }
      }
      setPopupChannelRefId(nextPopupRef);
      setPushChannelRefId(nextPushRef);
      setSavedPush({
        enabled: Boolean(json.toggles?.push),
        title: nextSavedPushTitle,
        body: nextSavedPushBody,
      });
      setBellChannelRefId(nextBellRef);
      setChannelStatuses(nextStatuses);
    } catch {
      setLoadErr({ code: "network_error" });
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = useCallback(async () => {
    if (toggles.banner && bannerPresentation === "INLINE_BANNER" && !savedBannerInline) {
      toast.error(t("admin_event_banner_inline_disabled"));
      return;
    }
    if (toggles.banner && !bannerCompatOk) {
      toast.error(
        safeT("admin_platform_events_banner_compat_fail")
      );
      return;
    }
    // 라운지 인라인 배너 = 그림 2종 모두 필수 (서버 adapters 와 같은 규칙)
    if (
      toggles.banner &&
      bannerPresentation === "INLINE_BANNER" &&
      inlineDensity === "community" &&
      (bannerImageUrl.trim() || bannerImageUrlWide.trim()) &&
      !(bannerImageUrl.trim() && bannerImageUrlWide.trim())
    ) {
      toast.error(t("admin_feed_err_community_creative_pair_required"));
      return;
    }
    if (toggles.push && !pushTitle.trim() && !pushBody.trim()) {
      toast.error(
        safeT("admin_platform_events_push_copy_required")
      );
      return;
    }

    setSaving(true);
    setInfo(null);
    setChannelResults(null);
    try {
      const res = await fetch(
        `/api/admin/platform-events/${encodeURIComponent(eventId)}/distribution`,
        {
          method: "PUT",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            eventTitle,
            toggles,
            banner: {
              presentation: bannerPresentation,
              placement: bannerPlacement,
              imageUrl: bannerImageUrl || undefined,
              imageUrlWide:
                bannerPresentation === "INLINE_BANNER" && inlineDensity === "community"
                  ? bannerImageUrlWide || undefined
                  : undefined,
              headline: bannerHeadline || eventTitle,
            },
            push: {
              title: pushTitle || eventTitle,
              body: pushBody,
            },
            bell: {
              title: bellTitle || eventTitle,
              body: bellBody,
            },
            // 팝업은 광고·배너에서만 — 이 화면 저장은 배너(불러온 값 그대로)·Push·알림함만 보낸다
            onlyChannels: ["banner", "push", "bell"],
            // 범위판(정보 공유) — 서버가 이벤트·배너 범위를 다시 확인 (5단계 D1)
            ...(lockedDomain ? { scope: lockedDomain } : {}),
          }),
        }
      );
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        pushDispatchCount?: number;
        channels?: Record<string, ChannelSaveResult>;
      };
      if (json.channels) setChannelResults(json.channels);
      const pushResult = json.channels?.push;
      if (pushResult?.ok && pushResult.channelRefId) {
        setPushChannelRefId(String(pushResult.channelRefId));
      }
      const bellResult = json.channels?.bell;
      if (bellResult?.ok && bellResult.channelRefId) {
        setBellChannelRefId(String(bellResult.channelRefId));
      }
      if (json.pushDispatchCount !== 0 && json.pushDispatchCount != null) {
        toast.error(safeT("admin_err_push_dispatch_on_save_forbidden"));
        return;
      }
      if (!res.ok || !json.ok) {
        const bannerErr = (json.channels?.banner as { error?: string } | undefined)?.error;
        toast.error(
          // 라운지 인라인 배너 그림 2종 누락 — 코드값 대신 문구
          json.error === ADS_CONSOLE_OUT_OF_SCOPE_ERROR
            ? t(ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY)
            : json.error === "scope_distribution_required"
            ? t("admin_info_share_scope_event_distribution_required")
            : json.error === "community_creative_pair_required" || bannerErr === "community_creative_pair_required"
            ? t("admin_feed_err_community_creative_pair_required")
            : json.error === "event_inline_banner_disabled" || bannerErr === "event_inline_banner_disabled"
              ? t("admin_event_banner_inline_disabled")
              : adminErrorMessage(
                  { json, status: res.status, fallbackKey: "admin_platform_events_distribution_partial_fail" },
                  t
                )
        );
        return;
      }
      setInfo(safeT("admin_platform_events_distribution_saved"));
      await load();
    } catch {
      toast.error(adminErrorMessage({ code: "network_error" }, t));
    } finally {
      setSaving(false);
    }
  }, [
    eventId,
    eventTitle,
    savedBannerInline,
    toggles,
    bannerPresentation,
    bannerPlacement,
    bannerImageUrl,
    bannerImageUrlWide,
    inlineDensity,
    bannerHeadline,
    bannerCompatOk,
    pushTitle,
    pushBody,
    bellTitle,
    bellBody,
    load,
    safeT,
    t,
    lockedDomain,
    toast,
  ]);

  const pushHasUnsavedChanges =
    savedPush == null ||
    savedPush.enabled !== toggles.push ||
    savedPush.title !== pushTitle ||
    savedPush.body !== pushBody;

  const requestPushSend = useCallback(async () => {
    setInfo(null);
    try {
      const res = await fetch(
        `/api/admin/platform-events/${encodeURIComponent(eventId)}/distribution/push/send${lockedDomain ? `?scope=${lockedDomain}` : ""}`,
        { method: "POST", credentials: "same-origin" }
      );
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        sendPath?: string;
        campaignId?: string;
        deeplink?: string;
      };
      if (!res.ok || !json.ok) {
        toast.error(
          json.error === ADS_CONSOLE_OUT_OF_SCOPE_ERROR
            ? safeT(ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY)
            : json.error === "campaign_source_required" ||
          json.error === "marketing_source_required" ||
          json.error === "event_source_unpublished" ||
          json.error === "event_source_missing" ||
          json.error === "event_source_unavailable"
            ? json.error === "event_source_unpublished"
              ? safeT("admin_platform_events_push_publish_required")
              : safeT("admin_platform_events_push_source_blocked")
            : adminErrorMessage({ json, status: res.status, fallbackKey: "admin_err_push_send_blocked" }, t)
        );
        return;
      }
      const campaignId = String(json.campaignId ?? pushChannelRefId ?? "").trim();
      if (campaignId) {
        setPushChannelRefId(campaignId);
        setInfo(
          safeT("admin_platform_events_distribution_push_handoff")
        );
        router.push(adsConsoleScopedHref(`/admin/notifications/${encodeURIComponent(campaignId)}`, lockedDomain));
        return;
      }
      setInfo(
        safeT("admin_platform_events_distribution_push_handoff")
      );
    } catch {
      toast.error(adminErrorMessage({ code: "network_error" }, t));
    }
  }, [eventId, pushChannelRefId, router, safeT, t, lockedDomain, toast]);

  if (loading) {
    return <p className="text-sm text-sam-muted">…</p>;
  }

  return (
    <section
      className="space-y-4 rounded-ui-rect border border-sam-border bg-sam-surface p-4"
      data-admin-event-distribution="1"
    >
      <h2 className="text-base font-semibold">
        {safeT("admin_platform_events_distribution_title")}
      </h2>
      <p className="text-xs text-sam-muted">
        {safeT("admin_platform_events_distribution_hint")}
      </p>

      <div
        className="grid gap-2 rounded-ui-rect border border-sam-border bg-sam-app/30 p-3 text-xs sm:grid-cols-2 lg:grid-cols-4"
        data-admin-dist-channel-summary="1"
      >
        {(
          [
            ["popup", "admin_platform_events_channel_popup"],
            ["banner", "admin_platform_events_channel_banner"],
            ["push", "admin_platform_events_summary_push"],
            ["bell", "admin_platform_events_summary_bell"],
          ] as const
        ).map(([key, labelKey]) => (
          <div key={key} data-admin-dist-channel-summary-item={key}>
            <span className="font-semibold">{t(labelKey)}</span>
            {": "}
            {channelSummaryLabel(toggles[key], channelStatuses[key], lang)}
          </div>
        ))}
      </div>

      {loadErr ? (
        <AdminErrorState ko={language !== "en"} code={loadErr.code} httpStatus={loadErr.httpStatus} onRetry={() => void load()} />
      ) : null}
      {info ? (
        <p className="text-sm text-sam-muted" data-admin-dist-info="1">
          {info}
        </p>
      ) : null}
      {channelResults ? (
        <ul
          className="space-y-1 rounded-ui-rect border border-sam-border bg-sam-app/20 p-3 text-xs"
          data-admin-dist-partial-results="1"
        >
          {(["banner", "push", "bell"] as const).map((ch) => {
            const r = channelResults[ch];
            if (!r) return null;
            return (
              <li key={ch} data-admin-dist-channel-result={ch} data-ok={r.ok ? "1" : "0"}>
                {ch}: {r.ok ? "OK" : adminOperatorErrorMessage(r.error || "FAIL", language !== "en")}
              </li>
            );
          })}
        </ul>
      ) : null}

      {/* POPUP — 광고·배너 › 팝업 한 곳 (플랫폼 감사 v3 §3-1). 여기서는 상태만 보여 주고 편집은 링크로 보낸다. */}
      <div className="space-y-2" data-admin-event-popup-readonly="1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold">{safeT("admin_platform_events_channel_popup")}</p>
          <AdminActionLink
            href={adsConsoleScopedHref(popupConsoleHref(popupChannelRefId), lockedDomain)}
            size="sm"
            variant="secondary"
            data-admin-event-popup-console="1"
          >
            {t("admin_pv3_event_popup_edit_in_ads")}
          </AdminActionLink>
        </div>
        <p className="ml-6 text-[12px] text-sam-muted">{t("admin_pv3_event_popup_readonly_note")}</p>
      </div>

      {/* BANNER — 광고 설계 v4 7-19 (2026-12-01): 이벤트 배너(마켓 홈·정보공유 위)는 광고라 등록·수정·순서는 광고·배너 한 곳.
          여기서는 보기만 — 저장 때는 불러온 배너 값을 그대로 보낸다(바꾸지 않음). */}
      <div className="space-y-2" data-admin-event-banner-readonly="1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold">{safeT("admin_platform_events_channel_banner")}</p>
          <AdminActionLink href={adsConsoleScopedHref(EVENT_BANNERS_CONSOLE_HREF, lockedDomain)} size="sm" variant="secondary" data-admin-event-banner-console="1">
            {safeT("ads_v4_f_manage_in_console")}
          </AdminActionLink>
        </div>
        {toggles.banner ? (
          <div className="ml-6 flex items-center gap-3" data-admin-event-banner-summary="1">
            {bannerImageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- 어드민 미리보기 썸네일 (원본 주소 그대로)
              <img src={bannerImageUrl} alt="" className="h-12 w-[117px] rounded-ui-rect border border-sam-border object-cover" />
            ) : null}
            <p className="text-[13px] text-sam-fg">
              {eventBannerPlacementLabel(bannerPlacement, lang)} · {channelSummaryLabel(true, channelStatuses.banner, lang)}
            </p>
          </div>
        ) : (
          <p className="ml-6 text-xs text-sam-muted" data-admin-banner-off="1">
            {safeT("admin_platform_events_banner_off")}
          </p>
        )}
        <p className="ml-6 text-[12px] text-sam-muted">{safeT("ads_v4_f_event_banner_readonly_note")}</p>
      </div>

      {/* PUSH */}
      <div className="space-y-2" data-admin-event-push-editor="1">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={toggles.push}
            onChange={(e) => setToggles((t) => ({ ...t, push: e.target.checked }))}
            data-admin-push-toggle={toggles.push ? "on" : "off"}
          />
          {safeT("admin_platform_events_summary_push")}
        </label>
        {toggles.push ? (
          <div className="ml-6 grid gap-2" data-admin-push-config="1">
            <div
              className="rounded border border-sam-warning/30 bg-sam-warning-soft/70 px-3 py-2 text-sm"
              data-admin-push-dist-lifecycle="1"
              data-admin-push-dist-lifecycle-kind={pushLifecycle.kind}
            >
              <p data-admin-push-save-not-send="1" className="font-medium">
                {pushLifecycle.saveDoesNotSend}
              </p>
              <p className="mt-1 text-xs text-sam-muted" data-admin-push-dist-draft-notice="1">
                {pushLifecycle.message}
              </p>
              <p className="mt-1 text-xs text-sam-muted" data-admin-push-campaign-source-note="1">
                {pushLifecycle.campaignSourceNote}
              </p>
              {pushLifecycle.manageHref ? (
                <p className="mt-1">
                  <Link
                    href={adsConsoleScopedHref(pushLifecycle.manageHref, lockedDomain)}
                    className="font-medium underline"
                    data-admin-push-dist-manage-link="1"
                  >
                    {safeT("admin_platform_events_push_manage")}
                  </Link>
                </p>
              ) : null}
            </div>
            <label className="block text-sm">
              {safeT("admin_platform_events_push_title")}
              <input
                className="mt-1 w-full rounded border border-sam-border px-2 py-1.5"
                value={pushTitle}
                onChange={(e) => setPushTitle(e.target.value)}
              />
            </label>
            <label className="block text-sm">
              {safeT("admin_platform_events_push_body")}
              <textarea
                className="mt-1 h-20 w-full rounded border border-sam-border px-2 py-1.5"
                value={pushBody}
                onChange={(e) => setPushBody(e.target.value)}
              />
            </label>
            <div
              className="rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2"
              data-admin-push-preview="1"
            >
              <p className="text-[12px] font-medium text-sam-muted">{t("admin_pv3_event_push_preview_label")}</p>
              <p className="mt-1 text-sm font-semibold">{pushTitle || "—"}</p>
              <p className="text-xs text-sam-muted">{pushBody || "—"}</p>
              <p className="mt-1 text-[12px] text-sam-muted">
                {safeT("admin_platform_events_push_preview_note")}
              </p>
            </div>
            <AdminGuardedButton
              guardPath={ADMIN_WRITE_GUARD_PATHS.platformEventWrite}
              variant="danger"
              disabled={saving || pushHasUnsavedChanges}
              onClick={() => void requestPushSend()}
              data-admin-push-send="1"
            >
              {safeT("admin_platform_events_push_send_now")}
            </AdminGuardedButton>
            {pushHasUnsavedChanges ? (
              <p className="text-xs text-sam-muted" data-admin-push-unsaved="1">
                {safeT("admin_platform_events_push_save_first")}
              </p>
            ) : null}
          </div>
        ) : (
          <p className="ml-6 text-xs text-sam-muted" data-admin-push-off="1">
            {pushLifecycle.message}
          </p>
        )}
      </div>

      {/* BELL */}
      <div className="space-y-2" data-admin-event-bell-editor="1">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={toggles.bell}
            onChange={(e) => setToggles((t) => ({ ...t, bell: e.target.checked }))}
            data-admin-bell-toggle={toggles.bell ? "on" : "off"}
          />
          {safeT("admin_platform_events_summary_bell")}
        </label>
        {toggles.bell ? (
          <div className="ml-6 grid gap-2" data-admin-bell-config="1">
            <div
              className="rounded border border-sam-border bg-sam-app/50 px-3 py-2 text-sm"
              data-admin-bell-dist-lifecycle="1"
              data-admin-bell-dist-lifecycle-kind={bellLifecycle.kind}
            >
              <p data-admin-bell-save-not-inbox="1" className="font-medium">
                {bellLifecycle.saveDoesNotCreateInbox}
              </p>
              <p className="mt-1 text-xs text-sam-muted" data-admin-bell-dist-draft-notice="1">
                {bellLifecycle.message}
              </p>
              {bellLifecycle.manageHref ? (
                <p className="mt-1">
                  <Link
                    href={adsConsoleScopedHref(bellLifecycle.manageHref, lockedDomain)}
                    className="font-medium underline"
                    data-admin-bell-dist-manage-link="1"
                  >
                    {safeT("admin_platform_events_bell_manage")}
                  </Link>
                </p>
              ) : null}
            </div>
            <label className="block text-sm">
              {safeT("admin_platform_events_bell_title")}
              <input
                className="mt-1 w-full rounded border border-sam-border px-2 py-1.5"
                value={bellTitle}
                onChange={(e) => setBellTitle(e.target.value)}
              />
            </label>
            <label className="block text-sm">
              {safeT("admin_platform_events_bell_body")}
              <textarea
                className="mt-1 h-20 w-full rounded border border-sam-border px-2 py-1.5"
                value={bellBody}
                onChange={(e) => setBellBody(e.target.value)}
              />
            </label>
            <div
              className="rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2"
              data-admin-bell-preview="1"
            >
              <p className="text-[12px] font-medium text-sam-muted">{t("admin_pv3_event_bell_preview_label")}</p>
              <p className="mt-1 text-sm font-semibold">{bellTitle || "—"}</p>
              <p className="text-xs text-sam-muted">{bellBody || "—"}</p>
              <p className="mt-1 text-[12px] text-sam-muted">
                {safeT("admin_platform_events_bell_preview_note")}
              </p>
            </div>
          </div>
        ) : (
          <p className="ml-6 text-xs text-sam-muted" data-admin-bell-off="1">
            {bellLifecycle.message}
          </p>
        )}
      </div>

      <AdminGuardedButton
        guardPath={ADMIN_WRITE_GUARD_PATHS.platformEventWrite}
        variant="primary"
        disabled={saving}
        onClick={() => void save()}
        data-admin-dist-save="1"
      >
        {saving
          ? safeT("admin_platform_events_distribution_saving")
          : safeT("admin_platform_events_distribution_save")}
      </AdminGuardedButton>
    </section>
  );
}
