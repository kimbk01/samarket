"use client";

/**
 * 정보 공유 회원 상세 — 「문의」·「모임」·「기기」·「알림 이력」 탭 (설계 §4-3 C11 · §5-3 S13 · 시안 §4-6 · 4단계).
 * 새 원장 없이 이미 있는 API 를 그대로 읽는다:
 * - 문의 = 고객지원 사례 `/api/admin/support/cases?group=community&requester_user_id=` (`support` 키 · 거래 회원 상세와 같은 방식)
 * - 모임 = `/api/admin/community/members/[userId]/moims` (`moim_members` · `moim` 키)
 * - 기기·알림 이력 = 공통 `/api/admin/push/devices?userId=` (`user_devices` · `notification_deliveries` · `users` 키)
 * 탭을 처음 열 때만 부른다 (요청 예산).
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import {
  COMMUNITY_TD,
  CommunityTable,
  CommunityTimeCell,
  communityDetailHref,
} from "@/components/admin/community/kit/CommunityAdminKit";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import type { CommunityAdminLoad } from "@/components/admin/community/members/use-community-admin-data";
import { adminSupportStatusTone } from "@/components/admin/support/admin-support-status";
import { supportCategoryLabel } from "@/lib/support/support-display-labels";
import { supportAdminStatusLabel } from "@/lib/support/support-status-label";
import { MoimStatusBadge, moimMemberStatusKey, moimRoleKey } from "@/components/admin/moim/admin-moim-shared";

export type SupportCasesResponse = {
  ok?: boolean;
  error?: string;
  cases?: {
    id: string;
    public_case_no?: string | null;
    subject?: string | null;
    category?: string | null;
    status: string;
    created_at?: string | null;
    last_message_at?: string | null;
  }[];
};

export type MemberMoimsResponse = {
  ok?: boolean;
  error?: string;
  rows?: {
    member_id: string;
    moim_id: string;
    moim_name: string | null;
    moim_status: string | null;
    platform_state: string | null;
    role: string | null;
    status: string | null;
    joined_at: string | null;
    left_at: string | null;
  }[];
};

export type MemberDevicesResponse = {
  ok?: boolean;
  error?: string;
  table_missing?: boolean;
  devices?: {
    id: string;
    platform?: string | null;
    device_id?: string | null;
    push_provider?: string | null;
    is_active?: boolean | null;
    last_seen_at?: string | null;
    app_version?: string | null;
    created_at?: string | null;
  }[];
  deliveries?: {
    id: string;
    device_id?: string | null;
    event_type?: string | null;
    status?: string | null;
    created_at?: string | null;
  }[];
};

export const memberSupportCasesUrl = (userId: string) =>
  `/api/admin/support/cases?group=community&tab=ALL&requester_user_id=${encodeURIComponent(userId)}&limit=30`;
export const memberMoimsUrl = (userId: string) => `/api/admin/community/members/${encodeURIComponent(userId)}/moims?limit=30`;
// 정보 공유 5단계 D7: 범위를 붙인다 — `community` 키 관리자는 이 범위로만(회원 대상만) 기기·알림 이력을 읽는다
export const memberDevicesUrl = (userId: string) =>
  `/api/admin/push/devices?userId=${encodeURIComponent(userId)}&scope=community`;

function Gate<T>({
  st,
  reload,
  children,
}: {
  st: CommunityAdminLoad<T>;
  reload: () => void;
  children: (d: T) => ReactNode;
}) {
  const { language } = useI18n();
  const ko = language !== "en";
  if (st.status === "error") {
    return (
      <div className="p-4">
        <AdminErrorState ko={ko} code={st.code} httpStatus={st.httpStatus} onRetry={reload} />
      </div>
    );
  }
  if (st.status === "loading" || !st.data) {
    return (
      <div className="p-4">
        <AdminLoadingState ko={ko} />
      </div>
    );
  }
  return <>{children(st.data)}</>;
}

function Empty({ text }: { text: string }) {
  const { language } = useI18n();
  return (
    <div className="p-4">
      <AdminEmptyState ko={language !== "en"} message={text} />
    </div>
  );
}

export function MemberSupportTab({
  st,
  reload,
  selfHref,
}: {
  st: CommunityAdminLoad<SupportCasesResponse>;
  reload: () => void;
  selfHref: string;
}) {
  const { t, safeT } = useI18n();
  return (
    <Gate st={st} reload={reload}>
      {(d) => {
        const list = d.cases ?? [];
        if (list.length === 0) return <Empty text={t("admin_info_share_scope_i_support_empty")} />;
        return (
          <CommunityTable
            head={[
              t("admin_community_support_col_case"),
              t("admin_community_support_col_category"),
              t("admin_community_support_col_status"),
              t("admin_community_support_col_last_message"),
            ]}
          >
            {list.map((c) => (
              <tr key={c.id} className="border-b border-sam-border-soft">
                <td className={`${COMMUNITY_TD} max-w-[22rem]`}>
                  <Link
                    href={communityDetailHref(`/admin/community/support?caseId=${encodeURIComponent(c.id)}`, selfHref)}
                    className="font-medium text-[var(--admin-console-accent)] hover:underline"
                  >
                    {c.subject || t("admin_community_support_no_subject")}
                  </Link>
                  {c.public_case_no ? <div className="text-[12px] text-sam-muted">{c.public_case_no}</div> : null}
                </td>
                <td className={COMMUNITY_TD}>{supportCategoryLabel(safeT, c.category ?? null)}</td>
                <td className={COMMUNITY_TD}>
                  <AdminToneBadge tone={adminSupportStatusTone(c.status)}>{supportAdminStatusLabel(c.status, t)}</AdminToneBadge>
                </td>
                <td className={COMMUNITY_TD}>
                  <CommunityTimeCell iso={c.last_message_at || c.created_at} />
                </td>
              </tr>
            ))}
          </CommunityTable>
        );
      }}
    </Gate>
  );
}

export function MemberMoimsTab({
  st,
  reload,
  selfHref,
}: {
  st: CommunityAdminLoad<MemberMoimsResponse>;
  reload: () => void;
  selfHref: string;
}) {
  const { t } = useI18n();
  return (
    <Gate st={st} reload={reload}>
      {(d) => {
        const list = d.rows ?? [];
        if (list.length === 0) return <Empty text={t("admin_info_share_scope_i_moims_empty")} />;
        return (
          <CommunityTable
            head={[
              t("admin_info_share_scope_i_col_moim"),
              t("admin_info_share_scope_i_col_moim_status"),
              t("admin_info_share_scope_i_col_role"),
              t("admin_info_share_scope_i_col_member_status"),
              t("admin_info_share_scope_i_col_joined"),
            ]}
          >
            {list.map((r) => (
              <tr key={r.member_id} className="border-b border-sam-border-soft">
                <td className={`${COMMUNITY_TD} max-w-[22rem]`}>
                  <Link
                    href={communityDetailHref(`/admin/community/moims/${encodeURIComponent(r.moim_id)}`, selfHref)}
                    className="font-medium text-[var(--admin-console-accent)] hover:underline"
                  >
                    {r.moim_name || t("admin_info_share_scope_i_moim_no_name")}
                  </Link>
                </td>
                <td className={COMMUNITY_TD}>
                  <MoimStatusBadge value={r.moim_status} />
                </td>
                <td className={COMMUNITY_TD}>{t(moimRoleKey(r.role))}</td>
                <td className={COMMUNITY_TD}>{t(moimMemberStatusKey(r.status))}</td>
                <td className={COMMUNITY_TD}>
                  <CommunityTimeCell iso={r.joined_at} />
                </td>
              </tr>
            ))}
          </CommunityTable>
        );
      }}
    </Gate>
  );
}

export function MemberDevicesTab({ st, reload }: { st: CommunityAdminLoad<MemberDevicesResponse>; reload: () => void }) {
  const { t } = useI18n();
  return (
    <Gate st={st} reload={reload}>
      {(d) => {
        const list = d.devices ?? [];
        if (list.length === 0) return <Empty text={t("admin_info_share_scope_i_devices_empty")} />;
        return (
          <CommunityTable
            head={[
              t("admin_info_share_scope_i_col_platform"),
              t("admin_info_share_scope_i_col_app_version"),
              t("admin_info_share_scope_i_col_push_provider"),
              t("admin_info_share_scope_i_col_device_state"),
              t("admin_info_share_scope_i_col_last_seen"),
            ]}
          >
            {list.map((r) => (
              <tr key={r.id} className="border-b border-sam-border-soft">
                <td className={COMMUNITY_TD}>{r.platform || "—"}</td>
                <td className={COMMUNITY_TD}>{r.app_version || "—"}</td>
                <td className={COMMUNITY_TD}>{r.push_provider || "—"}</td>
                <td className={COMMUNITY_TD}>
                  <AdminToneBadge tone={r.is_active ? "success" : "neutral"}>
                    {r.is_active ? t("admin_info_share_scope_i_device_active") : t("admin_info_share_scope_i_device_inactive")}
                  </AdminToneBadge>
                </td>
                <td className={COMMUNITY_TD}>
                  <CommunityTimeCell iso={r.last_seen_at || r.created_at} />
                </td>
              </tr>
            ))}
          </CommunityTable>
        );
      }}
    </Gate>
  );
}

export function MemberNotificationHistoryTab({ st, reload }: { st: CommunityAdminLoad<MemberDevicesResponse>; reload: () => void }) {
  const { t } = useI18n();
  return (
    <Gate st={st} reload={reload}>
      {(d) => {
        const list = d.deliveries ?? [];
        if (list.length === 0) return <Empty text={t("admin_info_share_scope_i_notifications_empty")} />;
        return (
          <>
            <CommunityTable
              head={[
                t("admin_info_share_scope_i_col_sent_at"),
                t("admin_info_share_scope_i_col_event_type"),
                t("admin_info_share_scope_i_col_delivery_status"),
              ]}
            >
              {list.map((r) => (
                <tr key={r.id} className="border-b border-sam-border-soft">
                  <td className={COMMUNITY_TD}>
                    <CommunityTimeCell iso={r.created_at} absolute />
                  </td>
                  <td className={`${COMMUNITY_TD} font-mono text-[12px]`}>{r.event_type || "—"}</td>
                  <td className={COMMUNITY_TD}>
                    <AdminToneBadge tone={r.status === "sent" || r.status === "delivered" ? "success" : r.status === "failed" ? "danger" : "neutral"}>
                      {r.status || "—"}
                    </AdminToneBadge>
                  </td>
                </tr>
              ))}
            </CommunityTable>
            <p className="border-t border-sam-border-soft px-3 py-2 text-[12px] text-sam-muted">{t("admin_info_share_scope_i_notifications_note")}</p>
          </>
        );
      }}
    </Gate>
  );
}
