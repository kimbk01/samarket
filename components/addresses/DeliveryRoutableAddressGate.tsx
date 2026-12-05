"use client";

import { DibayPendingSpinner } from "@/components/ui/DibaySpinner";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { SAMARKET_ADDRESSES_UPDATED_EVENT } from "@/components/addresses/MandatoryAddressGate";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { StoresHubFirstFold } from "@/components/stores/home/hub/StoresHubFirstFold";
import { peekAppBootProfile } from "@/lib/app-boot/app-boot-store";
import { getCurrentUser } from "@/lib/auth/get-current-user";
import {
  fetchAddressDefaultsSnapshot,
  peekAddressDefaultsSnapshotAnyAge,
  peekFreshAddressDefaultsSnapshot,
  subscribeAddressDefaultsSnapshot,
} from "@/lib/addresses/fetch-address-defaults-client";
import { buildDeliveryAddressesHrefFromPath } from "@/lib/addresses/mypage-addresses-return-to";
import {
  clearDeliveryRoutableGateVerdict,
  deliveryRoutableGateVerdictFromSnapshot,
  peekDeliveryRoutableGateVerdict,
  resetDeliveryRoutableGateVerdictForTests,
  writeDeliveryRoutableGateVerdict,
  type DeliveryRoutableGateVerdict,
} from "@/lib/delivery/delivery-routable-gate-verdict";
import { MAIN_BOTTOM_NAV_BODY_CLEARANCE_CLASS } from "@/lib/layout/main-bottom-nav-hub-clearance";
import { STORES_DELIVERY_CONTENT_INNER_CLASS } from "@/lib/stores/stores-home-ui";
import { Sam } from "@/lib/ui/css-vars";

/**
 * CUT 5 — Delivery-only routable guard (does not change ADDRESS_COMPLETE).
 *
 * Blocks consumer Delivery surfaces when master exists but lat/lng is not routable.
 * Owner / admin store paths are excluded. Guests pass through.
 */

function isDeliveryConsumerPath(pathname: string): boolean {
  const p = pathname.split("?")[0]?.trim() || "";
  if (!p.startsWith("/stores")) return false;
  if (p === "/stores/owner" || p.startsWith("/stores/owner/")) return false;
  return true;
}

/** DIPICK 첫 화면(`/stores`) — 하위 화면(업종·매장·장바구니)은 제외 */
function isStoresHomeHubPath(pathname: string): boolean {
  const p = (pathname.split("?")[0] ?? "").replace(/\/+$/, "");
  return p === "/stores";
}

type GatePhase = "checking" | DeliveryRoutableGateVerdict;

/** 지금 보는 회원 id — 첫 그림 때 동기로 읽히는 캐시만(없으면 null = 계정 무관 마지막 판정) */
function peekViewerUid(): string | null {
  return peekAppBootProfile()?.id ?? getCurrentUser()?.id ?? null;
}

/**
 * 첫 판정 — 그리기 전에 동기로 정한다 (결함 D1 · 전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` §4-2-1).
 * 이번 실행의 주소 스냅샷(헤더와 같은 캐시) → 이번 문서 기억 → 복귀 새로고침 뒤 `sessionStorage` 순.
 * 예전(재감사 F3 2026-10-30)에는 모듈 변수만 있어 새로고침 뒤 첫 진입이 늘 「확인 중」 빈 상자였다.
 * 서버 그림·하이드레이션 첫 그림은 「확인 중」(같은 HTML) — `/stores` 첫 화면은 그때도 DIPICK 첫 화면 자리를 그린다.
 * 「보정」 안내는 확인된 값(신선한 스냅샷·이번 화면 효과 판정)일 때만 — 낡은 「보정」은 확인 중으로 두고 효과가 다시 판정한다.
 */
function peekInitialPhase(): DeliveryRoutableGateVerdict | null {
  /** 낡은 출처(만료 스냅샷·문서 기억·sessionStorage)의 「보정」은 null(확인 중) — 남은 위험 설계 판 2 §2-F */
  const fresh = peekFreshAddressDefaultsSnapshot();
  return peekDeliveryRoutableGateVerdict({
    snapshot: fresh ?? peekAddressDefaultsSnapshotAnyAge(),
    snapshotFresh: fresh != null,
    uid: peekViewerUid(),
  });
}
const peekServerPhase = (): DeliveryRoutableGateVerdict | null => null;

/** @internal vitest */
export function resetDeliveryRoutableAddressGateCacheForTests(): void {
  resetDeliveryRoutableGateVerdictForTests();
}

