"use client";

import { useEffect, useMemo, useState } from "react";
import { resolveMypageHomeStoreOwnerEntry, type MypageHomeStoreOwnerEntry } from "@/lib/mypage/mypage-home-menu-config";
import { getOwnerStoreGateState, type OwnerStoreGateState } from "@/lib/stores/store-admin-access";
import { fetchMeStoresListDeduped, parseStoreRowsFromMeStoresJson } from "@/lib/me/fetch-me-stores-deduped";
import { resolveOwnerActiveStoreIdFromOwnedList } from "@/lib/delivery/owner/resolve-owner-active-store";
import { useHubDataRevisitGate } from "@/lib/http/hub-data-freshness";
import {
  deliveryStoreOwnerEntryMemory,
  deliveryStoreOwnerEntryShapeFrom,
  gateFromDeliveryStoreOwnerEntryShape,
} from "@/lib/delivery/launch/delivery-store-owner-entry-memory";

/**
 * 배달 모집 배너 주 버튼·고객센터 FAB 유형용 — 보는 사람의 매장 상태 (설계 v3.2 §3-3).
 * 판정·문구·경로는 마이페이지 「매장」 진입과 같은 단일 함수 `resolveMypageHomeStoreOwnerEntry` 를 쓴다
 * (같은 사람이 어느 화면에서 보든 같은 안내: 매장 신청 / 매장 승인 진행 사항 + 상태 / 매장 진입).
 * `GET /api/me/stores` 응답으로 판정 — 401(비로그인) = 매장 없음.
 * 응답 전 = 이 기기에서 이 계정이 마지막으로 받은 상태(`deliveryStoreOwnerEntryMemory`), 그것도 없으면 `null`(버튼 자리만 잡음).
 * 받기 실패 = `null` (예전과 같음 — 지워진 매장 id 로 사장님 문의가 붙지 않게 기억 값을 쓰지 않는다 · 재감사 낮음 2).
 */
export type DeliveryStoreOwnerEntry = {
  entry: MypageHomeStoreOwnerEntry;
  gate: OwnerStoreGateState;
  /** 매장이 있으면 그 매장 id (고객센터 「매장 승인」 문의에 붙임) */
  storeId: string | null;
};

/** 기억된 매장 상태 → 버튼·FAB 값 (서버·하이드레이션 = null) — 첫 화면 자리(`StoresHomeRecruitingFirstFold`)도 같은 값을 쓴다 */
export function useRememberedDeliveryStoreOwnerEntry(): DeliveryStoreOwnerEntry | null {
  const shape = deliveryStoreOwnerEntryMemory.useShape();
  return useMemo(() => {
    if (!shape) return null;
    const gate = gateFromDeliveryStoreOwnerEntryShape(shape);
    return { entry: resolveMypageHomeStoreOwnerEntry(gate, shape.storeId), gate, storeId: shape.storeId };
  }, [shape]);
}

export function useDeliveryStoreOwnerEntry(enabled: boolean): DeliveryStoreOwnerEntry | null {
  const [value, setValue] = useState<DeliveryStoreOwnerEntry | null>(null);
  const [failed, setFailed] = useState(false);
  const remembered = useRememberedDeliveryStoreOwnerEntry();
  /**
   * D1 R3 (Owner 승인 2026-11-12 · `docs/audit/d1-remaining-items-design-2026-11-12.md` §2): 배달 탭 보관 화면이 다시 보일 때
   * 60초 안·같은 세대면 다시 받지 않는다(성공해서 값이 있을 때만 기록). 앱 복귀·계정 전환은 세대·보관대 비우기로 다시 받음.
   */
  const revisitGate = useHubDataRevisitGate();
  useEffect(() => {
    if (!enabled) return;
    if (revisitGate.isFresh("owner-entry")) return;
    let cancelled = false;
    fetchMeStoresListDeduped().then(
      ({ status, json }) => {
        if (cancelled) return;
        let rows = status === 401 ? [] : status >= 200 && status < 300 ? parseStoreRowsFromMeStoresJson(json) : null;
        if (!rows) {
          setValue(null);
          setFailed(true);
          return;
        }
        rows = rows ?? [];
        const gate = getOwnerStoreGateState(
          rows.map((s) => ({
            id: s.id,
            approval_status: String(s.approval_status ?? ""),
            rejected_reason: s.rejected_reason ?? null,
            revision_note: s.revision_note ?? null,
          }))
        );
        const firstId = rows.length ? resolveOwnerActiveStoreIdFromOwnedList(rows, null) : null;
        setValue({ entry: resolveMypageHomeStoreOwnerEntry(gate, firstId), gate, storeId: firstId ?? null });
        setFailed(false);
        deliveryStoreOwnerEntryMemory.write(deliveryStoreOwnerEntryShapeFrom(gate, firstId ?? null));
        revisitGate.markLoaded("owner-entry");
      },
      () => {
        if (cancelled) return;
        setValue(null);
        setFailed(true);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [enabled, revisitGate]);
  if (value) return value;
  return failed ? null : remembered;
}
