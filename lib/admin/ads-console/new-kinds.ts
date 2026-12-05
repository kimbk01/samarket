/**
 * 광고 등록·수정·복사 폼 하나 (설계 plan-v4 §5-1 · §6-3 · §6-5) — 순수 모델 (화면·서버·시험 공용).
 *
 * - 등록: 자리(spot)를 먼저 고르면 그 자리의 폼 종류(form kind)가 정해지고, 폼 칸은 `adsFormFieldsFor` 가 정한다.
 * - 수정: 상세 `?edit=1` — 같은 폼을 수정 모드로. 고칠 수 있는 칸은 `adsFormEditableFields` (회원·매장 돈 낸 광고 제한).
 * - 복사: `/admin/advertising/new?copyFrom=<kind>:<id>` — 원본 값을 채우고 이름 + 「 복사본」, 기간 비움, 기본 저장 = 초안.
 * - 저장은 서버(`lib/admin/ads-console/server/update-*.ts`)가 종류마다 **기존** 만들기·수정 경로를 그대로 부른다.
 * 이벤트 인라인 피드 배너(feed_event)는 고객 화면에 나오지 않아 등록 종류에서 뺀다 (결함 7-11).
 */
import type { AdsConsoleAdvertiserClass, AdsConsoleKind } from "@/lib/admin/ads-console/types";
import { LAUNCH_INTRO_DEFAULT_TEXT_COLOR } from "@/lib/admin/platform/platform-launch-default-colors";
import { normalizePlatformPopupCta } from "@/lib/platform-popup/cta";
import { checkPopupCopyLengths } from "@/lib/platform-popup/creative-size-spec";
import { normalizeAudienceUserIds } from "@/lib/platform-popup/ptr-reveal-audience";

/* ───────── 폼 종류 ───────── */

/** 등록 폼 종류 (운영 광고) */
export type AdsFormCreateKind =
  | "feed_community"
  | "feed_trade"
  | "delivery_banner"
  | "popup"
  | "ptr"
  | "intro"
  | "home_banner"
  | "my_banner"
  | "event_hero";

/** 수정만 되는 종류 (돈 낸 광고) */
export type AdsFormEditOnlyKind = "feed_member" | "promotion" | "delivery_sponsored";

export type AdsFormKind = AdsFormCreateKind | AdsFormEditOnlyKind;

export const ADS_FORM_CREATE_KINDS: readonly AdsFormCreateKind[] = [
  "feed_community",
  "feed_trade",
  "delivery_banner",
  "popup",
  "ptr",
  "intro",
  "home_banner",
  "my_banner",
  "event_hero",
] as const;

export function isAdsFormCreateKind(v: unknown): v is AdsFormCreateKind {
  return typeof v === "string" && (ADS_FORM_CREATE_KINDS as readonly string[]).includes(v);
}

/* ───────── 자리 → 폼 ───────── */

/** 자리 하나가 폼에 주는 고정 값 (자리 키는 C 의 자리 목록 `placement-registry.ts` 키) */
export type AdsFormSpotPreset = {
  formKind: AdsFormCreateKind;
  /** 피드 배너 위치 (COMMUNITY_HOME · COMMUNITY_TOPIC · TRADE_HOME · TRADE_CATEGORY) */
  feedPlacement?: "COMMUNITY_HOME" | "COMMUNITY_TOPIC" | "TRADE_HOME" | "TRADE_CATEGORY";
  /** DIPICK 자리 (`ADMIN_FIRST_PARTY_BANNER_INVENTORY_KEYS`) */
  inventoryKey?: "STORES_HOME_HERO" | "STORES_HOME_INLINE_1" | "STORES_CATEGORY_TOP" | "STORES_SEARCH_TOP";
};

/**
 * 자리 키(C 자리 목록) → 폼. 여기 없는 자리(상위노출·매장 홍보 등 운영 등록이 없는 자리)는 등록 카드에서 흐리게 둔다.
 * 검색 상단 = 운영 광고만 · 매장 연결 필수 (디픽 감사 2026-12-05 A5).
 * 키는 대소문자·`-`/`_` 차이를 무시하고 비교한다.
 */
