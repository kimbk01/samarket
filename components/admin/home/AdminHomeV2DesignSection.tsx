"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import type { HomeLayoutConfig, HomeText } from "@/lib/home/home-layout-contract";
import { HOME_PREVIEW_MESSAGE, HOME_PREVIEW_READY_MESSAGE, homePreviewPath } from "@/lib/home/home-preview-bridge";
import { dibayHomePreviewFrameName } from "@/lib/device/dibay-preview-device";
import {
  HOME_DESIGNS,
  HOME_V2_BG_COLORS,
  HOME_V2_BG_MOTIONS,
  HOME_V2_MOTION_AMOUNTS,
  homeV2HeaderColor,
  HOME_V2_ICON_MOTIONS,
  HOME_V2_ICON_SLOTS,
  HOME_V2_PRESET_IDS,
  HOME_V2_SELL_COLORS,
  HOME_V2_SELL_IMAGES,
  HOME_V2_SELL_TEXT_MAX,
  HOME_V2_SUBTITLE_MAX,
  HOME_V2_TITLE_MAX,
  isoToPhtInput,
  phtInputToIso,
  resolveHomeV2PresetId,
  type HomeDesign,
  type HomeV2BgColor,
  type HomeV2BgMotion,
  type HomeV2IconMotion,
  type HomeV2IconSlot,
  type HomeV2Look,
  type HomeV2MotionAmount,
  type HomeV2PresetId,
  type HomeV2SellColor,
  type HomeV2SellImage,
} from "@/lib/home/home-v2-hero-contract";
import type { MessageKey } from "@/lib/i18n/message-key";

type Tr = ReturnType<typeof useI18n>["t"];
type SetDraft = (fn: (d: HomeLayoutConfig) => HomeLayoutConfig) => void;

const INPUT_CLS =
  "w-full rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 sam-text-body text-sam-fg focus:border-sam-primary focus:outline-none";
const BOX_CLS = "rounded-ui-rect border border-sam-border bg-sam-surface p-4";

