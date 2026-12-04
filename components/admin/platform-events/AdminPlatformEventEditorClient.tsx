"use client";

import { ADS_CONSOLE_OUT_OF_SCOPE_ERROR, ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY } from "@/lib/admin/ads-console/action-scope";
import { resolvePlatformEventFinalCtaHref } from "@/lib/platform-events/destination";
import { AdminDestinationResolvedHint } from "@/components/admin/destination/AdminDestinationResolvedHint";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { SamarketThumbnail } from "@/components/common/SamarketThumbnail";
import { adminErrorMessage } from "@/lib/admin/ui/admin-error-message";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { translate, type MessageKey } from "@/lib/i18n/messages";
import { AdminPlatformEventDistributionPanel } from "@/components/admin/platform-events/AdminPlatformEventDistributionPanel";
import { AdsConsoleDomainLockNote } from "@/components/admin/ads-console/AdsConsoleDomainLockNote";
import { adsConsoleScopedHref, type AdsConsoleLockedDomain } from "@/lib/admin/ads-console/domain-lock";
import { isAdminConflictErrorCode } from "@/lib/admin/concurrency/admin-expected-updated-at";
import type { AdminDomainScope } from "@/lib/admin/list-query/admin-domain-scope-core";
import {
  platformEventDomainDefaults,
  platformEventEditHref,
} from "@/lib/platform-events/admin-event-domain-default";
import { adminConflictReloadedMessage } from "@/lib/admin/operator-ux/operator-labels";
import { PlatformEventDetailContent } from "@/components/platform-events/PlatformEventDetailContent";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { useAdminToast } from "@/components/admin/ui/admin-toast-store";
import { ADMIN_WRITE_GUARD_PATHS } from "@/lib/admin/access/admin-write-guard-paths";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { adminSafeErrorCode, type AdminLoadFailure } from "@/lib/admin/admin-load-failure";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel, type AdminActionKind } from "@/lib/admin/operator-ux/admin-action-levels";
import { promotionAdminActionLabel } from "@/lib/admin/promotion-operation-actions";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";
import {
  formatPromotionAdminSchedule,
  promotionOperatorStatusLabel,
  promotionOperatorStatusTone,
  resolveEventOperatorStatus,
} from "@/lib/admin/promotion-operation-status";
import type {
  PlatformEventRow,
  PlatformEventSection,
} from "@/lib/platform-events/types";
import { validatePlatformPopupCta } from "@/lib/platform-popup/cta";
import {
  parsePlatformEventBoardFields,
  platformEventAdminErrorMessage,
  validatePlatformEventCtaDestination,
  validatePlatformEventSchedule,
  validatePlatformEventSectionCtas,
  type PlatformEventLifecycleAction,
} from "@/lib/platform-events/admin-validation";
import { normalizePlatformEventSections } from "@/lib/platform-events/sections";
import {
  adminIsoToManilaInput,
  adminManilaInputToIso,
} from "@/lib/admin/operator-ux/admin-manila-datetime-input";
import { PLATFORM_EVENT_CATEGORY_MAX } from "@/lib/platform-events/types";

type Props = { eventId: string | null };

type SectionKind = PlatformEventSection["type"];

const SECTION_KIND_OPTIONS: { value: SectionKind; key: MessageKey }[] = [
  { value: "text", key: "admin_event_editor_section_kind_text" },
  { value: "image", key: "admin_event_editor_section_kind_image" },
  { value: "benefit", key: "admin_event_editor_section_kind_benefit" },
  { value: "cta", key: "admin_event_editor_section_kind_cta" },
  { value: "terms", key: "admin_event_editor_section_kind_terms" },
];

function newSection(kind: SectionKind): PlatformEventSection {
  switch (kind) {
    case "text":
      return { type: "text", body: "" };
    case "image":
      return { type: "image", imageUrl: "" };
    case "benefit":
      return { type: "benefit", title: "" };
    case "cta":
      return { type: "cta", label: "", ctaType: "internal_page", ctaTarget: "/market" };
    case "terms":
    default:
      return { type: "terms", body: "" };
  }
}

const LIFECYCLE_CONFIRM: Record<
  PlatformEventLifecycleAction,
  {
    titleKey: MessageKey;
    descKey: MessageKey;
    tone: "primary" | "danger";
  }
> = {
  publish: {
    titleKey: "admin_event_editor_confirm_publish_title",
    descKey: "admin_event_editor_confirm_publish_desc",
    tone: "primary",
  },
  unpublish: {
    titleKey: "admin_event_editor_confirm_unpublish_title",
    descKey: "admin_event_editor_confirm_unpublish_desc",
    tone: "danger",
  },
  archive: {
    titleKey: "admin_event_editor_confirm_archive_title",
    descKey: "admin_event_editor_confirm_archive_desc",
    tone: "danger",
  },
};

const CTA_TYPE_OPTIONS: readonly { value: string; key: MessageKey }[] = [
  { value: "internal_page", key: "admin_pv3_event_cta_internal_page" },
  { value: "store", key: "admin_pv3_event_cta_store" },
  { value: "trade_listing", key: "admin_pv3_event_cta_trade_listing" },
  { value: "community_post", key: "admin_pv3_event_cta_community_post" },
  { value: "external_url", key: "admin_pv3_event_cta_external_url" },
];

async function uploadEventImage(
  kind: "hero" | "section",
  file: File,
  scope?: AdsConsoleLockedDomain
): Promise<{ url: string; path: string } | { error: string; status: number | null }> {
  const fd = new FormData();
  fd.set("kind", kind);
  fd.set("file", file);
  // 정보 공유 5단계 D7: 범위판은 범위를 붙인다 (`community` 키 관리자가 사진을 올릴 수 있게)
  let res: Response;
  try {
    res = await fetch(`/api/admin/platform-events/upload-image${scope ? `?scope=${scope}` : ""}`, {
      method: "POST",
      credentials: "same-origin",
      body: fd,
    });
  } catch {
    return { error: "network_error", status: null };
  }
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    url?: string;
    path?: string;
    error?: string;
  };
  if (!res.ok || !json.ok || !json.url) {
    return { error: json.error || "upload_failed", status: res.status };
  }
  return { url: json.url, path: json.path || "" };
}

