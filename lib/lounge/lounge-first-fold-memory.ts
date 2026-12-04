"use client";

import { useSyncExternalStore } from "react";
import { readCategoryCache } from "@/lib/categories/category-memory-cache";
import { normalizeMarketSlugParam } from "@/lib/categories/tradeMarketPath";
import type { CategoryWithSettings } from "@/lib/categories/types";
import { peekPhilifeNeighborhoodTopicOptionsFromCache } from "@/lib/philife/fetch-neighborhood-topic-options-client";

/**
 * LOUNGE 첫 화면 자리 기억 — 이 기기가 마지막으로 그린 실제 화면의 모양(칸 유무)을 기억해 자리 그림을 같게 그린다
 * (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` §4-6 L2·L4·L6 · Owner 「승인, 구현」 2026-12-05).
 * 기억은 모양(있음/없음)만 — 글자·금액·개인 정보는 저장하지 않는다.
 * 읽기는 `useSyncExternalStore`(서버 값 = 없음)로만 한다 → 서버 첫 그림과 hydration 이 같다.
 */

/* ── 이벤트 배너 칸(L4) ── */

export type LoungeEventHeroPlacement = "COMMUNITY_HOME" | "TRADE_HOME";

const EVENT_HERO_SLOT_KEY = "lounge_event_hero_slot_v1";

function readJsonMap(key: string): Record<string, number> {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function writeJsonMap(key: string, map: Record<string, number>): void {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(map));
  } catch {
    /* quota */
  }
}

/**
 * 배너가 실제로 받아진 결과(있음/없음)를 남긴다 — 배너 부품이 받기를 마친 뒤에만 부른다.
 * (배너 부품 `EventPromotionHeroBanner` 쪽 연결은 그 파일 담당 — 연결 전에는 늘 「없음」이라 자리를 잡지 않는다)
 */
export function rememberLoungeEventHeroSlot(placement: LoungeEventHeroPlacement, present: boolean): void {
  const map = readJsonMap(EVENT_HERO_SLOT_KEY);
  const next = present ? 1 : 0;
  if (map[placement] === next) return;
  map[placement] = next;
  writeJsonMap(EVENT_HERO_SLOT_KEY, map);
}

export function peekLoungeEventHeroSlot(placement: LoungeEventHeroPlacement): boolean {
  return readJsonMap(EVENT_HERO_SLOT_KEY)[placement] === 1;
}

const subscribeNone = () => () => {};

/** 서버·hydration = false, 그 뒤 기기 기억 */
export function useLoungeEventHeroSlot(placement: LoungeEventHeroPlacement): boolean {
  return useSyncExternalStore(
    subscribeNone,
    () => peekLoungeEventHeroSlot(placement),
    () => false
  );
}

/* ── 마켓 카테고리 주제 칩 줄(L6) ── */

const MARKET_TOPIC_ROW_KEY = "lounge_market_topic_row_v1";
const MARKET_TOPIC_ROW_MAX_KEYS = 80;
/** `peek-trade-market-client-shell` 과 같은 하위 주제 캐시 수명 */
const CHILDREN_CACHE_TTL_MS = 45_000;

function topicRowKey(raw: string): string {
  return normalizeMarketSlugParam(raw) || raw.trim();
}

/**
 * 카테고리 화면이 하위 주제 칩 줄을 그렸는지(있음/없음) — id·slug 둘 다 키로 남긴다(주소 `category=` 는 둘 중 하나).
 */
export function rememberMarketCategoryTopicRow(keys: ReadonlyArray<string | null | undefined>, hasRow: boolean): void {
  const map = readJsonMap(MARKET_TOPIC_ROW_KEY);
  let changed = false;
  for (const k of keys) {
    const key = k ? topicRowKey(k) : "";
    if (!key) continue;
    const next = hasRow ? 1 : 0;
    if (map[key] === next) continue;
    delete map[key];
    map[key] = next;
    changed = true;
  }
  if (!changed) return;
  const entries = Object.keys(map);
  if (entries.length > MARKET_TOPIC_ROW_MAX_KEYS) {
    for (const k of entries.slice(0, entries.length - MARKET_TOPIC_ROW_MAX_KEYS)) delete map[k];
  }
  writeJsonMap(MARKET_TOPIC_ROW_KEY, map);
}

/**
 * 이 카테고리 화면에 칩 줄이 있는가 — ① 이번 실행의 하위 주제 캐시(`children:<id>`, 카테고리 목록 받을 때 채움) ② 기기 기억.
 * 둘 다 모르면 없음(칩 줄 자리 안 그림).
 */
export function peekMarketCategoryHasTopicRow(categoryKey: string | null | undefined): boolean {
  const raw = (categoryKey ?? "").trim();
  if (!raw) return false;
  const key = topicRowKey(raw);
  const cat =
    readCategoryCache<CategoryWithSettings>(`cat:${key}:${raw}`, 60_000) ??
    readCategoryCache<CategoryWithSettings>(`cat:${key}:${key}`, 60_000);
  if (cat?.id) {
    const children = readCategoryCache<CategoryWithSettings[]>(`children:${cat.id}`, CHILDREN_CACHE_TTL_MS);
    if (children) return children.length > 0;
  }
  const map = readJsonMap(MARKET_TOPIC_ROW_KEY);
  return map[key] === 1 || (cat?.id ? map[topicRowKey(cat.id)] === 1 : false);
}

/* ── 정보 공유 「관심이웃 글만 보기」 띠(L2) ── */

/**
 * 마지막으로 받은 주제 설정(기기 저장)에서 띠가 켜져 있었는가. 저장값이 없으면 켜짐(피드 기본값과 같음).
 * 피드(`CommunityFeed`)는 같은 저장값을 첫 그림 전(layout effect)에 적용한다 — 머리글 대기 자리도 같은 값을 쓴다.
 */
export function peekPhilifeNeighborStripVisible(): boolean {
  try {
    const cached = peekPhilifeNeighborhoodTopicOptionsFromCache();
    return cached ? cached.showNeighborOnlyFilter !== false : true;
  } catch {
    return true;
  }
}

/** 서버·hydration = false(띠 자리 없음), 그 뒤 기기 기억 */
export function usePhilifeNeighborStripVisible(): boolean {
  return useSyncExternalStore(subscribeNone, peekPhilifeNeighborStripVisible, () => false);
}
