"use client";

/**
 * 광고 등록 (설계 plan-v4 §6-5) — ① 자리 고르기 → ② 그 자리 폼(같은 틀) → ③ 기기 미리보기 → 노출 시작 / 예약 / 초안 저장 / 취소.
 * 주소: `?spot=<자리 키>`(자리·순서 「빈 자리 → 등록」) · `&target=<주제·카테고리·업종>` · `?copyFrom=<kind>:<id>`(복사 — 기본 저장 초안).
 * 옛 `?domain=` 링크는 그 도메인 첫 자리를 고른다. 저장 = `/api/admin/ads-console/update` (종류마다 기존 만들기 경로).
 * 이벤트 인라인 피드 배너는 고객 화면에 나오지 않아 등록에서 뺐다 (결함 7-11).
 */
import {
  ADS_CONSOLE_OUT_OF_SCOPE_ERROR,
  ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY,
  isAdsConsoleOutOfScopeError,
  withAdsConsoleActionScope,
} from "@/lib/admin/ads-console/action-scope";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { AdminLoadingState, AdminResultBanner } from "@/components/admin/ui/AdminStateViews";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adsConsoleWriteGuardPath, useAdsConsoleWriteGuard } from "@/components/admin/ads-console/use-ads-console-write-guard";
import { adsConsoleDetailHref, parseAdsConsoleCopyFrom } from "@/lib/admin/ads-console/kinds";
import type { AdsConsoleKind } from "@/lib/admin/ads-console/types";
import {
  adsFormCanonicalSpotKey,
  adsFormCopyDefaultIntent,
  adsFormCopyValues,
  adsFormDefaultSpotKey,
  adsFormFieldsFor,
  adsFormProblems,
  adsFormSpotPreset,
  adsFormSupportsDraft,
  adsFormSupportsSchedule,
  initialAdsFormValues,
  isAdsFormCreateKind,
  adsFormKindOfConsoleKind,
  type AdsFormIntent,
  type AdsFormProblem,
  type AdsFormSpotPreset,
  type AdsFormValues,
} from "@/lib/admin/ads-console/new-kinds";
import {
  isPlacementSpotKey,
  placementSpot,
  type PlacementSpotKey,
} from "@/lib/admin/ads-console/placements/placement-registry";
import { AdsForm } from "@/components/admin/ads-console/form/AdsForm";
import { AdsSpotPicker, adsSpotUsageText, useAdsSpotUsage } from "@/components/admin/ads-console/form/AdsSpotPicker";
import { AdsConsoleDomainLockNote } from "@/components/admin/ads-console/AdsConsoleDomainLockNote";
import {
  ADS_CONSOLE_LOCKED_PATHS,
  ADS_CONSOLE_LOCKED_PLACEMENT_DOMAIN,
  adsConsoleScopedHref,
  adsConsoleSpotDomainInScope,
  type AdsConsoleLockedDomain,
} from "@/lib/admin/ads-console/domain-lock";

/** 폼 종류 → 광고 콘솔 종류 (쓰기 권한 확인용) */
const CREATE_CONSOLE_KIND: Record<string, AdsConsoleKind> = {
  feed_community: "feed_admin",
  feed_trade: "feed_admin",
  delivery_banner: "delivery_banner",
  popup: "popup_admin",
  ptr: "ptr",
  intro: "intro",
  home_banner: "home_banner",
  my_banner: "my_banner",
  event_hero: "event_hero",
};

/** 옛 「광고 만들기」 `?domain=` → 첫 자리 */
function spotFromLegacyDomain(raw: string | null): string | null {
  switch (String(raw ?? "").trim().toLowerCase()) {
    case "community":
      return "community_feed_all";
    case "trade":
      return "trade_feed_home";
    case "delivery":
      return "dipick_home_hero";
    case "popup":
      return "app_popup";
    default:
      return null;
  }
}

/** 자리 「대상」(주제·카테고리·업종) → 폼 값 */
function applyTarget(v: AdsFormValues, preset: AdsFormSpotPreset, target: string | null): AdsFormValues {
  if (!target) return v;
  if (preset.feedPlacement === "COMMUNITY_TOPIC") return { ...v, targetTopicSlug: target };
  if (preset.feedPlacement === "TRADE_CATEGORY") return { ...v, targetCategoryId: target };
  if (preset.inventoryKey === "STORES_CATEGORY_TOP") return { ...v, browsePrimarySlug: target };
  return v;
}

/** PHT 벽시계가 지금보다 뒤인가 */
function isFutureLocal(v: string): boolean {
  const ms = Date.parse(`${v}:00+08:00`);
  return Number.isFinite(ms) && ms > Date.now();
}

