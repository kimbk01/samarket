"use client";

import { appLocaleTag } from "@/lib/i18n/pick-by-language";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import { useEffect, useState, type ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import {
  displayNameForDetailUser,
  formatAdminLiteDate,
  formatAdminLiteDateTime,
  publicIdForDetailUser,
  resolveDetailAuthProvider,
} from "@/components/admin/users/admin-user-lite-display";
import { adminMembershipRoleFromRow } from "@/lib/admin-users/member-role-badges";
import type { MemberOverviewAggregates, OverviewMetric } from "@/lib/admin-users/member-overview-aggregates";
import type { MemberOpsHistoryItem } from "@/lib/admin-users/member-ops-history";
import type { ChatDomain } from "@/lib/chat-domain/four-domain-freeze";
import type {
  AdminPersonMembershipRow,
  AdminPersonStoreRow,
  AdminUserDetailPayload,
} from "@/components/admin/users/AdminTestUserDetail";
import { ADMIN_USERS_LITE_CARD } from "@/lib/ui/admin-users-lite-styles";
import { MEMBER_ADMIN_COPY_KEY } from "@/lib/admin-users/member-admin-copy-ssot";
import {
  MEMBER_DETAIL_STORE_NONE_KEY,
  MEMBER_DETAIL_STORE_OPERATOR_KEY,
  memberDetailAccountStateLabel,
  memberDetailPrivilegeLabel,
  memberDetailSignupOriginLabel,
  memberDetailStoreHref,
  memberDetailVerificationLabel,
} from "@/lib/admin-users/member-detail-presentation";
import { MEMBER_STORE_RELATION_COPY, resolveCanonicalMemberStore } from "@/lib/admin-users/member-store-relation-ssot";
import {
  memberDetailContactEmail,
  memberDetailLoginIdLabel,
  memberDetailNicknameIfDistinct,
  memberDetailOverviewSectionRenderPlan,
  type MemberDetailOverviewSectionId,
} from "@/lib/admin-users/member-detail-control-center-ia";
import { adminPhoneWithCountry } from "@/lib/phone/admin-phone-country-display";
import Link from "next/link";
import { translateBy } from "@/lib/i18n/translate-by";

type OverviewJumpTab = "community" | "trade" | "delivery" | "chat" | "store";

function metricNum(metric: OverviewMetric<number> | { ok: false; unavailable: true }): string {
  if ("unavailable" in metric && metric.unavailable) return "—";
  if (!metric.ok) return "!";
  return metric.value == null ? "—" : String(metric.value);
}

function metricTime(
  metric: OverviewMetric<string | null>,
  fmt: (value: string | null) => string,
): string {
  if (!metric.ok) return "!";
  return fmt(metric.value);
}

function Panel({
  sectionId,
  title,
  children,
}: {
  sectionId: MemberDetailOverviewSectionId;
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      className={`${ADMIN_USERS_LITE_CARD} p-3`}
      data-member-overview-section={sectionId}
    >
      <h3 className="mb-2 text-[12px] font-bold uppercase tracking-wide text-sam-muted">{title}</h3>
      {children}
    </section>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[96px_1fr] gap-2 border-b border-sam-border-soft py-1.5 text-[13px] last:border-b-0">
      <dt className="text-sam-muted">{label}</dt>
      <dd className="font-medium text-sam-fg">{value}</dd>
    </div>
  );
}

function ActivityLine({
  label,
  summary,
  onView,
  viewLabel,
}: {
  label: string;
  summary: string;
  onView: () => void;
  viewLabel: string;
}) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-sam-border-soft py-1.5 text-[13px] last:border-b-0">
      <div className="min-w-0">
        <span className="font-semibold text-sam-fg">{label}</span>
        <span className="ml-2 text-sam-muted">{summary}</span>
      </div>
      <AdminActionButton variant="ghost" size="sm" className="shrink-0" onClick={onView}>
        {viewLabel}
      </AdminActionButton>
    </div>
  );
}