const SPOT_PRESETS: Readonly<Record<string, AdsFormSpotPreset>> = {
  community_feed_all: { formKind: "feed_community", feedPlacement: "COMMUNITY_HOME" },
  community_feed_topic: { formKind: "feed_community", feedPlacement: "COMMUNITY_TOPIC" },
  trade_feed_home: { formKind: "feed_trade", feedPlacement: "TRADE_HOME" },
  trade_feed_category: { formKind: "feed_trade", feedPlacement: "TRADE_CATEGORY" },
  dipick_home_hero: { formKind: "delivery_banner", inventoryKey: "STORES_HOME_HERO" },
  dipick_home_middle: { formKind: "delivery_banner", inventoryKey: "STORES_HOME_INLINE_1" },
  dipick_category_top: { formKind: "delivery_banner", inventoryKey: "STORES_CATEGORY_TOP" },
  dipick_search_top: { formKind: "delivery_banner", inventoryKey: "STORES_SEARCH_TOP" },
  app_popup: { formKind: "popup" },
  app_ptr: { formKind: "ptr" },
  app_intro: { formKind: "intro" },
  app_home_banner: { formKind: "home_banner" },
  app_my_banner: { formKind: "my_banner" },
  app_event_banner: { formKind: "event_hero" },
};

/** 자리 키의 다른 이름 (원장 위치 키·옛 등록 주소 종류) → 위 키 */
const SPOT_ALIASES: Readonly<Record<string, string>> = {
  community_home: "community_feed_all",
  community_topic: "community_feed_topic",
  trade_home: "trade_feed_home",
  trade_category: "trade_feed_category",
  stores_home_hero: "dipick_home_hero",
  stores_home_inline_1: "dipick_home_middle",
  stores_category_top: "dipick_category_top",
  stores_search_top: "dipick_search_top",
  feed_community: "community_feed_all",
  feed_trade: "trade_feed_home",
  delivery_banner: "dipick_home_hero",
  popup: "app_popup",
  popup_admin: "app_popup",
  ptr: "app_ptr",
  intro: "app_intro",
  home_banner: "app_home_banner",
  my_banner: "app_my_banner",
  event_banner: "app_event_banner",
  event_hero: "app_event_banner",
};

function normSpotKey(key: string): string {
  return String(key ?? "").trim().toLowerCase().replace(/-/g, "_");
}

export function adsFormSpotPreset(spotKey: string | null | undefined): AdsFormSpotPreset | null {
  const k = normSpotKey(spotKey ?? "");
  return SPOT_PRESETS[k] ?? SPOT_PRESETS[SPOT_ALIASES[k] ?? ""] ?? null;
}

/** 폼 종류 → 기본 자리 키 (복사·옛 주소에서 자리를 모를 때) */
export function adsFormDefaultSpotKey(kind: AdsFormCreateKind, hint?: { feedPlacement?: string | null; inventoryKey?: string | null }): string {
  const entries = Object.entries(SPOT_PRESETS) as Array<[string, AdsFormSpotPreset]>;
  const exact = entries.find(
    ([, p]) =>
      p.formKind === kind &&
      (hint?.feedPlacement ? p.feedPlacement === hint.feedPlacement : true) &&
      (hint?.inventoryKey ? p.inventoryKey === hint.inventoryKey : true)
  );
  return (exact ?? entries.find(([, p]) => p.formKind === kind))![0];
}

/** 옛 등록 주소 `/admin/advertising/new/<slug>` → 자리 키 (끊긴 링크 0) */
export function adsFormSpotFromLegacySlug(slug: string | null | undefined): string | null {
  const k = SPOT_ALIASES[normSpotKey(slug ?? "")];
  return k && SPOT_PRESETS[k] ? k : null;
}

/** 자리 키 정규화 (별명 → 자리 목록 키) — 없는 자리 = null */
export function adsFormCanonicalSpotKey(spotKey: string | null | undefined): string | null {
  const k = normSpotKey(spotKey ?? "");
  if (SPOT_PRESETS[k]) return k;
  const a = SPOT_ALIASES[k];
  return a && SPOT_PRESETS[a] ? a : null;
}

/** 상세 종류(원장) → 폼 종류. 폼이 없는 종류(운영 매장 팝업 신청 · 이벤트 인라인)는 null. */
export function adsFormKindOfConsoleKind(
  kind: AdsConsoleKind,
  ctx: { domain?: string | null } = {}
): AdsFormKind | null {
  switch (kind) {
    case "feed_admin":
      return ctx.domain === "trade" ? "feed_trade" : "feed_community";
    case "feed_member":
      return "feed_member";
    case "trade_promotion":
    case "community_promotion":
      return "promotion";
    case "delivery_banner":
      return "delivery_banner";
    case "delivery_sponsored":
      return "delivery_sponsored";
    case "popup_admin":
      return "popup";
    case "ptr":
      return "ptr";
    case "intro":
      return "intro";
    case "home_banner":
      return "home_banner";
    case "my_banner":
      return "my_banner";
    case "event_hero":
      return "event_hero";
    default:
      // popup_owner(매장 팝업) · feed_event(이벤트 인라인 — 고객 화면에 안 나옴, 7-11)
      return null;
  }
}

