/**
 * 홈 v2(히어로 홈) 꾸미기 — 단일 정의 (시안 v12 · Owner 「그래 이부분으로 진행」 2026-12-05,
 * 설계 `docs/design/home-v2-and-youtube-news-final-design-2026-12-05.md` §2).
 *
 * - 저장 위치 = 홈 구성(`admin_settings.home_layout`)의 `design`·`v2Hero` 값 (새 표 없음).
 * - 어드민이 바꾸는 것: 꾸미기 묶음(기본·크리스마스·설날·여름)과 기간, 배경, 배경 움직임, 사람 그림, 아이콘 그림 5칸,
 *   아이콘 움직임, 마켓 강조, 문구(한·영, `{…}` = 노랑 강조), 팔기 탭(그림·색·문구).
 * - 코드가 고정하는 것: 아이콘 5칸의 목적지·뱃지, 팔기 탭 목적지(`/write`), 비회원 규칙(아이콘 못 누름·뱃지 없음·팔기 탭 숨김).
 * - 이 파일은 홈 구성 계약을 import 하지 않는다(서로 참조 방지) — 그림 주소 안전 검사는 홈 구성 저장 검증이 한다.
 */
import type { HomeText } from "@/lib/home/home-layout-contract";
import { homeV2NewsMessages } from "@/lib/i18n/catalog/home-v2-news";

/**
 * 홈 디자인 — v1(지금 홈) · v2_admin(v2 를 관리자 계정에만, 나머지는 v1) · v2(모두에게 v2).
 * 설계 `docs/design/home-v2-redo-design-2026-12-05.md` §2: Owner 휴대폰 실기를 먼저 하고 전체로 켠다.
 */
export const HOME_DESIGNS = ["v1", "v2_admin", "v2"] as const;
export type HomeDesign = (typeof HOME_DESIGNS)[number];

/** 이 사람에게 v2 를 보여 주는지 — v2_admin 은 관리자(`privilegedAdmin`)만 */
export function homeDesignShowsV2(design: HomeDesign, isAdmin: boolean): boolean {
  return design === "v2" || (design === "v2_admin" && isAdmin);
}

export const HOME_V2_PRESET_IDS = ["base", "xmas", "lunar", "summer"] as const;
export type HomeV2PresetId = (typeof HOME_V2_PRESET_IDS)[number];

/** 배경 색 12가지 + 사진 1 = 13 (시안 v14 §4) */
export const HOME_V2_BG_COLORS = [
  "green",
  "xmas",
  "lunar",
  "summer",
  "night",
  "sunset",
  "blossom",
  "autumn",
  "mint",
  "lavender",
  "gold",
  "white",
] as const;
export type HomeV2BgColor = (typeof HOME_V2_BG_COLORS)[number];

/** 머리줄 자동 색 = 배경 맨 위 색 (시안 v14 `--hc`). 사진 = 짙은 회색 */
export const HOME_V2_HEADER_AUTO: Readonly<Record<HomeV2BgColor | "photo", string>> = {
  green: "#0B421A",
  xmas: "#5E0A18",
  lunar: "#6E1410",
  summer: "#0A3F66",
  night: "#0B1026",
  sunset: "#3B1F4A",
  blossom: "#C05A7B",
  autumn: "#5A2D0C",
  mint: "#0F5C55",
  lavender: "#3D2E7A",
  gold: "#5A4300",
  white: "#0B421A",
  photo: "#1B1F24",
};

/** 배경 움직임 13가지 (시안 v14 §4) */
export const HOME_V2_BG_MOTIONS = [
  "icons",
  "snow",
  "bigsnow",
  "sparkle",
  "stars",
  "petals",
  "leaves",
  "rain",
  "confetti",
  "fireworks",
  "hearts",
  "bubbles",
  "none",
] as const;
export type HomeV2BgMotion = (typeof HOME_V2_BG_MOTIONS)[number];

