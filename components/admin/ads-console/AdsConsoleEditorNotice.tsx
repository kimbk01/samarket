"use client";

/**
 * 옛 광고 화면 안내 (설계 plan.html v3 §4 「옛 주소는 새 화면으로」) — 넘기지 않고 남긴 화면은 광고 상세 「자세히 편집」용
 * 편집 화면임을 맨 위에 밝히고, 목록·조치·가격이 있는 새 화면으로 가는 링크 하나를 둔다. 화면 동작은 바꾸지 않는다.
 * 화면별 문구·링크 = `ADS_CONSOLE_EDITOR_SCREENS` (legacy-redirects.ts · 시험 공용).
 */
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { ADS_CONSOLE_EDITOR_SCREENS, type AdsConsoleEditorScreen } from "@/lib/admin/ads-console/legacy-redirects";

export function AdsConsoleEditorNotice({ screen }: { screen: AdsConsoleEditorScreen }) {
  const { t } = useI18n();
  const def = ADS_CONSOLE_EDITOR_SCREENS[screen];
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2"
      data-ads-console-editor-notice={screen}
    >
      <p className="text-[13px] text-sam-fg">{t(def.body)}</p>
      <AdminActionLink size="sm" variant="secondary" href={def.href}>
        {t(def.link)}
      </AdminActionLink>
    </div>
  );
}