/* ───────── 칸 ───────── */

export type AdsFormField =
  | "name"
  | "image"
  | "logo"
  | "link"
  | "period"
  | "order"
  | "topic"
  | "category"
  | "dipickCategory"
  | "headline"
  | "surfaces"
  | "popupText"
  | "frequency"
  | "required"
  | "audience"
  | "introKind"
  /** 인트로 소재 언어(모든 언어·한국어·영어) — 광고 감사 2026-12-01 */
  | "locale"
  /** 인트로 「광고」 표기 켬/끔 — 마스터 SSOT §1 (종류 「광고」는 켬 고정) */
  | "adLabel"
  | "background"
  | "seconds"
  | "ratio"
  | "copy"
  | "event"
  | "eventPlacement";

/** 폼 종류별 칸 (설계 6-5 표 「폼에만 나오는 칸」 + 공통 이름·그림·연결·기간·순서) */
const FIELDS: Readonly<Record<AdsFormKind, readonly AdsFormField[]>> = {
  feed_community: ["name", "topic", "image", "link", "period"],
  feed_trade: ["name", "category", "image", "link", "period"],
  delivery_banner: ["name", "dipickCategory", "image", "headline", "link", "period"],
  popup: ["name", "surfaces", "image", "popupText", "link", "frequency", "required", "period", "order"],
  // 광고 감사 2026-12-01: 당겨서 새로고침 빈도 칸(PTR SSOT §2 관리자 기능) · 인트로 언어·「광고」 표기 칸
  ptr: ["name", "surfaces", "image", "logo", "link", "audience", "frequency", "period", "order"],
  intro: ["name", "introKind", "locale", "adLabel", "image", "background", "seconds", "link", "period", "order"],
  // 홈 배너는 이름 칸이 없다 (홈 구성 저장값에 이름 없음 — 제목이 이름)
  home_banner: ["ratio", "image", "copy", "link", "period", "order"],
  my_banner: ["name", "image", "copy", "link", "period", "order"],
  // 이벤트 배너 = 이벤트 자기 기간 동안 나온다 (앱이 배너 기간을 읽지 않음) — 기간 칸 없음 · 위치(마켓 홈·정보공유 위)는 고른다
  event_hero: ["name", "event", "eventPlacement", "image"],
  // 수정 전용 — 회원 피드 배너: 그림·연결·기간 / 상위노출: 기간 / 매장 홍보: 기간 (설계 plan.html v3 §5-2)
  feed_member: ["image", "link", "period"],
  promotion: ["period"],
  delivery_sponsored: ["period"],
};

/**
 * 칸 목록. 자리 고정 값이 주는 칸만 더한다:
 * 피드 배너 주제·카테고리 칸은 주제·카테고리 자리에서만, DIPICK 업종 칸은 업종 상단 자리에서만.
 */
export function adsFormFieldsFor(kind: AdsFormKind, preset?: AdsFormSpotPreset | null): AdsFormField[] {
  return FIELDS[kind].filter((f) => {
    if (f === "topic") return preset?.feedPlacement === "COMMUNITY_TOPIC";
    if (f === "category") return preset?.feedPlacement === "TRADE_CATEGORY";
    if (f === "dipickCategory") return preset?.inventoryKey === "STORES_CATEGORY_TOP";
    return true;
  });
}

/**
 * 수정 모드에서 고칠 수 있는 칸. 운영 광고 = 폼 칸 전부(이름 포함).
 * 회원·매장이 돈 낸 광고 = 설계 표 칸만: 피드 배너 회원 신청 = 그림·연결·기간 · 상위노출·매장 홍보 = 기간.
 */