/** 움직임 양 — 적게 12 · 보통 24 · 많이 40 (조각 수) */
export const HOME_V2_MOTION_AMOUNTS = ["low", "mid", "high"] as const;
export type HomeV2MotionAmount = (typeof HOME_V2_MOTION_AMOUNTS)[number];
export const HOME_V2_MOTION_AMOUNT_COUNT: Readonly<Record<HomeV2MotionAmount, number>> = { low: 12, mid: 24, high: 40 };

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

export const HOME_V2_ICON_MOTIONS = ["float", "sway", "pulse", "none"] as const;
export type HomeV2IconMotion = (typeof HOME_V2_ICON_MOTIONS)[number];

export const HOME_V2_SELL_IMAGES = ["none", "bag", "gift", "custom"] as const;
export type HomeV2SellImage = (typeof HOME_V2_SELL_IMAGES)[number];

export const HOME_V2_SELL_COLORS = ["yellow", "red", "green"] as const;
export type HomeV2SellColor = (typeof HOME_V2_SELL_COLORS)[number];

/** 아이콘 5칸 — 목적지·뱃지 고정, 그림만 어드민이 바꾼다 */
export const HOME_V2_ICON_SLOTS = ["trade", "stores", "chat", "philife", "moim"] as const;
export type HomeV2IconSlot = (typeof HOME_V2_ICON_SLOTS)[number];

export const HOME_V2_TITLE_MAX = 40;
export const HOME_V2_SUBTITLE_MAX = 40;
export const HOME_V2_SELL_TEXT_MAX = 16;
export const HOME_V2_SCHEDULE_MAX = 12;
/** 사람 그림(투명 PNG/WebP) 최대 크기 */
export const HOME_V2_PERSON_IMAGE_MAX_BYTES = 600 * 1024;

export type HomeV2Look = {
  background: { kind: "color"; color: HomeV2BgColor } | { kind: "photo"; url: string };
  backgroundMotion: HomeV2BgMotion;
  motionAmount: HomeV2MotionAmount;
  /** 머리줄 색 — 빈 문자열 = 자동(배경 맨 위 색), 아니면 `#RRGGBB` */
  headerColor: string;
  /** 빈 문자열 = 기본 사람 그림 */
  personImageUrl: string;
  /** 빈 문자열 = 기본 아이콘 그림 */
  iconImages: Record<HomeV2IconSlot, string>;
  iconMotion: HomeV2IconMotion;
  marketHighlight: boolean;
  title: HomeText;
  subtitle: HomeText;
  sellTab: { image: HomeV2SellImage; imageUrl: string; color: HomeV2SellColor; text: HomeText };
};

export type HomeV2ScheduleEntry = { id: string; preset: HomeV2PresetId; startsAt: string; endsAt: string };

export type HomeV2HeroConfig = {
  /** 기간 예약이 없을 때 쓰는 묶음 */
  activePreset: HomeV2PresetId;
  presets: Record<HomeV2PresetId, HomeV2Look>;
  schedule: HomeV2ScheduleEntry[];
};

type V2Key = keyof typeof homeV2NewsMessages.ko;
function cat(key: V2Key): HomeText {
  return { ko: homeV2NewsMessages.ko[key], en: homeV2NewsMessages.en[key] };
}

function emptyIcons(): Record<HomeV2IconSlot, string> {
  return { trade: "", stores: "", chat: "", philife: "", moim: "" };
}

function look(
  color: HomeV2BgColor,
  motion: HomeV2BgMotion,
  titleKey: V2Key,
  sell: { image: HomeV2SellImage; color: HomeV2SellColor }
): HomeV2Look {
  return {
    background: { kind: "color", color },
    backgroundMotion: motion,
    motionAmount: "mid",
    headerColor: "",
    personImageUrl: "",
    iconImages: emptyIcons(),
    iconMotion: "float",
    marketHighlight: true,
    title: cat(titleKey),
    subtitle: cat("home_v2_default_subtitle"),
    sellTab: { image: sell.image, imageUrl: "", color: sell.color, text: cat("home_v2_default_sell") },
  };
}

