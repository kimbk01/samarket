/**
 * 자리·순서 · 광고 현황 「자리 지도」 화면 모델 (광고 설계 v4 §6-1 · §6-7 · 결함 7-8 · 7-15 · 7-16).
 * 원천 행 → 자리별 목록·사용 수·최대·꺼짐·확인 필요. 순수 함수 (서버·화면·시험 공용).
 *
 * 사용 수(used) = 자리를 차지하는 상태(노출 중·노출 예약·일시중지·승인 대기). 피드 배너는 풀 점유 함수
 * (`countFeedAdPoolOccupancy` — DB 트리거·등록 화면과 같은 규칙)로 따로 센다.
 */
import type { MessageKey } from "@/lib/i18n/messages";
import type {
  AdsConsoleAdvertiserClass,
  AdsConsoleDomain,
  AdsConsoleKind,
  AdsConsoleStatus,
} from "@/lib/admin/ads-console/types";
import { ADS_CONSOLE_KIND_GROUP, adsConsoleDetailHref, adsConsoleListHref } from "@/lib/admin/ads-console/kinds";
import {
  PLACEMENT_SPOTS,
  placementSpot,
  type PlacementDomain,
  type PlacementSpot,
  type PlacementSpotKey,
} from "@/lib/admin/ads-console/placements/placement-registry";
import { sortTopFirstByValue } from "@/lib/admin/ads-console/placements/placement-order";
import {
  feedAdRandomSlotCount,
  planFeedAdRandomSlots,
} from "@/lib/ads/feed-ad-random-slots";

/** 자리를 차지하는 상태 */
export const PLACEMENT_OCCUPYING_STATUSES: ReadonlySet<AdsConsoleStatus> = new Set(["live", "scheduled", "paused", "pending"]);
/** 자리 목록에 보이는 상태 (끝난 것·반려·삭제는 빼고 초안은 맨 아래에) */
export const PLACEMENT_LISTED_STATUSES: ReadonlySet<AdsConsoleStatus> = new Set(["live", "scheduled", "paused", "pending", "draft"]);

export type PlacementItemView = {
  kind: AdsConsoleKind;
  id: string;
  title: string | null;
  imageUrl: string | null;
  advertiserClass: AdsConsoleAdvertiserClass;
  advertiserName: string | null;
  status: AdsConsoleStatus;
  startAt: string | null;
  endAt: string | null;
  /** 표에 저장된 순서 값 그대로 (sort_order · priority · 배열 위치) */
  orderValue: number | null;
  /** 저장할 때 대조하는 읽은 판 (인트로 = updated_at) — 없으면 null */
  revision: string | null;
  detailHref: string;
  /** 정보공유 주제 화면 — 주제 배너 / 전체 배너 */
  source?: "topic" | "all" | null;
  impressionsToday?: number | null;
  impressionsYesterday?: number | null;
  fairnessWarning?: boolean;
  /** 인트로 소재 언어 한정(ko·en) — 모든 언어 = null (콘솔 목록·상세와 같은 문구) */
  introLocale?: "ko" | "en" | null;
};

/** 무작위 자리의 「이 화면에 나오는 광고」 합계 (7-15) */
export type PlacementCombinedCount = {
  topic: number;
  all: number;
  total: number;
  slots: number;
  /** 주제 화면만 — 주제 최대 + 전체 최대 */
  topicMax: number | null;
  allMax: number | null;
};

export type PlacementTargetView = {
  /** 대상 키 (주제 slug · 카테고리 id · 업종 slug · 화면 · "" = 자리 전체) */
  key: string;
  label: string | null;
  labelKey: MessageKey | null;
  items: PlacementItemView[];
  used: number;
  max: number | null;
  switchOff: boolean;
  combined: PlacementCombinedCount | null;
  /** 최대를 바꿀 수 있는 설정 (정보공유 피드 상한) */
  capacitySetting: { placement: "COMMUNITY_HOME" | "COMMUNITY_TOPIC"; target: string } | null;
};

export type PlacementSpotView = {
  key: PlacementSpotKey;
  used: number;
  /** 자리 전체 최대 (대상마다 나뉘면 대상 1곳 최대) — null = 제한 없음 */
  max: number | null;
  targets: PlacementTargetView[];
  /** 자리 전체가 꺼짐 (DIPICK 홈 중간) */
  switchOff: boolean;
  /** 대상 중 꺼진 곳 수 (DIPICK 업종 상단) */
  switchOffTargets: number;
  liveCount: number;
};