export function adsFormEditableFields(
  kind: AdsFormKind,
  advertiserClass: AdsConsoleAdvertiserClass,
  preset?: AdsFormSpotPreset | null
): AdsFormField[] {
  const all = adsFormFieldsFor(kind, preset);
  if (kind === "feed_member") return all.filter((f) => f === "image" || f === "link" || f === "period");
  if (kind === "promotion" || kind === "delivery_sponsored") return all.filter((f) => f === "period");
  // 매장이 산 DIPICK 배너: 나오는 곳·순서는 결제와 묶여 있어 고치지 않는다 (그림·연결·기간)
  if (kind === "delivery_banner" && advertiserClass === "store") {
    return all.filter((f) => f === "image" || f === "headline" || f === "link" || f === "period");
  }
  // 등록할 때만 정하는 칸 (수정 경로가 받지 않음): 순서는 자리·순서 화면에서, 이벤트·DIPICK 업종은 새로 등록
  const createOnly: AdsFormField[] = ["order", "event", "dipickCategory", "topic", "category"];
  // 인트로 그림은 기존 수정 경로가 받지 않는다 (그림을 바꾸려면 복사해서 새로 등록)
  if (kind === "intro") createOnly.push("image");
  return all.filter((f) => !createOnly.includes(f));
}

/* ───────── 값 ───────── */

export type AdsFormWideAnchor = "top" | "center" | "bottom";

export type AdsFormImage = {
  mainUrl: string | null;
  wideUrl?: string | null;
  wideAnchor?: AdsFormWideAnchor;
  /** 그림 원본 크기 (화면이 그림을 읽어 채움 — DIPICK 등록 규격 검사에 쓰임) */
  width?: number | null;
  height?: number | null;
};

export type AdsFormLinkType =
  | "none"
  | "community_post"
  | "trade_listing"
  | "store"
  | "internal_page"
  | "external_url";

export type AdsFormLink = {
  type: AdsFormLinkType;
  /** 글 id · 매장 slug · 앱 경로 · https 주소 */
  value: string;
  /** 매장을 고른 경우 매장 id·이름 (DIPICK 연결) */
  storeId?: string | null;
  storeName?: string | null;
};

export type AdsFormIntent = "start" | "schedule" | "draft";

/** 이벤트 배너 위치 (`EVENT_BANNER_PLACEMENTS` 와 같은 값) */
export type AdsFormEventPlacement = "TRADE_HOME" | "COMMUNITY_HOME";

export type AdsFormValues = {
  name: string;
  image: AdsFormImage;
  logo: AdsFormImage;
  link: AdsFormLink;
  /** PHT 벽시계 `YYYY-MM-DDTHH:mm` (비우면 정하지 않음) */
  startAt: string;
  endAt: string;
  order: "first" | "last";
  targetTopicSlug: string;
  targetCategoryId: string;
  browsePrimarySlug: string;
  headline: string;
  surfaces: string[];
  title: string;
  body: string;
  ctaLabel: string;
  ctaBgColor: string;
  ctaTextColor: string;
  frequencyMode: string;
  required: boolean;
  audienceMode: "all" | "allowlist";
  /** 지정 회원 id (줄·쉼표로 나눔) */
  audienceUserIds: string;
  introKind: "ad" | "event" | "notice";
  /** 인트로 소재 언어 */
  locale: "all" | "ko" | "en";
  /** 인트로 「광고」 표기 (종류 「광고」면 늘 켬) */
  showAdLabel: boolean;
  backgroundColor: string;
  durationSec: number;
  ratio: "1:1" | "4:3" | "3:4" | "16:9";
  eventId: string;
  eventPlacement: AdsFormEventPlacement;
};

export function emptyAdsFormValues(): AdsFormValues {
  return {
    name: "",
    image: { mainUrl: null, wideUrl: null, wideAnchor: "center" },
    logo: { mainUrl: null },
    link: { type: "internal_page", value: "" },
    startAt: "",
    endAt: "",
    order: "last",
    targetTopicSlug: "",
    targetCategoryId: "",
    browsePrimarySlug: "",
    headline: "",
    surfaces: ["GLOBAL"],
    title: "",
    body: "",
    ctaLabel: "",
    ctaBgColor: "",
    ctaTextColor: "",
    frequencyMode: "once_per_day",
    required: false,
    audienceMode: "all",
    audienceUserIds: "",
    introKind: "ad",
    locale: "all",
    showAdLabel: true,
    // 인트로 배경 기본 = 흰색 (저장 데이터 hex · 기본 색 모듈 값)
    backgroundColor: LAUNCH_INTRO_DEFAULT_TEXT_COLOR,
    durationSec: 2,
    ratio: "16:9",
    eventId: "",
    eventPlacement: "TRADE_HOME",
  };
}