/** 시안 v12 어드민 묶음 4가지와 같은 기본값 */
export function defaultHomeV2Hero(): HomeV2HeroConfig {
  return {
    activePreset: "base",
    presets: {
      base: look("green", "icons", "home_v2_default_title", { image: "bag", color: "yellow" }),
      xmas: look("xmas", "snow", "home_v2_xmas_title", { image: "gift", color: "red" }),
      lunar: look("lunar", "sparkle", "home_v2_lunar_title", { image: "gift", color: "yellow" }),
      summer: look("summer", "icons", "home_v2_summer_title", { image: "bag", color: "yellow" }),
    },
    schedule: [],
  };
}

/* ───────────────────────── 정규화 ───────────────────────── */

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function pick<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly string[]).includes(String(raw)) ? (raw as T) : fallback;
}
function str(raw: unknown, max: number): string {
  return String(raw ?? "").trim().slice(0, max);
}
function text(raw: unknown, max: number, fallback: HomeText): HomeText {
  if (!isRecord(raw)) return { ...fallback };
  return { ko: str(raw.ko, max), en: str(raw.en, max) };
}
function isoOrEmpty(raw: unknown): string {
  const v = String(raw ?? "").trim();
  if (!v) return "";
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "";
}
const URL_MAX = 600;

function normalizeLook(raw: unknown, d: HomeV2Look): HomeV2Look {
  if (!isRecord(raw)) return cloneLook(d);
  const bg = isRecord(raw.background) ? raw.background : {};
  const photoUrl = str(bg.url, URL_MAX);
  const background: HomeV2Look["background"] =
    bg.kind === "photo" && photoUrl ? { kind: "photo", url: photoUrl } : { kind: "color", color: pick(bg.color, HOME_V2_BG_COLORS, d.background.kind === "color" ? d.background.color : "green") };
  const icons = isRecord(raw.iconImages) ? raw.iconImages : {};
  const iconImages = emptyIcons();
  for (const s of HOME_V2_ICON_SLOTS) iconImages[s] = str(icons[s], URL_MAX);
  const sell = isRecord(raw.sellTab) ? raw.sellTab : {};
  const sellImage = pick(sell.image, HOME_V2_SELL_IMAGES, d.sellTab.image);
  const sellUrl = str(sell.imageUrl, URL_MAX);
  return {
    background,
    backgroundMotion: pick(raw.backgroundMotion, HOME_V2_BG_MOTIONS, d.backgroundMotion),
    motionAmount: pick(raw.motionAmount, HOME_V2_MOTION_AMOUNTS, d.motionAmount),
    headerColor: HEX_COLOR.test(String(raw.headerColor ?? "").trim()) ? String(raw.headerColor).trim().toUpperCase() : "",
    personImageUrl: str(raw.personImageUrl, URL_MAX),
    iconImages,
    iconMotion: pick(raw.iconMotion, HOME_V2_ICON_MOTIONS, d.iconMotion),
    marketHighlight: raw.marketHighlight === undefined ? d.marketHighlight : raw.marketHighlight === true,
    title: text(raw.title, HOME_V2_TITLE_MAX, d.title),
    subtitle: text(raw.subtitle, HOME_V2_SUBTITLE_MAX, d.subtitle),
    sellTab: {
      image: sellImage === "custom" && !sellUrl ? "none" : sellImage,
      imageUrl: sellImage === "custom" ? sellUrl : "",
      color: pick(sell.color, HOME_V2_SELL_COLORS, d.sellTab.color),
      text: text(sell.text, HOME_V2_SELL_TEXT_MAX, d.sellTab.text),
    },
  };
}

