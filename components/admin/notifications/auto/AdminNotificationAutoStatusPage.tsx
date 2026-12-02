"use client";

import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";

/**
 * 「알림 › 자동 알림 현황」 (docs/audit/admin-notifications-audit-2026-12-02.md 페이지 1-D·설계 「자동 알림 현황」 ·
 * 시안 admin-notifications-mockup-2026-12-02.html ④). 읽기 전용 — 여기서는 보내지 않는다.
 * 주소: `?tab=member|owner|admin` · `?days=7|30|90` (기본 회원 · 30일).
 */
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminTabs } from "@/components/admin/ui/AdminTabs";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import { MARKETING_CONSENT_DEFAULT } from "@/lib/legal/marketing-consent-default";
import { listAutoNotificationItemCounts } from "@/lib/admin/notification-auto-status/notification-auto-status-item-list";
import {
  NOTIFICATION_AUTO_STATUS_DAYS,
  NOTIFICATION_AUTO_STATUS_TABS,
  parseNotificationAutoStatusDays,
  parseNotificationAutoStatusTab,
  type NotificationAutoItemRow,
  type NotificationAutoMemberGroup,
  type NotificationAutoPrefPart,
  type NotificationAutoStatusPayload,
  type NotificationAutoStatusTab,
} from "@/lib/admin/notification-auto-status/notification-auto-status-types";
import type { MessageKey } from "@/lib/i18n/messages";

const TAB_LABEL: Record<NotificationAutoStatusTab, MessageKey> = {
  member: "admin_notif_auto_tab_member",
  owner: "admin_notif_auto_tab_owner",
  admin: "admin_notif_auto_tab_admin",
};

const DAYS_LABEL: Record<(typeof NOTIFICATION_AUTO_STATUS_DAYS)[number], MessageKey> = {
  7: "admin_notif_auto_days_7",
  30: "admin_notif_auto_days_30",
  90: "admin_notif_auto_days_90",
};

const PREF_HEAD: Record<NotificationAutoStatusTab, MessageKey> = {
  member: "admin_notif_auto_col_pref_member",
  owner: "admin_notif_auto_col_pref_owner",
  admin: "admin_notif_auto_col_pref_admin",
};

const RECIPIENTS_HEAD: Record<NotificationAutoStatusTab, MessageKey> = {
  member: "admin_notif_auto_col_recipients_member",
  owner: "admin_notif_auto_col_recipients_owner",
  admin: "admin_notif_auto_col_recipients_admin",
};

/** 회원 설정 화면 묶음 이름 — 그 화면 키 그대로 */
const GROUP_LABEL: Record<NotificationAutoMemberGroup, MessageKey> = {
  chat: "notifications_chat",
  marketing: "notifications_marketing_group",
  trade: "mypage_s11_group_trade",
  order: "mypage_s11_group_order",
  community: "mypage_s11_group_community",
  none: "admin_notif_auto_group_none",
};

/** kind 를 사람이 읽는 말로 구분할 수 있는 것만 (주문 접수 리마인더 30초·60초 — 기존 결과 탭과 같은 키) */
const KIND_SUFFIX: Record<string, MessageKey> = {
  store_order_accept_reminder_30s: "admin_notification_campaigns_kind_suffix_30s",
  store_order_accept_reminder_60s: "admin_notification_campaigns_kind_suffix_60s",
};

/** 펼친 줄 이름 — 회원이 받는 알림 제목 키(모임). 이름이 없는 형태는 개발 코드 대신 「그 밖의 알림」(재감사 2026-12-02). */
const KIND_TITLE: Record<string, MessageKey> = {
  moim_member_joined: "notify_moim_member_joined_title",
  moim_join_requested: "notify_moim_join_requested_title",
  moim_join_approved: "notify_moim_join_approved_title",
  moim_join_rejected: "notify_moim_join_rejected_title",
  moim_member_removed: "notify_moim_member_removed_title",
  moim_invited: "notify_moim_invited_title",
  moim_role_changed: "notify_moim_role_changed_title",
  moim_host_transfer_requested: "notify_moim_host_transfer_requested_title",
  moim_host_changed: "notify_moim_host_changed_title",
  moim_notice_posted: "notify_moim_notice_posted_title",
  moim_comment: "notify_moim_comment_title",
  moim_closed: "notify_moim_closed_title",
  moim_post_new: "notify_moim_post_new_title",
  moim_schedule_created: "notify_moim_schedule_created_title",
  moim_schedule_requested: "notify_moim_schedule_requested_title",
  moim_schedule_decided_ok: "notify_moim_schedule_decided_ok_title",
  moim_schedule_decided_no: "notify_moim_schedule_decided_no_title",
  moim_schedule_reminder_24h: "notify_moim_schedule_reminder_24h_title",
  moim_schedule_reminder_1h: "notify_moim_schedule_reminder_1h_title",
  moim_schedule_cancelled: "notify_moim_schedule_cancelled_title",
  moim_schedule_review: "notify_moim_schedule_review_title",
  moim_admin_info_updated: "notify_moim_admin_info_updated_title",
  moim_unbanned: "notify_moim_unbanned_title",
  moim_restored: "notify_moim_restored_title",
};