export type PlacementCheck =
  | { kind: "sellable_no_price"; spot: PlacementSpotKey }
  | { kind: "over_max"; spot: PlacementSpotKey; target: string; used: number; max: number }
  | { kind: "switch_off_live"; spot: PlacementSpotKey; target: string; n: number };

export type PlacementsModel = {
  at: string;
  spots: PlacementSpotView[];
  checks: PlacementCheck[];
  /** 홈 배너 순서 저장 때 대조하는 홈 구성 판 */
  homeRevision: string | null;
};

// ─────────────────────────────────────────────────────────────────────────────
// 입력 모양
// ─────────────────────────────────────────────────────────────────────────────

/** 원장 행 (광고 콘솔 원장 함수 결과를 `adsConsoleRowFromLedger` 로 바꾼 것 + 원장 priority) */
export type PlacementLedgerRow = {
  kind: AdsConsoleKind;
  id: string;
  status: AdsConsoleStatus;
  advertiserClass: AdsConsoleAdvertiserClass;
  advertiserName: string | null;
  title: string | null;
  imageUrl: string | null;
  locationKey: string | null;
  locationTarget: string | null;
  locationTargetName: string | null;
  startAt: string | null;
  endAt: string | null;
  priority: number | null;
  /** 원장 at (이벤트 배너 = 배포 updated_at) */
  at: string | null;
};

/** 정보공유 화면 (feed-ad-lounge-slots 의 LoungeSlotSurface 와 같은 칸만) */
export type PlacementLoungeSurface = {
  key: string;
  kind: "all" | "recommend" | "topic";
  topicSlug: string | null;
  topicName: string | null;
  topicNameEn: string | null;
  used: number;
  capacity: number;
  ads: ReadonlyArray<{
    id: string;
    name: string;
    kind: "all" | "topic";
    endAt: string | null;
    imageUrl: string;
    impressionsToday: number;
    impressionsYesterday: number;
    fairnessWarning: boolean;
    /** 상세 주소용 */
    detailKind?: AdsConsoleKind;
    detailId?: string;
    advertiserClass?: AdsConsoleAdvertiserClass;
    startAt?: string | null;
  }>;
};

export type PlacementTradeTarget = {
  /** "" = 홈 · 카테고리 id */
  key: string;
  label: string | null;
  used: number;
  capacity: number;
  ads: PlacementItemView[];
};

export type PlacementIntroRow = {
  id: string;
  name: string;
  status: string;
  sortOrder: number;
  startAt: string | null;
  endAt: string | null;
  imageUrl: string | null;
  updatedAt: string;
  /** 소재 언어 — ko·en 이면 그 언어 사용자에게만 나온다 (광고 감사 2026-12-01) */
  locale?: "all" | "ko" | "en";
};

export type PlacementHomeBannerRow = {
  id: string;
  title: string | null;
  imageUrl: string | null;
  status: AdsConsoleStatus;
  startAt: string | null;
  endAt: string | null;
};

export type PlacementsInput = {
  nowIso: string;
  ledger: readonly PlacementLedgerRow[];
  lounge: { surfaces: readonly PlacementLoungeSurface[]; allBase: number; topicBase: number } | null;
  trade: { home: PlacementTradeTarget; categories: readonly PlacementTradeTarget[]; categoryBase: number } | null;
  intro: readonly PlacementIntroRow[];
  homeBanners: readonly PlacementHomeBannerRow[];
  homeRevision: string | null;
  /** DIPICK 홈 중간 자리 켜짐 (홈 구성 정책) — null = 확인 못 함 */
  homeMiddleOn: boolean | null;
  /** DIPICK 업종 상단 자리 켜짐 — 업종 slug → 켜짐 */
  categoryTopOn: ReadonlyMap<string, boolean>;
  /** 매장 홍보 홈 최대 (정책값) */
  sponsoredHomeMax: number | null;
  /** 판매 표시는 켜졌는데 판매 가격(켜진 기간·금액)이 없는 자리 (원장 위치 키) */
  sellableWithoutPrice: readonly string[];
};

// ─────────────────────────────────────────────────────────────────────────────
// 순수 도우미
// ─────────────────────────────────────────────────────────────────────────────

