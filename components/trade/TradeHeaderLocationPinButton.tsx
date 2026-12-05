"use client";

import { Tier1TitleAreaButton } from "@/components/layout/Tier1TitleAreaButton";

import { TRADE_MARKETPLACE_HYDRATE_RETRY_DELAYS_MS } from "@/lib/trade/location/use-trade-marketplace-location-hydrate";
import { useCallback, useEffect, useRef, useState } from "react";
import { MapPin } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import {
  SAM_TIER1_HEADER_ACTION_BTN_CLASS,
  SAM_TIER1_HEADER_ICON_GLYPH_CLASS,
  SAM_TIER1_HEADER_ICON_STROKE_WIDTH,
  samTier1HeaderIconMicro,
} from "@/lib/ui/tier1-header-icon";
import { loadTradeBrowseMyRegion } from "@/components/trade/location/use-trade-browse-my-region";
import {
  parseTradeLocationScopeFromSearchParams,
  peekTradeLguDisplayLabel,
  rememberTradeLguDisplayLabel,
} from "@/lib/trade/location/trade-location-scope";
import { SAMARKET_ADDRESSES_UPDATED_EVENT } from "@/lib/addresses/addresses-updated-event";
import { getSyncViewerUserIdForClient } from "@/lib/auth/get-current-user";
import { resolveTradeUnsetPreview } from "@/lib/trade/location/trade-unset-preview";
import { TradeBrowseLocationSheet } from "@/components/trade/location/TradeBrowseLocationSheet";
import {
  TRADE_LOCATION_SHEET_OPEN_EVENT,
  TRADE_LOCATION_SHEET_QUERY_PARAM,
} from "@/lib/trade/location/trade-location-sheet-event";
import { replacePerformanceMark } from "@/lib/performance/performance-mark-replace";
import { addressRecordFromRegion, formatAddress } from "@/lib/addresses/address-format";

