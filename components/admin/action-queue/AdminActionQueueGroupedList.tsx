"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import {
  ADMIN_ACTION_QUEUE_GROUPS,
  ADMIN_ACTION_QUEUE_REGISTRY_BY_KEY,
  type AdminActionQueueCategoryResult,
  type AdminActionQueueGroup,
} from "@/lib/admin/admin-action-queue-registry";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import type { MessageKey } from "@/lib/i18n/message-key";

/**
 * 「전체 처리 대기함」 묶음 목록 (시스템·플랫폼 운영 감사 v2 · Owner 2026-12-01).
 * 원본 = 종(/api/admin/admin-bell)과 같은 응답의 `categories` + 레지스트리 하나 — 숫자 계산을 따로 하지 않는다.
 * - 관리자 처리 항목(inTotal)만 합계 · 사장님 처리 항목은 맨 아래 별도 묶음(합계 제외)
 * - 불러오지 못한 항목은 「확인 불가」 (0 으로 숨기지 않음)
 * - 줄 = 이름 · 서비스 · 건수 · 버튼 하나, 누르면 같은 필터의 처리 목록(listHref)
 */
const GROUP_LABEL: Record<AdminActionQueueGroup, MessageKey> = {
  finance: "admin_cp_queue_group_finance",
  reports: "admin_cp_queue_group_reports",
  ads: "admin_cp_queue_group_ads",
  stores: "admin_cp_queue_group_stores",
  delivery: "admin_cp_queue_group_delivery",
  support: "admin_cp_queue_group_support",
};

type Row = AdminActionQueueCategoryResult & { group: AdminActionQueueGroup };

