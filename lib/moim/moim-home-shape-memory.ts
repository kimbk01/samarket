"use client";

import { useSyncExternalStore } from "react";
import { createAccountShapeMemory, intInRange } from "@/lib/home/account-shape-memory";
import { peekMoimHomeCategory } from "@/lib/moim/moim-home-category-memory";

/**
 * 모임 홈 「동네 모임」 구역 모양 기억 — 계정별 (`createAccountShapeMemory`).
 * 첫 화면 자리(`MoimHubFirstFold`)·화면 자체 대기(`MoimTabHome` 목록 받기 전)가 이 기기에서 이 계정이 마지막으로 본
 * 구역 제목·목록 모양(카드 수 · 빈 목록 · 주소 안내)을 그린다.
 * 예전에는 자리가 늘 「제목 막대 + 카드 3칸」이라 모임이 없는 동네에서는 카드 3칸 → 빈 안내 한 줄로 줄고 제목이
 * 「우리 동네 모임」 → 「Pasig City 모임」으로 바뀌었다 (실기 2026-12-05 04:56 PHT Samsung 정보 공유 → 모임).
 *
 * 값: 제목 종류(전체 지역 / 도시 / 우리 동네) + 도시 이름(구역 제목에 보이는 시/군 이름 그대로) + 카테고리별 목록 모양.
 * 로그아웃·계정 전환 정리 때 손님 칸만 남는다(`ACCOUNT_SHAPE_MEMORY_STORAGE_KEYS`) — 손님은 「전체 지역」이라 도시 이름이 없다.
 * 남는 위험: 마지막으로 본 뒤 동네에 모임이 생기거나 없어지면 다음 진입 1회는 예전 모양으로 그렸다가 바뀐다.
 */
export const MOIM_HOME_SHAPE_STORAGE_KEY = "dibay:moim-home-first-fold:v1";

export type MoimHomeListBody = "cards" | "empty" | "empty_preparing" | "no_address" | "city_unresolved";

export type MoimHomeListShape = { body: MoimHomeListBody; cards: number };

export type MoimHomeShape = {
  title: "all_regions" | "city" | "local";
  city: string | null;
  /** 카테고리 키(「전체」 = "") → 목록 모양 */
  lists: Record<string, MoimHomeListShape>;
};

const LIST_BODIES: ReadonlySet<string> = new Set(["cards", "empty", "empty_preparing", "no_address", "city_unresolved"]);
const LISTS_MAX = 12;
const CITY_MAX = 60;
/** 첫 화면에 보이는 카드 수 상한 — 그 아래는 화면 밖 */
export const MOIM_HOME_SHAPE_CARDS_MAX = 3;

function parseList(v: unknown): MoimHomeListShape | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const body = typeof o.body === "string" && LIST_BODIES.has(o.body) ? (o.body as MoimHomeListBody) : null;
  if (!body) return null;
  const cards = body === "cards" ? intInRange(o.cards, 1, MOIM_HOME_SHAPE_CARDS_MAX) : 0;
  if (cards === undefined) return null;
  return { body, cards };
}

export function parseMoimHomeShape(v: unknown): MoimHomeShape | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const title = o.title === "all_regions" || o.title === "city" || o.title === "local" ? o.title : null;
  if (!title) return null;
  const city = typeof o.city === "string" && o.city.trim() && o.city.length <= CITY_MAX ? o.city.trim() : null;
  if (title === "city" && !city) return null;
  const lists: Record<string, MoimHomeListShape> = {};
  if (o.lists && typeof o.lists === "object" && !Array.isArray(o.lists)) {
    for (const [k, raw] of Object.entries(o.lists as Record<string, unknown>).slice(0, LISTS_MAX)) {
      const parsed = parseList(raw);
      if (parsed && k.length <= 80) lists[k] = parsed;
    }
  }
  return { title, city: title === "city" ? city : null, lists };
}

export const moimHomeShapeMemory = createAccountShapeMemory<MoimHomeShape>(MOIM_HOME_SHAPE_STORAGE_KEY, parseMoimHomeShape);

export function moimHomeCategoryShapeKey(category: string | null | undefined): string {
  return (category ?? "").trim();
}

/** 목록 응답(준비됨) → 저장 모양 */
export function moimHomeListShapeFromResult(input: {
  hasAddress: boolean;
  areaStatus: string;
  itemCount: number;
  emptyKey: "moim_home_local_empty" | "moim_home_local_empty_preparing";
}): MoimHomeListShape {
  if (!input.hasAddress) return { body: input.areaStatus === "city_unresolved" ? "city_unresolved" : "no_address", cards: 0 };
  if (input.itemCount <= 0) return { body: input.emptyKey === "moim_home_local_empty_preparing" ? "empty_preparing" : "empty", cards: 0 };
  return { body: "cards", cards: Math.min(MOIM_HOME_SHAPE_CARDS_MAX, input.itemCount) };
}

/** 지금 모양에 한 카테고리 결과를 더한 새 모양(최근 카테고리가 앞 · 최대 12개) */
export function mergeMoimHomeShape(
  prev: MoimHomeShape | null,
  input: { title: MoimHomeShape["title"]; city: string | null; category: string | null; list: MoimHomeListShape }
): MoimHomeShape {
  const key = moimHomeCategoryShapeKey(input.category);
  const rest = Object.entries(prev?.lists ?? {}).filter(([k]) => k !== key);
  const lists = Object.fromEntries([[key, input.list] as const, ...rest].slice(0, LISTS_MAX));
  const city = input.title === "city" ? (input.city ?? "").trim().slice(0, CITY_MAX) || null : null;
  return { title: city || input.title !== "city" ? input.title : "local", city, lists };
}

const noopSubscribe = () => () => {};

/** 첫 화면 자리용 카테고리(탭 세션 기억) — 서버·하이드레이션 = 「전체」 */
export function useMoimHomeRememberedCategory(): string | null {
  return useSyncExternalStore(noopSubscribe, peekMoimHomeCategory, () => null);
}