/** 범위판이면 그 도메인 자리만 고를 수 있다 (자리 정의 = `placement-registry.ts` 의 domain) */
function spotAllowed(key: string | null, lockedDomain: AdsConsoleLockedDomain | undefined): boolean {
  if (!lockedDomain || key == null) return true;
  return isPlacementSpotKey(key) && adsConsoleSpotDomainInScope(placementSpot(key).domain, lockedDomain);
}

/**
 * `lockedDomain` = 범위판(`/admin/community/ads/new`) — 자리 고르기는 그 도메인 자리만, 주소의 다른 도메인 자리·복사 원본은 받지 않는다.
 * 취소는 범위판 목록으로. 없으면 공통 화면 동작 그대로.
 */
export function AdsConsoleNewHub({ lockedDomain }: { lockedDomain?: AdsConsoleLockedDomain } = {}) {
  return (
    <Suspense fallback={<AdminLoadingState ko />}>
      <AdsConsoleNewHubInner lockedDomain={lockedDomain} />
    </Suspense>
  );
}

type CopyState = "none" | "loading" | "loaded" | "not_found" | "failed";

function AdsConsoleNewHubInner({ lockedDomain }: { lockedDomain?: AdsConsoleLockedDomain }) {
  const sp = useSearchParams();
  const router = useRouter();
  const { t, language } = useI18n();
  const ko = language !== "en";
  const lang = ko ? "ko" : "en";
  const usage = useAdsSpotUsage();
  /** 쓰기 권한 — DIPICK 은 배달 광고 쓰기 권한(기존 만들기 화면과 같은 확인) · 그 밖은 광고 콘솔 확인 */
  const consoleGuard = useAdsConsoleWriteGuard();

  const requestedSpot = adsFormCanonicalSpotKey(sp?.get("spot")) ?? spotFromLegacyDomain(sp?.get("domain") ?? null);
  const initialSpot = spotAllowed(requestedSpot, lockedDomain) ? requestedSpot : null;
  // 복사 주소 `<종류>:<id>` (A 의 정의) — 등록 폼이 있는 운영 광고 종류만
  const copyFrom = useMemo(() => {
    const c = parseAdsConsoleCopyFrom(sp?.get("copyFrom"));
    return c && isAdsFormCreateKind(adsFormKindOfConsoleKind(c.kind, {})) ? c : null;
  }, [sp]);
  const [spot, setSpot] = useState<string | null>(initialSpot);
  const preset = adsFormSpotPreset(spot);
  const [values, setValues] = useState<AdsFormValues>(() => {
    const p = adsFormSpotPreset(initialSpot);
    return p ? applyTarget(initialAdsFormValues(p.formKind, p), p, sp?.get("target") ?? null) : initialAdsFormValues("feed_community");
  });
  const [copyState, setCopyState] = useState<CopyState>(copyFrom ? "loading" : "none");
  const [problems, setProblems] = useState<AdsFormProblem[]>([]);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ ok: true; message: string } | { ok: false; code: string; message?: string } | null>(null);

  // 복사: 원본을 기존 읽기 경로로 읽어 채운다 (이름 + 복사본 · 기간 비움)
  const copyKind = copyFrom?.kind ?? null;
  const copyId = copyFrom?.id ?? null;
  useEffect(() => {
    if (!copyKind || !copyId) return;
    let cancelled = false;
    (async () => {
      try {
        const q = new URLSearchParams({ kind: copyKind, id: copyId, lang });
        const res = await fetch(`/api/admin/ads-console/update?${q.toString()}`, { credentials: "include", cache: "no-store" });
        const j = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          formKind?: string;
          preset?: AdsFormSpotPreset | null;
          values?: AdsFormValues;
        };
        if (cancelled) return;
        if (res.status === 404) return setCopyState("not_found");
        if (!res.ok || !j.ok || !j.values || !isAdsFormCreateKind(j.formKind)) return setCopyState("failed");
        const copySpot = adsFormDefaultSpotKey(j.formKind, {
          feedPlacement: j.preset?.feedPlacement ?? null,
          inventoryKey: j.preset?.inventoryKey ?? null,
        });
        // 범위판: 다른 도메인 자리의 광고는 복사하지 않는다
        if (!spotAllowed(copySpot, lockedDomain)) return setCopyState("failed");
        setSpot(copySpot);
        setValues(adsFormCopyValues(j.values, (name) => t("ads_v4_b_copy_name_suffix", { name })));
        setCopyState("loaded");
      } catch {
        if (!cancelled) setCopyState("failed");
      }
    })();
    return () => {
      cancelled = true;
    };
    // 주소의 원본 한 번만 (언어·문구 함수가 바뀌어도 다시 읽지 않는다)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [copyKind, copyId]);

  const pickSpot = useCallback(
    (key: string) => {
      const p = adsFormSpotPreset(key);
      if (!p || !spotAllowed(key, lockedDomain)) return;
      setSpot(key);
      setProblems([]);
      // 같은 폼 종류면 쓴 값을 그대로 두고 자리만 바꾼다
      setValues((cur) => (preset && preset.formKind === p.formKind ? cur : initialAdsFormValues(p.formKind, p)));
    },
    [preset, lockedDomain]
  );

  const kind = preset?.formKind ?? null;
  const fields = kind && preset ? adsFormFieldsFor(kind, preset) : [];
  const spotDef = spot && isPlacementSpotKey(spot) ? placementSpot(spot as PlacementSpotKey) : null;
  const draftOk = kind ? adsFormSupportsDraft(kind) : false;
  const scheduleSupported = kind ? adsFormSupportsSchedule(kind) : false;
  const scheduleOk = scheduleSupported && Boolean(values.startAt) && isFutureLocal(values.startAt);
  const copying = copyState === "loaded";
  const primaryIntent: AdsFormIntent = copying && kind ? adsFormCopyDefaultIntent(kind) : "start";
  /** S6 — 쓰기 권한이 없으면 저장 버튼을 끄고 이유를 보인다 (서버 처리기와 같은 키) */
  const newGuardPath = kind ? adsConsoleWriteGuardPath(CREATE_CONSOLE_KIND[kind]) : null;

  const save = async (intent: AdsFormIntent) => {
    if (!kind || !preset || !spot || pending) return;
    if (!consoleGuard.allowed(CREATE_CONSOLE_KIND[kind])) return;
    const found = adsFormProblems(kind, values, intent, fields, preset);
    setProblems(found);
    if (found.length) return;
    const actionLabel = t(intent === "start" ? "ads_v4_b_btn_start" : intent === "schedule" ? "ads_v4_b_btn_schedule" : "ads_v4_b_btn_draft");
    const open = t("ads_v4_b_period_open");
    const period = `${values.startAt ? values.startAt.replace("T", " ") : open} ~ ${values.endAt ? values.endAt.replace("T", " ") : open} (PHT)`;
    const confirmed = await confirmAdminAction({
      ko,
      action: intent === "draft" ? "save" : "exposeStart",
      title: t("ads_v4_b_confirm_create_title", { action: actionLabel, name: values.name || values.title || "—" }),
      description: t("ads_v4_b_confirm_create_desc", { spot: spotDef ? t(spotDef.nameKey) : spot, period }),
      confirmLabel: actionLabel,
    });
    if (!confirmed.ok) return;
    setPending(true);
    setResult(null);
    try {
      const res = await fetch("/api/admin/ads-console/update", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        // 범위판 = 서버가 자리 도메인을 다시 확인 (정보 공유 5단계 D1 · 범위 밖 403 out_of_scope)
        body: JSON.stringify(withAdsConsoleActionScope({ mode: "create", spot, values, intent, reason: confirmed.reason ?? "", lang }, lockedDomain)),
      });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        kind?: AdsConsoleKind;
        id?: string;
        error?: string;
        problems?: AdsFormProblem[];
        partialId?: string;
      };
      if (res.ok && j.ok && j.kind && j.id) {
        router.push(adsConsoleScopedHref(adsConsoleDetailHref(j.kind, j.id), lockedDomain));
        return;
      }
      if (j.problems?.length) setProblems(j.problems);
      if (j.partialId) {
        // 만들기 중간에 멈춤 = 초안만 남음(팝업·당김) → 그 상세에서 이어서 고친다
        setResult({ ok: false, code: j.error ?? "save_failed", message: t("ads_v4_b_partial") });
        router.push(adsConsoleScopedHref(adsConsoleDetailHref(kind === "ptr" ? "ptr" : "popup_admin", j.partialId), lockedDomain));
        return;
      }
      setResult(
        j.error === "event_banner_exists"
          ? { ok: false, code: j.error, message: t("ads_v4_b_event_banner_exists") }
          : isAdsConsoleOutOfScopeError(j)
            ? { ok: false, code: ADS_CONSOLE_OUT_OF_SCOPE_ERROR, message: t(ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY) }
            : { ok: false, code: j.error ?? "save_failed" }
      );
    } catch {
      setResult({ ok: false, code: "network_error" });
    } finally {
      setPending(false);
    }
  };

  const steps = [
    { key: "spot", label: t("ads_v4_b_step_spot"), done: Boolean(preset) },
    { key: "content", label: t("ads_v4_b_step_content"), done: false },
    { key: "publish", label: t("ads_v4_b_step_publish"), done: false },
  ];

  return (
    <div className="space-y-4 p-4" data-ads-console-new-hub="1" data-ads-new-spot={spot ?? ""}>
      <AdminPageHeader titleKey="ads_console_c2_new_title" descriptionKey="ads_v4_b_new_desc" />
      {lockedDomain ? <AdsConsoleDomainLockNote domain={lockedDomain} /> : null}
      <ol className="flex flex-wrap items-center gap-2 text-[13px] text-sam-fg" data-ads-console-new-steps="1">
        {steps.map((s, i) => (
          <li key={s.key} className="flex items-center gap-1" data-ads-new-step={s.key}>
            {i > 0 ? <span className="text-sam-muted">›</span> : null}
            <span className={s.done ? "font-semibold text-sam-primary" : "font-semibold"}>
              {`${i + 1}. ${s.label}`}
              {s.key === "spot" && spotDef ? ` · ${t(spotDef.nameKey)} (${adsSpotUsageText(t, usage, spotDef)})` : ""}
            </span>
          </li>
        ))}
      </ol>

      <AdminResultBanner ko={ko} result={result} onClose={() => setResult(null)} />

      {copyState === "loading" ? <AdminLoadingState ko={ko} label={t("ads_v4_b_copy_loading")} /> : null}
      {copyState === "not_found" || copyState === "failed" ? (
        <p
          className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 text-[13px] text-sam-warning"
          role="alert"
          data-ads-copy-state={copyState}
        >
          {t(copyState === "not_found" ? "ads_v4_b_copy_not_found" : "ads_v4_b_copy_failed")}
        </p>
      ) : null}
      {copying && kind ? (
        <p className="rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2 text-[13px] text-sam-fg" data-ads-copy-state="loaded">
          {t(draftOk ? "ads_v4_b_copy_note_draft" : "ads_v4_b_copy_note_schedule")}
        </p>
      ) : null}

      {!preset ? (
        <>
          {sp?.get("spot") && !initialSpot ? <p className="text-[13px] text-sam-warning">{t("ads_v4_b_spot_unknown")}</p> : null}
          <AdsSpotPicker selected={spot} onPick={pickSpot} usage={usage} domains={lockedDomain ? [ADS_CONSOLE_LOCKED_PLACEMENT_DOMAIN[lockedDomain]] : undefined} />
        </>
      ) : copyState === "loading" ? null : (
        <>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[14px] font-semibold text-sam-fg">{spotDef ? t(spotDef.nameKey) : spot}</span>
            <AdminActionButton size="sm" variant="secondary" disabled={pending} onClick={() => setSpot(null)} data-ads-new-change-spot="1">
              {t("ads_v4_b_spot_change")}
            </AdminActionButton>
          </div>
          <AdsForm
            kind={kind!}
            preset={preset}
            fields={fields}
            values={values}
            onChange={setValues}
            disabled={pending}
            spotImage={spotDef?.image ?? null}
            problems={problems}
          />
          <div className="space-y-1" data-ads-new-actions="1">
            <div className="flex flex-wrap items-center gap-2">
              {/* 주 버튼 1개 — 보통 「노출 시작」, 복사본은 「초안 저장」(초안 없는 자리는 「예약」) */}
              <AdminGuardedButton
                guardPath={newGuardPath} showReason
                variant={primaryIntent === "start" ? "primary" : "secondary"}
                disabled={pending}
                onClick={() => void save("start")}
                data-ads-new-save="start"
              >
                {t("ads_v4_b_btn_start")}
              </AdminGuardedButton>
              {scheduleSupported ? (
                <AdminGuardedButton
                  guardPath={newGuardPath}
                  variant={primaryIntent === "schedule" ? "primary" : "secondary"}
                  disabled={pending || !scheduleOk}
                  onClick={() => void save("schedule")}
                  data-ads-new-save="schedule"
                >
                  {scheduleOk ? t("ads_v4_b_btn_schedule_at", { at: values.startAt.replace("T", " ") }) : t("ads_v4_b_btn_schedule")}
                </AdminGuardedButton>
              ) : null}
              <AdminGuardedButton
                guardPath={newGuardPath}
                variant={primaryIntent === "draft" ? "primary" : "secondary"}
                disabled={pending || !draftOk}
                onClick={() => void save("draft")}
                data-ads-new-save="draft"
              >
                {t("ads_v4_b_btn_draft")}
              </AdminGuardedButton>
              <AdminActionLink
                href={lockedDomain ? ADS_CONSOLE_LOCKED_PATHS[lockedDomain].list : "/admin/advertising/ads"}
                variant="ghost"
                data-ads-new-cancel="1"
              >
                {t("ads_v4_b_btn_cancel")}
              </AdminActionLink>
            </div>
            {scheduleSupported && !scheduleOk ? <p className="text-[12px] text-sam-muted">{t("ads_v4_b_schedule_needs_start")}</p> : null}
            {!draftOk ? (
              <p className="text-[12px] text-sam-muted" data-ads-new-no-draft="1">
                {t("ads_v4_b_no_draft")}
              </p>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