/** 주제 화면 = 주제 배너 + 전체 배너 (7-15) · 전체 화면 = 전체 배너만 */
export function placementCombinedCount(
  ads: ReadonlyArray<{ kind: "all" | "topic" }>,
  opts: { topicMax?: number | null; allMax?: number | null } = {}
): PlacementCombinedCount {
  const topic = ads.filter((a) => a.kind === "topic").length;
  const all = ads.filter((a) => a.kind === "all").length;
  const total = topic + all;
  return {
    topic,
    all,
    total,
    slots: feedAdRandomSlotCount(total),
    topicMax: opts.topicMax ?? null,
    allMax: opts.allMax ?? null,
  };
}

/**
 * 「다시 섞어 보기」 — 고객 화면과 같은 함수(`planFeedAdRandomSlots`)로 자리별 광고를 나눈다.
 * 씨앗만 바꿔 부르면 다른 결과(무작위)가 나온다.
 */
export function placementRandomPreview<T extends { id: string }>(ads: readonly T[], seed: string): T[][] {
  return planFeedAdRandomSlots(ads, seed, feedAdRandomSlotCount(ads.length));
}

/** 팝업·당겨서 새로고침 화면 목록(`HOME,COMMUNITY` · `GLOBAL`)에 이 화면이 들어 있나 */
export function placementSurfaceIncludes(locationTarget: string | null, surface: string, globalSurfaces: readonly string[]): boolean {
  const list = String(locationTarget ?? "GLOBAL")
    .toUpperCase()
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length === 0 || list.includes("GLOBAL")) return globalSurfaces.includes(surface);
  return list.includes(surface);
}

function ledgerItem(r: PlacementLedgerRow, orderValue: number | null): PlacementItemView {
  return {
    kind: r.kind,
    id: r.id,
    title: r.title,
    imageUrl: r.imageUrl,
    advertiserClass: r.advertiserClass,
    advertiserName: r.advertiserName,
    status: r.status,
    startAt: r.startAt,
    endAt: r.endAt,
    orderValue,
    revision: null,
    detailHref: adsConsoleDetailHref(r.kind, r.id),
  };
}

const usedOf = (items: readonly { status: AdsConsoleStatus }[]) =>
  items.filter((i) => PLACEMENT_OCCUPYING_STATUSES.has(i.status)).length;
const liveOf = (items: readonly { status: AdsConsoleStatus }[]) => items.filter((i) => i.status === "live").length;

/** 초안은 맨 아래 (앱에 안 나옴) — 그 안에서는 원래 순서 */
function draftsLast(items: PlacementItemView[]): PlacementItemView[] {
  return [...items.filter((i) => i.status !== "draft"), ...items.filter((i) => i.status === "draft")];
}

function target(
  key: string,
  items: PlacementItemView[],
  max: number | null,
  extra: Partial<PlacementTargetView> = {}
): PlacementTargetView {
  return {
    key,
    label: null,
    labelKey: null,
    items,
    used: usedOf(items),
    max,
    switchOff: false,
    combined: null,
    capacitySetting: null,
    ...extra,
  };
}

