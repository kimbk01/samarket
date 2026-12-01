"use client";

/**
 * 신고함 범위 탭 (정보 공유 단독 운영 1단계 · 2026-12-01) — 메뉴 「신고함」 하나 안에서
 * 정보 공유 신고(`/admin/community/reports`) ↔ 모임 신고(`/admin/community/moims/reports`) 를 오간다.
 * 두 원장은 모델·권한 키가 달라(reports / moim) 목록은 각자 그대로 쓰고, 진입·건수만 한곳에 모은다.
 * 열 수 없는 탭은 서버가 `allowed:false` 로 넘겨 숨긴다 — 탭이 하나뿐이면 탭 줄을 그리지 않는다.
 */
import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import type {
  ReportInboxScopeCounts,
  ReportInboxScopeKey,
} from "@/lib/admin/community-admin/report-inbox-scope-counts";

const SCOPES: { key: ReportInboxScopeKey; href: string; labelKey: MessageKey }[] = [
  { key: "community", href: "/admin/community/reports", labelKey: "admin_community_report_scope_feed" },
  { key: "moim", href: "/admin/community/moims/reports", labelKey: "admin_community_report_scope_moim" },
];

export function ReportInboxScopeTabs({ active, counts }: { active: ReportInboxScopeKey; counts: ReportInboxScopeCounts }) {
  const { t } = useI18n();
  const items = SCOPES.filter((s) => counts[s.key].allowed);
  if (items.length < 2) return null;
  return (
    <nav aria-label={t("admin_community_report_scope_aria")} className="flex flex-wrap gap-1 border-b border-sam-border" data-admin-report-scope-tabs>
      {items.map((it) => {
        const on = it.key === active;
        const count = counts[it.key].count;
        return (
          <Link
            key={it.key}
            href={it.href}
            aria-current={on ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-[14px] ${
              on ? "border-sam-primary font-semibold text-sam-primary" : "border-transparent text-sam-muted hover:text-sam-fg"
            }`}
          >
            {t(it.labelKey)}
            {count != null ? (
              <span className={`ml-1.5 tabular-nums ${count > 0 && !on ? "font-semibold text-sam-danger" : ""}`}>{count}</span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
