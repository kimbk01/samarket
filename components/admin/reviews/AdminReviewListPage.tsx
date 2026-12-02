"use client";

/**
 * 「거래 후기」 `/admin/reviews` — 재감사 v2 V-1·V-2·V-4·V-5 (docs/audit/admin-trade-market-audit-2026-12-02.md §4-5, 시안 「거래 후기」).
 * 관리자 API(GET `/api/admin/transaction-reviews`)로 `transaction_reviews` 를 읽는다 — 거름·검색·페이지·탭 건수 모두 서버.
 * 탭(status): 전체 · 노출 · 관리자 숨김 · 이의. 「신고된 후기」는 앱에 후기 신고 경로가 없어 두지 않는다.
 * URL: status · q · type(평가 good·normal·bad) · role(방향) · page · size(20/50/100)
 */
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { AdminReviewView } from "@/lib/admin-reviews/map-transaction-review-to-admin";
import { ROLE_FILTER_OPTIONS } from "@/lib/admin-reviews/admin-review-utils";
import {
  CommunityFilterBar,
  CommunityFilterField,
  CommunityListBody,
  CommunityListPagination,
  CommunityListShell,
  CommunitySelect,
  CommunityTabs,
  useCommunityListQuery,
} from "@/components/admin/community/kit/CommunityAdminKit";
import { useCommunityAdminJson } from "@/components/admin/community/members/use-community-admin-data";
import { AdminReviewTable } from "./AdminReviewTable";

const REVIEW_STATUSES = ["visible", "hidden", "disputed"] as const;
const LIST_EXTRAS = ["type", "role"] as const;

type ListResponse = {
  ok?: boolean;
  error?: string;
  reviews?: AdminReviewView[];
  total?: number;
  counts?: { all?: number; visible?: number; hidden?: number; disputed?: number };
};

export function AdminReviewListPage() {
  const { t } = useI18n();
  const lq = useCommunityListQuery({ statuses: REVIEW_STATUSES, extras: LIST_EXTRAS, keepOnReset: { status: true } });
  const { state, reload } = useCommunityAdminJson<ListResponse>(
    `/api/admin/transaction-reviews?${lq.apiParams({ period: false }).toString()}`
  );
  const reviews = state.data?.reviews ?? [];
  const total = state.status === "ok" ? Number(state.data.total ?? 0) : null;
  const counts = state.status === "ok" ? state.data.counts ?? {} : null;
  const countOf = (k: "all" | "visible" | "hidden" | "disputed") => (counts ? counts[k] ?? 0 : null);

  return (
    <CommunityListShell
      title={t("admin_trade_v2_c_reviews_title")}
      description={t("admin_reviews_list_description")}
      tabs={
        <CommunityTabs
          tabs={[
            { value: "", label: t("admin_trade_v2_c_review_tab_all"), count: countOf("all") },
            { value: "visible", label: t("admin_trade_v2_c_review_status_visible"), count: countOf("visible") },
            { value: "hidden", label: t("admin_trade_v2_c_review_status_hidden"), count: countOf("hidden") },
            { value: "disputed", label: t("admin_trade_v2_c_review_tab_disputed"), count: countOf("disputed") },
          ]}
          value={lq.query.status}
          onChange={lq.setStatus}
        />
      }
      filterBar={
        <CommunityFilterBar
          lq={lq}
          showPeriod={false}
          searchPlaceholder={t("admin_review_search_placeholder")}
          pending={state.status === "loading"}
        >
          <CommunityFilterField label={t("admin_trade_v2_c_review_filter_type")}>
            <CommunitySelect
              value={lq.query.extras.type}
              onChange={(v) => lq.setExtra("type", v)}
              options={[
                { value: "", label: t("common_all") },
                { value: "good", label: t("admin_trade_flow_review_good") },
                { value: "normal", label: t("admin_trade_flow_review_normal") },
                { value: "bad", label: t("admin_trade_flow_review_bad") },
              ]}
            />
          </CommunityFilterField>
          <CommunityFilterField label={t("admin_reviews_filter_direction")}>
            <CommunitySelect
              value={lq.query.extras.role}
              onChange={(v) => lq.setExtra("role", v)}
              options={ROLE_FILTER_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) }))}
            />
          </CommunityFilterField>
        </CommunityFilterBar>
      }
      footer={<CommunityListPagination lq={lq} total={total} disabled={state.status === "loading"} />}
    >
      <CommunityListBody state={state} empty={reviews.length === 0} lq={lq} onRetry={reload} emptyMessage={t("admin_reviews_list_empty")}>
        <AdminReviewTable reviews={reviews} returnTo={lq.selfHref} onChanged={reload} />
      </CommunityListBody>
    </CommunityListShell>
  );
}