/** 폼 종류별 처음 값 — 연결 기본: 정보공유 = 앱 화면, DIPICK = 매장 목록, 인트로·홈 배너 = 연결 없음 */
export function initialAdsFormValues(kind: AdsFormKind, preset?: AdsFormSpotPreset | null): AdsFormValues {
  const v = emptyAdsFormValues();
  if (kind === "delivery_banner") {
    v.link = isSearchTopPreset(preset) ? { type: "store", value: "" } : { type: "internal_page", value: "/stores" };
  }
  if (kind === "intro" || kind === "home_banner") v.link = { type: "none", value: "" };
  // 광고 감사 2026-12-01: 새 당겨서 새로고침 = 허용 목록 + 빈 목록(PTR SSOT §2 · hard-lock §1·§2 「Owner 승인 없이 전체 금지」).
  // 「전체」는 관리자가 직접 고른다.
  if (kind === "ptr") {
    v.audienceMode = "allowlist";
    // 새 당김 기본 빈도 = 서버 기본(앱 실행당 1번)과 같게 — 빈도 칸이 생기며 팝업 기본(하루 1번)이 따라오지 않게
    v.frequencyMode = "once_per_session";
  }
  return v;
}

/** 검색 상단 자리 — 검색 결과에 그 매장이 있을 때만 노출 → 연결 = 매장만 (디픽 감사 A5) */
export function isSearchTopPreset(preset: AdsFormSpotPreset | null | undefined): boolean {
  return preset?.inventoryKey === "STORES_SEARCH_TOP";
}

/** 자리별 연결 종류 (설계 6-5 「연결」) */
export function adsFormLinkTypesFor(kind: AdsFormKind, preset?: AdsFormSpotPreset | null): AdsFormLinkType[] {
  if (kind === "delivery_banner" && isSearchTopPreset(preset)) return ["store"];
  switch (kind) {
    case "feed_community":
    case "feed_member":
      // 정보공유만 「연결 없음(그림만)」 (Owner 12-01) — 회원 신청 마켓 배너는 서버가 막는다
      return ["community_post", "trade_listing", "store", "internal_page", "external_url", "none"];
    case "feed_trade":
      // 마켓 = 연결 필수
      return ["trade_listing", "community_post", "store", "internal_page", "external_url"];
    case "delivery_banner":
      // DIPICK = 앱 안 화면만 (매장 · 앱 화면)
      return ["store", "internal_page"];
    case "popup":
    case "ptr":
      return ["internal_page", "store", "community_post", "trade_listing", "external_url"];
    case "intro":
      return ["none", "internal_page", "external_url"];
    case "home_banner":
      return ["none", "internal_page"];
    case "my_banner":
      // 내정보 배너 = 앱 안 경로·이벤트만, 필수
      return ["internal_page"];
    default:
      return [];
  }
}

/**
 * 초안이 없는 종류 — 「초안 저장」 대신 「예약」 (복사 기본 저장도 예약 · 화면에 적는다).
 * 이벤트 배너 초안 = 꺼진 채 저장 (배너 채널 enabled=false · 목록에서 「재개」로 켠다).
 */
export function adsFormSupportsDraft(kind: AdsFormKind): boolean {
  return kind !== "delivery_banner";
}

/** 예약 저장이 되는 종류 = 기간 칸이 있는 종류 (이벤트 배너는 이벤트 기간을 따라 예약 없음) */
export function adsFormSupportsSchedule(kind: AdsFormKind): boolean {
  return FIELDS[kind].includes("period");
}

/** 복사 기본 저장 (설계 5-1 「초안」 · 초안 없는 종류는 예약 · 둘 다 없으면 노출 시작) */
export function adsFormCopyDefaultIntent(kind: AdsFormKind): AdsFormIntent {
  if (adsFormSupportsDraft(kind)) return "draft";
  return adsFormSupportsSchedule(kind) ? "schedule" : "start";
}

/* ───────── 검사 (화면 안내 — 실제 규칙은 서버의 기존 경로) ───────── */

export type AdsFormProblem =
  | "name_required"
  | "image_required"
  | "logo_required"
  | "link_required"
  /** 팝업·당김 버튼 연결이 팝업 연결 규칙(`normalizePlatformPopupCta`)에 맞지 않음 — 예: 메신저·어드민 경로 */
  | "link_invalid"
  /** 팝업 제목·본문·버튼 글이 서버 한도(60·160·24자)를 넘음 */
  | "text_too_long"
  /** 지정 회원 칸에 회원 ID 형식이 아닌 값 */
  | "audience_invalid"
  | "end_required"
  | "start_required"
  | "period_order"
  | "topic_required"
  | "category_required"
  | "event_required"
  | "surfaces_required"
  | "seconds_range"
  | "color_invalid"
  /** 검색 상단 = 매장 연결 필수 (디픽 감사 A5) */
  | "store_required";