const PRESET_LABEL: Record<HomeV2PresetId, MessageKey> = {
  base: "admin_home_v2_preset_base",
  xmas: "admin_home_v2_preset_xmas",
  lunar: "admin_home_v2_preset_lunar",
  summer: "admin_home_v2_preset_summer",
};
const BG_LABEL: Record<HomeV2BgColor, MessageKey> = {
  green: "admin_home_v2_bg_green",
  xmas: "admin_home_v2_bg_xmas",
  lunar: "admin_home_v2_bg_lunar",
  summer: "admin_home_v2_bg_summer",
  night: "admin_home_v2_bg_night",
  sunset: "admin_home_v2_bg_sunset",
  blossom: "admin_home_v2_bg_blossom",
  autumn: "admin_home_v2_bg_autumn",
  mint: "admin_home_v2_bg_mint",
  lavender: "admin_home_v2_bg_lavender",
  gold: "admin_home_v2_bg_gold",
  white: "admin_home_v2_bg_white",
};
const BG_MOTION_LABEL: Record<HomeV2BgMotion, MessageKey> = {
  icons: "admin_home_v2_motion_icons",
  snow: "admin_home_v2_motion_snow",
  bigsnow: "admin_home_v2_motion_bigsnow",
  sparkle: "admin_home_v2_motion_sparkle",
  stars: "admin_home_v2_motion_stars",
  petals: "admin_home_v2_motion_petals",
  leaves: "admin_home_v2_motion_leaves",
  rain: "admin_home_v2_motion_rain",
  confetti: "admin_home_v2_motion_confetti",
  fireworks: "admin_home_v2_motion_fireworks",
  hearts: "admin_home_v2_motion_hearts",
  bubbles: "admin_home_v2_motion_bubbles",
  none: "admin_home_v2_motion_none",
};
const AMOUNT_LABEL: Record<HomeV2MotionAmount, MessageKey> = {
  low: "admin_home_v2_amount_low",
  mid: "admin_home_v2_amount_mid",
  high: "admin_home_v2_amount_high",
};
const DESIGN_LABEL: Record<HomeDesign, { label: MessageKey; hint: MessageKey }> = {
  v1: { label: "admin_home_design_v1", hint: "admin_home_design_v1_hint" },
  v2_admin: { label: "admin_home_design_v2_admin", hint: "admin_home_design_v2_admin_hint" },
  v2: { label: "admin_home_design_v2_all", hint: "admin_home_design_v2_all_hint" },
};
/** 미리보기 기기 — 실제 폭으로 띄우고 375 칸에 맞게 줄여 보여 준다 */
const PREVIEW_DEVICES = {
  phone: { w: 375, h: 780, label: "admin_home_v2_preview_phone" },
  tablet: { w: 768, h: 1024, label: "admin_home_v2_preview_tablet" },
  pc: { w: 1280, h: 860, label: "admin_home_v2_preview_pc" },
} as const satisfies Record<string, { w: number; h: number; label: MessageKey }>;
type PreviewDevice = keyof typeof PREVIEW_DEVICES;
const PREVIEW_BOX_W = 375;
const ICON_MOTION_LABEL: Record<HomeV2IconMotion, MessageKey> = {
  float: "admin_home_v2_icon_float",
  sway: "admin_home_v2_icon_sway",
  pulse: "admin_home_v2_icon_pulse",
  none: "admin_home_v2_motion_none",
};
const SELL_IMAGE_LABEL: Record<HomeV2SellImage, MessageKey> = {
  none: "admin_home_v2_sell_none",
  bag: "admin_home_v2_sell_bag",
  gift: "admin_home_v2_sell_gift",
  custom: "admin_home_v2_sell_custom",
};
const SELL_COLOR_LABEL: Record<HomeV2SellColor, MessageKey> = {
  yellow: "admin_home_v2_sell_yellow",
  red: "admin_home_v2_sell_red",
  green: "admin_home_v2_sell_green",
};
const ICON_LABEL: Record<HomeV2IconSlot, MessageKey> = {
  stores: "home_v2_icon_stores",
  trade: "home_v2_icon_trade",
  chat: "home_v2_icon_chat",
  philife: "home_v2_icon_philife",
  moim: "home_v2_icon_moim",
};
/** 저장 오류 코드 → 문구 (부모 저장 처리에 합친다) */
export const HOME_V2_SAVE_ERROR_KEY: Readonly<Record<string, MessageKey>> = {
  invalid_v2_image: "admin_home_v2_err_image",
  v2_photo_required: "admin_home_v2_err_photo",
  v2_sell_image_required: "admin_home_v2_err_sell_image",
  invalid_v2_schedule: "admin_home_v2_err_schedule",
  too_many_v2_schedule: "admin_home_v2_err_schedule",
  invalid_v2_hero: "admin_home_v2_err_image",
  invalid_v2_header_color: "admin_home_v2_err_header_color",
};

export const HOME_V1_PREVIEW_SRC = "/images/home-v2/v1-preview.webp";

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="mt-4 first:mt-0">
      <div className="mb-1 sam-text-body font-semibold text-sam-fg">{label}</div>
      {children}
      {hint ? <div className="mt-1 sam-text-helper text-sam-muted">{hint}</div> : null}
    </div>
  );
}

function Seg<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup">
      {options.map((o) => (
        <AdminChipButton key={o.value} role="radio" aria-checked={o.value === value} selected={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </AdminChipButton>
      ))}
    </div>
  );
}

function TextPair({ value, max, onChange, tr }: { value: HomeText; max: number; onChange: (v: HomeText) => void; tr: Tr }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {(["ko", "en"] as const).map((lang) => (
        <label key={lang} className="block">
          <span className="mb-0.5 flex justify-between sam-text-helper text-sam-muted">
            <span>{tr(lang === "ko" ? "admin_home_layout_korean" : "admin_home_layout_english")}</span>
            <span className="tabular-nums">
              {value[lang].length}/{max}
            </span>
          </span>
          <input className={INPUT_CLS} value={value[lang]} maxLength={max} onChange={(e) => onChange({ ...value, [lang]: e.target.value })} />
        </label>
      ))}
    </div>
  );
}

