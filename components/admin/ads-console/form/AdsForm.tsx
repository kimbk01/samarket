"use client";

/**
 * 광고 폼 하나 (설계 plan-v4 §6-3 · §6-5) — 등록·수정·복사가 같은 칸을 쓴다. 자리마다 다른 칸만 나타난다.
 * 칸 목록 = `adsFormFieldsFor` · 수정 모드에서 고칠 수 없는 칸은 흐리게 두고 바로 아래 이유 한 줄.
 * 그림 = D 의 `SingleImageWithSafeBand` (기존 업로드 API) · 저장은 부모가 한다.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { adminErrorMessage } from "@/lib/admin/ui/admin-error-message";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { SingleImageWithSafeBand } from "@/components/ads/creative-upload/SingleImageWithSafeBand";
import type { MessageKey } from "@/lib/i18n/messages";
import { DESIGN_SYSTEM_BRAND } from "@/lib/ui/design-system-hard-lock";
import { LAUNCH_INTRO_DEFAULT_TEXT_COLOR } from "@/lib/admin/platform/platform-launch-default-colors";
import {
  adsFormLinkTypesFor,
  isSearchTopPreset,
  type AdsFormField,
  type AdsFormKind,
  type AdsFormLinkType,
  type AdsFormProblem,
  type AdsFormSpotPreset,
  type AdsFormValues,
} from "@/lib/admin/ads-console/new-kinds";
import type { PlacementImageSpec } from "@/lib/admin/ads-console/placements/placement-registry";
import { fetchStoresTaxonomyDeduped } from "@/lib/stores/store-delivery-api-client";
import {
  ADS_FORM_EVENT_PLACEMENT_LABEL,
  ADS_FORM_EVENT_PLACEMENTS,
  ADS_FORM_FIELD_LABEL,
  ADS_FORM_FREQUENCIES,
  ADS_FORM_LINK_LABEL,
  ADS_FORM_PROBLEM_LABEL,
  ADS_FORM_SURFACES,
  PTR_LOGO_SPEC,
  adsFormImageSetup,
  adsFormOwnPreview,
} from "./ads-form-ui";

const INPUT =
  "w-full rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 text-[14px] text-sam-fg disabled:opacity-60";
const k = (s: string) => s as MessageKey;
/** 인트로 소재 언어 칩 — 옛 인트로 편집 화면과 같은 문구 키(광고 감사 2026-12-01) */
const INTRO_LOCALE_LABEL = {
  all: "admin_launch_intro_v3_locale_all",
  ko: "admin_launch_intro_v3_locale_ko",
  en: "admin_launch_intro_v3_locale_en",
} as const;


function Row({
  field,
  children,
  locked,
  note,
}: {
  field: AdsFormField;
  children: ReactNode;
  locked?: boolean;
  note?: string | null;
}) {
  const { t } = useI18n();
  return (
    <div
      className="grid grid-cols-1 gap-1 border-b border-sam-border-soft px-4 py-3 last:border-b-0 sm:grid-cols-[160px_1fr] sm:px-5"
      data-ads-form-field={field}
      data-ads-form-locked={locked ? "1" : undefined}
    >
      <div className="text-[13px] text-sam-muted">{t(ADS_FORM_FIELD_LABEL[field])}</div>
      <div className={`min-w-0 space-y-2 text-[14px] text-sam-fg${locked ? " opacity-60" : ""}`}>
        {children}
        {locked && note ? <p className="text-[12px] text-sam-muted">{note}</p> : null}
      </div>
    </div>
  );
}

/** 그림 원본 크기 읽기 (DIPICK 등록 규격 검사용 — 화면에서 읽어 보낸다) */
function useImageSize(url: string | null | undefined, onSize: (w: number, h: number) => void) {
  const cb = useRef(onSize);
  useEffect(() => {
    cb.current = onSize;
  });
  useEffect(() => {
    if (!url || typeof window === "undefined") return;
    const img = new Image();
    img.onload = () => cb.current(img.naturalWidth, img.naturalHeight);
    img.src = url;
  }, [url]);
}

type Option = { value: string; label: string };

type OptionsState = { options: Option[]; error: string | null; retry: () => void };

