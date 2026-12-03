import type { AppLanguageCode } from "@/lib/i18n/config";
import { formatRelativeTimeAgo } from "@/lib/i18n/format-relative-time";
import type { MessageKey } from "@/lib/i18n/message-key";
import { translate } from "@/lib/i18n/messages";
import { getRuntimeAppLanguage } from "@/lib/i18n/runtime-app-language";

/**
 * 상품 카드용 포맷 유틸
 * - currency: 어드민 기본 통화 (KRW → ₩, PHP → ₱, 미지정 시 PHP)
 */
const CURRENCY_SYMBOL: Record<string, string> = {
  KRW: "₩",
  PHP: "₱",
  USD: "$",
};

/**
 * 어드민 통화 코드 → 가격 입력란에 쓸 단위 라벨 (₱, 원 등) — 페소는 화면 가격 표기와 같은 기호(Owner 2026-10-28).
 * 원·달러는 언어별 키 — ko 「원」「달러」(기존 그대로), en 「KRW」「USD」 (언어 재감사 2026-11-27).
 */
const CURRENCY_UNIT_LABEL_KEY: Record<string, MessageKey> = {
  KRW: "currency_unit_krw",
  USD: "currency_unit_usd",
};

function formatLocaleForCurrency(code: string): string {
  if (code === "PHP") return "en-PH";
  if (code === "KRW") return "ko-KR";
  return "en-US";
}

export function formatPrice(price: number | string, currency?: string): string {
  const raw = typeof price === "number" ? price : Number(price);
  if (Number.isNaN(raw)) return "";
  const code = (currency ?? "PHP").toUpperCase();
  const symbol = CURRENCY_SYMBOL[code] ?? `${code} `;
  const n = Math.round(raw);
  const loc = formatLocaleForCurrency(code);
  return `${symbol}${numberFormatForLocale(loc).format(n)}`;
}

/**
 * 언어별 숫자 형식 객체 1개 재사용 — `toLocaleString(loc)` 는 부를 때마다 형식 객체를 새로 만들어 카드 20장 목록에서 약 7ms 썼다
 * (실측 2026-12-04 00:32 PHT, 감사 `lounge-entry-full-audit` §8 P5-2). 옵션 없는 `toLocaleString(loc)` 와 출력이 같다.
 */
const numberFormatByLocale = new Map<string, Intl.NumberFormat>();
function numberFormatForLocale(loc: string | undefined): Intl.NumberFormat {
  const key = loc ?? "";
  let f = numberFormatByLocale.get(key);
  if (!f) {
    f = new Intl.NumberFormat(loc);
    numberFormatByLocale.set(key, f);
  }
  return f;
}

/** 스토어·배달 등 페소 고정 표시 */
export function formatMoneyPhp(amount: number | string): string {
  return formatPrice(amount, "PHP");
}

/**
 * 가격 입력 필드 앞에 표시할 통화 단위 (어드민 defaultCurrency 기준).
 * `language` 없으면 화면(런타임) 언어 — 호출처는 가능하면 `useI18n().language` 를 넘긴다.
 */
export function getCurrencyUnitLabel(currencyCode?: string, language?: AppLanguageCode): string {
  const code = (currencyCode ?? "PHP").toUpperCase();
  if (code === "PHP") return CURRENCY_SYMBOL.PHP;
  const key = CURRENCY_UNIT_LABEL_KEY[code];
  if (key) return translate(language ?? getRuntimeAppLanguage(), key);
  return code;
}

/** 숫자만 추출 후 천 단위 콤마 포맷 (입력용). 빈 문자열이면 "" 반환 */
export function formatPriceInput(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits === "") return "";
  const num = parseInt(digits, 10);
  if (Number.isNaN(num)) return "";
  return num.toLocaleString("en-US");
}

/** 금액/숫자 천 단위 콤마 (리스트·비슷한 매물 등 표시용) */
export function formatNumWithComma(v: string | number | null | undefined): string {
  if (v == null || v === "") return "0";
  const s = String(v).replace(/,/g, "").trim();
  const n = parseFloat(s);
  return Number.isNaN(n) ? s : n.toLocaleString();
}

/** 부동산 meta 보증금·월세 등 — 콤마 제거 후 숫자 (빈값·NaN → 0) */
export function parseMetaAmount(raw: unknown): number {
  if (raw == null) return 0;
  const s = String(raw).replace(/,/g, "").trim();
  if (s === "") return 0;
  const n = parseFloat(s);
  return Number.isNaN(n) ? 0 : n;
}

/** 전용면적 ㎡ → 평 (1평 ≈ 3.3058㎡) */
export function sqToPyeong(sq: number): string {
  return (sq / 3.3058).toFixed(1);
}

/** 앱 UI 상대 시각 — `localeOrLang`: `ko`/`en` 또는 BCP 47(레거시). 미지정 시 런타임 언어 */
export function formatTimeAgo(isoString: string, localeOrLang?: string): string {
  const lang: AppLanguageCode =
    localeOrLang === "en" || localeOrLang === "ko"
      ? localeOrLang
      : localeOrLang?.toLowerCase().startsWith("en")
        ? "en"
        : localeOrLang?.toLowerCase().startsWith("ko")
          ? "ko"
          : getRuntimeAppLanguage();
  return formatRelativeTimeAgo(isoString, lang);
}

/** 채팅 목록/방 내 시간 표시 */
export function formatChatTime(isoString: string): string {
  const date = new Date(isoString);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMin = Math.floor(diffMs / (1000 * 60));
  const diffDay = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (diffMin < 1) return "방금 전";
  if (diffMin < 60) return `${diffMin}분 전`;
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });
  }
  if (diffDay === 1) return `어제 ${date.toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" })}`;
  if (diffDay < 7) return date.toLocaleDateString("ko-KR", { weekday: "short" });
  return date.toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" });
}