/** 그림 올리기 — `POST /api/admin/home-layout/upload-image` (홈 그림 버킷) */
function ImageSlot({
  url,
  kind,
  onChange,
  tr,
  size = 56,
  testId,
}: {
  url: string;
  kind: "person" | "background" | "icon" | "sell";
  onChange: (url: string) => void;
  tr: Tr;
  size?: number;
  testId?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const toast = useAdminToast();
  const upload = async (file: File) => {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.set("kind", kind);
      fd.set("file", file);
      const res = await fetch("/api/admin/home-layout/upload-image", { method: "POST", body: fd, credentials: "include" });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; url?: string; error?: string };
      if (!res.ok || !j.ok || !j.url) {
        const code = j.error ?? `http_${res.status}`;
        toast.error(
          code === "file_too_large"
            ? tr("admin_home_v2_upload_too_large")
            : code === "invalid_type"
              ? tr("admin_home_v2_upload_bad_type")
              : tr("admin_home_v2_upload_failed", { reason: code })
        );
        return;
      }
      onChange(j.url);
    } catch {
      toast.error(tr("admin_home_v2_upload_failed", { reason: "network" }));
    } finally {
      setBusy(false);
      if (ref.current) ref.current.value = "";
    }
  };
  return (
    <div className="flex items-center gap-2" data-admin-home-v2-image={testId ?? kind}>
      <span
        className="inline-block shrink-0 rounded-ui-rect border border-sam-border bg-sam-surface-muted bg-contain bg-center bg-no-repeat"
        style={{ width: size, height: size, backgroundImage: url ? `url("${url}")` : undefined }}
        aria-hidden
      />
      <input ref={ref} type="file" accept={kind === "person" ? "image/png,image/webp" : "image/png,image/jpeg,image/webp"} className="hidden" onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
      <AdminActionButton size="sm" disabled={busy} onClick={() => ref.current?.click()}>
        {busy ? tr("admin_home_v2_uploading") : tr("admin_home_v2_upload")}
      </AdminActionButton>
      {url ? (
        <AdminActionButton size="sm" disabled={busy} onClick={() => onChange("")}>
          {tr("admin_home_v2_use_default")}
        </AdminActionButton>
      ) : null}
    </div>
  );
}

/**
 * 미리보기 = 실제 앱 홈(`/home?homePreview=1`)을 iframe 으로 띄우고 저장 전 값만 보낸다 (Owner 「어드민 미리보기≠앱」 2026-12-05).
 * 같은 출처 창끼리만 주고받는다. 홈이 준비되면(READY) 지금 값을 다시 보낸다.
 */
function LivePreview({ draft, preset, tr }: { draft: HomeLayoutConfig; preset: HomeV2PresetId; tr: Tr }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [device, setDevice] = useState<PreviewDevice>("phone");
  const send = useCallback(() => {
    frame.current?.contentWindow?.postMessage({ type: HOME_PREVIEW_MESSAGE, layout: draft, preset }, window.location.origin);
  }, [draft, preset]);
  useEffect(() => {
    send();
  }, [send]);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== frame.current?.contentWindow) return;
      if ((e.data as { type?: unknown } | null)?.type === HOME_PREVIEW_READY_MESSAGE) send();
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [send]);
  const d = PREVIEW_DEVICES[device];
  const scale = Math.min(1, PREVIEW_BOX_W / d.w);
  return (
    <div data-admin-home-v2-preview>
      <Seg value={device} options={(Object.keys(PREVIEW_DEVICES) as PreviewDevice[]).map((k) => ({ value: k, label: tr(PREVIEW_DEVICES[k].label) }))} onChange={setDevice} />
      <div className="mt-2 overflow-hidden rounded-ui-rect border border-sam-border bg-sam-surface-muted" style={{ width: d.w * scale, height: d.h * scale }}>
        <iframe
          key={device}
          ref={frame}
          name={dibayHomePreviewFrameName(device)}
          src={homePreviewPath(device)}
          title={tr("admin_home_design_preview")}
          width={d.w}
          height={d.h}
          style={{ width: d.w, height: d.h, border: 0, transform: `scale(${scale})`, transformOrigin: "top left" }}
          onLoad={send}
        />
      </div>
      <p className="mt-2 max-w-[375px] sam-text-helper text-sam-muted">{tr("admin_home_v2_preview_hint")}</p>
    </div>
  );
}