const HEX = /^#[0-9A-Fa-f]{6}$/;

/** PHT 벽시계 → ms (비교만) */
function localMs(v: string): number {
  return v ? Date.parse(`${v}:00+08:00`) : NaN;
}

export function adsFormProblems(
  kind: AdsFormKind,
  v: AdsFormValues,
  intent: AdsFormIntent,
  fields: readonly AdsFormField[],
  preset?: AdsFormSpotPreset | null
): AdsFormProblem[] {
  const has = (f: AdsFormField) => fields.includes(f);
  const out: AdsFormProblem[] = [];
  if (isSearchTopPreset(preset) && has("link") && !(v.link.type === "store" && v.link.storeId)) out.push("store_required");
  if (has("name") && !v.name.trim()) out.push("name_required");
  if (has("image") && !v.image.mainUrl) out.push("image_required");
  if (has("logo") && !v.logo.mainUrl) out.push("logo_required");
  if (has("link") && v.link.type !== "none" && !v.link.value.trim()) out.push("link_required");
  if (has("link") && v.link.type === "none" && !adsFormLinkTypesFor(kind, preset).includes("none")) out.push("link_required");
  // 결함(2026-12-01): 팝업 버튼 연결이 규칙에 안 맞으면 만들기가 캠페인 행만 만든 뒤 내용 저장에서 거절돼
  // 그림·기간 없는 초안이 남았다 → 만들기 전에 같은 규칙으로 먼저 검사한다
  if (has("link") && (kind === "popup" || kind === "ptr") && v.link.type !== "none" && v.link.value.trim()) {
    const value = v.link.value.trim();
    const cta = normalizePlatformPopupCta(
      v.link.type === "external_url"
        ? { ctaType: "external_url", ctaTarget: value, externalUrl: value }
        : { ctaType: v.link.type, ctaTarget: value, externalUrl: null }
    );
    if (!cta.ok) out.push("link_invalid");
  }
  // 같은 결함: 서버 문구 한도·지정 회원 형식도 만들기 전에 같은 규칙으로 막는다(만든 뒤 거절 = 빈 초안)
  if (has("popupText") && !checkPopupCopyLengths({ title: v.title, body: v.body, ctaLabel: v.ctaLabel }).ok) {
    out.push("text_too_long");
  }
  if (has("audience") && v.audienceMode === "allowlist" && !normalizeAudienceUserIds(adsFormAudienceIds(v.audienceUserIds)).ok) {
    out.push("audience_invalid");
  }
  if (has("topic") && !v.targetTopicSlug.trim()) out.push("topic_required");
  if (has("category") && !v.targetCategoryId.trim()) out.push("category_required");
  if (has("event") && !v.eventId.trim()) out.push("event_required");
  if (has("surfaces") && v.surfaces.length === 0) out.push("surfaces_required");
  if (has("seconds") && !(v.durationSec >= 1 && v.durationSec <= 5)) out.push("seconds_range");
  if (has("background") && !HEX.test(v.backgroundColor.trim())) out.push("color_invalid");
  if (has("popupText") && ((v.ctaBgColor && !HEX.test(v.ctaBgColor)) || (v.ctaTextColor && !HEX.test(v.ctaTextColor)))) {
    out.push("color_invalid");
  }
  if (has("period") && intent !== "draft") {
    // 노출하는 저장(노출 시작·예약)은 종료일 필수 (운영 등록 규칙 3-1) · 예약은 시작도 필수
    if (!v.endAt) out.push("end_required");
    if (intent === "schedule" && !v.startAt) out.push("start_required");
  }
  if (has("period") && v.startAt && v.endAt && localMs(v.endAt) <= localMs(v.startAt)) out.push("period_order");
  return out;
}

/* ───────── 수정: 전 → 후 ───────── */

export type AdsFormChange = { field: AdsFormField; before: string; after: string };

function linkText(l: AdsFormLink): string {
  if (l.type === "none") return "";
  return `${l.type}:${l.storeName || l.value}`;
}

