"use client";

/**
 * 광고·배너 거름 줄 — 하나뿐인 모양 (전체 광고 · 승인 대기 · 결제·환불 내역이 같은 부품을 쓴다).
 * 거름 값은 주소 쿼리(`?group=`·`?domain=`·`?currency=` …)에 둔다 — 광고 현황 숫자·다른 화면 링크가 같은 거름으로 연다.
 */
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, type ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import type { MessageKey } from "@/lib/i18n/messages";

/** 바깥 틀 — 모든 광고·배너 화면 같은 여백·폭 (AdminPageHeader 표준 `space-y-4 p-4`) */
export const ADS_CONSOLE_PAGE_CLASS = "space-y-4 p-4";

/** 거름 묶음 상자 */
export function AdsConsoleFilterPanel({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface p-3" role="search" data-ads-console-filters="1">
      {children}
    </div>
  );
}

/** 거름 한 줄: 이름 + 「전체」 + 값 칩 */
export function AdsConsoleFilterRow<V extends string>({
  labelKey,
  value,
  options,
  optionKey,
  onChange,
}: {
  labelKey: MessageKey;
  value: V | null;
  options: readonly V[];
  optionKey: (v: V) => MessageKey;
  onChange: (v: V | null) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t(labelKey)} data-ads-console-filter-row="1">
      <span className="w-20 shrink-0 text-[13px] text-sam-muted">{t(labelKey)}</span>
      <AdminChipButton selected={value == null} onClick={() => onChange(null)}>
        {t("ads_console_filter_all")}
      </AdminChipButton>
      {options.map((v) => (
        <AdminChipButton key={v} selected={value === v} onClick={() => onChange(v)}>
          {t(optionKey(v))}
        </AdminChipButton>
      ))}
    </div>
  );
}

/** 거름 한 줄 (칩이 아닌 입력 — 기간 등) */
export function AdsConsoleFilterField({ labelKey, children }: { labelKey: MessageKey; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px]" data-ads-console-filter-row="1">
      <span className="w-20 shrink-0 text-[13px] text-sam-muted">{t(labelKey)}</span>
      {children}
    </div>
  );
}

/** 날짜 입력 칸 (기간 거름) */
export const ADS_CONSOLE_DATE_FIELD = "h-10 rounded-ui-rect border border-sam-border bg-sam-surface px-2 text-[14px] text-sam-fg";

/** 주소 쿼리 거름 — 읽기 `sp.get` · 바꾸기 `setParams({ key: value|null })` (페이지 번호는 거름이 바뀌면 지운다) */
export function useAdsConsoleUrlParams() {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const query = sp.toString();
  const setParams = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(query);
      for (const [key, v] of Object.entries(patch)) {
        if (v) next.set(key, v);
        else next.delete(key);
      }
      if (!("page" in patch)) next.delete("page");
      const s = next.toString();
      router.replace(s ? `${pathname}?${s}` : pathname);
    },
    [pathname, query, router]
  );
  const reset = useCallback(() => router.replace(pathname), [pathname, router]);
  return { sp, query, setParams, reset };
}