export function normalizeHomeV2Hero(raw: unknown): HomeV2HeroConfig {
  const d = defaultHomeV2Hero();
  if (!isRecord(raw)) return d;
  const presets = isRecord(raw.presets) ? raw.presets : {};
  const out: HomeV2HeroConfig = {
    activePreset: pick(raw.activePreset, HOME_V2_PRESET_IDS, d.activePreset),
    presets: {
      base: normalizeLook(presets.base, d.presets.base),
      xmas: normalizeLook(presets.xmas, d.presets.xmas),
      lunar: normalizeLook(presets.lunar, d.presets.lunar),
      summer: normalizeLook(presets.summer, d.presets.summer),
    },
    schedule: [],
  };
  if (Array.isArray(raw.schedule)) {
    for (const e of raw.schedule.slice(0, HOME_V2_SCHEDULE_MAX)) {
      if (!isRecord(e)) continue;
      const startsAt = isoOrEmpty(e.startsAt);
      const endsAt = isoOrEmpty(e.endsAt);
      if (!startsAt || !endsAt || Date.parse(endsAt) <= Date.parse(startsAt)) continue;
      out.schedule.push({
        id: str(e.id, 40) || `s${out.schedule.length + 1}`,
        preset: pick(e.preset, HOME_V2_PRESET_IDS, "base"),
        startsAt,
        endsAt,
      });
    }
  }
  return out;
}

export function normalizeHomeDesign(raw: unknown): HomeDesign {
  return pick(raw, HOME_DESIGNS, "v1");
}

/* ───────────────────────── 저장 검증 ───────────────────────── */

/** 어드민 저장 본문의 v2 값 검사 — 잘못된 그림 주소·기간은 오류로 알린다(조용히 버리지 않음) */
export function validateHomeV2HeroPayload(raw: unknown, isSafeImageUrl: (u: string) => boolean): string | null {
  if (raw == null) return null;
  if (!isRecord(raw)) return "invalid_v2_hero";
  const presets = isRecord(raw.presets) ? raw.presets : {};
  for (const id of HOME_V2_PRESET_IDS) {
    const p = presets[id];
    if (!isRecord(p)) continue;
    const urls: string[] = [];
    const bg = isRecord(p.background) ? p.background : {};
    if (bg.kind === "photo") {
      if (!str(bg.url, URL_MAX)) return "v2_photo_required";
      urls.push(str(bg.url, URL_MAX));
    }
    if (str(p.personImageUrl, URL_MAX)) urls.push(str(p.personImageUrl, URL_MAX));
    if (isRecord(p.iconImages)) for (const s of HOME_V2_ICON_SLOTS) if (str(p.iconImages[s], URL_MAX)) urls.push(str(p.iconImages[s], URL_MAX));
    const sell = isRecord(p.sellTab) ? p.sellTab : {};
    if (sell.image === "custom") {
      if (!str(sell.imageUrl, URL_MAX)) return "v2_sell_image_required";
      urls.push(str(sell.imageUrl, URL_MAX));
    }
    if (urls.some((u) => !isSafeImageUrl(u))) return "invalid_v2_image";
    const hc = String(p.headerColor ?? "").trim();
    if (hc && !HEX_COLOR.test(hc)) return "invalid_v2_header_color";
  }
  if (Array.isArray(raw.schedule)) {
    if (raw.schedule.length > HOME_V2_SCHEDULE_MAX) return "too_many_v2_schedule";
    for (const e of raw.schedule) {
      if (!isRecord(e)) return "invalid_v2_schedule";
      const s = isoOrEmpty(e.startsAt);
      const en = isoOrEmpty(e.endsAt);
      if (!s || !en || Date.parse(en) <= Date.parse(s)) return "invalid_v2_schedule";
    }
  }
  return null;
}

/* ───────────────────────── 화면용 ───────────────────────── */