/** 칸 하나의 비교용 글 (확인창에 보이는 값) */
export function adsFormFieldText(field: AdsFormField, v: AdsFormValues): string {
  switch (field) {
    case "name":
      return v.name.trim();
    case "image":
      return [v.image.mainUrl ?? "", v.image.wideUrl ?? "", v.image.wideUrl ? "" : (v.image.wideAnchor ?? "center")].join(" ").trim();
    case "logo":
      return v.logo.mainUrl ?? "";
    case "link":
      return linkText(v.link);
    case "period":
      return `${v.startAt.replace("T", " ")} ~ ${v.endAt.replace("T", " ")}`.trim();
    case "order":
      return v.order;
    case "topic":
      return v.targetTopicSlug;
    case "category":
      return v.targetCategoryId;
    case "dipickCategory":
      return v.browsePrimarySlug;
    case "headline":
      return v.headline.trim();
    case "surfaces":
      return [...v.surfaces].sort().join(", ");
    case "popupText":
      return [v.title, v.body, v.ctaLabel, v.ctaBgColor, v.ctaTextColor].map((s) => s.trim()).join(" / ");
    case "frequency":
      return v.frequencyMode;
    case "required":
      return v.required ? "1" : "0";
    case "audience":
      return v.audienceMode === "all" ? "all" : `allowlist:${adsFormAudienceIds(v.audienceUserIds).join(",")}`;
    case "introKind":
      return v.introKind;
    case "locale":
      return v.locale;
    case "adLabel":
      return v.introKind === "ad" || v.showAdLabel ? "1" : "0";
    case "background":
      return v.backgroundColor.trim().toUpperCase();
    case "seconds":
      return String(v.durationSec);
    case "ratio":
      return v.ratio;
    case "copy":
      return [v.title.trim(), v.body.trim()].join(" / ");
    case "event":
      return v.eventId;
    case "eventPlacement":
      return v.eventPlacement;
  }
}

/** 바뀐 칸만 (고칠 수 있는 칸 중) — 저장 확인창의 「전 → 후」 */
export function adsFormDiff(before: AdsFormValues, after: AdsFormValues, fields: readonly AdsFormField[]): AdsFormChange[] {
  const out: AdsFormChange[] = [];
  for (const f of fields) {
    const b = adsFormFieldText(f, before);
    const a = adsFormFieldText(f, after);
    if (a !== b) out.push({ field: f, before: b, after: a });
  }
  return out;
}

/** 서버로 보낼 바뀐 값 — 바뀐 칸 이름만 함께 보내 서버가 그 경로만 부르게 한다 */
export function adsFormChangedFields(before: AdsFormValues, after: AdsFormValues, fields: readonly AdsFormField[]): AdsFormField[] {
  return adsFormDiff(before, after, fields).map((c) => c.field);
}

