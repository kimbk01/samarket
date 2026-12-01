"use client";

/**
 * 신고함 범위 탭 (정보 공유 단독 운영 1단계 · 2026-12-01) — 메뉴 「신고함」 하나 안에서
 * 정보 공유 신고(`/admin/community/reports`) ↔ 모임 신고(`/admin/community/moims/reports`) 를 오간다.
 * 두 원장은 모델이 달라 목록은 각자 그대로 쓰고, 진입·건수만 한곳에 모은다.
 */
import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { ReportInboxScopeCounts } from "@/lib/admin/community-admin/report-inbox-scope-counts";

export const REPORT_INBOX_SCOPE_HREF = {
  community: "/admin/community/reports",
  moim: "/admin/community/moims/reports",
} as const;

export function ReportInboxScopeTabs({
  active,
  counts,
}: {
  active: keyof typeof REPORT_INBOX_SCOPE_HREF;
  counts: ReportInboxScopeCounts;
}) {
  const { t } = useI18n();
  const items: { key: keyof typeof REPORT_INBOX_SCOPE_HREF; label: string; count: number | null }[] = [
    { key: "community", label: t("admin_community_report_scope_feed"), count: counts.community },
    { key: "moim", label: t("admin_community_report_scope_moim"), count: counts.moim },
  ];
  return (
    <nav aria-label={t("admin_community_report_scope_aria")} className="flex flex-wrap gap-1 border-b border-sam-border" data-admin-report-scope-tabs>
      {items.map((it) => {
        const on = it.key === active;
        return (
          <Link
            key={it.key}
            href={REPORT_INBOX_SCOPE_HREF[it.key]}
            aria-current={on ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-[14px] ${
              on ? "border-sam-primary font-semibold text-sam-primary" : "border-transparent text-sam-muted hover:text-sam-fg"
            }`}
          >
            {it.label}
            {it.count != null ? (
              <span
                className={`ml-1.5 tabular-nums ${it.count > 0 && !on ? "font-semibold text-sam-danger" : ""}`}
              >
                {it.count}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