function emptyDraft(): PlatformEventRow {
  const now = new Date().toISOString();
  return {
    id: "preview",
    title: "",
    subtitle: null,
    heroImageUrl: null,
    heroImagePath: null,
    sections: [],
    terms: null,
    status: "draft",
    startsAt: null,
    endsAt: null,
    timezone: "Asia/Manila",
    ctaLabel: null,
    ctaType: "internal_page",
    ctaTarget: "/market",
    ctaExternalUrl: null,
    publishedAt: null,
    sourceOwnerRequestId: null,
    sourceStoreId: null,
    thumbnailUrl: null,
    sortOrder: 0,
    isPinned: false,
    category: null,
    archivedAt: null,
    createdBy: null,
    updatedBy: null,
    createdAt: now,
    updatedAt: now,
  };
}

function ctaTypeLabel(ctaType: string | null | undefined, lang: "ko" | "en"): string {
  const hit = CTA_TYPE_OPTIONS.find((o) => o.value === ctaType);
  if (!hit) return ctaType || "—";
  return translate(lang, hit.key);
}

/**
 * `lockedDomain` = 범위판(`/admin/community/events/[eventId]`·`/new`) — 같은 부품·같은 API, 저장 뒤 이동·노출 설정 안 링크만 범위판 주소로.
 * 없으면 공통 화면 동작 그대로.
 * `scopeVerdict` = 범위판 수정 화면에서 서버가 목록과 같은 판정(`loadPlatformEventIdsForDomainScope`)으로 본 결과 —
 * "out"·"unknown" 이면 편집·노출 설정 대신 안내만 (불러오기·저장 요청 없음 · 독립 재감사 2026-12-02).
 */
