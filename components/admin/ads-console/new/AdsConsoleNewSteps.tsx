"use client";

/** 광고 등록 단계 안내 (설계 §4): 나오는 곳 → 그림 → 연결 → 기간 → 노출 시작/예약/초안 — 모든 종류 같은 순서 */
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { ADS_NEW_STEPS } from "@/lib/admin/ads-console/c2/new-kinds";
import { C2_NEW_STEP_LABEL } from "@/lib/admin/ads-console/c2/labels";

export function AdsConsoleNewSteps() {
  const { t } = useI18n();
  return (
    <ol
      className="flex flex-wrap items-center gap-1 rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 text-[13px] text-sam-fg"
      aria-label={t("ads_console_c2_steps_aria")}
      data-ads-console-new-steps="1"
    >
      <li className="mr-1 text-[12px] font-semibold text-sam-muted">{t("ads_console_c2_steps_label")}</li>
      {ADS_NEW_STEPS.map((s, i) => (
        <li key={s} className="flex items-center gap-1" data-ads-console-new-step={s}>
          {i > 0 ? <span className="text-sam-muted">›</span> : null}
          <span className="font-semibold">{`${i + 1}. ${t(C2_NEW_STEP_LABEL[s])}`}</span>
        </li>
      ))}
    </ol>
  );
}
