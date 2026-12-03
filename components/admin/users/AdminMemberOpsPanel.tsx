"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { useAdminMe } from "@/hooks/useAdminMe";
import { memberInquiryAdminHref, memberMessengerAdminHref, memberNoteComposeHref } from "@/lib/admin-users/member-deep-links";
import type { MemberOpsHistoryItem, MemberOpsHistoryPayload } from "@/lib/admin-users/member-ops-history";
import { ADMIN_USERS_LITE_CARD } from "@/lib/ui/admin-users-lite-styles";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { MEMBER_DETAIL_DANGER_ZONE_TITLE_KEY, memberDetailAccountStateLabel } from "@/lib/admin-users/member-detail-presentation";
import { AdminMemberProfileContentReset } from "@/components/admin/member-moderation/AdminMemberProfileContentReset";

type DeletionRequestItem = {
  id: string;
  userId: string;
  status: string;
  reason: string | null;
  requestedAt: string;
  processedAt: string | null;
  processedBy: string | null;
  adminNote: string | null;
};

function formatExactTime(iso: string): { local: string; utc: string } {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return { local: iso, utc: iso };
  const d = new Date(t);
  return {
    local: `${formatAdminManilaDateTime(iso)} PHT`,
    utc: d.toISOString(),
  };
}

