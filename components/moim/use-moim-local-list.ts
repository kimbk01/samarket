"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { moimApi } from "@/lib/moim/moim-client-api";
import { useHubDataRevisitGate } from "@/lib/http/hub-data-freshness";
import type { MoimCardDto, MoimViewerAreaDto } from "@/lib/moim/moim-api-types";

export type MoimLocalListState = {
  status: "idle" | "loading" | "ready" | "error";
  items: MoimCardDto[];
  hasAddress: boolean;
  /** 주소 안내 구분 — `no_address` 대표 주소 없음 · `city_unresolved` 시/군 미확정(다시 저장 필요) */
  areaStatus: MoimViewerAreaDto["status"];
  nextBefore: string | null;
  /** 보는 사람 모임 동네(시/군) 이름 — 없으면 null (R3 U1-local-title) */
  cityLabel: string | null;
  /** 비회원 「전체 지역」 목록 (비회원 둘러보기 계약 2026-12-01) */
  allRegions: boolean;
  /**
   * 지금 목록을 받은 카테고리(받기 전 = undefined). 카테고리를 바꾼 직후 한 그림은 아직 이전 카테고리 목록·「준비됨」이므로
   * 모양 기억은 이 값이 지금 카테고리와 같을 때만 쓴다 (재감사 2026-12-05 — 이전 카테고리 모양이 새 카테고리로 저장되던 것).
   */
  loadedCategory: string | null | undefined;
  loadingMore: boolean;
  reload: () => void;
  loadMore: () => void;
};

/** 우리 동네 모임 목록 — 카테고리·검색어가 바뀌면 처음부터, 「더 보기」는 nextBefore */
export function useMoimLocalList(q: { category?: string | null; q?: string | null; enabled?: boolean }): MoimLocalListState {
  const enabled = q.enabled !== false;
  const [status, setStatus] = useState<MoimLocalListState["status"]>("idle");
  const [items, setItems] = useState<MoimCardDto[]>([]);
  const [hasAddress, setHasAddress] = useState(true);
  const [areaStatus, setAreaStatus] = useState<MoimViewerAreaDto["status"]>("ok");
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [cityLabel, setCityLabel] = useState<string | null>(null);
  const [allRegions, setAllRegions] = useState(false);
  const [loadedCategory, setLoadedCategory] = useState<string | null | undefined>(undefined);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const seq = useRef(0);
  const gate = useHubDataRevisitGate();

  useEffect(() => {
    if (!enabled) {
      gate.reset();
      setStatus("idle");
      setItems([]);
      setNextBefore(null);
      return;
    }
    /** 화면 보관 뒤 다시 보일 때 — 같은 조건으로 60초 안에 받았으면 다시 받지 않는다 (라운지 머리글 5판 · 허브 공통 규칙) */
    const gateKey = `${q.category ?? ""}|${q.q ?? ""}|${reloadKey}`;
    if (gate.isFresh(gateKey)) return;
    /** 새로 받기 시작 = 예전 기록 지움 — 응답 전에 이전 조건으로 돌아와도 「받음」으로 보지 않는다(늦은 응답이 다른 조건 자리에 붙는 것 방지) */
    gate.reset();
    const my = ++seq.current;
    setStatus("loading");
    void moimApi.listLocal({ category: q.category, q: q.q }).then((r) => {
      if (my !== seq.current) return;
      if (!r.ok) {
        setStatus("error");
        return;
      }
      setItems(r.items);
      setHasAddress(r.hasAddress);
      setAreaStatus(r.areaStatus ?? (r.hasAddress ? "ok" : "no_address"));
      setNextBefore(r.nextBefore);
      setCityLabel((r.cityLabel ?? "").trim() || null);
      setAllRegions(r.allRegions === true);
      setLoadedCategory(q.category ?? null);
      setStatus("ready");
      gate.markLoaded(gateKey);
    });
  }, [enabled, q.category, q.q, reloadKey, gate]);

  const loadMore = useCallback(() => {
    if (!nextBefore || loadingMore) return;
    const my = seq.current;
    setLoadingMore(true);
    void moimApi.listLocal({ category: q.category, q: q.q, before: nextBefore }).then((r) => {
      setLoadingMore(false);
      if (my !== seq.current || !r.ok) return;
      setItems((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...r.items.filter((x) => !seen.has(x.id))];
      });
      setNextBefore(r.nextBefore);
    });
  }, [nextBefore, loadingMore, q.category, q.q]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  return { status, items, hasAddress, areaStatus, nextBefore, cityLabel, allRegions, loadedCategory, loadingMore, reload, loadMore };
}
