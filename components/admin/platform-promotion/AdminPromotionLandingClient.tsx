"use client";

import Link from "next/link";
import { AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { findAdminMenuByKey } from "@/lib/admin/find-admin-menu-item";
import { adminMenu, filterMenuForPublicSidebar, type AdminMenuItem } from "@/components/admin/admin-menu";

/**
 * 플랫폼 운영 홈 — 카드 = 사이드바 「플랫폼 운영」 메뉴 정의 그대로 (시스템·플랫폼 운영 감사 v2 · Owner 2026-12-01).
 * 손으로 적은 카드 목록을 두지 않는다: 다른 탭 화면으로 가는 카드·사이드바와 다른 이름이 생길 수 없게 메뉴에서 만든다.
 */
const PROMOTION_WORKSPACE_KEY = "promotion";
const PROMOTION_HOME_KEY = "promotion-home";

type HubSection = { key: string; titleKey: AdminMenuItem["titleKey"]; leaves: AdminMenuItem[] };

export function buildPromotionHubSections(menu: AdminMenuItem[] = adminMenu): HubSection[] {
  const ws = findAdminMenuByKey(filterMenuForPublicSidebar(menu), PROMOTION_WORKSPACE_KEY);
  const out: HubSection[] = [];
  for (const node of ws?.children ?? []) {
    if (node.key === PROMOTION_HOME_KEY) continue;
    const leaves = node.children?.length ? node.children.filter((c) => c.path) : node.path ? [node] : [];
    if (leaves.length) out.push({ key: node.key, titleKey: node.titleKey, leaves });
  }
  return out;
}

export function AdminPromotionLandingClient() {
  const { t, safeT } = useI18n();
  const sections = buildPromotionHubSections();

  return (
    <div className="space-y-6 p-4" data-admin-promotion-landing="1">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[16px] font-semibold">{t("admin_menu_promotion_home")}</h1>
          <p className="mt-1 max-w-2xl text-sm text-sam-muted" data-admin-promotion-workspace-purpose="1">
            {safeT("admin_promotion_landing_desc")}
          </p>
        </div>
        <AdminActionLink href="/admin/platform-events/new" variant="primary" data-admin-promotion-create-cta="1">
          {safeT("admin_platform_events_create")}
        </AdminActionLink>
      </div>

      {sections.map((section) => (
        <section key={section.key} className="space-y-2" data-admin-promotion-section={section.key}>
          <h2 className="text-[13px] font-semibold text-sam-muted">{section.titleKey ? t(section.titleKey) : ""}</h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {section.leaves.map((leaf) => (
              <li key={leaf.key}>
                <Link
                  href={leaf.path!}
                  data-admin-promotion-entry={leaf.key}
                  className="flex items-center justify-between gap-2 rounded-ui-rect border border-sam-border bg-sam-surface p-4 hover:bg-sam-fg/5"
                >
                  <span className="font-semibold text-sam-fg">{leaf.titleKey ? t(leaf.titleKey) : leaf.key}</span>
                  <span className="text-[12px] font-medium text-sam-fg/80">{safeT("admin_go_to_management")}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