function spotView(spot: PlacementSpot, targets: PlacementTargetView[], extra: Partial<PlacementSpotView> = {}): PlacementSpotView {
  return {
    key: spot.key,
    used: targets.reduce((n, t) => n + t.used, 0),
    max: spot.max.value,
    targets,
    switchOff: false,
    switchOffTargets: targets.filter((t) => t.switchOff).length,
    liveCount: targets.reduce((n, t) => n + liveOf(t.items), 0),
    ...extra,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 투영
// ─────────────────────────────────────────────────────────────────────────────

export function projectPlacements(input: PlacementsInput): PlacementsModel {
  const listed = input.ledger.filter((r) => PLACEMENT_LISTED_STATUSES.has(r.status));
  const byLocation = (keys: readonly string[]) =>
    listed.filter((r) => keys.includes(String(r.locationKey ?? "").toUpperCase()));

  const spots: PlacementSpotView[] = [];
  for (const spot of PLACEMENT_SPOTS) {
    spots.push(projectSpot(spot, input, byLocation));
  }

  const checks: PlacementCheck[] = [];
  for (const key of input.sellableWithoutPrice) {
    const spot = PLACEMENT_SPOTS.find((s) => s.ledgerLocationKeys.includes(String(key).toUpperCase()));
    if (spot && !checks.some((c) => c.kind === "sellable_no_price" && c.spot === spot.key)) {
      checks.push({ kind: "sellable_no_price", spot: spot.key });
    }
  }
  for (const s of spots) {
    for (const t of s.targets) {
      if (t.max != null && t.used > t.max) checks.push({ kind: "over_max", spot: s.key, target: t.key, used: t.used, max: t.max });
      const live = liveOf(t.items);
      if ((t.switchOff || s.switchOff) && live > 0) checks.push({ kind: "switch_off_live", spot: s.key, target: t.key, n: live });
    }
  }

  return { at: input.nowIso, spots, checks, homeRevision: input.homeRevision };
}

function projectSpot(
  spot: PlacementSpot,
  input: PlacementsInput,
  byLocation: (keys: readonly string[]) => PlacementLedgerRow[]
): PlacementSpotView {
  switch (spot.key) {
    case "community_feed_all":
    case "community_feed_topic":
      return projectLounge(spot, input);
    case "trade_feed_home": {
      const home = input.trade?.home;
      return spotView(spot, [target("", home?.ads ?? [], home?.capacity ?? spot.max.value, { used: home?.used ?? 0 })]);
    }
    case "trade_feed_category": {
      const cats = input.trade?.categories ?? [];
      const targets = cats.map((c) =>
        target(c.key, c.ads, c.capacity, { used: c.used, label: c.label })
      );
      return spotView(spot, targets, { max: input.trade?.categoryBase ?? spot.max.value });
    }
    case "community_boost":
    case "trade_boost":
    case "dipick_search_top": {
      const items = byLocation(spot.ledgerLocationKeys).map((r) => ledgerItem(r, r.priority));
      return spotView(spot, [target("", draftsLast(items), spot.max.value)]);
    }
    case "dipick_home_hero":
    case "dipick_home_middle": {
      const rows = sortTopFirstByValue(byLocation(spot.ledgerLocationKeys), (r) => r.priority, "asc");
      const off = spot.key === "dipick_home_middle" && input.homeMiddleOn === false;
      const t = target("", draftsLast(rows.map((r) => ledgerItem(r, r.priority))), spot.max.value, { switchOff: off });
      return spotView(spot, [t], { switchOff: off });
    }
    case "dipick_category_top": {
      const rows = byLocation(spot.ledgerLocationKeys);
      const groups = groupBy(rows, (r) => String(r.locationTarget ?? "").trim().toLowerCase());
      // 꺼진 업종도 보이게 — 정책에 있는 업종은 광고가 없어도 줄을 만든다
      for (const slug of input.categoryTopOn.keys()) if (!groups.has(slug)) groups.set(slug, []);
      const targets = [...groups.entries()]
        .sort((a, b) => (a[0] === "" ? -1 : b[0] === "" ? 1 : a[0].localeCompare(b[0])))
        .map(([key, list]) => {
          const sorted = sortTopFirstByValue(list, (r) => r.priority, "asc");
          return target(key, draftsLast(sorted.map((r) => ledgerItem(r, r.priority))), spot.max.value, {
            label: list.find((r) => r.locationTargetName)?.locationTargetName ?? (key || null),
            labelKey: key === "" ? "ads_v4_c_target_all_categories" : null,
            switchOff: key !== "" && input.categoryTopOn.get(key) === false,
          });
        });
      return spotView(spot, targets);
    }
    case "dipick_sponsored": {
      const home = byLocation(["STORES_HOME_FEED"]);
      const cat = byLocation(["STORES_CATEGORY_FEED"]);
      const endSoon = (list: PlacementLedgerRow[]) =>
        sortTopFirstByValue(list, (r) => (r.endAt ? Date.parse(r.endAt) : null), "asc").map((r) => ledgerItem(r, null));
      const targets = [
        target("STORES_HOME_FEED", draftsLast(endSoon(home)), input.sponsoredHomeMax ?? spot.max.value, {
          labelKey: "ads_v4_c_target_all",
        }),
        ...[...groupBy(cat, (r) => String(r.locationTarget ?? "").trim().toLowerCase()).entries()].map(([key, list]) =>
          target(`STORES_CATEGORY_FEED:${key}`, draftsLast(endSoon(list)), null, {
            label: list.find((r) => r.locationTargetName)?.locationTargetName ?? (key || null),
          })
        ),
      ];
      return spotView(spot, targets, { max: input.sponsoredHomeMax ?? spot.max.value });
    }
    case "app_popup":
    case "app_ptr": {
      const rows = byLocation(spot.ledgerLocationKeys).filter((r) => spot.kinds.includes(r.kind));
      const surfaces = spot.surfaces ?? [];
      const targets = surfaces.map((surface) => {
        const list = rows.filter((r) => placementSurfaceIncludes(r.locationTarget, surface, surfaces));
        const sorted = sortTopFirstByValue(list, (r) => r.priority, "desc");
        return target(surface, draftsLast(sorted.map((r) => ledgerItem(r, r.priority))), spot.max.value);
      });
      // 화면마다 같은 광고가 겹칠 수 있다 — 자리 사용 수는 광고 수(중복 없이)
      const uniq = new Map(rows.map((r) => [r.id, r]));
      return spotView(spot, targets, { used: usedOf([...uniq.values()]), liveCount: liveOf([...uniq.values()]) });
    }
    case "app_my_banner": {
      const direction = spot.orderStore?.direction === "desc" ? "desc" : "asc";
      const rows = sortTopFirstByValue(byLocation(spot.ledgerLocationKeys), (r) => r.priority, direction);
      return spotView(spot, [target("", draftsLast(rows.map((r) => ledgerItem(r, r.priority))), spot.max.value)]);
    }
    case "app_event_banner": {
      const rows = byLocation(spot.ledgerLocationKeys);
      const targets = (spot.surfaces ?? []).map((placement) => {
        const list = rows
          .filter((r) => String(r.locationTarget ?? "TRADE_HOME").toUpperCase() === placement)
          // 고객 화면과 같은 순서 — 최근 수정 먼저
          .slice()
          .sort((a, b) => (Date.parse(b.at ?? "") || 0) - (Date.parse(a.at ?? "") || 0) || a.id.localeCompare(b.id));
        return target(placement, draftsLast(list.map((r) => ledgerItem(r, null))), spot.max.value);
      });
      return spotView(spot, targets);
    }
    case "app_intro": {
      const now = Date.parse(input.nowIso);
      const items = input.intro
        .filter((r) => r.status !== "ended" && !(r.endAt && Date.parse(r.endAt) <= now))
        .slice()
        .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
        .map<PlacementItemView>((r) => ({
          kind: "intro",
          id: r.id,
          title: r.name || null,
          imageUrl: r.imageUrl,
          advertiserClass: "operator",
          advertiserName: null,
          status: introStatus(r, now),
          startAt: r.startAt,
          endAt: r.endAt,
          orderValue: r.sortOrder,
          revision: r.updatedAt,
          detailHref: adsConsoleDetailHref("intro", r.id),
          introLocale: r.locale === "ko" || r.locale === "en" ? r.locale : null,
        }));
      return spotView(spot, [target("", items, spot.max.value)]);
    }
    case "app_home_banner": {
      const items = input.homeBanners
        .filter((b) => b.status !== "ended")
        .map<PlacementItemView>((b, i) => ({
          kind: "home_banner",
          id: b.id,
          title: b.title,
          imageUrl: b.imageUrl,
          advertiserClass: "operator",
          advertiserName: null,
          status: b.status,
          startAt: b.startAt,
          endAt: b.endAt,
          orderValue: i,
          revision: input.homeRevision,
          detailHref: adsConsoleDetailHref("home_banner", b.id),
        }));
      // 홈 배너 최대 10 = 배열 전체(끝난 배너 포함) 기준 — 홈 구성 저장 검사와 같은 수
      return spotView(spot, [target("", items, spot.max.value, { used: input.homeBanners.length })]);
    }
    default:
      return spotView(placementSpot(spot.key), []);
  }
}

function introStatus(r: PlacementIntroRow, nowMs: number): AdsConsoleStatus {
  if (r.status === "paused") return "paused";
  if (r.status !== "active") return "ended";
  if (r.startAt && Date.parse(r.startAt) > nowMs) return "scheduled";
  return "live";
}

function projectLounge(spot: PlacementSpot, input: PlacementsInput): PlacementSpotView {
  const lounge = input.lounge;
  if (!lounge) return spotView(spot, []);
  const isTopic = spot.key === "community_feed_topic";
  const surfaces = lounge.surfaces.filter((s) => (isTopic ? s.kind === "topic" : s.kind === "all"));
  const targets = surfaces.map((s) => {
    const items: PlacementItemView[] = s.ads.map((a) => ({
      kind: a.detailKind ?? "feed_admin",
      id: a.detailId ?? a.id,
      title: a.name || null,
      imageUrl: a.imageUrl || null,
      advertiserClass: a.advertiserClass ?? "operator",
      advertiserName: null,
      status: "live",
      startAt: a.startAt ?? null,
      endAt: a.endAt,
      orderValue: null,
      revision: null,
      detailHref: adsConsoleDetailHref(a.detailKind ?? "feed_admin", a.detailId ?? a.id),
      source: a.kind,
      impressionsToday: a.impressionsToday,
      impressionsYesterday: a.impressionsYesterday,
      fairnessWarning: a.fairnessWarning,
    }));
    return target(isTopic ? s.topicSlug ?? "" : "", items, s.capacity, {
      used: s.used,
      label: isTopic ? s.topicName ?? s.topicSlug : null,
      combined: placementCombinedCount(s.ads, isTopic ? { topicMax: s.capacity, allMax: lounge.allBase } : { allMax: s.capacity }),
      capacitySetting: {
        placement: isTopic ? "COMMUNITY_TOPIC" : "COMMUNITY_HOME",
        target: isTopic ? s.topicSlug ?? "" : "",
      },
    });
  });
  return spotView(spot, targets, { max: isTopic ? lounge.topicBase : lounge.allBase });
}

function groupBy<T>(rows: readonly T[], keyOf: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = keyOf(r);
    const list = m.get(k) ?? [];
    list.push(r);
    m.set(k, list);
  }
  return m;
}

/** 자리 지도 칸 — 자리 1곳의 「사용 / 최대」 글 (대상마다 나뉘면 대상 수와 대상 1곳 최대) */
export function placementSpotUsage(view: PlacementSpotView, spot: PlacementSpot): {
  used: number;
  max: number | null;
  perTarget: boolean;
  targetCount: number;
} {
  const perTarget = spot.max.per === "target";
  return { used: view.used, max: view.max, perTarget, targetCount: view.targets.length };
}

/**
 * 판매 표시(자리 판매 가능)는 켜졌는데 판매할 가격(켜진 기간 · 금액 있음)이 하나도 없는 자리 — 원장 위치 키 목록 (v4 결함 7-14).
 */
export function placementSellableWithoutPrice(
  placements: ReadonlyArray<{ productKind: string; inventoryKey: string; sellable: boolean }>,
  packages: ReadonlyArray<{ productKind: string; inventoryKey: string; enabled: boolean; priceAmountMinor: number | null }>
): string[] {
  const out: string[] = [];
  for (const p of placements) {
    if (!p.sellable) continue;
    const priced = packages.some(
      (k) =>
        k.productKind === p.productKind &&
        k.inventoryKey === p.inventoryKey &&
        k.enabled &&
        typeof k.priceAmountMinor === "number" &&
        k.priceAmountMinor > 0
    );
    if (!priced && !out.includes(p.inventoryKey)) out.push(p.inventoryKey);
  }
  return out;
}

const CONSOLE_DOMAIN: Readonly<Record<PlacementDomain, AdsConsoleDomain>> = {
  community: "community",
  trade: "trade",
  dipick: "delivery",
  app: "common",
};

/** 자리 지도 숫자 → 전체 광고 거름 (도메인 + 종류 이름 + 광고주 구분) */
export function placementListHref(spot: PlacementSpot, advertiserClass: AdsConsoleAdvertiserClass | null): string {
  const kind = spot.kinds[0];
  return adsConsoleListHref({
    domain: CONSOLE_DOMAIN[spot.domain],
    group: kind ? ADS_CONSOLE_KIND_GROUP[kind] : null,
    advertiserClass,
  });
}

/** 사용/최대 막대 비율 (0~1) — 최대가 없으면 null */
export function placementUsageRatio(used: number, max: number | null): number | null {
  if (max == null || max <= 0) return null;
  return Math.max(0, Math.min(1, used / max));
}