const ITEM_COUNTS = listAutoNotificationItemCounts();
const COLS = 8;

export function AdminNotificationAutoStatusPage() {
  const { t, language } = useI18n();
  const lang = language === "en" ? "en" : "ko";
  const ko = lang === "ko";
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tab = parseNotificationAutoStatusTab(searchParams?.get("tab"));
  const days = parseNotificationAutoStatusDays(searchParams?.get("days") ?? "30");

  const [data, setData] = useState<NotificationAutoStatusPayload | null>(null);
  const [err, setErr] = useState<{ code: string; status?: number } | null>(null);
  const [tick, setTick] = useState(0);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setErr(null);
    void fetch(`/api/admin/notification-auto-status?days=${days}`, { credentials: "include", cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as Partial<NotificationAutoStatusPayload> & { ok?: boolean; error?: string };
        if (cancelled) return;
        if (!r.ok || !j.ok) setErr({ code: j.error ?? "load_failed", status: r.status });
        else setData(j as NotificationAutoStatusPayload);
      })
      .catch(() => {
        if (!cancelled) setErr({ code: "network_error" });
      });
    return () => {
      cancelled = true;
    };
  }, [days, tick]);

  const setDays = useCallback(
    (d: number) => {
      const next = new URLSearchParams(searchParams?.toString() ?? "");
      if (d === 30) next.delete("days");
      else next.set("days", String(d));
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams]
  );

  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const prefText = useCallback(
    (parts: readonly NotificationAutoPrefPart[]): string => {
      const one = (p: NotificationAutoPrefPart) =>
        p.k === "marketing"
          ? MARKETING_CONSENT_DEFAULT[lang].title
          : p.k === "admin_sound"
            ? t("admin_notif_auto_pref_admin_sound", { name: t("admin_settings_ops_alert_sound_my_account") })
            : t(p.key as MessageKey);
      const [main, ...rest] = parts;
      if (!main) return "—";
      return rest.reduce((acc, p) => t("admin_notif_auto_pref_with", { main: acc, sub: one(p) }), one(main));
    },
    [lang, t]
  );

  const rows = useMemo(() => data?.tabs[tab] ?? [], [data, tab]);
  const label = (r: Pick<NotificationAutoItemRow, "label_ko" | "label_en">) => (ko ? r.label_ko : r.label_en);

  const num = "whitespace-nowrap px-3 py-2 text-right tabular-nums";
  return (
    <div className="space-y-3 p-4" data-admin-notif-auto="1">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[20px] font-semibold text-sam-fg">{t("admin_menu_notifications_auto")}</h1>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("admin_notif_auto_period")}>
          {NOTIFICATION_AUTO_STATUS_DAYS.map((d) => (
            <AdminChipButton key={d} selected={days === d} onClick={() => setDays(d)}>
              {t(DAYS_LABEL[d])}
            </AdminChipButton>
          ))}
        </div>
      </div>
      <p className="text-[13px] text-sam-muted">{t("admin_notif_auto_desc")}</p>

      <AdminTabs
        ariaLabel={t("admin_menu_notifications_auto")}
        tabs={NOTIFICATION_AUTO_STATUS_TABS.map((id) => ({ id, label: t(TAB_LABEL[id]), count: ITEM_COUNTS[id] }))}
        defaultValue="member"
        resetParams={[]}
      />

      {err ? (
        <AdminErrorState ko={ko} code={err.code} httpStatus={err.status} onRetry={() => setTick((n) => n + 1)} />
      ) : !data ? (
        <AdminLoadingState ko={ko} />
      ) : (
        <>
          {data.truncated ? (
            <p className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 text-[13px] text-sam-fg" role="status">
              {t("admin_notif_auto_truncated")}
            </p>
          ) : null}
          <div className="overflow-x-auto rounded-ui-rect border border-sam-border">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="border-b border-sam-border bg-sam-app text-[12px] text-sam-muted">
                <tr>
                  <th className="whitespace-nowrap px-3 py-2">{t("admin_notif_auto_col_item")}</th>
                  <th className="whitespace-nowrap px-3 py-2">{t(PREF_HEAD[tab])}</th>
                  <th className="whitespace-nowrap px-3 py-2 text-right">{t("admin_notif_auto_col_total")}</th>
                  <th className="whitespace-nowrap px-3 py-2 text-right">{t(RECIPIENTS_HEAD[tab])}</th>
                  <th className="whitespace-nowrap px-3 py-2 text-right">{t("admin_notif_auto_col_read")}</th>
                  <th className="whitespace-nowrap px-3 py-2 text-right">{t("admin_notif_auto_col_push_sent")}</th>
                  <th className="whitespace-nowrap px-3 py-2 text-right">{t("admin_notif_auto_col_push_failed")}</th>
                  <th className="whitespace-nowrap px-3 py-2">{t("admin_notif_auto_col_last")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const groupHead = tab === "member" && r.group && rows[i - 1]?.group !== r.group;
                  const expandable = r.kinds.length >= 2;
                  const isOpen = expandable && open.has(r.key);
                  return (
                    <Fragment key={r.key}>
                      {groupHead ? (
                        <tr className="border-b border-sam-border bg-sam-app" data-admin-notif-auto-group={r.group}>
                          <td colSpan={COLS} className="px-3 py-1.5 text-[12px] font-semibold text-sam-muted">
                            {t(GROUP_LABEL[r.group!])}
                          </td>
                        </tr>
                      ) : null}
                      <tr
                        className={`border-b border-sam-border-soft ${expandable ? "cursor-pointer hover:bg-sam-app" : ""}`}
                        data-admin-notif-auto-item={r.key}
                        onClick={expandable ? () => toggle(r.key) : undefined}
                      >
                        <td className="px-3 py-2">
                          {expandable ? (
                            <AdminActionButton
                              variant="ghost"
                              size="sm"
                              aria-expanded={isOpen}
                              className="!px-0 font-medium text-sam-fg"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggle(r.key);
                              }}
                            >
                              <span aria-hidden className="mr-1 text-[12px] text-sam-muted">
                                {isOpen ? "▾" : "▸"}
                              </span>
                              {label(r)}
                            </AdminActionButton>
                          ) : (
                            <span className="font-medium text-sam-fg">{label(r)}</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-[13px] text-sam-fg">{prefText(r.pref)}</td>
                        <td className={num}>{formatAdminNumber(r.total)}</td>
                        <td className={num}>{formatAdminNumber(r.recipients)}</td>
                        <td className={num}>{formatAdminNumber(r.read)}</td>
                        <td className={num}>{formatAdminNumber(r.push_sent)}</td>
                        <td className={`${num} ${r.push_failed ? "text-sam-danger" : ""}`}>{formatAdminNumber(r.push_failed)}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-[13px] text-sam-muted">
                          {r.last_at ? formatAdminManilaDateTime(r.last_at) : "—"}
                        </td>
                      </tr>
                      {isOpen
                        ? r.kinds.map((k) => (
                            <tr key={`${r.key}:${k.code}`} className="border-b border-sam-border-soft bg-sam-app text-[13px]">
                              <td className="py-1.5 pl-8 pr-3 text-sam-fg">
                                {KIND_SUFFIX[k.code]
                                  ? `${label(r)}${t(KIND_SUFFIX[k.code])}`
                                  : KIND_TITLE[k.code]
                                    ? t(KIND_TITLE[k.code])
                                    : t("admin_notif_auto_kind_other")}
                              </td>
                              <td className="px-3 py-1.5" />
                              <td className={num}>{formatAdminNumber(k.total)}</td>
                              <td className={num}>{formatAdminNumber(k.recipients)}</td>
                              <td className={num}>{formatAdminNumber(k.read)}</td>
                              <td className={num}>{formatAdminNumber(k.push_sent)}</td>
                              <td className={`${num} ${k.push_failed ? "text-sam-danger" : ""}`}>{formatAdminNumber(k.push_failed)}</td>
                              <td className="whitespace-nowrap px-3 py-1.5 text-sam-muted">
                                {k.last_at ? formatAdminManilaDateTime(k.last_at) : "—"}
                              </td>
                            </tr>
                          ))
                        : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