export function AdminMemberOverviewPanel({
  user,
  stores,
  adminMembership,
  onOpenTab,
}: {
  user: AdminUserDetailPayload;
  stores: AdminPersonStoreRow[];
  adminMembership: AdminPersonMembershipRow | null;
  onOpenTab: (tab: OverviewJumpTab) => void;
}) {
  const { t, safeT, language } = useI18n();
  const locale = appLocaleTag(language);
  const empty = t("admin_users_empty_placeholder");
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "error" }
    | { kind: "ok"; overview: MemberOverviewAggregates }
  >({ kind: "loading" });
  const [ops, setOps] = useState<MemberOpsHistoryItem[]>([]);

  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    (async () => {
      try {
        const [overviewRes, opsRes] = await Promise.all([
          fetch(`/api/admin/users/${encodeURIComponent(user.id)}/overview`, {
            credentials: "include",
            cache: "no-store",
          }),
          fetch(`/api/admin/users/${encodeURIComponent(user.id)}/ops-history?pageSize=5`, {
            credentials: "include",
            cache: "no-store",
          }),
        ]);
        const overviewData = (await overviewRes.json().catch(() => ({}))) as {
          ok?: boolean;
          overview?: MemberOverviewAggregates;
        };
        const opsData = (await opsRes.json().catch(() => ({}))) as { ok?: boolean; items?: MemberOpsHistoryItem[] };
        if (cancelled) return;
        if (!overviewRes.ok || !overviewData.ok || !overviewData.overview) {
          setState({ kind: "error" });
        } else {
          setState({ kind: "ok", overview: overviewData.overview });
        }
        setOps(Array.isArray(opsData.items) ? opsData.items : []);
      } catch {
        if (!cancelled) setState({ kind: "error" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user.id]);

  const viewLabel = safeT("admin_users_overview_view");
  const fmtTime = (value: string | null) => {
    if (!value) return empty;
    return formatAdminLiteDateTime(value, locale, empty);
  };

  const displayName = displayNameForDetailUser(user);
  const nicknameDistinct = memberDetailNicknameIfDistinct(displayName, user.nickname);
  const contactEmail = memberDetailContactEmail(user.email);
  /** F1: 로그인 아이디 = 관리자 발급 로그인 주소 기준 (username 은 자동 아이디로 바뀔 수 있음) */
  const loginId = memberDetailLoginIdLabel(user.manual_login_id);

  const chatSummary = (overview: MemberOverviewAggregates) => {
    const domains: ChatDomain[] = ["general_direct", "group", "trade", "store_order"];
    const labels = {
      general_direct: "GD",
      group: "Group",
      trade: "Trade",
      store_order: "SO",
    } as const;
    return domains
      .map((d) => `${labels[d]} ${metricNum(overview.chat.byDomain[d])}`)
      .join(" · ");
  };

  const sectionBody: Record<MemberDetailOverviewSectionId, ReactNode> = {
    basic: (
      <dl>
        <Fact label={t("admin_users_member_display_name")} value={displayName} />
        {nicknameDistinct ? <Fact label={t("admin_users_member_nickname")} value={nicknameDistinct} /> : null}
        <Fact label={t("admin_users_member_public_id")} value={publicIdForDetailUser(user) || empty} />
        <Fact label={t("admin_users_member_login_id")} value={loginId || empty} />
        <Fact
          label={t("admin_users_lite_label_phone")}
          value={
            adminPhoneWithCountry(user.contact_phone, (c) =>
              t(c === "KR" ? "my_phone_country_name_KR" : "my_phone_country_name_PH"),
            ) || empty
          }
        />
        {contactEmail ? <Fact label={t("admin_users_member_contact_email")} value={contactEmail} /> : null}
        <Fact label={t("admin_users_col_region")} value={user.region_name?.trim() || empty} />
        <Fact label={t("admin_users_col_joined")} value={formatAdminLiteDate(user.created_at, locale, empty)} />
        <Fact
          label={safeT("admin_users_label_app_last_login")}
          value={formatAdminLiteDateTime(user.last_login_at, locale, empty)}
        />
      </dl>
    ),
    account_auth: (
      <dl>
        <Fact
          label={t("admin_users_member_account_state")}
          value={memberDetailAccountStateLabel(user.moderation_status, user.status, language)}
        />
        <Fact label={t("admin_users_member_verification")} value={memberDetailVerificationLabel(user.phone_verified, language)} />
        <Fact
          label={t("admin_users_member_signup_origin")}
          value={memberDetailSignupOriginLabel(user.signup_provider ?? resolveDetailAuthProvider(user.email), language)}
        />
      </dl>
    ),
    store: (() => {
      const canonical = resolveCanonicalMemberStore(stores);
      return (
      <dl>
        <Fact
          label={t("admin_users_member_store")}
          value={
            !canonical
              ? t(MEMBER_DETAIL_STORE_NONE_KEY)
              : `${canonical.name} (#${canonical.id})`
          }
        />
        {canonical ? (
          <div className="py-1.5 text-[13px]">
            <Link
              href={memberDetailStoreHref(canonical.id)}
              className="font-semibold text-sam-primary"
              data-overview-store-cta="1"
              data-member-cta-cap="CAP-STORE-VIEW"
            >
              {MEMBER_STORE_RELATION_COPY.view_store}
            </Link>
          </div>
        ) : null}
      </dl>
      );
    })(),
    privilege: (
      <dl>
        <Fact
          label={t(MEMBER_ADMIN_COPY_KEY.admin_privilege)}
          value={memberDetailPrivilegeLabel({
            hasAdminMembership: Boolean(adminMembership),
            isSuperAdmin: adminMembershipRoleFromRow(adminMembership?.role) === "super_admin",
          }, language)}
        />
        <Fact
          label={t("admin_users_cc_tab_points")}
          value={
            state.kind === "ok"
              ? "unavailable" in state.overview.points && state.overview.points.unavailable
                ? t("admin_users_cc_metric_unavailable")
                : state.overview.points.ok
                  ? `${formatAdminNumber(state.overview.points.value)} P`
                  : t("admin_users_cc_metric_error")
              : empty
          }
        />
        <Fact
          label={t("admin_users_cc_overview_manner")}
          value={
            state.kind === "ok" && state.overview.trust.ok
              ? `${state.overview.trust.value.percent}%`
              : empty
          }
        />
      </dl>
    ),
    recent_activity: (
      <>
        {state.kind === "loading" ? (
          <p className="py-6 text-center text-[13px] text-sam-muted">{t("admin_users_detail_loading")}</p>
        ) : null}
        {state.kind === "error" ? (
          <p className="py-6 text-center text-[13px] font-semibold text-sam-danger">
            {safeT("admin_users_cc_metric_error")}
          </p>
        ) : null}
        {state.kind === "ok" ? (
          <div>
            <ActivityLine
              label={t("admin_users_cc_tab_community")}
              summary={`${t("admin_users_cc_overview_posts")} ${metricNum(state.overview.community.posts)} · ${t("admin_users_cc_overview_comments")} ${metricNum(state.overview.community.comments)} · ${t("admin_users_cc_overview_reports")} ${metricNum(state.overview.community.reportsFiled)}`}
              onView={() => onOpenTab("community")}
              viewLabel={viewLabel}
            />
            <ActivityLine
              label={t("admin_users_cc_tab_trade")}
              summary={`${t("admin_users_cc_overview_listings")} ${metricNum(state.overview.trade.listings)} · ${t("admin_users_cc_overview_completed")} ${metricNum(state.overview.trade.completed)}`}
              onView={() => onOpenTab("trade")}
              viewLabel={viewLabel}
            />
            <ActivityLine
              label={t("admin_users_cc_tab_delivery")}
              summary={`${translateBy(language, "admin_count_items", { n: metricNum(state.overview.delivery.total) })} · ${t("admin_users_cc_overview_last_order")} ${metricTime(state.overview.delivery.lastOrderAt, fmtTime)}`}
              onView={() => onOpenTab("delivery")}
              viewLabel={viewLabel}
            />
            <ActivityLine
              label={t("admin_users_cc_tab_chat")}
              summary={chatSummary(state.overview)}
              onView={() => onOpenTab("chat")}
              viewLabel={viewLabel}
            />
            <ActivityLine
              label={t("admin_users_cc_tab_store")}
              summary={
                (() => {
                  const canonical = resolveCanonicalMemberStore(stores);
                  return !canonical
                    ? t(MEMBER_DETAIL_STORE_NONE_KEY)
                    : `${MEMBER_STORE_RELATION_COPY.relationship_operator} · ${canonical.name}`;
                })()
              }
              onView={() => onOpenTab("store")}
              viewLabel={viewLabel}
            />
          </div>
        ) : null}
      </>
    ),
    recent_ops: (
      <>
        {ops.length === 0 ? (
          <p className="text-[13px] text-sam-muted">{safeT("admin_users_cc_empty")}</p>
        ) : (
          <ul className="space-y-1">
            {ops.slice(0, 4).map((item) => (
              <li key={item.id} className="text-[12px] text-sam-fg">
                {formatAdminLiteDateTime(item.createdAt, locale, empty)}{" "}
                {item.actionLabel || item.action}
                {" · "}
                {item.actorLoginId || item.actorId || "—"}
              </li>
            ))}
          </ul>
        )}
      </>
    ),
  };

  return (
    <div className="grid gap-3 lg:grid-cols-3" data-member-overview-hierarchy="1">
      {memberDetailOverviewSectionRenderPlan().map(({ id: sectionId, labelKey }) => (
        <Panel key={sectionId} sectionId={sectionId} title={t(labelKey)}>
          {sectionBody[sectionId]}
        </Panel>
      ))}
    </div>
  );
}

