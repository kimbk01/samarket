"use client";

/**
 * 「배달 화면 구성 › 배달 오픈 관리」 (Owner 「배달 on/off·매장 모집 배너」 2026-11-10 · 설계 v3.2 §3-1·3-2·3-4-3·§5).
 * - 정식 운영 / 매장 모집 전환
 * - 모집 배너: 폰 4:3 · 와이드 2:1 사진, 문구(아직 저장한 문구가 없으면 설계 시안 문구로 채워 보여줌), 주 버튼 1개
 * - 기존 고객센터 FAB 켜기 (배너에는 문의 버튼 없음)
 * - 오픈 기념 무료 종료일
 * - 매장 확인 허용 계정 (매장 모집 중에도 정식 운영 화면으로 매장 확인 · 주문은 막힘)
 * - 기기별 미리보기: 고객 화면과 같은 레이아웃을 실제 폭으로 그린 뒤 칸에 맞게 축소(넘침·잘림 없음)
 * 저장 = 최고관리자, 읽은 revision 으로만(409 면 덮어쓰지 않음). 광고 배너·광고 팝업과 별개 저장소.
 */

import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import { formatAdminShortId } from "@/components/admin/ui/AdminTechId";
import {
  DeliveryRecruitingCouponChip,
  DeliveryRecruitingHeroLayout,
  DELIVERY_RECRUITING_PRIMARY_CLASS,
} from "@/components/delivery/launch/DeliveryRecruitingHeroLayout";
import { DeliveryRecruitingRibbonPill } from "@/components/delivery/launch/DeliveryRecruitingSurface";
import type { MessageKey } from "@/lib/i18n/messages";
import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";
import {
  DELIVERY_LAUNCH_IMAGE_SPECS,
  DELIVERY_LAUNCH_LOCALES,
  isDeliveryFreePromoActive,
  deliveryLaunchCouponChipLabel,
  resolveDeliveryLaunchTexts,
  withDesignDefaultTexts,
  type DeliveryLaunchContent,
  type DeliveryLaunchImageKind,
  type DeliveryLaunchLocale,
  type DeliveryLaunchMode,
  type DeliveryLaunchPublicState,
  type DeliveryLaunchSettings,
  type DeliveryLaunchTexts,
} from "@/lib/delivery/launch/delivery-launch-contract";
import { prepareLaunchImageForUpload } from "@/lib/delivery/launch/prepare-launch-image-client";

type LogRow = {
  revision: number;
  actorId: string | null;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  createdAt: string;
};

type Reviewer = { userId: string; note: string; addedAt: string; username: string | null; nickname: string | null };

/** 확인 계정 추가·삭제 기록 (감사 로그) — 「변경 이력」에 배달 설정 변경과 함께 시각순으로 보인다 */
type ReviewerEvent = { action: "add" | "remove"; userId: string; username: string | null; actorId: string | null; createdAt: string };

type LoadResponse = {
  ok: boolean;
  error?: string;
  settings?: DeliveryLaunchSettings;
  migrationApplied?: boolean;
  /** relief = 「~까지 무료」는 수수료·정산 › 수수료 무료·감면(오픈 기념 감면 규칙)에서 관리 — 이 화면은 읽기 전용 */
  freeUntilSource?: "relief" | "settings";
  logs?: LogRow[];
  reviewers?: Reviewer[];
  reviewerEvents?: ReviewerEvent[];
  counts?: { visibleStores: number | null; visibleRealStores: number | null; pendingApplications: number | null };
};

type Draft = {
  mode: DeliveryLaunchMode;
  freeUntil: string;
  fabEnabled: boolean;
  content: DeliveryLaunchContent;
};

/**
 * 배달 출시 화면 쓰기(`/api/admin/delivery-launch/**`)는 서버가 `requireSuperAdmin` 이다.
 * 화면은 관리자 전원이 열지만 쓰기 버튼은 같은 판정(최고 관리자 전용 경로)으로 꺼서 이유를 보인다 (재감사 v2 §4-5).
 */