export function AdminMemberOpsPanel({
  userId,
  nickname,
  moderationStatus,
  onUpdated,
}: {
  userId: string;
  nickname: string;
  moderationStatus: string | null | undefined;
  onUpdated?: () => void;
}) {
  const { t, safeT, language } = useI18n();
  const { snapshot } = useAdminMe();
  const actorId = snapshot?.userId ?? "";
  const [cursor, setCursor] = useState<string | null>(null);
  const [stack, setStack] = useState<string[]>([]);
  const [sourceFilter, setSourceFilter] = useState<"all" | MemberOpsHistoryItem["source"]>("all");
  const [history, setHistory] = useState<{ kind: "loading" } | { kind: "error" } | { kind: "ok"; data: MemberOpsHistoryPayload }>({
    kind: "loading",
  });
  const [deletion, setDeletion] = useState<
    { kind: "loading" } | { kind: "error"; message: string } | { kind: "ok"; open: DeletionRequestItem | null; items: DeletionRequestItem[] }
  >({ kind: "loading" });
  const supportHref = memberNoteComposeHref(userId);

  const reloadDeletion = useCallback(async () => {
    setDeletion({ kind: "loading" });
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/deletion-request`, {
        credentials: "include",
        cache: "no-store",
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        openRequest?: DeletionRequestItem | null;
        items?: DeletionRequestItem[];
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        setDeletion({ kind: "error", message: data.error ?? t("admin_users_action_failed") });
        return;
      }
      setDeletion({
        kind: "ok",
        open: data.openRequest ?? null,
        items: Array.isArray(data.items) ? data.items : [],
      });
    } catch {
      setDeletion({ kind: "error", message: t("admin_users_action_failed") });
    }
  }, [t, userId]);

  useEffect(() => {
    void reloadDeletion();
  }, [reloadDeletion]);

  useEffect(() => {
    let cancelled = false;
    setHistory({ kind: "loading" });
    (async () => {
      try {
        const qs = new URLSearchParams({ pageSize: "20" });
        if (cursor) qs.set("cursor", cursor);
        const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/ops-history?${qs}`, {
          credentials: "include",
          cache: "no-store",
        });
        const data = (await res.json().catch(() => ({}))) as MemberOpsHistoryPayload & { ok?: boolean };
        if (cancelled) return;
        if (!res.ok || data.ok === false) {
          setHistory({ kind: "error" });
          return;
        }
        setHistory({ kind: "ok", data });
      } catch {
        if (!cancelled) setHistory({ kind: "error" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, cursor]);


  return (
    <div className="space-y-4">
      <div className={`${ADMIN_USERS_LITE_CARD} space-y-3 p-4`} data-member-ops-contact="1">
        <h3 className="text-xs font-bold uppercase tracking-wide text-sam-muted">
          {safeT("admin_users_cc_contact_title")}
        </h3>
        <p className="text-xs text-sam-muted">{nickname}</p>
        <p className="text-xs text-sam-muted">
          {safeT("admin_users_cc_note_support_ssot")}
        </p>
        <div className="flex flex-wrap gap-2">
          <Link
            href={supportHref}
            className="rounded-ui-rect bg-sam-primary px-3 py-2 text-xs font-semibold text-white"
            data-member-cta="send-note"
            data-member-cta-cap="CAP-MSG-SUPPORT"
            data-member-note-support-href="1"
          >
            {safeT("admin_users_cc_cta_send_note")}
          </Link>
          <Link
            href={memberInquiryAdminHref(userId)}
            className="rounded-ui-rect border border-sam-border px-3 py-2 text-xs font-semibold text-sam-fg"
          >
            {safeT("admin_users_cc_cta_inquiry")}
          </Link>
          <Link
            href={memberMessengerAdminHref(userId)}
            className="rounded-ui-rect border border-sam-border px-3 py-2 text-xs font-semibold text-sam-fg"
            data-member-cta="messenger"
            data-member-cta-cap="CAP-MSG-MESSENGER"
          >
            {safeT("admin_users_cc_cta_messenger_view")}
          </Link>
        </div>
        <p className="text-xs text-sam-meta">
          {safeT("admin_users_cc_cta_notify_unsupported")}
        </p>
      </div>

      <AdminMemberProfileContentReset userId={userId} onUpdated={onUpdated} />

      <div className={`${ADMIN_USERS_LITE_CARD} space-y-3 p-4`} data-ops-deletion-readonly="1">
        <h3 className="text-xs font-bold uppercase tracking-wide text-sam-muted">
          {safeT("admin_users_deletion_section_title")}
        </h3>
        {deletion.kind === "loading" ? (
          <p className="text-sm text-sam-muted">{t("admin_users_detail_loading")}</p>
        ) : deletion.kind === "error" ? (
          <p className="text-sm font-semibold text-sam-danger">{deletion.message}</p>
        ) : deletion.open ? (
          <div className="rounded-ui-rect border border-sam-danger/30 bg-sam-danger-soft px-3 py-2 text-[13px] text-sam-danger">
            <p className="font-semibold">
              {safeT("admin_users_deletion_open_banner")}
            </p>
            <p className="mt-1 text-[12px]">
              {t("admin_users_ops_deletion_requested_at", { at: deletion.open.requestedAt })}
              {deletion.open.reason ? t("admin_users_member_deletion_reason_suffix", { reason: deletion.open.reason }) : ""}
            </p>
            <p className="mt-2 text-[12px]">
              {t("admin_users_ops_deletion_open_note", { zone: t(MEMBER_DETAIL_DANGER_ZONE_TITLE_KEY) })}
            </p>
          </div>
        ) : (
          <p className="text-sm text-sam-muted">
            {t("admin_users_ops_deletion_none_note", { zone: t(MEMBER_DETAIL_DANGER_ZONE_TITLE_KEY) })}
          </p>
        )}
      </div>

      <div className={`${ADMIN_USERS_LITE_CARD} space-y-3 p-4`}>
        <h3 className="text-xs font-bold uppercase tracking-wide text-sam-muted">
          {safeT("admin_users_cc_moderation_title")}
        </h3>
        <p className="text-sm font-semibold text-sam-fg" data-ops-account-state="1">
          {memberDetailAccountStateLabel(moderationStatus, undefined, language)}
        </p>
        <p className="text-[12px] text-sam-muted">
          {t("admin_users_ops_moderation_note", { zone: t(MEMBER_DETAIL_DANGER_ZONE_TITLE_KEY) })}
        </p>
      </div>

      <div className={`${ADMIN_USERS_LITE_CARD} space-y-3 p-4`}>
        <h3 className="text-xs font-bold uppercase tracking-wide text-sam-muted">
          {safeT("admin_users_cc_ops_title")}
        </h3>
        <p className="text-[12px] text-sam-muted">
          {safeT("admin_users_cc_ops_legend")}
        </p>
        {history.kind === "loading" ? (
          <p className="text-sm text-sam-muted">{t("admin_users_detail_loading")}</p>
        ) : history.kind === "error" ? (
          <p className="text-sm font-semibold text-sam-danger">
            {safeT("admin_users_cc_load_failed")}
          </p>
        ) : (
          <>
            {history.data.sources.moderation.ok === false ||
            history.data.sources.audit.ok === false ||
            history.data.sources.trust.ok === false ||
            history.data.sources.deletionRequests.ok === false ? (
              <p className="text-xs text-sam-danger">
                {safeT("admin_users_cc_load_failed")}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-1">
              {(
                [
                  "all",
                  "user_moderation_events",
                  "audit_logs",
                  "account_deletion_requests",
                  "trust_events",
                ] as const
              ).map((id) => (
                <AdminChipButton key={id} selected={sourceFilter === id} onClick={() => setSourceFilter(id)}>
                  {id === "all"
                    ? t("admin_users_tab_all")
                    : id === "user_moderation_events"
                      ? t("admin_users_cc_moderation_title")
                      : id === "trust_events"
                        ? t("admin_users_cc_tab_trust")
                        : id === "account_deletion_requests"
                          ? safeT("admin_users_deletion_section_title")
                          : t("admin_users_cc_overview_account")}
                </AdminChipButton>
              ))}
            </div>
            <ul className="divide-y divide-sam-border">
              {history.data.items
                .filter((item) => sourceFilter === "all" || item.source === sourceFilter)
                .map((item: MemberOpsHistoryItem) => {
                  const time = formatExactTime(item.createdAt);
                  const actorLogin = item.actorLoginId || "—";
                  const actorUuid = item.actorId || "—";
                  return (
                    <li key={item.id} className="space-y-1 py-2.5 text-[13px]">
                      <p className="font-semibold tabular-nums text-sam-fg">
                        {time.local}
                        <span className="ml-2 font-normal text-[12px] text-sam-meta">UTC {time.utc}</span>
                      </p>
                      <p className="font-semibold text-sam-fg">
                        {item.actionLabel}
                        <span className="ml-2 font-mono text-[12px] font-normal text-sam-muted">{item.action}</span>
                      </p>
                      <p className="text-[12px] text-sam-fg">
                        {safeT("admin_users_cc_ops_actor")}
                        :{" "}
                        <span className="font-semibold">{actorLogin}</span>
                        {item.actorDisplayName && item.actorDisplayName !== actorLogin ? (
                          <span className="text-sam-muted"> ({item.actorDisplayName})</span>
                        ) : null}
                        <span className="ml-2 font-mono text-[12px] text-sam-meta">{actorUuid}</span>
                      </p>
                      <p className="text-[12px] text-sam-meta">{item.source}</p>
                      {item.reason ? <p className="text-[12px] text-sam-muted">reason: {item.reason}</p> : null}
                    </li>
                  );
                })}
            </ul>
            {history.data.items.length === 0 ? (
              <p className="text-sm text-sam-muted">
                {safeT("admin_users_cc_empty")}
              </p>
            ) : null}
            <div className="flex gap-2">
              <AdminActionButton
                variant="secondary"
                size="sm"
                disabled={stack.length === 0}
                onClick={() => {
                  const prev = stack[stack.length - 1] ?? null;
                  setStack((cur) => cur.slice(0, -1));
                  setCursor(prev);
                }}
              >
                {safeT("admin_users_cc_page_prev")}
              </AdminActionButton>
              <AdminActionButton
                variant="secondary"
                size="sm"
                disabled={!history.data.nextCursor}
                onClick={() => {
                  setStack((cur) => [...cur, cursor ?? ""]);
                  setCursor(history.data.nextCursor);
                }}
              >
                {safeT("admin_users_cc_page_next")}
              </AdminActionButton>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