/**
 * 광고 등록 폼 선택지 (분류·주제·디픽 업종·이벤트).
 * 재감사 v2 §6-14 (감사 E2) — 응답 실패(권한·서버 오류·네트워크)를 빈 목록으로 숨기지 않고 실패 문구 + 다시 시도를 돌려준다.
 */
function useOptions(kind: "topic" | "category" | "dipick" | "event", enabled: boolean, lang: string): OptionsState {
  const { t } = useI18n();
  const [opts, setOpts] = useState<Option[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const en = lang === "en";
    const fail = (json: unknown, status: number | null) => {
      if (cancelled) return;
      setOpts([]);
      setError(adminErrorMessage({ json, status, fallbackKey: "admin_err_options_load_failed" }, t));
    };
    (async () => {
      try {
        if (kind === "dipick") {
          const { status, json } = await fetchStoresTaxonomyDeduped();
          if (status < 200 || status >= 300) return fail(json, status);
          const cats = (json as { categories?: Array<{ slug: string; name: string }> }).categories ?? [];
          if (!cancelled) {
            setError(null);
            setOpts(cats.map((c) => ({ value: c.slug, label: c.name })));
          }
          return;
        }
        if (kind === "event") {
          const res = await fetch("/api/admin/platform-events", { credentials: "include", cache: "no-store" });
          const j = (await res.json().catch(() => ({}))) as { ok?: boolean; events?: Array<{ id: string; title?: string }> };
          if (!res.ok || j.ok === false) return fail(j, res.status);
          if (!cancelled) {
            setError(null);
            setOpts((j.events ?? []).map((e) => ({ value: e.id, label: e.title || e.id })));
          }
          return;
        }
        const res = await fetch("/api/admin/feed-ads/targets", { credentials: "include", cache: "no-store" });
        const j = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          tradeCategories?: Array<{ id: string; name: string; nameEn?: string | null }>;
          communityTopics?: Array<{ slug: string; name: string; nameEn?: string | null }>;
        };
        if (!res.ok || j.ok === false) return fail(j, res.status);
        if (cancelled) return;
        setError(null);
        setOpts(
          kind === "topic"
            ? (j.communityTopics ?? []).map((x) => ({ value: x.slug, label: (en && x.nameEn) || x.name }))
            : (j.tradeCategories ?? []).map((x) => ({ value: x.id, label: (en && x.nameEn) || x.name }))
        );
      } catch {
        fail({ error: "network_error" }, null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [kind, enabled, lang, attempt, t]);
  return { options: opts, error, retry: () => setAttempt((n) => n + 1) };
}

/** 선택지·검색 실패 안내 + 다시 시도 (§6-14) */
function OptionsLoadError({ message, onRetry, testId }: { message: string; onRetry: () => void; testId: string }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-2" data-ads-form-options-error={testId} role="alert">
      <p className="text-[13px] text-sam-danger">{message}</p>
      <AdminActionButton size="sm" variant="secondary" onClick={onRetry}>
        {t("admin_err_retry")}
      </AdminActionButton>
    </div>
  );
}

function Select({
  value,
  options,
  onChange,
  disabled,
  placeholder,
  testId,
}: {
  value: string;
  options: Option[];
  onChange: (v: string) => void;
  disabled?: boolean;
  placeholder: string;
  testId: string;
}) {
  return (
    <select className={INPUT} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} data-ads-form-select={testId}>
      <option value="">{placeholder}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

function StoreSearch({ onPick, disabled }: { onPick: (s: { id: string; slug: string; name: string }) => void; disabled?: boolean }) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Array<{ id: string; slug: string; name: string }> | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const search = async () => {
    try {
      const res = await fetch(`/api/admin/feed-ads/stores?q=${encodeURIComponent(q.trim())}`, { credentials: "include", cache: "no-store" });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; stores?: Array<{ id: string; slug: string; name: string }> };
      if (!res.ok || j.ok === false) {
        setItems(null);
        setSearchError(adminErrorMessage({ json: j, status: res.status, fallbackKey: "admin_err_options_load_failed" }, t));
        return;
      }
      setSearchError(null);
      setItems(j.stores ?? []);
    } catch {
      setItems(null);
      setSearchError(adminErrorMessage({ code: "network_error" }, t));
    }
  };
  return (
    <div className="space-y-1" data-ads-form-store-search="1">
      <div className="flex gap-2">
        <input className={INPUT} value={q} disabled={disabled} placeholder={t("ads_v4_b_store_search")} onChange={(e) => setQ(e.target.value)} />
        <AdminActionButton size="sm" variant="secondary" disabled={disabled} onClick={() => void search()}>
          {t("ads_v4_b_store_search")}
        </AdminActionButton>
      </div>
      {searchError ? <OptionsLoadError testId="store" message={searchError} onRetry={() => void search()} /> : null}
      {items && items.length === 0 ? <p className="text-[12px] text-sam-muted">{t("ads_v4_b_store_search_empty")}</p> : null}
      {items && items.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {items.map((s) => (
            <AdminChipButton key={s.id} disabled={disabled} onClick={() => onPick(s)}>
              {s.name}
            </AdminChipButton>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** 기기 미리보기 (피드·당김 외 — 그 둘은 그림 부품이 미리보기를 그린다) */
function DevicePreview({ url, ratio, label }: { url: string | null; ratio?: readonly [number, number]; label: string }) {
  const { t } = useI18n();
  // 비율이 정해지지 않은 자리(인트로·내정보 배너) = 그림 자체 비율 · 그림이 없으면 16:9 자리
  const box = ratio ? `${ratio[0]} / ${ratio[1]}` : url ? undefined : "16 / 9";
  return (
    <div className="flex flex-wrap items-end gap-3" data-ads-form-preview="1">
      {(["phone", "tablet"] as const).map((d) => (
        <figure key={d} className="space-y-1" data-ads-form-preview-device={d}>
          <div
            className={`overflow-hidden rounded-ui-rect border border-sam-border bg-sam-app ${d === "phone" ? "w-40" : "w-72"}`}
            style={box ? { aspectRatio: box } : undefined}
          >
            {url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={url} alt={label} style={box ? { width: "100%", height: "100%", objectFit: "cover" } : { width: "100%", height: "auto" }} />
            ) : (
              <span className="flex h-full items-center justify-center px-2 text-center text-[12px] text-sam-muted">{t("ads_v4_b_preview_empty")}</span>
            )}
          </div>
          <figcaption className="text-[12px] text-sam-muted">{t(d === "phone" ? "ads_v4_b_preview_phone" : "ads_v4_b_preview_tablet")}</figcaption>
        </figure>
      ))}
    </div>
  );
}

export function AdsForm({
  kind,
  preset,
  fields,
  editable = null,
  values,
  onChange,
  disabled = false,
  spotImage = null,
  problems = [],
  lockedNote = null,
}: {
  kind: AdsFormKind;
  preset: AdsFormSpotPreset | null;
  fields: readonly AdsFormField[];
  /** 수정 모드에서 고칠 수 있는 칸 (null = 모두) */
  editable?: readonly AdsFormField[] | null;
  values: AdsFormValues;
  onChange: (v: AdsFormValues) => void;
  disabled?: boolean;
  spotImage?: PlacementImageSpec | null;
  problems?: readonly AdsFormProblem[];
  /** 흐린 칸 아래 이유 (종류별 안내) */
  lockedNote?: string | null;
}) {
  const { t, language } = useI18n();
  const has = (f: AdsFormField) => fields.includes(f);
  const locked = (f: AdsFormField) => disabled || (editable != null && !editable.includes(f));
  const set = (patch: Partial<AdsFormValues>) => onChange({ ...values, ...patch });
  const topics = useOptions("topic", has("topic"), language);
  const categories = useOptions("category", has("category"), language);
  const dipickCats = useOptions("dipick", has("dipickCategory"), language);
  const events = useOptions("event", has("event"), language);
  const imageSetup = adsFormImageSetup(kind, spotImage, values.ratio);
  const valuesRef = useRef(values);
  useEffect(() => {
    valuesRef.current = values;
  });
  useImageSize(kind === "delivery_banner" ? values.image.mainUrl : null, (w, h) => {
    const cur = valuesRef.current;
    if (cur.image.width !== w || cur.image.height !== h) onChange({ ...cur, image: { ...cur.image, width: w, height: h } });
  });
  const lockNote = lockedNote ?? t("ads_v4_b_edit_locked");
  const linkTypes = adsFormLinkTypesFor(kind, preset);

  const linkPlaceholder = (type: AdsFormLinkType) =>
    type === "external_url"
      ? t("ads_v4_b_link_ph_url")
      : type === "internal_page"
        ? t("ads_v4_b_link_ph_path")
        : t("ads_v4_b_link_ph_post");

  return (
    <div className="rounded-ui-rect border border-sam-border bg-sam-surface" data-ads-form={kind}>
      {has("name") ? (
        <Row field="name" locked={locked("name")} note={lockNote}>
          <input className={INPUT} value={values.name} maxLength={120} disabled={locked("name")} onChange={(e) => set({ name: e.target.value })} />
        </Row>
      ) : null}

      {has("event") ? (
        <Row field="event" locked={locked("event")} note={lockNote}>
          {events.error ? <OptionsLoadError testId="event" message={events.error} onRetry={events.retry} /> : null}
          {!events.error && events.options.length === 0 ? <p className="text-[13px] text-sam-muted">{t("ads_v4_b_event_none")}</p> : null}
          <Select testId="event" value={values.eventId} options={events.options} disabled={locked("event")} placeholder={t("ads_v4_b_event_pick")} onChange={(v) => set({ eventId: v })} />
          {/* 이벤트 배너는 기간 칸이 없다 — 이벤트 기간 동안 나온다 */}
          <p className="text-[12px] text-sam-muted" data-ads-form-event-period-note="1">{t("ads_v4_b_event_period_note")}</p>
        </Row>
      ) : null}

      {has("eventPlacement") ? (
        <Row field="eventPlacement" locked={locked("eventPlacement")} note={lockNote}>
          <div className="flex flex-wrap gap-1">
            {ADS_FORM_EVENT_PLACEMENTS.map((p) => (
              <AdminChipButton
                key={p}
                selected={values.eventPlacement === p}
                disabled={locked("eventPlacement")}
                data-ads-form-event-placement={p}
                onClick={() => set({ eventPlacement: p })}
              >
                {t(ADS_FORM_EVENT_PLACEMENT_LABEL[p])}
              </AdminChipButton>
            ))}
          </div>
        </Row>
      ) : null}

      {has("topic") ? (
        <Row field="topic" locked={locked("topic")} note={lockNote}>
          {topics.error ? <OptionsLoadError testId="topic" message={topics.error} onRetry={topics.retry} /> : null}
          <Select testId="topic" value={values.targetTopicSlug} options={topics.options} disabled={locked("topic")} placeholder={t("ads_v4_b_f_topic")} onChange={(v) => set({ targetTopicSlug: v })} />
        </Row>
      ) : null}
      {has("category") ? (
        <Row field="category" locked={locked("category")} note={lockNote}>
          {categories.error ? <OptionsLoadError testId="category" message={categories.error} onRetry={categories.retry} /> : null}
          <Select testId="category" value={values.targetCategoryId} options={categories.options} disabled={locked("category")} placeholder={t("ads_v4_b_f_category")} onChange={(v) => set({ targetCategoryId: v })} />
        </Row>
      ) : null}
      {has("dipickCategory") ? (
        <Row field="dipickCategory" locked={locked("dipickCategory")} note={lockNote}>
          {dipickCats.error ? <OptionsLoadError testId="dipick" message={dipickCats.error} onRetry={dipickCats.retry} /> : null}
          <Select testId="dipick" value={values.browsePrimarySlug} options={dipickCats.options} disabled={locked("dipickCategory")} placeholder={t("ads_v4_b_f_dipick_category")} onChange={(v) => set({ browsePrimarySlug: v })} />
        </Row>
      ) : null}

      {has("surfaces") ? (
        <Row field="surfaces" locked={locked("surfaces")} note={lockNote}>
          <div className="flex flex-wrap gap-1">
            {ADS_FORM_SURFACES.map((s) => {
              const on = values.surfaces.includes(s);
              return (
                <AdminChipButton
                  key={s}
                  selected={on}
                  disabled={locked("surfaces")}
                  data-ads-form-surface={s}
                  onClick={() => {
                    // 「전체」를 고르면 나머지 공통 화면을 덮는다 — 사장님 화면·어드민은 따로 골라야 나온다
                    const next = on ? values.surfaces.filter((x) => x !== s) : [...values.surfaces, s];
                    set({ surfaces: next });
                  }}
                >
                  {t(k(`ads_v4_b_surface_${s}`))}
                </AdminChipButton>
              );
            })}
          </div>
        </Row>
      ) : null}

      {has("ratio") ? (
        <Row field="ratio" locked={locked("ratio")} note={lockNote}>
          <div className="flex flex-wrap gap-1">
            {(["16:9", "1:1", "4:3", "3:4"] as const).map((r) => (
              <AdminChipButton key={r} selected={values.ratio === r} disabled={locked("ratio")} onClick={() => set({ ratio: r })}>
                {r}
              </AdminChipButton>
            ))}
          </div>
        </Row>
      ) : null}

      {has("image") ? (
        <Row field="image" locked={locked("image")} note={kind === "intro" ? t("ads_v4_b_edit_intro_image") : lockNote}>
          <SingleImageWithSafeBand
            spec={imageSetup.spec}
            uploadPath={imageSetup.uploadPath}
            disabled={locked("image")}
            advertiserName={values.name}
            value={{ mainUrl: values.image.mainUrl, wideUrl: values.image.wideUrl ?? null, wideAnchor: values.image.wideAnchor }}
            onChange={(v) =>
              set({
                image: {
                  ...values.image,
                  mainUrl: v.mainUrl,
                  wideUrl: v.wideUrl ?? null,
                  wideAnchor: v.wideAnchor ?? "center",
                  ...(v.mainUrl !== values.image.mainUrl ? { width: null, height: null } : {}),
                },
              })
            }
          />
        </Row>
      ) : null}

      {has("logo") ? (
        <Row field="logo" locked={locked("logo")} note={lockNote}>
          <SingleImageWithSafeBand
            spec={PTR_LOGO_SPEC}
            uploadPath="generic"
            disabled={locked("logo")}
            value={{ mainUrl: values.logo.mainUrl }}
            onChange={(v) => set({ logo: { mainUrl: v.mainUrl } })}
          />
        </Row>
      ) : null}

      {has("headline") ? (
        <Row field="headline" locked={locked("headline")} note={lockNote}>
          <input className={INPUT} value={values.headline} maxLength={120} disabled={locked("headline")} onChange={(e) => set({ headline: e.target.value })} />
        </Row>
      ) : null}

      {has("popupText") || has("copy") ? (
        <Row field={has("popupText") ? "popupText" : "copy"} locked={locked(has("popupText") ? "popupText" : "copy")} note={lockNote}>
          {(() => {
            const f: AdsFormField = has("popupText") ? "popupText" : "copy";
            const dis = locked(f);
            return (
              <>
                <label className="block text-[13px] text-sam-muted">
                  {t("ads_v4_b_f_title")}
                  <input className={INPUT} value={values.title} maxLength={200} disabled={dis} onChange={(e) => set({ title: e.target.value })} />
                </label>
                <label className="block text-[13px] text-sam-muted">
                  {t("ads_v4_b_f_body")}
                  <textarea className={INPUT} rows={3} value={values.body} maxLength={1000} disabled={dis} onChange={(e) => set({ body: e.target.value })} />
                </label>
                {f === "popupText" ? (
                  <div className="grid gap-2 sm:grid-cols-3">
                    <label className="block text-[13px] text-sam-muted">
                      {t("ads_v4_b_f_cta_label")}
                      <input className={INPUT} value={values.ctaLabel} maxLength={40} disabled={dis} onChange={(e) => set({ ctaLabel: e.target.value })} />
                    </label>
                    <label className="block text-[13px] text-sam-muted">
                      {t("ads_v4_b_f_cta_bg")}
                      <input className={INPUT} value={values.ctaBgColor} placeholder={DESIGN_SYSTEM_BRAND.primaryHex} maxLength={7} disabled={dis} onChange={(e) => set({ ctaBgColor: e.target.value })} />
                    </label>
                    <label className="block text-[13px] text-sam-muted">
                      {t("ads_v4_b_f_cta_fg")}
                      <input className={INPUT} value={values.ctaTextColor} placeholder={LAUNCH_INTRO_DEFAULT_TEXT_COLOR} maxLength={7} disabled={dis} onChange={(e) => set({ ctaTextColor: e.target.value })} />
                    </label>
                  </div>
                ) : null}
              </>
            );
          })()}
        </Row>
      ) : null}

      {has("introKind") ? (
        <Row field="introKind" locked={locked("introKind")} note={lockNote}>
          <div className="flex flex-wrap gap-1">
            {(["ad", "event", "notice"] as const).map((x) => (
              <AdminChipButton key={x} selected={values.introKind === x} disabled={locked("introKind")} onClick={() => set({ introKind: x })}>
                {t(k(`ads_v4_b_intro_${x}`))}
              </AdminChipButton>
            ))}
          </div>
        </Row>
      ) : null}
      {has("locale") ? (
        <Row field="locale" locked={locked("locale")} note={lockNote}>
          <div className="flex flex-wrap gap-1" data-ads-form-intro-locale="1">
            {(["all", "ko", "en"] as const).map((x) => (
              <AdminChipButton key={x} selected={values.locale === x} disabled={locked("locale")} onClick={() => set({ locale: x })}>
                {t(INTRO_LOCALE_LABEL[x])}
              </AdminChipButton>
            ))}
          </div>
        </Row>
      ) : null}
      {has("adLabel") ? (
        <Row field="adLabel" locked={locked("adLabel")} note={lockNote}>
          <label className="flex items-center gap-2 text-[14px]">
            <input
              type="checkbox"
              checked={values.introKind === "ad" ? true : values.showAdLabel}
              disabled={locked("adLabel") || values.introKind === "ad"}
              onChange={(e) => set({ showAdLabel: e.target.checked })}
              data-ads-form-intro-ad-label="1"
            />
            {t(values.introKind === "ad" ? "ads_v4_b_intro_ad_label_forced" : "ads_v4_b_intro_ad_label_on")}
          </label>
        </Row>
      ) : null}
      {has("background") ? (
        <Row field="background" locked={locked("background")} note={lockNote}>
          <input className={INPUT} value={values.backgroundColor} maxLength={7} disabled={locked("background")} onChange={(e) => set({ backgroundColor: e.target.value })} />
        </Row>
      ) : null}
      {has("seconds") ? (
        <Row field="seconds" locked={locked("seconds")} note={lockNote}>
          <div className="flex flex-wrap gap-1">
            {[1, 2, 3, 4, 5].map((n) => (
              <AdminChipButton key={n} selected={values.durationSec === n} disabled={locked("seconds")} onClick={() => set({ durationSec: n })}>
                {n}
              </AdminChipButton>
            ))}
          </div>
        </Row>
      ) : null}

      {has("link") ? (
        <Row field="link" locked={locked("link")} note={lockNote}>
          {kind === "delivery_banner" ? <p className="text-[12px] text-sam-muted">{t("ads_v4_b_link_in_app_only")}</p> : null}
          {kind === "delivery_banner" && isSearchTopPreset(preset) ? (
            <p className="text-[12px] text-sam-muted" data-ads-form-search-top-hint="1">
              {t("ads_v4_b_search_top_store_hint")}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-1">
            {linkTypes.map((lt) => (
              <AdminChipButton
                key={lt}
                selected={values.link.type === lt}
                disabled={locked("link")}
                data-ads-form-link-type={lt}
                onClick={() => set({ link: { type: lt, value: lt === values.link.type ? values.link.value : "" } })}
              >
                {t(ADS_FORM_LINK_LABEL[lt])}
              </AdminChipButton>
            ))}
          </div>
          {values.link.type === "store" ? (
            <>
              {values.link.value ? (
                <p className="text-[13px]">{t("ads_v4_b_store_picked", { name: values.link.storeName || values.link.value })}</p>
              ) : null}
              <StoreSearch
                disabled={locked("link")}
                onPick={(s) => set({ link: { type: "store", value: s.slug, storeId: s.id, storeName: s.name } })}
              />
            </>
          ) : values.link.type !== "none" ? (
            <input
              className={INPUT}
              value={values.link.value}
              maxLength={500}
              disabled={locked("link")}
              placeholder={linkPlaceholder(values.link.type)}
              onChange={(e) => set({ link: { ...values.link, value: e.target.value } })}
            />
          ) : null}
        </Row>
      ) : null}

      {has("frequency") ? (
        <Row field="frequency" locked={locked("frequency")} note={lockNote}>
          <div className="flex flex-wrap gap-1">
            {ADS_FORM_FREQUENCIES.map((f) => (
              <AdminChipButton key={f} selected={values.frequencyMode === f} disabled={locked("frequency")} onClick={() => set({ frequencyMode: f })}>
                {t(k(`ads_v4_b_freq_${f}`))}
              </AdminChipButton>
            ))}
          </div>
        </Row>
      ) : null}
      {has("required") ? (
        <Row field="required" locked={locked("required")} note={lockNote}>
          <label className="flex items-center gap-2 text-[14px]">
            <input type="checkbox" checked={values.required} disabled={locked("required")} onChange={(e) => set({ required: e.target.checked })} />
            {t("ads_v4_b_f_required")}
          </label>
        </Row>
      ) : null}
      {has("audience") ? (
        <Row field="audience" locked={locked("audience")} note={lockNote}>
          <div className="flex flex-wrap gap-1">
            {(["all", "allowlist"] as const).map((a) => (
              <AdminChipButton key={a} selected={values.audienceMode === a} disabled={locked("audience")} onClick={() => set({ audienceMode: a })}>
                {t(k(`ads_v4_b_audience_${a}`))}
              </AdminChipButton>
            ))}
          </div>
          {values.audienceMode === "allowlist" ? (
            <textarea
              className={INPUT}
              rows={3}
              value={values.audienceUserIds}
              disabled={locked("audience")}
              placeholder={t("ads_v4_b_audience_ph")}
              onChange={(e) => set({ audienceUserIds: e.target.value })}
            />
          ) : null}
        </Row>
      ) : null}

      {has("period") ? (
        <Row field="period" locked={locked("period")} note={lockNote}>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block text-[13px] text-sam-muted">
              {t("ads_v4_b_f_start")}
              <input type="datetime-local" className={INPUT} value={values.startAt} disabled={locked("period")} onChange={(e) => set({ startAt: e.target.value })} />
            </label>
            <label className="block text-[13px] text-sam-muted">
              {t("ads_v4_b_f_end")}
              <input type="datetime-local" className={INPUT} value={values.endAt} disabled={locked("period")} onChange={(e) => set({ endAt: e.target.value })} />
            </label>
          </div>
        </Row>
      ) : null}

      {has("order") ? (
        <Row field="order" locked={locked("order")} note={lockNote}>
          <div className="flex flex-wrap gap-1">
            {(["last", "first"] as const).map((o) => (
              <AdminChipButton key={o} selected={values.order === o} disabled={locked("order")} onClick={() => set({ order: o })}>
                {t(o === "first" ? "ads_v4_b_order_first" : "ads_v4_b_order_last")}
              </AdminChipButton>
            ))}
          </div>
          <p className="text-[12px] text-sam-muted">{t("ads_v4_b_order_note")}</p>
        </Row>
      ) : null}

      {has("image") && adsFormOwnPreview(kind) ? (
        <div className="px-4 py-3 sm:px-5" data-ads-form-preview-block="1">
          <div className="mb-2 text-[13px] text-sam-muted">{t("ads_v4_b_preview")}</div>
          <DevicePreview url={values.image.mainUrl} ratio={imageSetup.spec.ratio} label={values.name} />
        </div>
      ) : null}

      {problems.length ? (
        <ul className="space-y-0.5 px-4 py-3 text-[13px] text-sam-danger sm:px-5" role="alert" data-ads-form-problems="1">
          {[...new Set(problems)].map((p) => (
            <li key={p}>{t(ADS_FORM_PROBLEM_LABEL[p])}</li>
          ))}
        </ul>
      ) : null}
      {/* preset 은 칸 목록을 정할 때만 쓴다 (부모가 fields 로 넘김) */}
      <span hidden data-ads-form-spot={preset?.feedPlacement ?? preset?.inventoryKey ?? kind} />
    </div>
  );
}