const DELIVERY_LAUNCH_WRITE_PATH = "/admin/delivery-release-gate";

function draftFrom(s: DeliveryLaunchSettings): Draft {
  return { mode: s.mode, freeUntil: s.freeUntil ?? "", fabEnabled: s.fabEnabled, content: withDesignDefaultTexts(s.content) };
}

/** UTC 저장값 → 표시만 필리핀 시각 */
function fmtPht(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 16).replace("T", " ")} PHT`;
}

const TEXT_FIELDS: { key: keyof DeliveryLaunchTexts; label: MessageKey; multiline?: boolean }[] = [
  { key: "badge", label: "admin_dl_field_badge" },
  { key: "title", label: "admin_dl_field_title" },
  { key: "body", label: "admin_dl_field_body", multiline: true },
  { key: "schedule", label: "admin_dl_field_schedule" },
  { key: "applyLabel", label: "admin_dl_field_apply" },
  { key: "ribbon", label: "admin_dl_field_ribbon" },
];

const IMAGE_FIELD: Record<DeliveryLaunchImageKind, "mobileImageUrl" | "wideImageUrl"> = {
  mobile: "mobileImageUrl",
  wide: "wideImageUrl",
};

const IMAGE_LABEL: Record<DeliveryLaunchImageKind, MessageKey> = {
  mobile: "admin_dl_image_mobile",
  wide: "admin_dl_image_wide",
};

const ERROR_KEY: Record<string, MessageKey> = {
  stale_revision: "admin_dl_err_stale_revision",
  super_admin_only: "admin_dl_err_super_admin_only",
  title_required_for_recruiting: "admin_dl_err_title_required",
  invalid_free_until: "admin_dl_err_free_until",
  migration_not_applied: "admin_dl_err_migration",
  image_too_small: "admin_dl_err_image_small",
  image_ratio_mismatch: "admin_dl_err_image_ratio",
  file_too_large: "admin_dl_err_file_large",
  invalid_type: "admin_dl_err_file_type",
  not_found: "admin_dl_err_not_found",
  ambiguous: "admin_dl_err_ambiguous",
  // T-12 (DIPICK 최종 감사): 서버가 보내는 나머지 코드 — 영어 「failed (코드)」 대신 운영자 문구
  invalid_expected_revision: "admin_dl_err_stale_revision",
  image_decode_failed: "admin_dl_err_decode",
  forbidden: "admin_dfb_dl_err_forbidden",
  forbidden_permission: "admin_dfb_dl_err_forbidden",
  admin_only: "admin_dfb_dl_err_forbidden",
  upload_failed: "admin_dfb_dl_err_upload_failed",
  storage_bucket_missing: "admin_dfb_dl_err_storage_missing",
  file_required: "admin_dfb_dl_err_file_required",
  invalid_kind: "admin_dfb_dl_err_invalid_request",
  invalid_form: "admin_dfb_dl_err_invalid_request",
  invalid_json: "admin_dfb_dl_err_invalid_request",
  invalid_mode: "admin_dfb_dl_err_invalid_request",
  invalid_query: "admin_dfb_dl_err_invalid_request",
  invalid_user_id: "admin_dfb_dl_err_invalid_request",
  db_error: "admin_dfb_dl_err_server",
  supabase_unconfigured: "admin_dfb_dl_err_server",
  server_misconfigured: "admin_dfb_dl_err_server",
  network: "admin_dfb_dl_err_network",
};

function localeLabelKey(l: DeliveryLaunchLocale): MessageKey {
  return l === "en" ? "admin_dl_locale_en" : "admin_dl_locale_ko";
}

/** 실제 화면 폭(design)으로 그린 뒤 칸 폭에 맞게 줄여 보여준다 — 기기별 배치를 그대로, 넘침·잘림 없이 */
function ScaledPreview({ design, children }: { design: number; children: ReactNode }) {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  const [height, setHeight] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    const apply = () => {
      const s = Math.min(1, outer.clientWidth / design);
      setScale(s);
      setHeight(Math.ceil(inner.offsetHeight * s));
    };
    apply();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(apply);
    ro.observe(outer);
    ro.observe(inner);
    return () => ro.disconnect();
  }, [design]);
  return (
    <div ref={outerRef} className="relative w-full min-w-0 overflow-hidden" style={{ height }}>
      {/* 안쪽은 absolute — 실제 폭(design)이 바깥 칸 폭을 늘리지 않게 (칸 폭 기준으로 축소) */}
      <div
        ref={innerRef}
        className="absolute left-0 top-0"
        style={{ width: design, transform: `scale(${scale})`, transformOrigin: "top left" }}
        inert
      >
        {children}
      </div>
    </div>
  );
}

function PreviewHero({ state, locale }: { state: DeliveryLaunchPublicState; locale: DeliveryLaunchLocale }) {
  const texts = resolveDeliveryLaunchTexts(state.content, locale);
  return (
    <DeliveryRecruitingHeroLayout
      state={state}
      locale={locale}
      primaryAction={
        <span className={DELIVERY_RECRUITING_PRIMARY_CLASS}>
          <span>{texts.applyLabel}</span>
          {state.freePromoActive ? <DeliveryRecruitingCouponChip label={deliveryLaunchCouponChipLabel("empty", locale)} /> : null}
        </span>
      }
    />
  );
}

/** 미리보기 — 배너 아래 흐린 목록 위 안내 띠 (고객 화면과 같은 모양) */
function PreviewRibbon({ state, locale }: { state: DeliveryLaunchPublicState; locale: DeliveryLaunchLocale }) {
  const { t } = useI18n();
  const text = resolveDeliveryLaunchTexts(state.content, locale).ribbon || t("delivery_recruiting_ribbon");
  return (
    <div className="flex justify-center py-2">
      <DeliveryRecruitingRibbonPill text={text} />
    </div>
  );
}

export function DeliveryScreensLaunchTab() {
  const { t, language } = useI18n();
  const [loaded, setLoaded] = useState<LoadResponse | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [revision, setRevision] = useState(0);
  const [locale, setLocale] = useState<DeliveryLaunchLocale>("ko");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<DeliveryLaunchImageKind | null>(null);
  const toast = useAdminToast();
  const launchWrite = useAdminWriteGuard(DELIVERY_LAUNCH_WRITE_PATH);
  const showMessage = useCallback(
    (m: { tone: string; text: string }) => ((m.tone === "ok" || m.tone === "success") ? toast.success : toast.error)(m.text),
    [toast]
  );
  /** 이미지 칸마다 결과 — 그 칸 바로 아래에 보여준다 */
  const [uploadNote, setUploadNote] = useState<Partial<Record<DeliveryLaunchImageKind, { tone: "ok" | "error"; text: string }>>>({});
  const [reviewers, setReviewers] = useState<Reviewer[]>([]);
  const [reviewerEvents, setReviewerEvents] = useState<ReviewerEvent[]>([]);
  const [reviewerQuery, setReviewerQuery] = useState("");
  const [reviewerMemo, setReviewerMemo] = useState("");
  const [reviewerBusy, setReviewerBusy] = useState(false);
  const [reviewerNote, setReviewerNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const reliefOwnsFreeUntil = loaded?.freeUntilSource === "relief";

  const errText = useCallback(
    (code: string | undefined) => {
      const c = code ?? "";
      const key = ERROR_KEY[c];
      if (key) return t(key);
      const http = /^http_(\d{3})$/.exec(c);
      if (http) return t("admin_dfb_dl_err_http", { status: http[1] });
      // 모르는 코드 = 일반 문구 (코드 원문을 보이지 않음)
      return adminOperatorErrorMessage(c, language !== "en");
    },
    [t, language]
  );

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/delivery-launch", { cache: "no-store" });
      const json = (await res.json()) as LoadResponse;
      setLoaded(json);
      if (json.ok && json.settings) {
        setDraft(draftFrom(json.settings));
        setRevision(json.settings.revision);
      }
      setReviewers(json.reviewers ?? []);
      setReviewerEvents(json.reviewerEvents ?? []);
    } catch {
      setLoaded({ ok: false, error: "network" });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const setText = (key: keyof DeliveryLaunchTexts, value: string) =>
    setDraft((d) =>
      d ? { ...d, content: { ...d.content, texts: { ...d.content.texts, [locale]: { ...d.content.texts[locale], [key]: value } } } } : d
    );

  const upload = async (kind: DeliveryLaunchImageKind, original: File) => {
    setUploading(kind);
    setUploadNote((n) => ({ ...n, [kind]: undefined }));
    try {
      let prepared: Awaited<ReturnType<typeof prepareLaunchImageForUpload>>;
      try {
        prepared = await prepareLaunchImageForUpload(original);
      } catch {
        setUploadNote((n) => ({ ...n, [kind]: { tone: "error", text: t("admin_dl_err_decode") } }));
        return;
      }
      const fd = new FormData();
      fd.set("kind", kind);
      fd.set("file", prepared.file);
      const res = await fetch("/api/admin/delivery-launch/upload-image", { method: "POST", body: fd });
      let json: { ok?: boolean; url?: string; error?: string; width?: number; height?: number } = {};
      try {
        json = (await res.json()) as typeof json;
      } catch {
        json = { ok: false, error: `http_${res.status}` };
      }
      if (!json.ok || !json.url) {
        const w = json.width ?? prepared.width;
        const h = json.height ?? prepared.height;
        setUploadNote((n) => ({ ...n, [kind]: { tone: "error", text: `${errText(json.error)} (${w}×${h})` } }));
        return;
      }
      const url = json.url;
      setDraft((d) => (d ? { ...d, content: { ...d.content, [IMAGE_FIELD[kind]]: url } } : d));
      setUploadNote((n) => ({
        ...n,
        [kind]: { tone: "ok", text: t("admin_dl_upload_done", { w: json.width ?? prepared.width, h: json.height ?? prepared.height }) },
      }));
    } catch {
      setUploadNote((n) => ({ ...n, [kind]: { tone: "error", text: errText("network") } }));
    } finally {
      setUploading(null);
    }
  };

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const res = await fetch("/api/admin/delivery-launch", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: revision,
          mode: draft.mode,
          // 감면 규칙이 무료 날짜의 출처면 보내지 않는다 (서버도 무시)
          ...(reliefOwnsFreeUntil ? {} : { freeUntil: draft.freeUntil || null }),
          fabEnabled: draft.fabEnabled,
          content: draft.content,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string; revision?: number };
      if (!json.ok) {
        showMessage({ tone: "error", text: errText(json.error) });
        return;
      }
      showMessage({ tone: "ok", text: t("admin_dl_saved", { rev: json.revision ?? 0 }) });
      await load();
    } catch {
      showMessage({ tone: "error", text: errText("network") });
    } finally {
      setSaving(false);
    }
  };

  const addReviewer = async () => {
    if (!reviewerQuery.trim()) return;
    setReviewerBusy(true);
    setReviewerNote(null);
    try {
      const res = await fetch("/api/admin/delivery-launch/reviewers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: reviewerQuery, note: reviewerMemo }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string; reviewers?: Reviewer[]; reviewerEvents?: ReviewerEvent[] };
      if (!json.ok) {
        setReviewerNote({ tone: "error", text: errText(json.error) });
        return;
      }
      setReviewers(json.reviewers ?? []);
      setReviewerEvents(json.reviewerEvents ?? []);
      setReviewerQuery("");
      setReviewerMemo("");
    } catch {
      setReviewerNote({ tone: "error", text: errText("network") });
    } finally {
      setReviewerBusy(false);
    }
  };

  const removeReviewer = async (userId: string) => {
    setReviewerBusy(true);
    setReviewerNote(null);
    try {
      const res = await fetch(`/api/admin/delivery-launch/reviewers?userId=${encodeURIComponent(userId)}`, { method: "DELETE" });
      const json = (await res.json()) as { ok?: boolean; error?: string; reviewers?: Reviewer[]; reviewerEvents?: ReviewerEvent[] };
      if (!json.ok) {
        setReviewerNote({ tone: "error", text: errText(json.error) });
        return;
      }
      setReviewers(json.reviewers ?? []);
      setReviewerEvents(json.reviewerEvents ?? []);
    } catch {
      setReviewerNote({ tone: "error", text: errText("network") });
    } finally {
      setReviewerBusy(false);
    }
  };

  const previewState = useMemo<DeliveryLaunchPublicState | null>(
    () =>
      draft
        ? {
            mode: "recruiting",
            freeUntil: draft.freeUntil || null,
            freePromoActive: isDeliveryFreePromoActive(draft.freeUntil || null),
            fabEnabled: draft.fabEnabled,
            content: draft.content,
            viewerBypass: false,
          }
        : null,
    [draft]
  );

  if (!loaded) return <p className="py-6 text-[13px] text-sam-muted">{t("admin_dl_loading")}</p>;
  if (!loaded.ok || !draft) {
    return (
      <div className="grid gap-2 rounded-ui-rect border border-sam-border bg-sam-surface p-4 text-[13px]">
        <p>{errText(loaded.error)}</p>
        <div>
          <AdminActionButton size="sm" onClick={() => void load()}>
            {t("admin_dl_refresh")}
          </AdminActionButton>
        </div>
      </div>
    );
  }

  const settings = loaded.settings;
  const texts = draft.content.texts[locale];
  const card = "grid gap-3 rounded-ui-rect border border-sam-border bg-sam-surface p-4";
  const inputCls = "rounded-ui-rect border border-sam-border bg-sam-app px-2.5 py-2 text-[13px] text-sam-fg";

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]" data-admin-delivery-launch="1">
      <div className="grid min-w-0 content-start gap-4">
        {loaded.migrationApplied === false ? (
          <p className="rounded-ui-rect border border-sam-warning/40 bg-sam-warning-soft px-3 py-2 text-[12px]">
            {t("admin_dl_migration_missing")}
          </p>
        ) : null}

        <section className={card}>
          <h3 className="text-[14px] font-bold">{t("admin_dl_status_title")}</h3>
          <div className="grid grid-cols-2 gap-2" role="radiogroup">
            {(["open", "recruiting"] as const).map((m) => (
              <AdminChipButton key={m} selected={draft.mode === m} onClick={() => setDraft({ ...draft, mode: m })}>
                <span data-delivery-launch-mode={m}>{t(m === "open" ? "admin_dl_mode_open" : "admin_dl_mode_recruiting")}</span>
              </AdminChipButton>
            ))}
          </div>
          {/* 고른 상태의 설명 — 칩 안에 넣지 않는다(칩 밖으로 넘침 방지) */}
          <p className="text-[13px]">{t(draft.mode === "open" ? "admin_dl_mode_open_desc" : "admin_dl_mode_recruiting_desc")}</p>
          <p className="text-[12px] text-sam-muted">{t("admin_dl_mode_note")}</p>
        </section>

        <section className={card}>
          <h3 className="text-[14px] font-bold">{t("admin_dl_images_title")}</h3>
          {(["mobile", "wide"] as const).map((kind) => {
            const spec = DELIVERY_LAUNCH_IMAGE_SPECS[kind];
            const url = draft.content[IMAGE_FIELD[kind]];
            const note = uploadNote[kind];
            return (
              <div key={kind} className="flex min-w-0 items-start gap-3 rounded-ui-rect border border-dashed border-sam-border p-2.5">
                <div
                  className="h-[64px] shrink-0 overflow-hidden rounded-ui-rect bg-sam-surface-muted"
                  style={{ aspectRatio: `${spec.ratioW} / ${spec.ratioH}` }}
                >
                  {url ? (
                    // eslint-disable-next-line @next/next/no-img-element -- 어드민 미리보기
                    <img src={url} alt="" className="h-full w-full object-cover" />
                  ) : null}
                </div>
                <div className="min-w-0 flex-1 text-[12px]">
                  <b>{t(IMAGE_LABEL[kind])}</b>
                  <p className="text-sam-muted">
                    {t("admin_dl_image_spec", {
                      ratio: spec.ratioLabel,
                      rw: spec.recommendedWidth,
                      rh: spec.recommendedHeight,
                      mw: spec.minWidth,
                      mh: spec.minHeight,
                    })}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-3">
                    <label className="cursor-pointer text-[13px] text-[var(--admin-console-accent)] underline">
                      {uploading === kind ? t("admin_dl_uploading") : url ? t("admin_dl_replace") : t("admin_dl_upload")}
                      <input
                        id={`delivery-launch-upload-${kind}`}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="sr-only"
                        disabled={uploading != null || !launchWrite.allowed}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          if (f) void upload(kind, f);
                        }}
                      />
                    </label>
                    {url ? (
                      <AdminActionButton
                        size="sm"
                        variant="secondary"
                        onClick={() => setDraft({ ...draft, content: { ...draft.content, [IMAGE_FIELD[kind]]: "" } })}
                      >
                        {t("admin_dl_remove")}
                      </AdminActionButton>
                    ) : null}
                  </div>
                  {note ? (
                    <p
                      role="status"
                      className={`mt-1 text-[12px] ${note.tone === "ok" ? "text-sam-primary" : "font-semibold text-sam-danger"}`}
                      data-delivery-launch-upload-note={kind}
                    >
                      {note.text}
                    </p>
                  ) : null}
                </div>
              </div>
            );
          })}
          <p className="text-[12px] text-sam-muted">{t("admin_dl_images_note")}</p>
        </section>

        <section className={card}>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[14px] font-bold">{t("admin_dl_copy_title")}</h3>
            <div className="flex gap-1">
              {DELIVERY_LAUNCH_LOCALES.map((l) => (
                <AdminChipButton key={l} selected={locale === l} onClick={() => setLocale(l)}>
                  {t(localeLabelKey(l))}
                </AdminChipButton>
              ))}
            </div>
          </div>
          {locale === "en" ? <p className="text-[12px] text-sam-muted">{t("admin_dl_copy_en_note")}</p> : null}
          {TEXT_FIELDS.map((f) => (
            <label key={f.key} className="grid gap-1 text-[12px] text-sam-muted">
              {t(f.label)}
              {f.multiline ? (
                <textarea
                  id={`delivery-launch-${locale}-${f.key}`}
                  rows={2}
                  value={texts[f.key]}
                  onChange={(e) => setText(f.key, e.target.value)}
                  className={inputCls}
                />
              ) : (
                <input
                  id={`delivery-launch-${locale}-${f.key}`}
                  value={texts[f.key]}
                  onChange={(e) => setText(f.key, e.target.value)}
                  className={inputCls}
                />
              )}
            </label>
          ))}
        </section>

        <section className={card}>
          <h3 className="text-[14px] font-bold">{t("admin_dl_fab_title")}</h3>
          <label className="flex items-center justify-between gap-3 text-[13px]">
            <span>{t("admin_dl_fab_toggle")}</span>
            <input
              id="delivery-launch-fab-enabled"
              type="checkbox"
              checked={draft.fabEnabled}
              onChange={(e) => setDraft({ ...draft, fabEnabled: e.target.checked })}
            />
          </label>
        </section>

        <section className={card}>
          <h3 className="text-[14px] font-bold">{t("admin_dl_free_title")}</h3>
          {reliefOwnsFreeUntil ? (
            <div className="grid gap-2" data-delivery-launch-free-source="relief">
              <p id="delivery-launch-free-until" className="text-[13px] font-semibold text-sam-fg">
                {draft.freeUntil
                  ? t("admin_fee_relief_launch_free_value", { date: draft.freeUntil })
                  : t("admin_fee_relief_launch_free_none")}
              </p>
              <p className="text-[12px] text-sam-muted">{t("admin_fee_relief_launch_free_managed")}</p>
              <AdminActionLink href="/admin/store-fee-reliefs" variant="secondary" size="sm" className="w-fit">
                {t("admin_fee_relief_launch_open_tab")}
              </AdminActionLink>
            </div>
          ) : (
            <>
              <label className="grid gap-1 text-[12px] text-sam-muted">
                {t("admin_dl_free_label")}
                <input
                  id="delivery-launch-free-until"
                  type="date"
                  value={draft.freeUntil}
                  onChange={(e) => setDraft({ ...draft, freeUntil: e.target.value })}
                  className={`w-fit ${inputCls}`}
                />
              </label>
              <p className="text-[12px] text-sam-muted">{t("admin_dl_free_note")}</p>
            </>
          )}
        </section>

        <div className="flex flex-wrap justify-end gap-2">
          <AdminActionButton onClick={() => settings && setDraft(draftFrom(settings))} disabled={saving}>
            {t("admin_dl_revert")}
          </AdminActionButton>
          <AdminGuardedButton
            guardPath={DELIVERY_LAUNCH_WRITE_PATH}
            showReason
            variant="primary"
            onClick={() => void save()}
            disabled={saving || loaded.migrationApplied === false}
            data-delivery-launch-save
          >
            {saving ? t("admin_dl_saving") : t("admin_dl_save")}
          </AdminGuardedButton>
        </div>
        <p className="text-[12px] text-sam-muted">
          {settings?.updatedAt
            ? t("admin_dl_revision_line_saved", { rev: revision, at: fmtPht(settings.updatedAt) })
            : t("admin_dl_revision_line", { rev: revision })}
        </p>

        <section className={card} data-delivery-launch-reviewers>
          <h3 className="text-[14px] font-bold">{t("admin_dl_reviewers_title")}</h3>
          <p className="text-[12px] text-sam-muted">{t("admin_dl_reviewers_desc")}</p>
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            <input
              id="delivery-launch-reviewer-query"
              value={reviewerQuery}
              onChange={(e) => setReviewerQuery(e.target.value)}
              placeholder={t("admin_dl_reviewers_query")}
              className={inputCls}
            />
            <input
              id="delivery-launch-reviewer-memo"
              value={reviewerMemo}
              onChange={(e) => setReviewerMemo(e.target.value)}
              placeholder={t("admin_dl_reviewers_note")}
              className={inputCls}
            />
            <AdminGuardedButton guardPath={DELIVERY_LAUNCH_WRITE_PATH} onClick={() => void addReviewer()} disabled={reviewerBusy || !reviewerQuery.trim()}>
              {t("admin_dl_reviewers_add")}
            </AdminGuardedButton>
          </div>
          {reviewerNote ? (
            <p role="status" className="text-[12px] font-semibold text-sam-danger">
              {reviewerNote.text}
            </p>
          ) : null}
          {reviewers.length === 0 ? (
            <p className="text-[12px] text-sam-muted">{t("admin_dl_reviewers_empty")}</p>
          ) : (
            <ul className="grid gap-1.5">
              {reviewers.map((r) => (
                <li key={r.userId} className="flex flex-wrap items-center justify-between gap-2 border-b border-dashed border-sam-border pb-1.5 text-[13px]">
                  <span className="min-w-0">
                    <b>{r.username ? `@${r.username}` : formatAdminShortId(r.userId)}</b>
                    {r.nickname ? ` · ${r.nickname}` : ""}
                    {r.note ? <span className="text-sam-muted"> · {r.note}</span> : null}
                  </span>
                  <AdminGuardedButton guardPath={DELIVERY_LAUNCH_WRITE_PATH} size="sm" variant="secondary" disabled={reviewerBusy} onClick={() => void removeReviewer(r.userId)}>
                    {t("admin_dl_reviewers_remove")}
                  </AdminGuardedButton>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="grid min-w-0 content-start gap-4">
        <section className={card}>
          <h3 className="text-[14px] font-bold">{t("admin_dl_preview_title")}</h3>
          {previewState ? (
            <div className="grid gap-3">
              <div className="min-w-0 max-w-[343px]">
                <p className="mb-1 text-[12px] text-sam-muted">{t("admin_dl_preview_phone")}</p>
                <ScaledPreview design={343}>
                  <PreviewHero state={previewState} locale={locale} />
                  <PreviewRibbon state={previewState} locale={locale} />
                </ScaledPreview>
              </div>
              <div className="min-w-0">
                <p className="mb-1 text-[12px] text-sam-muted">
                  {t(draft.content.wideImageUrl ? "admin_dl_preview_wide" : "admin_dl_preview_wide_cropped")}
                </p>
                <ScaledPreview design={736}>
                  <PreviewHero state={previewState} locale={locale} />
                  <PreviewRibbon state={previewState} locale={locale} />
                </ScaledPreview>
              </div>
            </div>
          ) : null}
        </section>

        <section className="grid gap-1.5 rounded-ui-rect border border-sam-border bg-sam-surface p-4 text-[13px]">
          <h3 className="text-[14px] font-bold">{t("admin_dl_counts_title")}</h3>
          <p>
            {t("admin_dl_counts_visible", {
              n: loaded.counts?.visibleStores ?? "—",
              real: loaded.counts?.visibleRealStores ?? "—",
            })}
          </p>
          <p>{t("admin_dl_counts_pending", { n: loaded.counts?.pendingApplications ?? "—" })}</p>
          <p>
            {t("admin_dl_counts_saved_mode", {
              mode: t(settings?.mode === "recruiting" ? "admin_dl_mode_recruiting" : "admin_dl_mode_open"),
            })}
          </p>
        </section>

        <section className="grid gap-1.5 rounded-ui-rect border border-sam-border bg-sam-surface p-4 text-[12px]">
          <h3 className="text-[14px] font-bold">{t("admin_dl_history_title")}</h3>
          {(loaded.logs ?? []).length === 0 && reviewerEvents.length === 0 ? (
            <p className="text-sam-muted">{t("admin_dl_history_empty")}</p>
          ) : (
            [
              ...(loaded.logs ?? []).map((l) => ({
                key: `r${l.revision}`,
                at: l.createdAt,
                actorId: l.actorId,
                text: `r${l.revision} · ${String(l.before.mode ?? "—")} → ${String(l.after.mode ?? "—")}${
                  l.before.free_until !== l.after.free_until
                    ? ` · ${t("admin_dl_history_free", { date: String(l.after.free_until ?? "—") })}`
                    : ""
                }`,
              })),
              ...reviewerEvents.map((e, i) => ({
                key: `rv${i}-${e.createdAt}`,
                at: e.createdAt,
                actorId: e.actorId,
                text: t(e.action === "add" ? "admin_dl_history_reviewer_add" : "admin_dl_history_reviewer_remove", {
                  who: e.username ? `@${e.username}` : formatAdminShortId(e.userId),
                }),
              })),
            ]
              .sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))
              .map((row) => (
                <div key={row.key} className="flex flex-wrap justify-between gap-2 border-b border-dashed border-sam-border pb-1">
                  <span>{row.text}</span>
                  <span className="font-mono text-sam-muted">
                    {fmtPht(row.at)} · {row.actorId ? formatAdminShortId(row.actorId) : "—"}
                  </span>
                </div>
              ))
          )}
        </section>
      </div>
    </div>
  );
}