export function DeliveryRoutableAddressGate({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "";
  const { t } = useI18n();
  const peeked = useSyncExternalStore(subscribeAddressDefaultsSnapshot, peekInitialPhase, peekServerPhase);
  /** 이번 화면에서 효과가 확인한 판정 — 있으면 첫 판정보다 우선 */
  const [checked, setChecked] = useState<DeliveryRoutableGateVerdict | null>(null);
  const phase: GatePhase = checked ?? peeked ?? "checking";
  const phaseRef = useRef<GatePhase>(phase);
  useLayoutEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const setPhase = useCallback((next: DeliveryRoutableGateVerdict) => {
    writeDeliveryRoutableGateVerdict(peekViewerUid(), next);
    setChecked(next);
  }, []);

  /**
   * O12 (주소 감사 2026-12-06 §8): 판정이 끝났을 때 이 효과가 아직 살아 있을 때만 상태를 바꾼다 — 화면을 떠난 뒤 늦게 온 답이
   * 상태·기억(sessionStorage)을 바꾸지 않게. 비회원은 주소 기본값 요청 자체가 없다(`fetchAddressDefaultsSnapshot` O6).
   */
  const runCheck = useCallback(
    async (isLive: () => boolean) => {
      if (!isDeliveryConsumerPath(pathname)) {
        /** 사장님 화면 등 문지기 대상 밖 — 저장하지 않는다(배달 화면 판정을 덮지 않게) */
        if (isLive()) setChecked("pass");
        return;
      }
      let verdict: DeliveryRoutableGateVerdict;
      try {
        const snapshot = await fetchAddressDefaultsSnapshot({
          caller: "delivery_routable_gate",
          reason: "delivery_routable",
        });
        verdict = deliveryRoutableGateVerdictFromSnapshot(snapshot);
      } catch {
        verdict = "pass";
      }
      if (isLive()) setPhase(verdict);
    },
    [pathname, setPhase],
  );

  useEffect(() => {
    let live = true;
    /** 판정 차례 — 늦게 온 앞 판정(저장 전 답)이 뒤 판정을 덮지 않게 마지막 차례만 반영 (재감사 2026-12-06) */
    let seq = 0;
    const start = () => {
      const mine = ++seq;
      void runCheck(() => live && mine === seq);
    };
    start();
    const onRefresh = () => {
      /** 주소가 바뀌었다 — 보이는 판정은 유지한 채 저장값만 지우고 다시 판정(저장 뒤엔 채워진 기본값 캐시를 읽는다 · O5) */
      const shown = phaseRef.current;
      if (shown !== "checking") setChecked(shown);
      clearDeliveryRoutableGateVerdict();
      start();
    };
    window.addEventListener(SAMARKET_ADDRESSES_UPDATED_EVENT, onRefresh);
    return () => {
      live = false;
      window.removeEventListener(SAMARKET_ADDRESSES_UPDATED_EVENT, onRefresh);
    };
  }, [runCheck]);

  if (!isDeliveryConsumerPath(pathname) || phase === "pass") {
    return <>{children}</>;
  }

  if (phase === "checking") {
    /**
     * DIPICK 첫 화면(`/stores`)은 빈 상자 대신 하단 탭 뼈대·`loading.tsx`·화면 대기와 **같은** 첫 화면 자리 부품.
     * 그 밖의 배달 하위 화면은 예전 그대로(빈 자리 + 450ms 뒤 스피너).
     */
    if (isStoresHomeHubPath(pathname)) return <StoresHubFirstFold />;
    return (
      <div className={`min-h-[40vh] ${MAIN_BOTTOM_NAV_BODY_CLEARANCE_CLASS}`}>
        <div className={`${STORES_DELIVERY_CONTENT_INNER_CLASS} pt-8`}>
          <DibayPendingSpinner layout="inline" />
        </div>
      </div>
    );
  }

  const repairHref = buildDeliveryAddressesHrefFromPath(pathname, "");

  return (
    <div className={`min-h-[50vh] bg-sam-app ${MAIN_BOTTOM_NAV_BODY_CLEARANCE_CLASS}`}>
      <div className={`${STORES_DELIVERY_CONTENT_INNER_CLASS} space-y-4 pt-8`}>
        <h1 className="text-base font-semibold text-sam-fg">{t("store_delivery_routable_repair_title")}</h1>
        <p className="text-sm text-sam-muted">{t("store_err_delivery_customer_coords_required")}</p>
        <Link href={repairHref} className={Sam.btn.primary}>
          {t("store_address_manage_link")}
        </Link>
      </div>
    </div>
  );
}
