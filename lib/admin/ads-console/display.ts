/**
 * 광고 콘솔 화면 표시 — 문구 키 · 돈 표시(`currency-display-contract` 만) · 기간 (클라이언트 안전, 서버 모듈 import 없음).
 */
import type { MessageKey } from "@/lib/i18n/messages";
import { CURRENCY_DISPLAY_LABELS, formatCurrencyAmount } from "@/lib/currency/currency-display-contract";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { adLocationLabel } from "@/lib/admin/ads-ledger/ad-location-label";
import type {
  AdsConsoleAction,
  AdsConsoleAdvertiserClass,
  AdsConsoleCurrency,
  AdsConsoleDomain,
  AdsConsoleKindGroup,
  AdsConsoleRow,
  AdsConsoleStatus,
} from "@/lib/admin/ads-console/types";

export const adsConsoleGroupKey = (g: AdsConsoleKindGroup) => `ads_console_group_${g}` as MessageKey;
export const adsConsoleStatusKey = (s: AdsConsoleStatus) => `ads_console_status_${s}` as MessageKey;
export const adsConsoleActionKey = (a: AdsConsoleAction) => `ads_console_action_${a}` as MessageKey;
export const adsConsoleClassKey = (c: AdsConsoleAdvertiserClass) => `ads_console_class_${c}` as MessageKey;
export const adsConsoleDomainKey = (d: AdsConsoleDomain) => `ads_console_domain_${d}` as MessageKey;
export const adsConsoleCurrencyKey = (c: AdsConsoleCurrency) => `ads_console_currency_${c}` as MessageKey;

/** 금액 — 포인트 `1,500P` · Cash `₱1,500.00 Cash` (Cash 는 minor) · 무료/없음 = null */
export function formatAdsConsoleMoney(currency: AdsConsoleCurrency, amount: number | null | undefined, language: "ko" | "en"): string | null {
  if (amount == null || currency === "free") return null;
  if (currency === "point") return formatCurrencyAmount({ currency: "point", amount, compactPoint: true });
  return `${formatCurrencyAmount({ currency: "cash", amount, isMinor: true })} ${CURRENCY_DISPLAY_LABELS.cash[language]}`;
}

/** 기간 (PHT) — 「11-30 22:41 ~ 12-14 22:41」 · 끝이 없으면 「제한 없음」 키를 화면이 붙인다 */
export function formatAdsConsolePeriod(startAt: string | null, endAt: string | null): { start: string | null; end: string | null } {
  const f = (v: string | null) => (v ? formatAdminManilaDateTime(v) : null);
  return { start: f(startAt), end: f(endAt) };
}

/** 나오는 곳 — 원장 위치 문구 함수 그대로 (홈 배너는 「홈 배너 n번째」 대신 종류 이름) */
export function adsConsoleLocationLabel(row: Pick<AdsConsoleRow, "kind" | "locationKey" | "locationTarget" | "locationTargetName">, ko: boolean): string | null {
  if (row.kind === "home_banner") return null;
  return adLocationLabel(
    { kind: row.kind, locationKey: row.locationKey, locationTarget: row.locationTarget, locationTargetName: row.locationTargetName },
    ko
  );
}

/** 결제 상태 문구 키 */
export function adsConsolePayStatusKey(payStatus: string): MessageKey {
  switch (payStatus) {
    case "paid":
      return "ads_console_pay_paid" as MessageKey;
    case "held":
      return "ads_console_pay_held" as MessageKey;
    case "refunded":
      return "ads_console_pay_refunded" as MessageKey;
    case "partial_refund":
      return "ads_console_pay_partial_refund" as MessageKey;
    case "unpaid":
      return "ads_console_pay_unpaid" as MessageKey;
    default:
      return "ads_console_pay_none" as MessageKey;
  }
}

/** 상태 배지 색 */
export function adsConsoleStatusTone(s: AdsConsoleStatus): "neutral" | "waiting" | "progress" | "success" | "warning" | "danger" {
  switch (s) {
    case "pending":
      return "waiting";
    case "live":
      return "success";
    case "scheduled":
      return "progress";
    case "paused":
      return "warning";
    case "rejected":
    case "deleted":
      return "danger";
    default:
      return "neutral";
  }
}
