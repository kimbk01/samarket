"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { resolveExplorationAddressLineFromSnapshot } from "@/lib/addresses/address-defaults-snapshot-resolvers";
import {
  fetchAddressDefaultsSnapshot,
  peekFreshAddressDefaultsSnapshot,
  type AddressDefaultsSnapshot,
} from "@/lib/addresses/fetch-address-defaults-client";
import { useAddressDefaultsBootRetry } from "@/lib/addresses/use-address-defaults-boot-retry";
import { SAMARKET_ADDRESSES_UPDATED_EVENT } from "@/components/addresses/MandatoryAddressGate";
import { getCurrentUser } from "@/lib/auth/get-current-user";
import { TEST_AUTH_CHANGED_EVENT } from "@/lib/auth/test-auth-store";

export type RepresentativeAddressLineState =
  | { status: "loading" }
  | { status: "ready"; line: string | null };

type RepresentativeAddressLineReady = Extract<RepresentativeAddressLineState, { status: "ready" }>;

function canLoadRepresentativeAddress(): boolean {
  return Boolean(getCurrentUser()?.id);
}

function lineStateFromExplorationSnapshot(snapshot: AddressDefaultsSnapshot | null): RepresentativeAddressLineReady {
  return { status: "ready", line: resolveExplorationAddressLineFromSnapshot(snapshot) };
}

/**
 * 대표(master) 주소 — 헤더 칩용 TITLE 한 줄(place/building → street/road → Barangay).
 * 경로 변경 시 **이전 줄을 유지한 채** 백그라운드 갱신(TTL 캐시·`silent` fetch) — 탭 전환마다「불러오는 중」깜빡임 방지.
 */
export function useRepresentativeAddressLine(): RepresentativeAddressLineState {
  const pathname = usePathname();
  const lastLineRef = useRef<string | null>(null);
  const requestGenerationRef = useRef(0);
  /** 이번 화면에서 서버(또는 신선한 캐시) 답을 받았는가 — 대표 주소 없음도 답이다 */
  const answeredRef = useRef(false);
  const [state, setState] = useState<RepresentativeAddressLineState>(() => {
    if (!canLoadRepresentativeAddress()) return { status: "ready", line: null };
    const snap = peekFreshAddressDefaultsSnapshot();
    if (!snap) return { status: "loading" };
    const next = lineStateFromExplorationSnapshot(snap);
    if (next.line?.trim()) lastLineRef.current = next.line.trim();
    return next;
  });

  const load = useCallback(async (opts?: { silent?: boolean; force?: boolean }) => {
    const requestGeneration = ++requestGenerationRef.current;
    if (!canLoadRepresentativeAddress()) {
      lastLineRef.current = null;
      setState({ status: "ready", line: null });
      return;
    }
    const silent = opts?.silent === true;
    if (!silent) setState({ status: "loading" });
    try {
      const snapshot = await fetchAddressDefaultsSnapshot({
        force: opts?.force === true,
        caller: "representative_address_line",
        reason: opts?.force === true ? "force_addresses_updated" : "pathname_silent_refresh",
      });
      if (requestGeneration !== requestGenerationRef.current) return;
      if (snapshot?.ok) answeredRef.current = true;
      if (snapshot == null) {
        if (!silent) setState({ status: "ready", line: null });
        return;
      }
      const next = lineStateFromExplorationSnapshot(snapshot);
      if (next.line?.trim()) lastLineRef.current = next.line.trim();
      setState(next);
    } catch {
      if (requestGeneration !== requestGenerationRef.current) return;
      if (!silent) setState({ status: "ready", line: null });
    }
  }, []);

  useEffect(() => {
    void load({ silent: true });
  }, [pathname, load]);

  useEffect(() => {
    const onPop = () => void load({ silent: true });
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [load]);

  useEffect(() => {
    /** 주소 관리 저장 직후 — 로딩 `…` 없이 갱신(깜빡임 방지) */
    /** O5: 저장 뒤엔 기본값 캐시가 저장 응답으로 채워져 있다 — 강제 재요청하지 않고 캐시를 읽는다(비워졌으면 1번 받음) */
    const onAddressesUpdated = () => void load({ silent: true });
    window.addEventListener(SAMARKET_ADDRESSES_UPDATED_EVENT, onAddressesUpdated);
    return () => window.removeEventListener(SAMARKET_ADDRESSES_UPDATED_EVENT, onAddressesUpdated);
  }, [load]);

  /**
   * O9 (주소 감사 2026-12-06 §8): 앱 시작 신호 재시도는 아직 서버 답을 한 번도 못 받았을 때만 — 대표 주소가 없는 회원은
   * 「표시 줄 없음」이 정상 답이라 신호마다 강제 재요청하던 것을 막는다. 강제가 아니라 캐시가 있으면 캐시를 읽는다.
   */
  useAddressDefaultsBootRetry(
    () => void load({ silent: true }),
    () => !answeredRef.current
  );

  useEffect(() => {
    const onAuthChanged = () => {
      if (getCurrentUser()?.id) {
        void load({ silent: false, force: true });
        return;
      }
      lastLineRef.current = null;
      setState({ status: "ready", line: null });
    };
    window.addEventListener(TEST_AUTH_CHANGED_EVENT, onAuthChanged);
    return () => window.removeEventListener(TEST_AUTH_CHANGED_EVENT, onAuthChanged);
  }, [load]);

  return state;
}
