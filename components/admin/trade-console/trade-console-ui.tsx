"use client";

import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";

/** Product Trade Admin console chrome — shared visual primitives (not a second nav authority). */

export type ListingStatusTone = "active" | "sold" | "hidden" | "deleted" | "reserved" | "blinded";

export function DisconnectedValue({ label }: { label?: string }) {
  const { t } = useI18n();
  return (
    <span className="inline-flex flex-col">
      <span className="font-semibold tabular-nums text-sam-muted">—</span>
      <span className="sam-text-xxs text-sam-muted">{label ?? t("admin_trade_console_metric_not_connected")}</span>
    </span>
  );
}

export function OpsPanel({
  title,
  rows,
}: {
  title: string;
  rows: Array<{ label: string; count: number | null; href: string; disconnected?: boolean }>;
}) {
  return (
    <section className="rounded-ui-rect border border-sam-border bg-sam-surface">
      <div className="border-b border-sam-border px-3 py-2">
        <h2 className="sam-text-body font-semibold text-sam-fg">{title}</h2>
      </div>
      <ul className="divide-y divide-sam-border-soft">
        {rows.map((row) => (
          <li key={row.label}>
            <Link
              href={row.href}
              prefetch={false}
              className="flex items-center justify-between px-3 py-2.5 hover:bg-sam-surface-muted/80"
            >
              <span className="sam-text-body-secondary text-sam-fg">{row.label}</span>
              {row.disconnected ? (
                <DisconnectedValue />
              ) : row.count == null ? (
                <span className="sam-text-body-secondary text-signature">↗</span>
              ) : (
                <span className="min-w-[2rem] text-right font-semibold tabular-nums text-sam-fg">
                  {row.count}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function SectionHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  /** 어드민 감사 7단계 S1 — 페이지 머리는 표준 `AdminPageHeader` 하나 (화면이 넘긴 버튼 = 오른쪽 주 버튼 자리). */
  return (
    <AdminPageHeader
      title={title}
      description={description || undefined}
      descriptionClassName="mt-1 sam-text-body-secondary text-sam-muted"
      actions={actions ? { primary: actions } : undefined}
    />
  );
}

export function ConsoleButton({
  children,
  variant = "secondary",
  size = "sm",
  className = "",
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md";
}) {
  return (
    <AdminActionButton variant={variant} size={size} className={className} {...rest}>
      {children}
    </AdminActionButton>
  );
}