export function adsFormAudienceIds(raw: string): string[] {
  return String(raw ?? "")
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/* ───────── 복사 ───────── */

/** `?copyFrom=<kind>:<id>` — 종류·id 검사 (id 글자 규칙 = 조치 API 와 같음) */
const COPY_ID_RE = /^[0-9A-Za-z_-]{1,80}$/;

export function parseAdsFormCopyFrom(raw: string | null | undefined): { kind: AdsConsoleKind; id: string } | null {
  const v = String(raw ?? "").trim();
  const i = v.indexOf(":");
  if (i <= 0) return null;
  const kind = v.slice(0, i) as AdsConsoleKind;
  const id = v.slice(i + 1);
  if (!COPY_ID_RE.test(id)) return null;
  return adsFormKindOfConsoleKind(kind) && isAdsFormCreateKind(adsFormKindOfConsoleKind(kind)) ? { kind, id } : null;
}

/** 이름 + 접미사 — 최대 길이 안에서 원본 이름을 잘라 접미사를 지킨다 */
function suffixedName(name: string, suffixed: (n: string) => string, max = 120): string {
  const base = String(name ?? "").trim();
  const full = suffixed(base);
  if (full.length <= max) return full;
  const extra = full.length - base.length;
  return suffixed(base.slice(0, Math.max(0, max - extra)).trim());
}

/**
 * 복사본 처음 값: 이름 + 「 복사본」 · 그림·연결·나오는 곳·문구 = 원본 그대로 · 기간 비움 · 순서 = 맨 뒤.
 * 돈·노출 수·상태는 값에 없어 옮기지 않는다.
 */
export function adsFormCopyValues(src: AdsFormValues, suffixed: (name: string) => string): AdsFormValues {
  return {
    ...src,
    image: { ...src.image },
    logo: { ...src.logo },
    link: { ...src.link },
    surfaces: [...src.surfaces],
    name: suffixedName(src.name, suffixed),
    // 이벤트 배너는 이벤트 1개에 1장(DB 고유) — 복사본은 다른 이벤트를 다시 고른다
    eventId: "",
    startAt: "",
    endAt: "",
    order: "last",
  };
}

/* ───────── 순서 (어드민 「위가 먼저」 → 표마다 숫자 방향) ───────── */

/**
 * 「맨 앞 / 맨 뒤」 → 저장할 숫자. 표마다 방향이 다르다 (5절 순서 규칙):
 * desc = 큰 숫자 먼저(팝업·당겨서 새로고침 priority) · asc = 작은 숫자 먼저(내정보 배너 priority · 인트로 sort_order).
 */
export function adsFormOrderNumber(direction: "desc" | "asc", existing: readonly number[], pos: "first" | "last"): number {
  const nums = existing.filter((n) => Number.isFinite(n));
  if (nums.length === 0) return 0;
  const max = Math.max(...nums);
  const min = Math.min(...nums);
  if (direction === "desc") return pos === "first" ? max + 1 : min - 1;
  return pos === "first" ? min - 1 : max + 1;
}

/* ───────── 받은 값 정리 (API 본문 → 폼 값 · 모르는 칸·틀린 형은 처음 값) ───────── */

const LINK_TYPES: readonly AdsFormLinkType[] = ["none", "community_post", "trade_listing", "store", "internal_page", "external_url"];

function str(v: unknown, max = 2000): string {
  return typeof v === "string" ? v.slice(0, max) : "";
}

function img(raw: unknown): AdsFormImage {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const url = (u: unknown) => (typeof u === "string" && /^https?:\/\//i.test(u.trim()) ? u.trim() : null);
  const anchor = str(o.wideAnchor);
  const num = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.round(n) : null);
  return {
    mainUrl: url(o.mainUrl),
    wideUrl: url(o.wideUrl),
    wideAnchor: anchor === "top" || anchor === "bottom" ? anchor : "center",
    width: num(o.width),
    height: num(o.height),
  };
}

export function sanitizeAdsFormValues(raw: unknown): AdsFormValues {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = emptyAdsFormValues();
  const l = (o.link && typeof o.link === "object" ? o.link : {}) as Record<string, unknown>;
  const linkType = LINK_TYPES.includes(l.type as AdsFormLinkType) ? (l.type as AdsFormLinkType) : d.link.type;
  const ratio = str(o.ratio);
  const introKind = str(o.introKind);
  const local = (v: unknown) => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(str(v)) ? str(v) : "");
  return {
    name: str(o.name, 120),
    image: img(o.image),
    logo: img(o.logo),
    link: {
      type: linkType,
      value: str(l.value, 500),
      storeId: typeof l.storeId === "string" ? l.storeId.slice(0, 80) : null,
      storeName: typeof l.storeName === "string" ? l.storeName.slice(0, 120) : null,
    },
    startAt: local(o.startAt),
    endAt: local(o.endAt),
    order: o.order === "first" ? "first" : "last",
    targetTopicSlug: str(o.targetTopicSlug, 80),
    targetCategoryId: str(o.targetCategoryId, 80),
    browsePrimarySlug: str(o.browsePrimarySlug, 80),
    headline: str(o.headline, 120),
    surfaces: Array.isArray(o.surfaces) ? o.surfaces.filter((x): x is string => typeof x === "string").slice(0, 12) : d.surfaces,
    title: str(o.title, 200),
    body: str(o.body, 1000),
    ctaLabel: str(o.ctaLabel, 40),
    ctaBgColor: str(o.ctaBgColor, 9),
    ctaTextColor: str(o.ctaTextColor, 9),
    frequencyMode: str(o.frequencyMode, 40) || d.frequencyMode,
    required: o.required === true,
    audienceMode: o.audienceMode === "allowlist" ? "allowlist" : "all",
    audienceUserIds: str(o.audienceUserIds, 20000),
    introKind: introKind === "event" || introKind === "notice" ? introKind : "ad",
    locale: o.locale === "ko" || o.locale === "en" ? o.locale : "all",
    showAdLabel: introKind === "event" || introKind === "notice" ? o.showAdLabel !== false : true,
    backgroundColor: str(o.backgroundColor, 9) || d.backgroundColor,
    durationSec: typeof o.durationSec === "number" && Number.isFinite(o.durationSec) ? Math.round(o.durationSec) : d.durationSec,
    ratio: ratio === "1:1" || ratio === "4:3" || ratio === "3:4" ? ratio : "16:9",
    eventId: str(o.eventId, 80),
    eventPlacement: o.eventPlacement === "COMMUNITY_HOME" ? "COMMUNITY_HOME" : "TRADE_HOME",
  };
}