async function fetchNationalLguLabel(canonicalId: string): Promise<string | null> {
  const cached = peekTradeLguDisplayLabel(canonicalId);
  if (cached) return cached;
  try {
    const res = await fetch(`/api/trade/national-lgu?id=${encodeURIComponent(canonicalId)}`, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { item?: { displayName?: string } };
    const name = json.item?.displayName?.trim() ?? "";
    if (!name) return null;
    rememberTradeLguDisplayLabel(canonicalId, name);
    return name;
  } catch {
    return null;
  }
}

/** Header hint: `{place} · {전체|Nkm}` — place truncates; suffix must never clip. */
export function buildTradeHeaderLocationHintParts(input: {
  mode: "all" | "city" | "unset" | "invalid";
  cityLabel: string | null;
  radiusKm: number | null;
  userPlaceLabel: string | null;
  allLabel: string;
  fallbackPlaceLabel: string;
  invalidLabel?: string;
}): { place: string | null; suffix: string } {
  if (input.mode === "unset") {
    return { place: null, suffix: input.allLabel };
  }
  if (input.mode === "invalid") {
    return { place: null, suffix: input.invalidLabel ?? input.fallbackPlaceLabel };
  }
  if (input.mode === "city") {
    const place = (input.cityLabel ?? "").trim() || input.fallbackPlaceLabel;
    const km =
      typeof input.radiusKm === "number" && Number.isFinite(input.radiusKm)
        ? Math.round(input.radiusKm)
        : null;
    return { place, suffix: km != null ? `${km}km` : input.allLabel };
  }
  const place = (input.userPlaceLabel ?? "").trim() || null;
  return { place, suffix: input.allLabel };
}

/** 나의 지역 일시 실패 시 유한 재시도 — hydrate 정책과 같은 간격(단일 정의). */
const MY_REGION_RETRY_DELAYS_MS = TRADE_MARKETPLACE_HYDRATE_RETRY_DELAYS_MS;

/** `icon-only` — 거래 상단 탭 줄(시안 v2): 📍 아이콘만, 위치 이름은 시트 안에서 본다 */
/** `title` — 1단 제목 뒤 「· 동네 ⌄」 (Owner 「3판대로 구현」 2026-11-12, 시안 N3) — 시트·지역 상태는 그대로 */
export type TradeHeaderLocationPinPlacement = "icon-cluster" | "beside-title" | "below-title" | "icon-only" | "title";

/**
 * Trade header MapPin — 거래 D (Owner 2026-10-28): 📍 위치 시트(`TradeBrowseLocationSheet`)를 연다.
 * 예전 위치 화면 3장은 없앴다(옛 주소 → `/market?locSheet=1` → 이 버튼이 시트를 연다).
 */
export function TradeHeaderLocationPinButton({
  placement = "icon-cluster",
}: {
  placement?: TradeHeaderLocationPinPlacement;
} = {}) {
  const { t } = useI18n();
  const pathname = usePathname() ?? "/market";
  const searchParams = useSearchParams();
  const router = useRouter();
  const [myRegion, setMyRegion] = useState<{
    canonicalId: string;
    displayName: string;
  } | null>(null);
  const [committedLabel, setCommittedLabel] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const committedScope = parseTradeLocationScopeFromSearchParams(searchParams);
  const isFiltered = committedScope.mode === "city";
  const locationUnset = committedScope.mode === "unset";
  /**
   * PR C (설계 resume-network-recovery-2026-12-03 §5-2 D8): 동네 확인 중이면 이 기기에 남은 마지막 확정 동네 이름을 「…」 대신 보인다.
   * 첫 렌더는 「…」 그대로(서버 HTML 과 같게), 마운트 뒤 읽는다. 확정되면 원래 경로(URL 동네 이름)로 바뀐다.
   */
  const [unsetSavedLabel, setUnsetSavedLabel] = useState<string | null>(null);
  const searchKeyForPreview = searchParams.toString();
  useEffect(() => {
    // 목록 미리 보기와 같은 규칙(마켓 목록 화면 · 기기 저장 목록 있음)일 때만 — 목록은 스피너인데 제목만 동네가 보이지 않게
    setUnsetSavedLabel(
      locationUnset && pathname === "/market"
        ? resolveTradeUnsetPreview({ pathname, search: searchKeyForPreview, currentUserId: getSyncViewerUserIdForClient() })?.label ?? null
        : null
    );
  }, [locationUnset, pathname, searchKeyForPreview]);

  useEffect(() => {
    if (committedScope.mode !== "city") {
      setCommittedLabel(null);
      return;
    }
    const peek = peekTradeLguDisplayLabel(committedScope.canonicalId);
    if (peek) {
      setCommittedLabel(peek);
      return;
    }
    let cancelled = false;
    void fetchNationalLguLabel(committedScope.canonicalId).then((name) => {
      if (!cancelled) setCommittedLabel(name);
    });
    return () => {
      cancelled = true;
    };
  }, [committedScope]);

  const myRegionRetryTimerRef = useRef<number | null>(null);
  const myRegionGenRef = useRef(0);

  /**
   * 일시 실패(네트워크·5xx)는 「대표주소 없음」으로 지우지 않고 마지막 값을 유지한 채
   * 유한 재시도(1s·2s·4s). 대표주소 없음·LGU 미해결만 null.
   */
  const loadMyRegion = useCallback(async () => {
    const gen = ++myRegionGenRef.current;
    if (myRegionRetryTimerRef.current != null) {
      window.clearTimeout(myRegionRetryTimerRef.current);
      myRegionRetryTimerRef.current = null;
    }
    for (let attempt = 0; ; attempt += 1) {
      const result = await loadTradeBrowseMyRegion();
      if (gen !== myRegionGenRef.current) return;
      if (result.status === "ready") {
        setMyRegion(result.region);
        return;
      }
      if (result.status === "missing") {
        setMyRegion(null);
        return;
      }
      const delay = MY_REGION_RETRY_DELAYS_MS[attempt];
      if (delay == null) return;
      await new Promise<void>((resolve) => {
        myRegionRetryTimerRef.current = window.setTimeout(() => {
          myRegionRetryTimerRef.current = null;
          resolve();
        }, delay);
      });
      if (gen !== myRegionGenRef.current) return;
    }
  }, []);

  useEffect(() => {
    void loadMyRegion();
    return () => {
      myRegionGenRef.current += 1;
      if (myRegionRetryTimerRef.current != null) {
        window.clearTimeout(myRegionRetryTimerRef.current);
        myRegionRetryTimerRef.current = null;
      }
    };
  }, [loadMyRegion]);

  useEffect(() => {
    const onAddressesUpdated = () => {
      void loadMyRegion();
    };
    window.addEventListener(SAMARKET_ADDRESSES_UPDATED_EVENT, onAddressesUpdated);
    return () => window.removeEventListener(SAMARKET_ADDRESSES_UPDATED_EVENT, onAddressesUpdated);
  }, [loadMyRegion]);

  const onPinClick = useCallback(() => {
    replacePerformanceMark("trade_browse_loc_pin_tap");
    setSheetOpen(true);
  }, []);

  /**
   * 화면에 실제로 보이는 버튼만 신호를 받는다 — 1단 제목에 놓이면(`title`) 화면 전환용 머리글 사본(높이 0)에도 같은 버튼이
   * 하나 더 그려져, 신호 하나에 시트가 두 번 열리지 않게 (Owner 「3판대로 구현」 2026-11-12 개발 서버 실측: 버튼 2개, 하나는 높이 0).
   */
  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const isShownOnScreen = useCallback(() => {
    const el = anchorRef.current;
    if (!el) return true;
    return el.getClientRects().length > 0 && el.getBoundingClientRect().height > 0;
  }, []);

  /** 다른 입구(빈 목록 「위치 선택」 등)의 열기 신호 */
  useEffect(() => {
    const onOpen = () => {
      if (!isShownOnScreen()) return;
      setSheetOpen(true);
    };
    window.addEventListener(TRADE_LOCATION_SHEET_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(TRADE_LOCATION_SHEET_OPEN_EVENT, onOpen);
  }, [isShownOnScreen]);

  /** 옛 위치 화면 주소(307 → `?locSheet=1`) — 시트를 열고 주소에서 표시를 지운다 */
  const locSheetRequested = searchParams.get(TRADE_LOCATION_SHEET_QUERY_PARAM) === "1";
  useEffect(() => {
    if (!locSheetRequested) return;
    if (!isShownOnScreen()) return;
    setSheetOpen(true);
    const next = new URLSearchParams(searchParams.toString());
    next.delete(TRADE_LOCATION_SHEET_QUERY_PARAM);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [isShownOnScreen, locSheetRequested, pathname, router, searchParams]);

  const hintParts = buildTradeHeaderLocationHintParts({
    mode:
      committedScope.mode === "city"
        ? "city"
        : committedScope.mode === "unset"
          ? "unset"
          : committedScope.mode === "invalid"
            ? "invalid"
            : "all",
    /** 위치 이름 = 공개 단계(「Bacoor City」, 「City of Bacoor」 아님) — 주소 단일 정의 2단계 D5 */
    cityLabel:
      committedScope.mode === "city"
        ? formatAddress(
            addressRecordFromRegion({ cityLguId: committedScope.canonicalId, cityText: committedLabel }),
            "public",
          )
        : committedLabel,
    radiusKm: committedScope.mode === "city" ? committedScope.radiusKm : null,
    userPlaceLabel: myRegion
      ? formatAddress(addressRecordFromRegion({ cityLguId: myRegion.canonicalId, cityText: myRegion.displayName }), "public")
      : null,
    allLabel: locationUnset ? t("trade_location_resolving_city") : t("trade_location_all"),
    fallbackPlaceLabel: t("trade_location_section_region"),
    invalidLabel: t("trade_location_invalid"),
  });

  const headerHintAria = hintParts.place
    ? `${hintParts.place} · ${hintParts.suffix}`
    : hintParts.suffix;

  const ariaLabel = `${t("trade_location_pin_aria")}: ${headerHintAria}`;

  if (placement === "title") {
    /** 시·군을 골랐으면 그 이름(반경이 있으면 「Pasay 5km」), 전체면 「전체」, 아직 확인 중이면 「…」(긴 안내 문구는 제목 자리에 넣지 않음) */
    const titleLabel = locationUnset
      ? unsetSavedLabel ?? "…"
      : hintParts.place
      ? committedScope.mode === "city" && committedScope.radiusKm != null
        ? `${hintParts.place} ${hintParts.suffix}`
        : hintParts.place
      : hintParts.suffix;
    return (
      <span ref={anchorRef} className="inline-flex min-w-0">
        <Tier1TitleAreaButton
          label={titleLabel}
          active={isFiltered}
          ariaLabel={ariaLabel}
          expanded={sheetOpen}
          onClick={onPinClick}
        />
        <TradeBrowseLocationSheet open={sheetOpen} onClose={() => setSheetOpen(false)} />
      </span>
    );
  }

  const besideTitle = placement === "beside-title";
  const belowTitle = placement === "below-title";
  const iconOnly = placement === "icon-only";
  const showInlineHint = besideTitle || belowTitle;

  const hintTextClass = belowTitle
    ? "text-[13px] font-semibold leading-5 text-sam-fg"
    : "text-[11px] font-semibold leading-[22px] text-sam-fg";

  return (
    <>
    <button
      type="button"
      className={
        belowTitle
          ? `inline-flex max-w-full min-w-0 items-center gap-1 rounded-ui-rect py-0.5 text-left ${samTier1HeaderIconMicro}`
          : besideTitle
            ? `inline-flex max-w-[min(62vw,15.5rem)] min-w-0 shrink items-center gap-1 self-center rounded-ui-rect px-1 py-0 text-left ${samTier1HeaderIconMicro}`
            : `${SAM_TIER1_HEADER_ACTION_BTN_CLASS} relative ${
                isFiltered ? "text-sam-primary" : ""
              }`
      }
      aria-label={ariaLabel}
      aria-haspopup="dialog"
      aria-expanded={sheetOpen}
      onClick={onPinClick}
    >
      <MapPin
        className={
          showInlineHint
            ? "h-[18px] w-[18px] shrink-0 text-sam-primary"
            : `${SAM_TIER1_HEADER_ICON_GLYPH_CLASS} text-sam-primary`
        }
        strokeWidth={SAM_TIER1_HEADER_ICON_STROKE_WIDTH}
        fill="currentColor"
        fillOpacity={0.18}
        aria-hidden
      />
      {showInlineHint ? (
        <span className={`flex min-w-0 items-center gap-1 ${hintTextClass}`}>
          {hintParts.place ? (
            <>
              <span className="min-w-0 truncate">{hintParts.place}</span>
              <span className="shrink-0 text-sam-fg-muted" aria-hidden>
                ·
              </span>
              <span className="shrink-0 text-sam-primary">{hintParts.suffix}</span>
            </>
          ) : (
            <span className="shrink-0 text-sam-primary">{hintParts.suffix}</span>
          )}
        </span>
      ) : !iconOnly && (hintParts.place || isFiltered) ? (
        <span className="absolute -bottom-0.5 left-1/2 flex max-w-[7.5rem] -translate-x-1/2 items-center gap-0.5 text-[9px] font-semibold leading-none text-sam-primary">
          {hintParts.place ? (
            <>
              <span className="min-w-0 truncate">{hintParts.place}</span>
              <span className="shrink-0">· {hintParts.suffix}</span>
            </>
          ) : (
            <span className="shrink-0">{hintParts.suffix}</span>
          )}
        </span>
      ) : null}
    </button>
    <TradeBrowseLocationSheet open={sheetOpen} onClose={() => setSheetOpen(false)} />
    </>
  );
}