export function AdminActionQueueGroupedList({
  categories,
  loading,
  loadFailed = false,
}: {
  categories: readonly AdminActionQueueCategoryResult[];
  loading: boolean;
  /** 한 번도 불러오지 못함 — 「처리할 일 없음」 대신 확인 불가로 보인다 (0 으로 위장 금지) */
  loadFailed?: boolean;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [filter, setFilter] = useState<AdminActionQueueGroup | "all">("all");
  const [includeZero, setIncludeZero] = useState(false);

  const rows = useMemo<Row[]>(
    () =>
      categories
        .filter((c) => c.status !== "forbidden" && c.listHref)
        .flatMap((c) => {
          const def = ADMIN_ACTION_QUEUE_REGISTRY_BY_KEY.get(c.key);
          return def && def.lifecycle === "active" ? [{ ...c, group: def.group }] : [];
        }),
    [categories]
  );
  const adminRows = rows.filter((r) => r.inTotal);
  const ownerRows = rows.filter((r) => !r.inTotal);
  const countOf = (rs: Row[]) => rs.reduce((n, r) => n + (r.status === "ok" ? (r.count ?? 0) : 0), 0);
  /** 확인 불가 줄이 섞이면 합계 뒤에 「+」 (위 전체 합계와 같은 규칙) */
  const totalText = (rs: Row[]) =>
    `${formatAdminNumber(countOf(rs))}${rs.some((r) => r.status === "unavailable") ? "+" : ""}`;
  const visible = (r: Row) => includeZero || r.status === "unavailable" || (r.count ?? 0) > 0;

  const groups = ADMIN_ACTION_QUEUE_GROUPS.map((g) => ({
    key: g,
    all: adminRows.filter((r) => r.group === g),
  }))
    .filter((g) => g.all.length > 0)
    .map((g) => ({ ...g, shown: g.all.filter(visible), total: totalText(g.all) }));

  const shownGroups = groups.filter((g) => (filter === "all" || g.key === filter) && g.shown.length > 0);
  const ownerShown = ownerRows.filter(visible);

  const renderRow = (r: Row) => {
    const def = ADMIN_ACTION_QUEUE_REGISTRY_BY_KEY.get(r.key)!;
    const unavailable = r.status === "unavailable";
    const n = r.count ?? 0;
    return (
      <li key={r.key} className="border-t border-sam-border first:border-t-0">
        <Link
          href={r.listHref!}
          prefetch={false}
          className="flex min-h-[48px] items-center gap-3 px-3 py-2 hover:bg-sam-app"
          data-admin-queue-category={r.key}
          data-in-total={r.inTotal ? "1" : "0"}
          data-count={unavailable ? "unavailable" : String(n)}
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-semibold text-sam-fg">{ko ? def.titleKo : def.titleEn}</span>
            <span className="block truncate text-[12px] text-sam-muted">{ko ? def.domainKo : def.domainEn}</span>
          </span>
          {loading ? (
            <span className="text-[12px] text-sam-muted">…</span>
          ) : unavailable ? (
            <span className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-2 py-0.5 text-[12px] font-bold text-sam-fg">
              {t("admin_queue_card_unavailable")}
            </span>
          ) : n > 0 ? (
            <span className="rounded-full bg-sam-primary px-2 py-0.5 text-[12px] font-bold tabular-nums text-sam-on-primary">
              {formatAdminNumber(n)}
            </span>
          ) : (
            <span className="text-[12px] tabular-nums text-sam-muted">0</span>
          )}
          <span className="w-16 shrink-0 text-right text-[13px] font-semibold text-sam-primary">
            {ko ? def.ctaKo : def.ctaEn} →
          </span>
        </Link>
      </li>
    );
  };

  return (
    <div className="space-y-3" data-testid="admin-action-queue-grouped">
      <div className="flex flex-wrap gap-2" role="group" aria-label={t("admin_cp_queue_filter_label")}>
        {[{ key: "all" as const, total: totalText(adminRows) }, ...groups.map((g) => ({ key: g.key, total: g.total }))].map(
          (chip) => (
            <AdminChipButton
              key={chip.key}
              selected={filter === chip.key}
              onClick={() => setFilter(chip.key)}
              data-admin-queue-filter={chip.key}
            >
              {t(chip.key === "all" ? "admin_cp_queue_filter_all" : GROUP_LABEL[chip.key])}{" "}
              <span className="tabular-nums text-[12px] opacity-80">{loading ? "…" : chip.total}</span>
            </AdminChipButton>
          )
        )}
      </div>

      <div className="flex flex-wrap gap-2" role="group">
        {[false, true].map((z) => (
          <AdminChipButton
            key={String(z)}
            selected={includeZero === z}
            onClick={() => setIncludeZero(z)}
            data-admin-queue-include-zero={z ? "1" : "0"}
          >
            {t(z ? "admin_cp_queue_include_zero" : "admin_cp_queue_only_pending")}
          </AdminChipButton>
        ))}
      </div>

      {loadFailed ? (
        <p
          className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-4 py-6 text-center text-[13px] text-sam-fg"
          role="status"
          data-admin-queue-load-failed="1"
        >
          {t("admin_cp_queue_load_failed")}
        </p>
      ) : null}

      {!loading && !loadFailed && shownGroups.length === 0 ? (
        <p className="rounded-ui-rect border border-sam-border bg-sam-surface px-4 py-6 text-center text-[13px] text-sam-muted">
          {t("admin_cp_queue_empty")}
        </p>
      ) : null}

      {shownGroups.map((g) => (
        <section
          key={g.key}
          className="overflow-hidden rounded-ui-rect border border-sam-border bg-sam-surface"
          data-admin-queue-group={g.key}
        >
          <h3 className="flex items-center justify-between border-b border-sam-border bg-sam-app px-3 py-2 text-[13px] font-semibold text-sam-fg">
            <span>{t(GROUP_LABEL[g.key])}</span>
            <span className="tabular-nums">{loading ? "…" : g.total}</span>
          </h3>
          <ul>{g.shown.map(renderRow)}</ul>
        </section>
      ))}

      {filter === "all" && ownerShown.length > 0 ? (
        <section
          className="overflow-hidden rounded-ui-rect border border-sam-border bg-sam-surface"
          data-admin-queue-group="owner"
        >
          <h3 className="border-b border-sam-border bg-sam-app px-3 py-2 text-[13px] font-semibold text-sam-muted">
            {t("admin_cp_queue_owner_section")}
          </h3>
          <ul>{ownerShown.map(renderRow)}</ul>
        </section>
      ) : null}
    </div>
  );
}