export function AdminPlatformEventEditorClient({
  eventId,
  lockedDomain,
  scopeVerdict,
  defaultDomain,
}: Props & {
  lockedDomain?: AdsConsoleLockedDomain;
  scopeVerdict?: "in" | "out" | "unknown";
  /** 어드민 감사 5단계 PR8 — 목록 `?domain=` 에서 넘어온 서비스. 새 이벤트 이동 유형·배너 자리 첫 값 */
  defaultDomain?: AdminDomainScope;
}) {
  const { t, safeT, language } = useI18n();
  /** 재감사 v2 §6-13 — 업로드 실패 코드(`upload_failed`·`forbidden`·`network_error`)를 그대로 보이지 않고 문구 키로 */
  const uploadErrorText = useCallback(
    (out: { error: string; status: number | null }) =>
      adminErrorMessage({ code: out.error, status: out.status, fallbackKey: "admin_err_upload_failed" }, t),
    [t]
  );
  const lang = language;
  const router = useRouter();
  const isNew = !eventId || eventId === "new";
  const scopeBlocked = Boolean(lockedDomain) && !isNew && scopeVerdict !== undefined && scopeVerdict !== "in";
  const domainDefaults = useMemo(() => platformEventDomainDefaults(lockedDomain ?? defaultDomain), [lockedDomain, defaultDomain]);
  const [draft, setDraft] = useState<PlatformEventRow>(() => {
    const base = emptyDraft();
    if (!isNew || !domainDefaults.ctaType) return base;
    return { ...base, ctaType: domainDefaults.ctaType, ctaTarget: domainDefaults.ctaTarget ?? "" };
  });
  /** 저장·업로드·검사 실패 = 공용 토스트 (재감사 v2 §6-12) — 화면 자리 오류는 원본 불러오기 실패(loadErr)만 */
  const toast = useAdminToast();
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(!isNew);
  /** 수정 화면 원본 불러오기 실패 — 표준 오류 상태 + [새로고침] (저장 오류 `error` 와 분리) */
  const [loadErr, setLoadErr] = useState<AdminLoadFailure | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [sections, setSections] = useState<PlatformEventSection[]>([]);
  const [newSectionKind, setNewSectionKind] = useState<SectionKind>("text");
  const [boardColumnsApplied, setBoardColumnsApplied] = useState(true);
  const [mediaBusy, setMediaBusy] = useState(false);
  const heroFileRef = useRef<HTMLInputElement>(null);
  const sectionFileRef = useRef<HTMLInputElement>(null);
  const sectionUploadIndexRef = useRef<number | null>(null);
  const thumbnailFileRef = useRef<HTMLInputElement>(null);
  const distributionRef = useRef<HTMLElement | null>(null);
  const previewRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (isNew || scopeBlocked) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/admin/platform-events/${encodeURIComponent(eventId!)}`, {
          credentials: "same-origin",
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          event?: PlatformEventRow;
          error?: string;
          boardColumnsApplied?: boolean;
        };
        if (cancelled) return;
        if (!res.ok || !json.ok || !json.event) {
          setLoadErr({ code: adminSafeErrorCode(json.error, "load_failed"), httpStatus: res.status });
          return;
        }
        setLoadErr(null);
        setBoardColumnsApplied(json.boardColumnsApplied !== false);
        hydrateFromEvent(json.event);
      } catch {
        if (!cancelled) setLoadErr({ code: "network_error" });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };

    function hydrateFromEvent(ev: PlatformEventRow) {
      setDraft(ev);
      setSections(ev.sections);
    }
  }, [eventId, isNew, reloadKey, scopeBlocked]);

  useEffect(() => {
    if (loading) return;
    if (typeof window === "undefined") return;
    const hash = window.location.hash;
    if (hash === "#distribution") {
      distributionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    } else if (hash === "#preview") {
      previewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [loading, isNew, draft.id]);

  /** Ordered section list → stored jsonb (empty / malformed sections dropped, same as server). */
  const buildSections = useCallback(
    (): PlatformEventSection[] => normalizePlatformEventSections(sections),
    [sections]
  );

  /** Distribution panel benefit (popup benefit presentation) = first benefit section. */
  const firstBenefit = useMemo(() => {
    const b = buildSections().find((x) => x.type === "benefit");
    return b && b.type === "benefit" ? b : null;
  }, [buildSections]);
  const benefitTitle = firstBenefit?.title ?? "";
  const benefitBody = firstBenefit?.body ?? "";

  const updateSection = useCallback((index: number, patch: Record<string, unknown>) => {
    setSections((list) =>
      list.map((sec, i) => (i === index ? ({ ...sec, ...patch } as PlatformEventSection) : sec))
    );
  }, []);
  const moveSection = useCallback((index: number, delta: -1 | 1) => {
    setSections((list) => {
      const to = index + delta;
      if (to < 0 || to >= list.length) return list;
      const next = [...list];
      const [item] = next.splice(index, 1);
      next.splice(to, 0, item);
      return next;
    });
  }, []);
  const removeSection = useCallback((index: number) => {
    setSections((list) => list.filter((_, i) => i !== index));
  }, []);

  const previewEvent = useMemo(() => {
    return { ...draft, sections: buildSections() };
  }, [draft, buildSections]);

  const operatorStatus = useMemo(
    () =>
      resolveEventOperatorStatus({
        status: draft.status,
        startsAt: draft.startsAt,
        endsAt: draft.endsAt,
      }),
    [draft.status, draft.startsAt, draft.endsAt]
  );

  const isExternalCta = draft.ctaType === "external_url";
  const showOwnerHandoff = Boolean(draft.sourceOwnerRequestId || draft.sourceStoreId);
  const busy = saving || mediaBusy;
  /** G-18: 이벤트 저장·게시·중지·보관 = ads 키 (접근표 action — API 403 과 같은 판정) */
  const adminAction = useAdminRouteAction("/admin/platform-events");

  const validateBeforeSave = useCallback((): boolean => {
    if (!draft.title.trim()) {
      toast.error(
        safeT("admin_platform_events_error_title_required")
      );
      return false;
    }
    if (draft.ctaType) {
      const cta = validatePlatformPopupCta({
        ctaType: draft.ctaType,
        ctaTarget: draft.ctaTarget,
        externalUrl: draft.ctaExternalUrl,
      });
      if (!cta.ok) {
        const msgByError: Record<string, MessageKey> = {
          destination_id_required:
            draft.ctaType === "store"
              ? "admin_platform_events_select_store"
              : draft.ctaType === "community_post"
                ? "admin_platform_events_select_post"
                : draft.ctaType === "trade_listing"
                  ? "admin_platform_events_select_trade_listing"
                  : "admin_platform_events_set_destination",
          external_url_required: "admin_external_url_is_required",
          internal_path_required: "admin_please_set_an_in_app_page",
        };
        const mappedKey = msgByError[cta.error];
        toast.error(mappedKey ? safeT(mappedKey) : safeT("admin_platform_events_error_destination"));
        return false;
      }
      // Scope B destination contract — what is saved is exactly what openDestination opens.
      const dest = validatePlatformEventCtaDestination({
        ctaType: draft.ctaType,
        ctaTarget: draft.ctaTarget,
        externalUrl: draft.ctaExternalUrl,
      });
      if (!dest.ok) {
        toast.error(platformEventAdminErrorMessage(dest.error, t));
        return false;
      }
    }
    const sectionCheck = validatePlatformEventSectionCtas(sections);
    if (!sectionCheck.ok) {
      toast.error(platformEventAdminErrorMessage(sectionCheck.error, t));
      return false;
    }
    const schedule = validatePlatformEventSchedule(draft.startsAt, draft.endsAt);
    if (!schedule.ok) {
      toast.error(platformEventAdminErrorMessage(schedule.error, t));
      return false;
    }
    const board = parsePlatformEventBoardFields({
      thumbnailUrl: draft.thumbnailUrl ?? null,
      sortOrder: draft.sortOrder ?? 0,
      isPinned: draft.isPinned === true,
      category: draft.category ?? null,
    });
    if (!board.ok) {
      toast.error(platformEventAdminErrorMessage(board.error, t));
      return false;
    }
    return true;
  }, [
    draft.title,
    draft.ctaType,
    draft.ctaTarget,
    draft.ctaExternalUrl,
    draft.startsAt,
    draft.endsAt,
    draft.thumbnailUrl,
    draft.sortOrder,
    draft.isPinned,
    draft.category,
    sections,
    safeT,
    t,
    lang,
    toast,
  ]);

  const save = useCallback(
    /**
     * 어드민 감사 5단계 PR2 — 일반 저장은 상태를 보내지 않는다(서버가 published_at·archived_at 를 건드리지 않음).
     * 게시·게시 중지·보관은 lifecycle `action` 으로만. 불러온 시점의 updated_at 을 함께 보내 다른 관리자 저장을 덮지 않는다(409).
     */
    async (action?: PlatformEventLifecycleAction, reason?: string | null) => {
      if (!validateBeforeSave()) return;
      setSaving(true);
      const sections = buildSections();
      const payload = {
        title: draft.title,
        subtitle: draft.subtitle,
        heroImageUrl: draft.heroImageUrl,
        heroImagePath: draft.heroImagePath,
        sections,
        terms: draft.terms,
        ...(isNew ? { status: draft.status } : { expectedUpdatedAt: draft.updatedAt }),
        startsAt: draft.startsAt,
        endsAt: draft.endsAt,
        timezone: draft.timezone,
        ctaLabel: draft.ctaLabel,
        ctaType: draft.ctaType,
        ctaTarget: draft.ctaTarget,
        ctaExternalUrl: draft.ctaExternalUrl,
        thumbnailUrl: draft.thumbnailUrl ?? null,
        sortOrder: draft.sortOrder ?? 0,
        isPinned: draft.isPinned === true,
        category: draft.category ?? null,
        ...(action ? { action } : {}),
        ...(reason ? { reason } : {}),
      };
      try {
        const res = await fetch(
          isNew
            ? "/api/admin/platform-events"
            : `/api/admin/platform-events/${encodeURIComponent(eventId!)}`,
          {
            method: isNew ? "POST" : "PATCH",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            // 범위판 수정 = 서버가 이벤트 범위를 다시 확인 (5단계 D1). 새 이벤트도 범위를 붙인다(D7) — `community` 키로 만들면
            // 서버가 초안으로만 만들고, 게시는 범위 노출 설정 저장 뒤 PATCH 로만 된다
            body: JSON.stringify(lockedDomain ? { ...payload, scope: lockedDomain } : payload),
          }
        );
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          event?: PlatformEventRow;
          error?: string;
          boardColumnsApplied?: boolean;
        };
        if (!isNew && res.status === 409 && isAdminConflictErrorCode(json.error)) {
          // PR2: 다른 관리자가 먼저 저장 — 최신 값을 다시 불러오고 안내 (덮어쓰지 않음)
          setReloadKey((k) => k + 1);
          toast.error(adminConflictReloadedMessage(json.error, lang !== "en"));
          return;
        }
        if (!res.ok || !json.ok || !json.event) {
          toast.error(
            json.error === ADS_CONSOLE_OUT_OF_SCOPE_ERROR
              ? safeT(ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY)
              : json.error === "scope_distribution_required"
                ? safeT("admin_info_share_scope_event_distribution_required")
                : json.error
                  ? platformEventAdminErrorMessage(json.error, t)
                  : adminErrorMessage({ json, status: res.status, fallbackKey: "admin_err_save_failed" }, t)
          );
          return;
        }
        setBoardColumnsApplied(json.boardColumnsApplied !== false);
        if (isNew) {
          // PR8: 서비스를 수정 화면 주소에도 남긴다 (노출 설정 배너 자리 기본값)
          router.replace(adsConsoleScopedHref(platformEventEditHref(json.event.id, lockedDomain ? undefined : defaultDomain), lockedDomain));
          return;
        }
        setDraft(json.event);
        setSections(json.event.sections);
      } catch {
        toast.error(adminErrorMessage({ code: "network_error" }, t));
      } finally {
        setSaving(false);
      }
    },
    [draft, buildSections, isNew, eventId, router, validateBeforeSave, lang, lockedDomain, defaultDomain, safeT, t, toast]
  );

  /**
   * Publish / unpublish / archive always pass through confirmAdminAction (동작 표):
   * 게시 = exposeStart(L2, 사유 → API 감사) · 게시 중지 = exposeStop(L1) · 보관 = disable(L1).
   */
  const requestLifecycle = useCallback(
    async (action: PlatformEventLifecycleAction) => {
      const copy = LIFECYCLE_CONFIRM[action];
      const kind: AdminActionKind = action === "publish" ? "exposeStart" : action === "unpublish" ? "exposeStop" : "disable";
      const confirmed = await confirmAdminAction({
        level: adminActionLevel(kind),
        ko: lang !== "en",
        title: safeT(copy.titleKey),
        description: safeT(copy.descKey),
        confirmLabel:
          action === "publish"
            ? promotionAdminActionLabel("PUBLISH", lang)
            : action === "unpublish"
              ? promotionAdminActionLabel("PAUSE_STOP", lang)
              : safeT("admin_event_editor_btn_archive"),
        destructive: copy.tone === "danger",
      });
      if (!confirmed.ok) return;
      if (action === "publish") await save("publish", confirmed.reason);
      else if (action === "unpublish") await save("unpublish");
      else await save("archive");
    },
    [save, lang, safeT]
  );

  /** 플랫폼 감사 v3 §3-1: 삭제 = 초안(한 번도 게시 안 함)만 · L3 사유 + 제목 재입력 · 서버도 초안만 허용 */
  // 재감사 보완 (2026-12-02): 사장님 신청에서 만든 초안은 지우지 않는다 (서버도 409)
  const canDeleteDraft = !isNew && draft.status === "draft" && !draft.publishedAt && !draft.sourceOwnerRequestId;
  const requestDelete = useCallback(async () => {
    if (!eventId || isNew) return;
    const ko = lang !== "en";
    const confirmed = await confirmAdminAction({
      action: "delete",
      ko,
      title: safeT("admin_pv3_event_delete_title"),
      description: safeT("admin_pv3_event_delete_desc"),
      confirmLabel: adminCta("delete", ko),
      destructive: true,
      retypeValue: draft.title.trim() || undefined,
    });
    if (!confirmed.ok) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/platform-events/${encodeURIComponent(eventId)}`, {
        method: "DELETE",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: confirmed.reason ?? undefined, ...(lockedDomain ? { scope: lockedDomain } : {}) }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        toast.error(
          json.error === ADS_CONSOLE_OUT_OF_SCOPE_ERROR
            ? safeT(ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY)
            : json.error === "event_delete_draft_only"
            ? safeT("admin_pv3_event_delete_draft_only")
            : json.error === "event_delete_has_linked_channels"
              ? safeT("admin_pv3_event_delete_linked")
              : json.error === "event_delete_owner_request_draft"
                ? safeT("admin_pv3_event_delete_owner_request")
              : adminOperatorErrorMessage(json.error || "delete_failed", ko)
        );
        return;
      }
      router.replace("/admin/platform-events");
    } catch {
      toast.error(adminOperatorErrorMessage("delete_failed", ko));
    } finally {
      setSaving(false);
    }
  }, [eventId, isNew, lang, safeT, draft.title, router, lockedDomain, toast]);

  const onHeroUpload = useCallback(
    async (file: File | null) => {
      if (!file) return;
      const previousUrl = draft.heroImageUrl;
      const previousPath = draft.heroImagePath;
      setMediaBusy(true);
      try {
        const out = await uploadEventImage("hero", file, lockedDomain);
        if ("error" in out) {
          setDraft((d) => ({ ...d, heroImageUrl: previousUrl, heroImagePath: previousPath }));
          toast.error(uploadErrorText(out));
          return;
        }
        setDraft((d) => ({
          ...d,
          heroImageUrl: out.url,
          heroImagePath: out.path || null,
        }));
      } finally {
        setMediaBusy(false);
        if (heroFileRef.current) heroFileRef.current.value = "";
      }
    },
    [draft.heroImageUrl, draft.heroImagePath, lockedDomain, uploadErrorText, toast]
  );

  const onSectionUpload = useCallback(
    async (file: File | null) => {
      const index = sectionUploadIndexRef.current;
      if (!file || index == null) return;
      setMediaBusy(true);
      try {
        const out = await uploadEventImage("section", file, lockedDomain);
        if ("error" in out) {
          toast.error(uploadErrorText(out));
          return;
        }
        updateSection(index, { imageUrl: out.url });
      } finally {
        setMediaBusy(false);
        sectionUploadIndexRef.current = null;
        if (sectionFileRef.current) sectionFileRef.current.value = "";
      }
    },
    [updateSection, lockedDomain, uploadErrorText, toast]
  );

  const onThumbnailUpload = useCallback(async (file: File | null) => {
    if (!file) return;
    setMediaBusy(true);
    try {
      const out = await uploadEventImage("section", file, lockedDomain);
      if ("error" in out) {
        toast.error(uploadErrorText(out));
        return;
      }
      setDraft((d) => ({ ...d, thumbnailUrl: out.url }));
    } finally {
      setMediaBusy(false);
      if (thumbnailFileRef.current) thumbnailFileRef.current.value = "";
    }
  }, [lockedDomain, uploadErrorText, toast]);

  if (scopeBlocked) {
    return (
      <div className="space-y-4 p-4" data-admin-platform-event-editor="1">
        <AdminPageHeader title={safeT("admin_platform_events_edit")} />
        {lockedDomain ? <AdsConsoleDomainLockNote domain={lockedDomain} /> : null}
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2"
          data-admin-event-out-of-scope={scopeVerdict}
        >
          <p className="text-[13px] text-sam-fg">
            {safeT(
              scopeVerdict === "out" ? "admin_info_share_scope_event_not_in_scope" : "admin_info_share_scope_event_scope_unknown"
            )}
          </p>
          <AdminActionLink href={adsConsoleScopedHref("/admin/platform-events", lockedDomain)} size="sm" variant="secondary">
            {safeT("admin_info_share_scope_back_to_list")}
          </AdminActionLink>
        </div>
      </div>
    );
  }
  if (loading) {
    return (
      <div className="p-4">
        <AdminLoadingState ko={lang === "ko"} />
      </div>
    );
  }
  if (loadErr) {
    return (
      <div className="p-4">
        <AdminErrorState
          ko={lang === "ko"}
          code={loadErr.code}
          httpStatus={loadErr.httpStatus}
          onRetry={() => {
            setLoading(true);
            setLoadErr(null);
            setReloadKey((k) => k + 1);
          }}
        />
      </div>
    );
  }

  const fieldClass = "mt-1 w-full rounded border border-sam-border px-2 py-1.5";
  const sectionClass =
    "space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-4";
  const sectionTitleClass = "text-sm font-semibold text-sam-fg";

  const actionButtons = (
    <>
      {!adminAction.allowed && adminAction.reason ? (
        <span className="text-[12px] text-sam-muted" data-admin-action-denied="1">
          {adminAction.reason}
        </span>
      ) : null}
      <AdminGuardedButton guardPath={ADMIN_WRITE_GUARD_PATHS.platformEventWrite} variant="primary" disabled={busy} onClick={() => void save()}>
        {saving
          ? safeT("admin_platform_events_saving")
          : promotionAdminActionLabel("SAVE", lang)}
      </AdminGuardedButton>
      <AdminGuardedButton
        guardPath={ADMIN_WRITE_GUARD_PATHS.platformEventWrite}
        variant="primary"
        disabled={busy}
        onClick={() => void requestLifecycle("publish")}
        data-admin-event-action="publish"
      >
        {promotionAdminActionLabel("PUBLISH", lang)}
      </AdminGuardedButton>
      <AdminGuardedButton
        guardPath={ADMIN_WRITE_GUARD_PATHS.platformEventWrite}
        variant="danger"
        disabled={busy || isNew}
        onClick={() => void requestLifecycle("unpublish")}
        data-admin-event-action="unpublish"
      >
        {promotionAdminActionLabel("PAUSE_STOP", lang)}
      </AdminGuardedButton>
      <AdminGuardedButton
        guardPath={ADMIN_WRITE_GUARD_PATHS.platformEventWrite}
        variant="quiet"
        disabled={busy || isNew || Boolean(draft.archivedAt)}
        onClick={() => void requestLifecycle("archive")}
        data-admin-event-action="archive"
      >
        {safeT("admin_event_editor_btn_archive")}
      </AdminGuardedButton>
      {canDeleteDraft ? (
        <AdminGuardedButton
          guardPath={ADMIN_WRITE_GUARD_PATHS.platformEventWrite}
          variant="danger"
          disabled={busy}
          onClick={() => void requestDelete()}
          data-admin-event-action="delete"
        >
          {adminCta("delete", lang !== "en")}
        </AdminGuardedButton>
      ) : null}
    </>
  );

  return (
    <div className="space-y-4 p-4" data-admin-platform-event-editor="1">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 [&>[data-admin-page-header]]:mb-0">
          <AdminPageHeader
            title={
              isNew
                ? safeT("admin_platform_events_create")
                : safeT("admin_platform_events_edit")
            }
          />
        </div>
        <div className="flex flex-wrap gap-2">{actionButtons}</div>
      </div>
      {lockedDomain ? <AdsConsoleDomainLockNote domain={lockedDomain} /> : null}


      {showOwnerHandoff ? (
        <div
          className="rounded-ui-rect border border-sam-warning/40 bg-sam-warning-soft px-3 py-2 text-sm text-sam-fg"
          data-admin-event-owner-handoff="1"
        >
          {safeT("admin_platform_events_owner_handoff_banner")}
        </div>
      ) : null}

      <div
        className="sticky top-0 z-20 flex flex-wrap items-center gap-3 rounded-ui-rect border border-sam-border bg-sam-surface/95 px-3 py-2 backdrop-blur"
        data-admin-event-op-summary="1"
      >
        <AdminToneBadge tone={promotionOperatorStatusTone(operatorStatus)}>
          {promotionOperatorStatusLabel(operatorStatus, lang)}
        </AdminToneBadge>
        {draft.archivedAt ? (
          <AdminToneBadge tone="neutral">{safeT("admin_event_editor_archived_badge")}</AdminToneBadge>
        ) : null}
        <span className="text-xs text-sam-muted">
          {safeT("admin_promotion_schedule_start")}
          : {formatPromotionAdminSchedule(draft.startsAt, lang)}
        </span>
        <span className="text-xs text-sam-muted">
          {safeT("admin_promotion_schedule_end")}
          : {formatPromotionAdminSchedule(draft.endsAt, lang)}
        </span>
        <span className="text-xs text-sam-muted">
          CTA: {draft.ctaLabel?.trim() || "—"} · {ctaTypeLabel(draft.ctaType, lang)}
        </span>
      </div>

      <section className={sectionClass} data-admin-event-section="basic">
        <h2 className={sectionTitleClass}>
          {safeT("admin_platform_events_section_basic")}
        </h2>
        <label className="block text-sm">
          {safeT("admin_platform_events_field_title")}
          <input
            className={fieldClass}
            value={draft.title}
            onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
          />
        </label>
        <label className="block text-sm">
          {safeT("admin_platform_events_field_subtitle")}
          <input
            className={fieldClass}
            value={draft.subtitle ?? ""}
            onChange={(e) =>
              setDraft((d) => ({ ...d, subtitle: e.target.value.trim() || null }))
            }
          />
        </label>
        <div className="space-y-2">
          <span className="block text-sm">
            {safeT("admin_platform_events_field_hero")}
          </span>
          <p className="text-xs text-sam-muted">
            {safeT("admin_platform_events_hero_guidance")}
          </p>
          <input
            ref={heroFileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="block w-full text-xs"
            disabled={busy}
            onChange={(e) => void onHeroUpload(e.target.files?.[0] ?? null)}
          />
          {draft.heroImageUrl ? (
            <div className="space-y-2">
              <div className="relative aspect-[16/9] w-full max-h-56 overflow-hidden rounded-ui-rect border border-sam-border">
                <SamarketThumbnail roundedClassName="rounded-ui-rect"
                  src={draft.heroImageUrl}
                  alt=""
                  fill
                  fetchDisplayPx={640}
                  className="h-full w-full"
                  imageClassName="object-cover"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <AdminGuardedButton
                  guardPath={ADMIN_WRITE_GUARD_PATHS.platformEventWrite}
                  variant="secondary"
                  disabled={busy}
                  onClick={() => heroFileRef.current?.click()}
                >
                  {safeT("admin_platform_events_hero_replace")}
                </AdminGuardedButton>
                <AdminActionButton
                  variant="quiet"
                  disabled={busy}
                  onClick={() =>
                    setDraft((d) => ({ ...d, heroImageUrl: null, heroImagePath: null }))
                  }
                >
                  {safeT("admin_platform_events_hero_remove")}
                </AdminActionButton>
              </div>
            </div>
          ) : null}
          {mediaBusy ? (
            <p className="text-xs text-sam-muted">
              {safeT("admin_platform_events_uploading")}
            </p>
          ) : null}
        </div>
      </section>

      <section className={sectionClass} data-admin-event-section="board">
        <h2 className={sectionTitleClass}>{safeT("admin_event_editor_board_section")}</h2>
        {!boardColumnsApplied ? (
          <p className="text-xs text-sam-warning" data-admin-event-board-migration-pending="1">
            {safeT("admin_event_editor_board_migration_pending")}
          </p>
        ) : null}
        <div className="space-y-2">
          <span className="block text-sm">{safeT("admin_event_editor_board_thumbnail")}</span>
          <p className="text-xs text-sam-muted">
            {safeT("admin_event_editor_board_thumbnail_help")}
          </p>
          <input
            className={fieldClass}
            value={draft.thumbnailUrl ?? ""}
            placeholder="https://"
            onChange={(e) => setDraft((d) => ({ ...d, thumbnailUrl: e.target.value.trim() || null }))}
          />
          <input
            ref={thumbnailFileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="block w-full text-xs"
            disabled={busy}
            onChange={(e) => void onThumbnailUpload(e.target.files?.[0] ?? null)}
          />
          {draft.thumbnailUrl ? (
            <div className="relative aspect-[2/1] w-full max-w-sm overflow-hidden rounded-ui-rect border border-sam-border">
              <SamarketThumbnail roundedClassName="rounded-ui-rect"
                src={draft.thumbnailUrl}
                alt=""
                fill
                fetchDisplayPx={640}
                className="h-full w-full"
                imageClassName="object-cover"
              />
            </div>
          ) : null}
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <label className="block text-sm">
            {safeT("admin_event_editor_board_category")}
            <input
              className={fieldClass}
              maxLength={PLATFORM_EVENT_CATEGORY_MAX}
              value={draft.category ?? ""}
              onChange={(e) => setDraft((d) => ({ ...d, category: e.target.value || null }))}
            />
          </label>
          <label className="block text-sm">
            {safeT("admin_event_editor_board_sort_order")}
            <input
              type="number"
              step={1}
              className={fieldClass}
              value={String(draft.sortOrder ?? 0)}
              onChange={(e) =>
                setDraft((d) => ({ ...d, sortOrder: e.target.value === "" ? 0 : Number(e.target.value) }))
              }
            />
          </label>
          <label className="flex items-center gap-2 pt-6 text-sm">
            <input
              type="checkbox"
              checked={draft.isPinned === true}
              onChange={(e) => setDraft((d) => ({ ...d, isPinned: e.target.checked }))}
            />
            {safeT("admin_event_editor_board_pin")}
          </label>
        </div>
      </section>

      <section className={sectionClass} data-admin-event-section="content">
        <h2 className={sectionTitleClass}>
          {safeT("admin_platform_events_section_content")}
        </h2>
        <input
          ref={sectionFileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          disabled={busy}
          onChange={(e) => void onSectionUpload(e.target.files?.[0] ?? null)}
        />
        {sections.length === 0 ? (
          <p className="text-sm text-sam-muted">
            {safeT("admin_event_editor_sections_empty")}
          </p>
        ) : null}
        <ol className="space-y-3" data-admin-event-sections="1">
          {sections.map((sec, index) => {
            const kindLabel = SECTION_KIND_OPTIONS.find((o) => o.value === sec.type);
            return (
              <li
                key={index}
                className="space-y-2 rounded-ui-rect border border-dashed border-sam-border p-3"
                data-admin-event-section-item={sec.type}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-sam-muted">
                    {index + 1}. {kindLabel ? safeT(kindLabel.key) : sec.type}
                  </span>
                  <div className="flex gap-1">
                    <AdminActionButton
                      variant="quiet"
                      disabled={busy || index === 0}
                      onClick={() => moveSection(index, -1)}
                      aria-label={safeT("admin_event_editor_section_move_up")}
                    >
                      ↑
                    </AdminActionButton>
                    <AdminActionButton
                      variant="quiet"
                      disabled={busy || index === sections.length - 1}
                      onClick={() => moveSection(index, 1)}
                      aria-label={safeT("admin_event_editor_section_move_down")}
                    >
                      ↓
                    </AdminActionButton>
                    <AdminActionButton variant="secondary" disabled={busy} onClick={() => removeSection(index)}>
                      {safeT("admin_event_editor_section_remove")}
                    </AdminActionButton>
                  </div>
                </div>
                {sec.type === "text" ? (
                  <>
                    <input
                      className={fieldClass}
                      placeholder={safeT("admin_event_editor_section_heading_ph")}
                      value={sec.title ?? ""}
                      onChange={(e) => updateSection(index, { title: e.target.value })}
                    />
                    <textarea
                      className={`${fieldClass} h-28`}
                      placeholder={safeT("admin_event_editor_section_body_ph")}
                      value={sec.body}
                      onChange={(e) => updateSection(index, { body: e.target.value })}
                    />
                  </>
                ) : sec.type === "image" ? (
                  <>
                    <input
                      className={fieldClass}
                      placeholder="https://"
                      value={sec.imageUrl}
                      onChange={(e) => updateSection(index, { imageUrl: e.target.value.trim() })}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <AdminGuardedButton
                        guardPath={ADMIN_WRITE_GUARD_PATHS.platformEventWrite}
                        variant="secondary"
                        disabled={busy}
                        onClick={() => {
                          sectionUploadIndexRef.current = index;
                          sectionFileRef.current?.click();
                        }}
                      >
                        {safeT("admin_platform_events_field_section_image")}
                      </AdminGuardedButton>
                      <input
                        className={`${fieldClass} mt-0 flex-1`}
                        placeholder={safeT("admin_event_editor_section_alt_ph")}
                        value={sec.alt ?? ""}
                        onChange={(e) => updateSection(index, { alt: e.target.value })}
                      />
                    </div>
                    {/^https?:\/\//i.test(sec.imageUrl) ? (
                      <div className="relative aspect-[16/9] w-full max-w-sm overflow-hidden rounded-ui-rect border border-sam-border">
                        <SamarketThumbnail roundedClassName="rounded-ui-rect"
                          src={sec.imageUrl}
                          alt=""
                          fill
                          fetchDisplayPx={640}
                          className="h-full w-full"
                          imageClassName="object-cover"
                        />
                      </div>
                    ) : null}
                  </>
                ) : sec.type === "benefit" ? (
                  <>
                    <input
                      className={fieldClass}
                      placeholder={safeT("admin_platform_events_field_benefit_title")}
                      value={sec.title}
                      onChange={(e) => updateSection(index, { title: e.target.value })}
                    />
                    <textarea
                      className={`${fieldClass} h-20`}
                      placeholder={safeT("admin_platform_events_field_benefit_body")}
                      value={sec.body ?? ""}
                      onChange={(e) => updateSection(index, { body: e.target.value })}
                    />
                  </>
                ) : sec.type === "cta" ? (
                  <>
                    <input
                      className={fieldClass}
                      placeholder={safeT("admin_event_editor_section_cta_label_ph")}
                      value={sec.label}
                      onChange={(e) => updateSection(index, { label: e.target.value })}
                    />
                    <select
                      className={fieldClass}
                      value={sec.ctaType}
                      onChange={(e) => updateSection(index, { ctaType: e.target.value })}
                    >
                      {CTA_TYPE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {translate(lang, opt.key)}
                        </option>
                      ))}
                    </select>
                    {sec.ctaType === "external_url" ? (
                      <input
                        className={fieldClass}
                        placeholder="https://"
                        value={sec.externalUrl ?? ""}
                        onChange={(e) => updateSection(index, { externalUrl: e.target.value.trim() })}
                      />
                    ) : (
                      <input
                        className={fieldClass}
                        placeholder={safeT("admin_event_editor_section_cta_target_ph")}
                        value={sec.ctaTarget ?? ""}
                        onChange={(e) => updateSection(index, { ctaTarget: e.target.value })}
                      />
                    )}
                  </>
                ) : (
                  <textarea
                    className={`${fieldClass} h-20`}
                    placeholder={safeT("admin_event_editor_section_terms_ph")}
                    value={sec.body}
                    onChange={(e) => updateSection(index, { body: e.target.value })}
                  />
                )}
              </li>
            );
          })}
        </ol>
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="rounded border border-sam-border px-2 py-1.5 text-sm"
            value={newSectionKind}
            onChange={(e) => setNewSectionKind(e.target.value as SectionKind)}
            aria-label={safeT("admin_event_editor_section_type")}
          >
            {SECTION_KIND_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {safeT(opt.key)}
              </option>
            ))}
          </select>
          <AdminActionButton
            variant="secondary"
            disabled={busy}
            onClick={() => setSections((list) => [...list, newSection(newSectionKind)])}
            data-admin-event-section-add="1"
          >
            {safeT("admin_event_editor_section_add")}
          </AdminActionButton>
        </div>
        <label className="block text-sm">
          {safeT("admin_platform_events_field_terms")}
          <textarea
            className={`${fieldClass} h-24`}
            value={draft.terms ?? ""}
            onChange={(e) =>
              setDraft((d) => ({ ...d, terms: e.target.value.trim() || null }))
            }
          />
        </label>
      </section>

      <section className={sectionClass} data-admin-event-section="destination">
        <h2 className={sectionTitleClass}>
          {safeT("admin_platform_events_section_destination")}
        </h2>
        <label className="block text-sm">
          {safeT("admin_platform_events_field_cta_label")}
          <input
            className={fieldClass}
            value={draft.ctaLabel ?? ""}
            onChange={(e) =>
              setDraft((d) => ({ ...d, ctaLabel: e.target.value.trim() || null }))
            }
          />
        </label>
        <label className="block text-sm">
          {safeT("admin_platform_events_field_cta_type")}
          <select
            className={fieldClass}
            value={draft.ctaType ?? "internal_page"}
            onChange={(e) => setDraft((d) => ({ ...d, ctaType: e.target.value }))}
          >
            {CTA_TYPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {translate(lang, opt.key)}
              </option>
            ))}
          </select>
        </label>
        {isExternalCta ? (
          <label className="block text-sm">
            {safeT("admin_platform_events_field_cta_external_url")}
            <input
              className={fieldClass}
              value={draft.ctaExternalUrl ?? ""}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  ctaExternalUrl: e.target.value.trim() || null,
                }))
              }
              placeholder="https://"
            />
          </label>
        ) : (
          <label className="block text-sm">
            {safeT("admin_platform_events_field_cta_target")}
            <input
              className={fieldClass}
              value={draft.ctaTarget}
              onChange={(e) => setDraft((d) => ({ ...d, ctaTarget: e.target.value }))}
            />
          </label>
        )}
        {draft.ctaType ? (
          <AdminDestinationResolvedHint
            href={(() => {
              const r = resolvePlatformEventFinalCtaHref({
                ctaType: draft.ctaType,
                ctaTarget: draft.ctaTarget,
                externalUrl: draft.ctaExternalUrl,
              });
              return r.ok ? r.href : (isExternalCta ? draft.ctaExternalUrl : draft.ctaTarget) || "";
            })()}
            language={lang}
          />
        ) : null}
      </section>

      <section className={sectionClass} data-admin-event-section="schedule">
        <h2 className={sectionTitleClass}>
          {safeT("admin_platform_events_section_schedule")}
        </h2>
        <p className="text-xs text-sam-muted">
          {safeT("admin_platform_events_schedule_tz_note")}
        </p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="block text-sm">
            {safeT("ads_f_start_pht")}
            <input
              type="datetime-local"
              className={fieldClass}
              value={toLocalInput(draft.startsAt)}
              onChange={(e) =>
                setDraft((d) => ({ ...d, startsAt: fromLocalInput(e.target.value) }))
              }
            />
          </label>
          <label className="block text-sm">
            {safeT("ads_f_end_pht")}
            <input
              type="datetime-local"
              className={fieldClass}
              value={toLocalInput(draft.endsAt)}
              onChange={(e) =>
                setDraft((d) => ({ ...d, endsAt: fromLocalInput(e.target.value) }))
              }
            />
          </label>
        </div>
      </section>

      <section
        ref={distributionRef}
        id="distribution"
        className={sectionClass}
        data-admin-event-section="distribution"
      >
        <h2 className={sectionTitleClass}>
          {safeT("admin_platform_events_section_distribution")}
        </h2>
        {!isNew ? (
          <AdminPlatformEventDistributionPanel
            eventId={draft.id}
            eventTitle={draft.title || "Event"}
            eventStatus={draft.status}
            eventStartsAt={draft.startsAt}
            eventEndsAt={draft.endsAt}
            benefitTitle={benefitTitle}
            benefitBody={benefitBody}
            heroImageUrl={draft.heroImageUrl}
            lockedDomain={lockedDomain}
            defaultBannerPlacement={domainDefaults.bannerPlacement}
          />
        ) : (
          <p className="text-sm text-sam-muted">
            {safeT("admin_platform_events_distribution_save_first")}
          </p>
        )}
      </section>

      <section
        ref={previewRef}
        id="preview"
        className={sectionClass}
        data-admin-event-section="preview"
      >
        <h2 className={sectionTitleClass}>
          {safeT("admin_platform_events_section_preview")}
        </h2>
        {/* 플랫폼 감사 v3 §3-1: 미리보기 = 이벤트 페이지 하나 (팝업·배너는 광고·배너 화면에서 미리보기) */}
        <div className="rounded-ui-rect border border-sam-border bg-sam-surface-muted">
          <div className="max-h-[80vh] overflow-auto bg-sam-app">
            {previewEvent.title ? (
              <PlatformEventDetailContent
                event={previewEvent}
                language={language}
              />
            ) : (
              <p className="p-4 text-sm text-sam-muted">—</p>
            )}
          </div>
        </div>
      </section>

      <div className="flex flex-wrap gap-2 pb-6">{actionButtons}</div>

    </div>
  );
}

/** CX-16: 칸은 「표시 기준 시간대: Asia/Manila」 그대로 PHT 벽시계 — 브라우저 시간대로 바꾸지 않는다 */
export function toLocalInput(iso: string | null): string {
  return adminIsoToManilaInput(iso);
}

export function fromLocalInput(v: string): string | null {
  return adminManilaInputToIso(v) ?? null;
}