/**
 * 어드민 「홈 디자인」 — v1(지금 홈)·v2(새 상단) 선택 + v2 상단 꾸미기 (설계 §2-2 · 시안 v12 2번 칸).
 * 값은 부모 `draft`(home_layout) 안 `design`·`v2Hero` 이고, 저장은 부모의 기존 저장 단추(`PUT /api/admin/home-layout`).
 */
export function AdminHomeV2DesignSection({
  draft,
  setDraft,
  editing,
  setEditing,
}: {
  draft: HomeLayoutConfig;
  setDraft: SetDraft;
  /** 보고 있는 묶음 탭 — 부모가 들고 있어 취소·다시 불러오기·저장 뒤에도 같은 탭 */
  editing: HomeV2PresetId;
  setEditing: (id: HomeV2PresetId) => void;
}) {
  const { t: tr } = useI18n();
  const hero = draft.v2Hero;
  const look = hero.presets[editing];
  const [openedAt] = useState(() => Date.now());
  const nowPreset = useMemo(() => resolveHomeV2PresetId(hero, openedAt), [hero, openedAt]);
  const period = hero.schedule.find((e) => e.preset === editing) ?? null;

  const setDesign = (design: HomeDesign) => setDraft((d) => ({ ...d, design }));
  const patchLook = (p: Partial<HomeV2Look>) =>
    setDraft((d) => ({
      ...d,
      v2Hero: { ...d.v2Hero, presets: { ...d.v2Hero.presets, [editing]: { ...d.v2Hero.presets[editing], ...p } } },
    }));
  const patchSell = (p: Partial<HomeV2Look["sellTab"]>) => patchLook({ sellTab: { ...look.sellTab, ...p } });
  /** 묶음마다 기간 1개 (기본 묶음은 상시) — 시작·끝 둘 다 있어야 저장값에 들어간다 */
  const [periodDraft, setPeriodDraft] = useState<Record<string, { s: string; e: string }>>({});
  const pd = periodDraft[editing] ?? { s: period ? isoToPhtInput(period.startsAt) : "", e: period ? isoToPhtInput(period.endsAt) : "" };
  const setPeriod = (next: { s: string; e: string }) => {
    setPeriodDraft((m) => ({ ...m, [editing]: next }));
    const startsAt = phtInputToIso(next.s);
    const endsAt = phtInputToIso(next.e);
    setDraft((d) => {
      const rest = d.v2Hero.schedule.filter((x) => x.preset !== editing);
      const schedule = startsAt && endsAt ? [...rest, { id: editing, preset: editing, startsAt, endsAt }] : rest;
      return { ...d, v2Hero: { ...d.v2Hero, schedule } };
    });
  };

  return (
    <section className={`${BOX_CLS} space-y-4`} data-admin-home-design>
      <div>
        <b className="sam-text-section-title">{tr("admin_home_design_title")}</b>
        <p className="mt-1 sam-text-helper text-sam-muted">{tr("admin_home_design_hint")}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label={tr("admin_home_design_title")}>
        {HOME_DESIGNS.map((v) => {
          const on = draft.design === v;
          return (
            <label
              key={v}
              className={`flex cursor-pointer flex-col gap-1 rounded-ui-rect border p-3 ${on ? "border-sam-primary bg-sam-primary-soft" : "border-sam-border"}`}
              data-admin-home-design-option={v}
            >
              <span className="flex items-center gap-2 sam-text-body font-semibold">
                <input type="radio" name="home-design" checked={on} onChange={() => setDesign(v)} />
                {tr(DESIGN_LABEL[v].label)}
              </span>
              <span className="sam-text-helper text-sam-muted">{tr(DESIGN_LABEL[v].hint)}</span>
              {v === "v1" ? (
                // eslint-disable-next-line @next/next/no-img-element -- 운영 v1 홈 캡처(고정 그림)
                <img src={HOME_V1_PREVIEW_SRC} alt={tr("admin_home_design_v1_preview_alt")} width={120} height={213} className="mt-1 w-[120px] rounded-ui-rect border border-sam-border object-cover object-top" style={{ height: 213 }} />
              ) : null}
            </label>
          );
        })}
      </div>

      {draft.design !== "v1" ? (
        <div className="border-t border-sam-border pt-4" data-admin-home-v2-editor>
          <b className="sam-text-section-title">{tr("admin_home_v2_editor_title")}</b>
          <p className="mt-1 sam-text-helper text-sam-muted">{tr("admin_home_v2_now_showing", { name: tr(PRESET_LABEL[nowPreset]) })}</p>
          <div className="mt-3 flex flex-col gap-6 lg:flex-row">
            <div className="min-w-0 flex-1">
              <Field label={tr("admin_home_v2_preset")}>
                <Seg value={editing} options={HOME_V2_PRESET_IDS.map((p) => ({ value: p, label: tr(PRESET_LABEL[p]) }))} onChange={setEditing} />
              </Field>
              <Field label={tr("admin_home_v2_period")} hint={editing === "base" ? undefined : tr("admin_home_v2_period_hint")}>
                {editing === "base" ? (
                  <span className="sam-text-body text-sam-muted">{tr("admin_home_v2_period_base")}</span>
                ) : (
                  <div className="flex flex-wrap items-end gap-2" data-admin-home-v2-period>
                    <label className="block">
                      <span className="sam-text-helper text-sam-muted">{tr("admin_home_v2_period_start")}</span>
                      <input type="datetime-local" className={INPUT_CLS} value={pd.s} onChange={(e) => setPeriod({ ...pd, s: e.target.value })} />
                    </label>
                    <label className="block">
                      <span className="sam-text-helper text-sam-muted">{tr("admin_home_v2_period_end")}</span>
                      <input type="datetime-local" className={INPUT_CLS} value={pd.e} onChange={(e) => setPeriod({ ...pd, e: e.target.value })} />
                    </label>
                    {pd.s || pd.e ? (
                      <AdminActionButton size="sm" onClick={() => setPeriod({ s: "", e: "" })}>
                        {tr("admin_home_v2_period_clear")}
                      </AdminActionButton>
                    ) : null}
                  </div>
                )}
              </Field>
              <Field label={tr("admin_home_v2_background")}>
                <Seg
                  value={look.background.kind === "photo" ? "photo" : look.background.color}
                  options={[
                    ...HOME_V2_BG_COLORS.map((c) => ({ value: c as HomeV2BgColor | "photo", label: tr(BG_LABEL[c]) })),
                    { value: "photo" as const, label: tr("admin_home_v2_bg_photo") },
                  ]}
                  onChange={(v) =>
                    patchLook({ background: v === "photo" ? { kind: "photo", url: look.background.kind === "photo" ? look.background.url : "" } : { kind: "color", color: v } })
                  }
                />
                {look.background.kind === "photo" ? (
                  <div className="mt-2">
                    <ImageSlot kind="background" url={look.background.url} onChange={(url) => patchLook({ background: { kind: "photo", url } })} tr={tr} size={72} />
                  </div>
                ) : null}
              </Field>
              <Field label={tr("admin_home_v2_header_color")} hint={tr("admin_home_v2_header_hint")}>
                <div className="flex flex-wrap items-center gap-2" data-admin-home-v2-header-color>
                  <span className="inline-block h-6 w-6 shrink-0 rounded-ui-rect border border-sam-border" style={{ background: homeV2HeaderColor(look) }} aria-hidden />
                  <span className="sam-text-body tabular-nums">{homeV2HeaderColor(look)}</span>
                  <AdminChipButton role="radio" aria-checked={!look.headerColor} selected={!look.headerColor} onClick={() => patchLook({ headerColor: "" })}>
                    {tr("admin_home_v2_header_auto")}
                  </AdminChipButton>
                  <label className="inline-flex items-center gap-1.5 sam-text-body">
                    <input
                      type="color"
                      value={homeV2HeaderColor(look)}
                      onChange={(e) => patchLook({ headerColor: e.target.value.toUpperCase() })}
                      aria-label={tr("admin_home_v2_header_pick")}
                    />
                    {tr("admin_home_v2_header_pick")}
                  </label>
                </div>
              </Field>
              <Field label={tr("admin_home_v2_bg_motion")}>
                <Seg value={look.backgroundMotion} options={HOME_V2_BG_MOTIONS.map((m) => ({ value: m, label: tr(BG_MOTION_LABEL[m]) }))} onChange={(v) => patchLook({ backgroundMotion: v })} />
                {look.backgroundMotion !== "none" && look.backgroundMotion !== "icons" ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="sam-text-helper text-sam-muted">{tr("admin_home_v2_motion_amount")}</span>
                    <Seg value={look.motionAmount} options={HOME_V2_MOTION_AMOUNTS.map((m) => ({ value: m, label: tr(AMOUNT_LABEL[m]) }))} onChange={(v) => patchLook({ motionAmount: v })} />
                  </div>
                ) : null}
              </Field>
              <Field label={tr("admin_home_v2_person")} hint={tr("admin_home_v2_person_hint")}>
                <ImageSlot kind="person" url={look.personImageUrl} onChange={(url) => patchLook({ personImageUrl: url })} tr={tr} size={72} />
              </Field>
              <Field label={tr("admin_home_v2_icons")} hint={tr("admin_home_v2_icons_hint")}>
                <div className="grid gap-2 sm:grid-cols-2">
                  {HOME_V2_ICON_SLOTS.map((slot) => (
                    <div key={slot} className="flex items-center gap-2">
                      <span className="w-16 shrink-0 sam-text-body">{tr(ICON_LABEL[slot])}</span>
                      <ImageSlot
                        kind="icon"
                        testId={`icon-${slot}`}
                        url={look.iconImages[slot]}
                        onChange={(url) => patchLook({ iconImages: { ...look.iconImages, [slot]: url } })}
                        tr={tr}
                        size={40}
                      />
                    </div>
                  ))}
                </div>
              </Field>
              <Field label={tr("admin_home_v2_icon_motion")}>
                <Seg value={look.iconMotion} options={HOME_V2_ICON_MOTIONS.map((m) => ({ value: m, label: tr(ICON_MOTION_LABEL[m]) }))} onChange={(v) => patchLook({ iconMotion: v })} />
                <label className="mt-2 inline-flex items-center gap-1.5 sam-text-body">
                  <input type="checkbox" checked={look.marketHighlight} onChange={(e) => patchLook({ marketHighlight: e.target.checked })} />
                  {tr("admin_home_v2_market_highlight")}
                </label>
              </Field>
              <Field label={tr("admin_home_v2_copy_title")} hint={tr("admin_home_v2_copy_hint")}>
                <TextPair tr={tr} value={look.title} max={HOME_V2_TITLE_MAX} onChange={(v) => patchLook({ title: v })} />
              </Field>
              <Field label={tr("admin_home_v2_copy_subtitle")}>
                <TextPair tr={tr} value={look.subtitle} max={HOME_V2_SUBTITLE_MAX} onChange={(v) => patchLook({ subtitle: v })} />
              </Field>
              <Field label={tr("admin_home_v2_sell")} hint={tr("admin_home_v2_sell_hint")}>
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="w-16 shrink-0 sam-text-helper text-sam-muted">{tr("admin_home_v2_sell_image")}</span>
                    <Seg value={look.sellTab.image} options={HOME_V2_SELL_IMAGES.map((m) => ({ value: m, label: tr(SELL_IMAGE_LABEL[m]) }))} onChange={(v) => patchSell({ image: v })} />
                  </div>
                  {look.sellTab.image === "custom" ? <ImageSlot kind="sell" url={look.sellTab.imageUrl} onChange={(url) => patchSell({ imageUrl: url })} tr={tr} size={40} /> : null}
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="w-16 shrink-0 sam-text-helper text-sam-muted">{tr("admin_home_v2_sell_color")}</span>
                    <Seg value={look.sellTab.color} options={HOME_V2_SELL_COLORS.map((c) => ({ value: c, label: tr(SELL_COLOR_LABEL[c]) }))} onChange={(v) => patchSell({ color: v })} />
                  </div>
                  <div>
                    <span className="sam-text-helper text-sam-muted">{tr("admin_home_v2_sell_text")}</span>
                    <TextPair tr={tr} value={look.sellTab.text} max={HOME_V2_SELL_TEXT_MAX} onChange={(v) => patchSell({ text: v })} />
                  </div>
                </div>
              </Field>
            </div>
            <div className="shrink-0">
              <div className="mb-1 sam-text-body font-semibold">
                {tr("admin_home_design_preview")} · {tr(PRESET_LABEL[editing])}
              </div>
              <LivePreview draft={draft} preset={editing} tr={tr} />
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
