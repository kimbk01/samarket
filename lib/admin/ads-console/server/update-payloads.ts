/**
 * 광고 폼 값 → 기존 만들기·수정 API 본문 (설계 plan-v4 §6-3 · §6-5) — 순수 함수 (시험 공용).
 * 업무 규칙(기간·연결·자리 수·규격 검사)은 여기서 다시 만들지 않는다: 기존 API 가 받는 모양으로만 옮긴다.
 * 시간: 폼 = PHT 벽시계 `YYYY-MM-DDTHH:mm` → API = UTC ISO.
 */
import { emptyHomeText } from "@/lib/home/home-layout-contract";
import {
  adsFormAudienceIds,
  type AdsFormField,
  type AdsFormIntent,
  type AdsFormLink,
  type AdsFormSpotPreset,
  type AdsFormValues,
} from "@/lib/admin/ads-console/new-kinds";

/* ───────── 시간 ───────── */

const PHT_OFFSET_MS = 8 * 60 * 60 * 1000;

/** PHT 벽시계 → UTC ISO (빈 값·틀린 값 = null) */
export function phtLocalToIso(local: string | null | undefined): string | null {
  const v = String(local ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
  const ms = Date.parse(`${v}:00+08:00`);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** UTC ISO → PHT 벽시계 (빈 값 = "") */
export function isoToPhtLocal(iso: string | null | undefined): string {
  const ms = Date.parse(String(iso ?? ""));
  if (!Number.isFinite(ms)) return "";
  return new Date(ms + PHT_OFFSET_MS).toISOString().slice(0, 16);
}

/** 저장 의도별 시작 시각: 노출 시작 + 시작 비움 = 지금 · 그 밖 = 입력값 */
export function adsFormStartIso(v: Pick<AdsFormValues, "startAt">, intent: AdsFormIntent, nowIso: string): string | null {
  const start = phtLocalToIso(v.startAt);
  if (intent === "start" && (!start || Date.parse(start) > Date.parse(nowIso))) return nowIso;
  return start;
}

/* ───────── 연결 ───────── */

/** 피드 배너 연결 → `destinationType/Id/Url` (`normalizeFeedAdDestination` 이 받는 모양) */
export function feedDestinationBody(link: AdsFormLink): { destinationType: string; destinationId: string; destinationUrl: string } {
  const value = link.value.trim();
  switch (link.type) {
    case "none":
      return { destinationType: "none", destinationId: "", destinationUrl: "" };
    case "internal_page":
    case "external_url":
      return { destinationType: link.type, destinationId: "", destinationUrl: value };
    default:
      return { destinationType: link.type, destinationId: value, destinationUrl: "" };
  }
}

/** 앱 경로·주소 한 줄 (홈 배너·내정보 배너·인트로·DIPICK `ctaHref`) */
export function linkHref(link: AdsFormLink): string | null {
  if (link.type === "none") return null;
  const value = link.value.trim();
  if (!value) return null;
  if (link.type === "store") return `/stores/${encodeURIComponent(value)}`;
  return value;
}

/** 팝업·당겨서 새로고침 연결 → `ctaType/ctaTarget/externalUrl` */
export function popupCtaBody(link: AdsFormLink): { ctaType: string; ctaTarget: string; externalUrl: string | null } {
  const value = link.value.trim();
  if (link.type === "external_url") return { ctaType: "external_url", ctaTarget: value, externalUrl: value };
  if (link.type === "none") return { ctaType: "internal_page", ctaTarget: "", externalUrl: null };
  return { ctaType: link.type, ctaTarget: value, externalUrl: null };
}

/* ───────── 피드 배너 (운영) ───────── */

export function feedCreateBody(
  domain: "community" | "trade",
  preset: AdsFormSpotPreset,
  v: AdsFormValues,
  intent: AdsFormIntent,
  nowIso: string
): Record<string, unknown> {
  const placement = preset.feedPlacement ?? (domain === "trade" ? "TRADE_HOME" : "COMMUNITY_HOME");
  return {
    name: v.name.trim(),
    domain,
    placement,
    targetCategoryId: placement === "TRADE_CATEGORY" ? v.targetCategoryId.trim() : "",
    targetTopicSlug: placement === "COMMUNITY_TOPIC" ? v.targetTopicSlug.trim() : "",
    status: intent === "draft" ? "draft" : "active",
    startAt: adsFormStartIso(v, intent, nowIso) ?? "",
    endAt: phtLocalToIso(v.endAt) ?? "",
    ...feedDestinationBody(v.link),
    slides: v.image.mainUrl ? [feedSlide(domain, v)] : [],
  };
}

function feedSlide(domain: "community" | "trade", v: AdsFormValues) {
  return {
    sortOrder: 1,
    imageUrl: v.image.mainUrl ?? "",
    // 넓은 화면용은 정보공유만 (선택) · 띠 위치는 D 의 저장 칸 `image_wide_anchor`
    imageUrlWide: domain === "community" ? (v.image.wideUrl ?? "") : "",
    wideAnchor: domain === "community" ? (v.image.wideAnchor ?? "center") : undefined,
    altText: v.name.trim(),
    headline: "",
  };
}

/** 운영 피드 배너 수정 — 바뀐 칸만 (`PATCH /api/admin/feed-ads/[id]` · `planFeedAdCampaignPatch`) */
export function feedPatchBody(domain: "community" | "trade", v: AdsFormValues, changed: readonly AdsFormField[]): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (changed.includes("name")) body.name = v.name.trim();
  if (changed.includes("period")) {
    body.startAt = phtLocalToIso(v.startAt);
    body.endAt = phtLocalToIso(v.endAt);
  }
  if (changed.includes("link")) Object.assign(body, feedDestinationBody(v.link));
  if (changed.includes("image")) body.slides = [feedSlide(domain, v)];
  return body;
}

/* ───────── 피드 배너 (회원 신청) — 그림·연결·기간 ───────── */

/**
 * 회원 광고 기간 수정 = 끝나는 날 늦추기만 (기존 보상 연장 경로 `extend_compensation`).
 * 시작을 바꾸거나 끝을 당기면 막는다 (돈 낸 기간을 줄이는 길은 「종료」).
 */
export function memberExtendDays(
  before: { startAt: string; endAt: string },
  after: { startAt: string; endAt: string }
): { ok: true; days: number } | { ok: false; error: "member_start_locked" | "member_end_shorten" | "end_required" } {
  if (before.startAt !== after.startAt) return { ok: false, error: "member_start_locked" };
  const b = Date.parse(phtLocalToIso(before.endAt) ?? "");
  const a = Date.parse(phtLocalToIso(after.endAt) ?? "");
  if (!Number.isFinite(a)) return { ok: false, error: "end_required" };
  if (!Number.isFinite(b) || a <= b) return { ok: false, error: "member_end_shorten" };
  return { ok: true, days: Math.ceil((a - b) / 86_400_000) };
}

/** 회원 신청 수정 호출 목록 (`PATCH /api/admin/feed-ad-requests/[id]` action 들) */
export function feedMemberPatchBodies(
  before: AdsFormValues,
  v: AdsFormValues,
  changed: readonly AdsFormField[],
  reason: string
): { ok: true; bodies: Record<string, unknown>[] } | { ok: false; error: string } {
  const bodies: Record<string, unknown>[] = [];
  if (changed.includes("image")) {
    if (v.image.mainUrl && v.image.mainUrl !== before.image.mainUrl) {
      bodies.push({ action: "replace_creative", imageUrl: v.image.mainUrl, sortOrder: 1, altText: "", headline: "" });
    }
    if (v.image.wideUrl && v.image.wideUrl !== before.image.wideUrl) {
      bodies.push({ action: "replace_creative", imageUrl: v.image.wideUrl, sortOrder: 1, creativeKind: "wide" });
    }
  }
  if (changed.includes("link")) bodies.push({ action: "update", ...feedDestinationBody(v.link) });
  if (changed.includes("period")) {
    const ext = memberExtendDays(before, v);
    if (!ext.ok) return { ok: false, error: ext.error };
    bodies.push({ action: "extend_compensation", requestedDays: ext.days, reason, fault: "operator" });
  }
  return { ok: true, bodies };
}

/* ───────── DIPICK 배너 ───────── */

export function deliveryCreateBody(preset: AdsFormSpotPreset, v: AdsFormValues, intent: AdsFormIntent, nowIso: string, reason: string | null) {
  const store = v.link.type === "store" && v.link.storeId ? v.link : null;
  return {
    product: "banner",
    reason: reason ?? undefined,
    inventoryKey: preset.inventoryKey ?? "STORES_HOME_HERO",
    startAt: adsFormStartIso(v, intent, nowIso) ?? "",
    endAt: phtLocalToIso(v.endAt) ?? "",
    assetPath: v.image.mainUrl ?? "",
    sourceWidth: Number(v.image.width ?? 0),
    sourceHeight: Number(v.image.height ?? 0),
    headline: v.headline.trim() || v.name.trim() || null,
    subcopy: null,
    title: v.name.trim() || null,
    ctaHref: linkHref(v.link) ?? "/stores",
    ...(store ? { destinationStoreId: store.storeId, destinationStoreSlug: store.value.trim(), ctaType: "store_detail" } : {}),
    ...(preset.inventoryKey === "STORES_CATEGORY_TOP" ? { browsePrimarySlug: v.browsePrimarySlug.trim() || null } : {}),
  };
}

/**
 * DIPICK 수정 = 기존 PATCH 의 op 하나씩 (판 번호 `expectedUpdatedAt` 은 부를 때마다 다시 읽는다).
 * 순서: 그림 → 연결 → 기간.
 */
export function deliveryPatchOps(
  productKind: "banner" | "store_sponsored",
  v: AdsFormValues,
  changed: readonly AdsFormField[],
  reason: string
): Record<string, unknown>[] {
  const ops: Record<string, unknown>[] = [];
  if (productKind === "banner" && (changed.includes("image") || changed.includes("headline"))) {
    ops.push({
      productKind,
      op: "replace_creative",
      assetPath: v.image.mainUrl ?? "",
      sourceWidth: Number(v.image.width ?? 0),
      sourceHeight: Number(v.image.height ?? 0),
      headline: v.headline.trim() || null,
      subcopy: null,
      reason,
    });
  }
  if (productKind === "banner" && changed.includes("link")) {
    // 앱 안 주소만 보낸다 — 매장 광고의 매장 3종 판정·주소 검사는 기존 writer(`adminUpdateBannerDestination`)
    ops.push({ productKind, op: "destination", ctaHref: linkHref(v.link), reason });
  }
  if (changed.includes("period")) {
    ops.push({ productKind, op: "schedule", startAt: phtLocalToIso(v.startAt) ?? "", endAt: phtLocalToIso(v.endAt) ?? "", reason });
  }
  return ops;
}

/* ───────── 팝업 · 당겨서 새로고침 ───────── */

/** 팝업·당김 칸 → `PATCH /api/admin/platform-popup-campaigns/[id]` 본문 (등록은 모든 칸, 수정은 바뀐 칸만) */
export function popupPatchBody(
  kind: "popup" | "ptr",
  v: AdsFormValues,
  changed: readonly AdsFormField[] | "all",
  priority: number | null
): Record<string, unknown> {
  const has = (f: AdsFormField) => changed === "all" || changed.includes(f);
  const body: Record<string, unknown> = {};
  if (has("name")) body.name = v.name.trim();
  if (has("surfaces")) body.surfaces = v.surfaces.length ? v.surfaces : ["GLOBAL"];
  if (has("period")) {
    body.startAt = phtLocalToIso(v.startAt);
    body.endAt = phtLocalToIso(v.endAt);
  }
  if (has("link")) Object.assign(body, popupCtaBody(v.link));
  if (kind === "popup") {
    if (has("popupText")) {
      body.title = v.title.trim() || null;
      body.body = v.body.trim() || null;
      body.ctaLabel = v.ctaLabel.trim() || null;
      body.ctaBgColor = v.ctaBgColor.trim() || null;
      body.ctaTextColor = v.ctaTextColor.trim() || null;
    }
    if (has("required")) body.queueClass = v.required ? "mandatory" : "optional";
  } else if (has("audience")) {
    body.audienceMode = v.audienceMode;
    body.audienceUserIds = v.audienceMode === "allowlist" ? adsFormAudienceIds(v.audienceUserIds) : [];
  }
  // 빈도 = 팝업·당겨서 새로고침 공통(광고 감사 2026-12-01 — 예전에는 팝업만 보내 당겨서 새로고침은 늘 「앱 실행당 1회」)
  if (has("frequency")) body.frequencyMode = v.frequencyMode;
  if (priority != null) body.priority = priority;
  return body;
}

/** 노출 시작·예약 = 기존 승인 경로 (`transition` action approve · activate/schedule) */
export function popupTransitionBody(intent: AdsFormIntent, reason: string): Record<string, unknown> | null {
  if (intent === "draft") return null;
  return intent === "start"
    ? { action: "approve", activate: true, reason }
    : { action: "approve", schedule: true, reason };
}

/* ───────── 인트로 ───────── */

export function introBody(
  v: AdsFormValues,
  intent: AdsFormIntent | null,
  changed: readonly AdsFormField[] | "all",
  nowIso: string,
  sortOrder: number | null
): Record<string, unknown> {
  const has = (f: AdsFormField) => changed === "all" || changed.includes(f);
  const body: Record<string, unknown> = {};
  if (has("name")) body.name = v.name.trim();
  if (has("introKind")) body.kind = v.introKind;
  // 광고 감사 2026-12-01: 「광고」 표기 = 어드민 켬/끔(마스터 SSOT §1, 기본 켬) · 종류 「광고」는 켬 고정(서버 ad_label_required)
  // 예전: 종류에 묶여 이벤트·공지는 늘 꺼짐 — 운영 쿠폰 소재(이벤트 + 표기 켬)와 같은 값을 콘솔에서 만들 수 없었다
  if (has("introKind") || has("adLabel")) body.showAdLabel = v.introKind === "ad" ? true : v.showAdLabel;
  // 광고 감사 2026-12-01: 소재 언어(예전: 칸이 없어 새 등록·복사가 모두 「모든 언어」 → 한국어 그림이 영어 사용자에게)
  if (has("locale")) body.locale = v.locale;
  if (has("background")) body.backgroundColor = v.backgroundColor.trim().toUpperCase();
  if (has("seconds")) body.durationMs = Math.round(v.durationSec) * 1000;
  if (has("link")) body.ctaHref = linkHref(v.link);
  if (has("period")) {
    body.startAt = intent ? adsFormStartIso(v, intent, nowIso) : phtLocalToIso(v.startAt);
    body.endAt = phtLocalToIso(v.endAt);
  }
  // 초안 = 꺼짐(paused) · 노출 시작/예약 = 켜짐 (시작 시각이 미래면 예약)
  if (intent) body.status = intent === "draft" ? "paused" : "active";
  if (sortOrder != null) body.sortOrder = sortOrder;
  return body;
}

/* ───────── 홈 배너 ───────── */

export type HomeBannerLike = {
  id: string;
  imageUrl: string;
  ratio: string;
  title: { ko: string; en: string };
  titleMarked: { ko: string; en: string };
  body: { ko: string; en: string };
  href: string;
  visible: boolean;
  startsAt: string;
  endsAt: string;
} & Record<string, unknown>;

/**
 * 홈 배너 하나를 폼 값으로 고친다 (나머지 칸 — 크기·위치·대상·칩 — 은 그대로).
 * 문구는 지금 언어 칸에 넣는다 (다른 언어 칸이 비어 있으면 같은 글).
 */
export function applyHomeBannerValues<T extends HomeBannerLike>(
  b: T,
  v: AdsFormValues,
  changed: readonly AdsFormField[] | "all",
  lang: "ko" | "en",
  intent: AdsFormIntent | null,
  nowIso: string
): T {
  const has = (f: AdsFormField) => changed === "all" || changed.includes(f);
  const next: T = { ...b };
  const other = lang === "ko" ? "en" : "ko";
  if (has("image") && v.image.mainUrl) next.imageUrl = v.image.mainUrl;
  if (has("ratio")) next.ratio = v.ratio;
  if (has("copy")) {
    const title = v.title.trim();
    const body = v.body.trim();
    next.title = { ...b.title, [lang]: title, ...(b.title[other] ? {} : { [other]: title }) };
    next.titleMarked = emptyHomeText();
    next.body = { ...b.body, [lang]: body, ...(b.body[other] ? {} : { [other]: body }) };
  }
  if (has("link")) next.href = linkHref(v.link) ?? "";
  if (has("period")) {
    next.startsAt = (intent ? adsFormStartIso(v, intent, nowIso) : phtLocalToIso(v.startAt)) ?? "";
    next.endsAt = phtLocalToIso(v.endAt) ?? "";
  }
  if (intent) next.visible = intent !== "draft";
  return next;
}

/** 맨 앞 = 배열 처음 · 맨 뒤 = 끝 */
export function insertHomeBanner<T>(list: readonly T[], banner: T, pos: "first" | "last"): T[] {
  return pos === "first" ? [banner, ...list] : [...list, banner];
}

/* ───────── 내정보 배너 ───────── */

export function myBannerBody(
  v: AdsFormValues,
  changed: readonly AdsFormField[] | "all",
  intent: AdsFormIntent | null,
  nowIso: string,
  priority: number | null
): Record<string, unknown> {
  const has = (f: AdsFormField) => changed === "all" || changed.includes(f);
  const body: Record<string, unknown> = {};
  if (has("name") || has("copy")) {
    body.title = (v.title.trim() || v.name.trim());
    body.description = v.body.trim();
  }
  if (has("name")) body.adminMemo = v.name.trim();
  if (has("image")) {
    body.imageUrl = v.image.mainUrl ?? "";
    body.mobileImageUrl = v.image.mainUrl ?? "";
  }
  if (has("link")) body.targetUrl = linkHref(v.link) ?? "";
  if (has("period")) {
    body.startAt = (intent ? adsFormStartIso(v, intent, nowIso) : phtLocalToIso(v.startAt)) ?? "";
    body.endAt = phtLocalToIso(v.endAt) ?? "";
  }
  if (intent) body.status = intent === "draft" ? "draft" : "active";
  if (priority != null) body.priority = priority;
  return body;
}

/* ───────── 이벤트 배너 (상단 큰 그림) ───────── */

/** 수정할 이벤트 배너의 지금 저장값 (배포 표 행) */
export type EventHeroOriginal = { enabled: boolean; config: Record<string, unknown> };

/**
 * `PUT /api/admin/platform-events/[eventId]/distribution` — 배너 채널만 저장 (`onlyChannels`).
 * - 기간(startAt·endAt)은 쓰지 않는다: 앱은 이벤트 자기 기간으로만 거른다(`loadActiveEventHeroBanners`).
 * - 등록: 노출 시작 = 켜기 · 초안 = 꺼진 채 저장.
 * - 수정: 원래 저장값 위에 바뀐 칸만 덮는다(위치·다른 값 보존) · 켜짐/꺼짐은 그대로 (일시중지한 배너를 다시 켜지 않음).
 */
export function eventHeroBody(
  v: AdsFormValues,
  mode: { intent: AdsFormIntent } | { changed: readonly AdsFormField[]; original: EventHeroOriginal }
): Record<string, unknown> {
  const headline = v.title.trim() || v.name.trim();
  let enabled: boolean;
  let banner: Record<string, unknown>;
  if ("intent" in mode) {
    enabled = mode.intent !== "draft";
    banner = {
      presentation: "HERO_BANNER",
      placement: v.eventPlacement,
      imageUrl: v.image.mainUrl ?? "",
      headline,
      name: v.name.trim(),
    };
  } else {
    const has = (f: AdsFormField) => mode.changed.includes(f);
    enabled = mode.original.enabled;
    banner = { ...mode.original.config, presentation: "HERO_BANNER" };
    if (has("image")) banner.imageUrl = v.image.mainUrl ?? "";
    if (has("name")) {
      banner.name = v.name.trim();
      banner.headline = headline;
    }
    if (has("eventPlacement")) banner.placement = v.eventPlacement;
  }
  return {
    toggles: { popup: false, banner: enabled, push: false, bell: false },
    onlyChannels: ["banner"],
    banner,
  };
}