/** 지금 쓸 묶음 — 기간 안 예약(먼저 시작한 것 중 가장 늦게 시작한 것)이 있으면 그것, 없으면 기본 묶음 */
export function resolveHomeV2PresetId(c: HomeV2HeroConfig, now: number): HomeV2PresetId {
  let best: HomeV2ScheduleEntry | null = null;
  for (const e of c.schedule) {
    const s = Date.parse(e.startsAt);
    const en = Date.parse(e.endsAt);
    if (!(now >= s && now < en)) continue;
    if (!best || s > Date.parse(best.startsAt)) best = e;
  }
  return best ? best.preset : c.activePreset;
}

export function resolveHomeV2Look(c: HomeV2HeroConfig, now: number): { presetId: HomeV2PresetId; look: HomeV2Look } {
  const presetId = resolveHomeV2PresetId(c, now);
  return { presetId, look: c.presets[presetId] };
}

/** 배경 키 (`data-bg`) — 색 이름 또는 photo */
export function homeV2BgKey(l: HomeV2Look): HomeV2BgColor | "photo" {
  return l.background.kind === "photo" ? "photo" : l.background.color;
}

/** 머리줄 색 — 어드민이 고른 색, 없으면 배경 맨 위 색 */
export function homeV2HeaderColor(l: HomeV2Look): string {
  return l.headerColor || HOME_V2_HEADER_AUTO[homeV2BgKey(l)];
}

/**
 * 머리줄 글자 색 — 흰 글자·검정 글자 중 대비가 더 큰 쪽 (설계 「대비 4.5 이상」).
 * 상대 밝기 L 에서 흰색 대비 1.05/(L+0.05) 와 검정 대비 (L+0.05)/0.05 가 같아지는 L ≈ 0.179 가 경계.
 */
export function homeV2HeaderInk(hex: string): "light" | "dark" {
  const m = /^#([0-9A-Fa-f]{2})([0-9A-Fa-f]{2})([0-9A-Fa-f]{2})$/.exec(hex.trim());
  if (!m) return "light";
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x!, 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  return (lum + 0.05) / 0.05 > 1.05 / (lum + 0.05) ? "dark" : "light";
}

/** `{…}` 강조 나누기 — 「앱 하나로, 모든 정보가 {한곳에}」 → 보통·강조 조각 */
export function splitHomeV2Highlight(s: string): { text: string; hi: boolean }[] {
  const out: { text: string; hi: boolean }[] = [];
  const re = /\{([^{}]+)\}/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ text: s.slice(last, m.index), hi: false });
    out.push({ text: m[1] ?? "", hi: true });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ text: s.slice(last), hi: false });
  return out.filter((p) => p.text);
}

function cloneLook(l: HomeV2Look): HomeV2Look {
  return {
    background: l.background.kind === "photo" ? { kind: "photo", url: l.background.url } : { kind: "color", color: l.background.color },
    backgroundMotion: l.backgroundMotion,
    motionAmount: l.motionAmount,
    headerColor: l.headerColor,
    personImageUrl: l.personImageUrl,
    iconImages: { ...l.iconImages },
    iconMotion: l.iconMotion,
    marketHighlight: l.marketHighlight,
    title: { ...l.title },
    subtitle: { ...l.subtitle },
    sellTab: { ...l.sellTab, text: { ...l.sellTab.text } },
  };
}

export function cloneHomeV2Hero(c: HomeV2HeroConfig): HomeV2HeroConfig {
  return {
    activePreset: c.activePreset,
    presets: {
      base: cloneLook(c.presets.base),
      xmas: cloneLook(c.presets.xmas),
      lunar: cloneLook(c.presets.lunar),
      summer: cloneLook(c.presets.summer),
    },
    schedule: c.schedule.map((e) => ({ ...e })),
  };
}

/** PHT(UTC+8) 달력 값 ↔ ISO — 기기 시간대와 무관하게 필리핀 시간으로 적는다 */
const PHT_MS = 8 * 3600 * 1000;
/** 어드민 기간 입력용 */
export function isoToPhtInput(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms + PHT_MS).toISOString().slice(0, 16) : "";
}
export function phtInputToIso(v: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return "";
  const ms = Date.parse(`${v}:00+08:00`);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "";
}
