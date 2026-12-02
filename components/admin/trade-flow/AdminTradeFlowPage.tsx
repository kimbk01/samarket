"use client";

/**
 * 「거래 내역」 `/admin/trade-flow` — 재감사 v2 F-1~F-7 · B-4 (docs/audit/admin-trade-market-audit-2026-12-02.md §4-4, 시안 「거래 내역」).
 * 한 줄 = 거래 1건(product_chats). 탭 = trade-deal-status.ts(진행 중·완료·분쟁·보관·전체) + 「구매자 없는 판매완료」(게시물 목록으로).
 * URL: tab · stage(awaiting_buyer = 진행 중 › 구매자 확정 대기, 최종 감사 M3) · postId/productChatId(딥링크)
 *      · panel=complete(옛 거래 완료 화면 주소 → 구매자 확정 대기) · q(글 제목) · from/to(판매자 완료 PHT 날짜)
 *      · seller · buyer · categoryId · page · size.
 * 조치: 완료 확정(판매자 완료·분쟁) · 거래 되돌리기(대상 거래만 · 후기는 원본을 운영 기록에 남기고 삭제 — 화면에서 복구 불가,
 *       최종 감사 D3·D4) · 채팅방 · 신고 보기 — 사유 필수 + 확인 창. 되돌리기 버튼은 서버가 받는 상태만(D18).
 * 신뢰 기록 = trust_events(거래 영역, D14). 상태·후기 라벨 = trade-deal-flow-labels.ts(D6·U1·U3).
 */
import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { resolveAdminHttpErrorMessage } from "@/lib/admin/resolve-admin-http-error";
import { logAdminMutation } from "@/lib/admin/admin-perf-logger";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { withAdminReturnTo } from "@/lib/admin/admin-operation-return-context";
import { parseAdminTradeFlowDeepLink } from "@/lib/admin-products/admin-trade-deep-link";
import { TRADE_DEAL_TABS, type TradeDealTab } from "@/lib/admin/trade-admin/trade-deal-status";
import {
  TRADE_DEAL_ACTION_ERROR_KEYS,
  TRADE_DEAL_ADMIN_CONFIRMABLE_FLOWS,
  TRADE_DEAL_AWAITING_BUYER_STAGE,
  adminTradeDealChatHref,
  adminTradeDealReportsHref,
  isTradeDealRevertable,
  resolveTradeDealStage,
  resolveTradeDealTab,
} from "@/lib/admin/trade-flow/trade-deal-links";
import {
  TRADE_REVIEW_ROLE_LABEL_KEYS,
  TRADE_REVIEW_TYPE_LABEL_KEYS,
  TRADE_TRUST_DIRECTION_LABEL_KEYS,
  TRADE_TRUST_EVENT_TYPE_LABEL_KEYS,
  TRADE_TRUST_STATUS_LABEL_KEYS,
  tradeDealFlowStatusLabelKey,
} from "@/lib/admin/trade-admin/trade-deal-flow-labels";
import { ADMIN_LIST_QUERY_DEFAULT_SIZE, type AdminListPageSize } from "@/lib/admin/list-query/admin-list-query";
import {
  COMMUNITY_TD,
  CommunityFilterBar,
  CommunityFilterField,
  CommunityListBody,
  CommunityListPagination,
  CommunityListShell,
  CommunitySearchInput,
  CommunitySelect,
  CommunityTable,
  CommunityTabs,
  useCommunityListQuery,
} from "@/components/admin/community/kit/CommunityAdminKit";
import { useCommunityAdminJson } from "@/components/admin/community/members/use-community-admin-data";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminToneBadge, AdminUnavailableChip, type AdminTone } from "@/components/admin/ui/AdminToneBadge";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";

type Member = { id: string; label: string; withdrawn: boolean };
type DealRow = {
  id: string;
  postId: string;
  postTitle: string | null;
  categoryName: string | null;
  seller: Member;
  buyer: Member;
  tradeFlowStatus: string;
  sellerCompletedAt: string | null;
  buyerConfirmedAt: string | null;
  messengerRoomId: string | null;
  reviews: { role: string; type: string; hidden: boolean }[];
  reportTargetId?: string | null;
  reportCount: number | null;
};
type TrustEvent = {
  id: string;
  user: Member;
  eventType: string;
  direction: string;
  adjustment: number | null;
  status: string;
  reason: string | null;
  createdAt: string;
};
type DealResponse = {
  ok?: boolean;
  error?: string;
  sessions?: DealRow[];
  sessionsTotal?: number;
  counts?: Partial<Record<TradeDealTab, number>>;
  awaitingBuyerCount?: number;
  categories?: { id: string; name: string }[];
  soldNoBuyerCount?: number | null;
  memberMatchCapped?: boolean;
  postMatchCapped?: boolean;
  trustEvents?: TrustEvent[];
  trustEventsTotal?: number;
};

const LIST_EXTRAS = ["seller", "buyer", "categoryId"] as const;

const TAB_KEYS: Record<TradeDealTab, MessageKey> = {
  in_progress: "admin_trade_v2_c_tab_in_progress",
  completed: "admin_trade_v2_c_tab_completed",
  dispute: "admin_trade_v2_c_tab_dispute",
  archived: "admin_trade_v2_c_tab_archived",
  all: "admin_trade_v2_c_tab_all",
};

const FLOW_TONE: Record<string, AdminTone> = {
  chatting: "neutral",
  seller_marked_done: "waiting",
  buyer_confirmed: "success",
  review_completed: "success",
  dispute: "danger",
  archived: "neutral",
};
const CONFIRMABLE = new Set(TRADE_DEAL_ADMIN_CONFIRMABLE_FLOWS);

type LogPage = { page: number; size: AdminListPageSize };

export function AdminTradeFlowPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const router = useRouter();
  const pathname = usePathname() ?? "/admin/trade-flow";
  const sp = useSearchParams();
  const lq = useCommunityListQuery({ extras: LIST_EXTRAS });
  const tab = resolveTradeDealTab(sp);
  /** 「진행 중」 안 「구매자 확정 대기」 (옛 /admin/chats/trade-complete 도 여기로) */
  const stage = tab === "in_progress" ? resolveTradeDealStage(sp) : "";
  /** 대시보드 「새 거래 채팅」 카드 = 거래 채팅 시작 시각 기준 (기본 = 판매자 완료 시각) */
  const dateField = sp.get("dateField") === "created" ? "created" : "completed";
  const deep = useMemo(() => parseAdminTradeFlowDeepLink(sp), [sp]);
  const [logPage, setLogPage] = useState<LogPage>({ page: 1, size: ADMIN_LIST_QUERY_DEFAULT_SIZE });
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const apiUrl = useMemo(() => {
    const p = lq.apiParams({ period: "dates" });
    p.set("tab", tab);
    if (stage) p.set("stage", stage);
    if (deep.postId) p.set("postId", deep.postId);
    if (deep.productChatId) p.set("productChatId", deep.productChatId);
    if (dateField === "created") p.set("dateField", "created");
    p.set("logsLimit", String(logPage.size));
    p.set("logsOffset", String((logPage.page - 1) * logPage.size));
    return `/api/admin/trade-flow?${p.toString()}`;
  }, [lq, tab, stage, deep.postId, deep.productChatId, logPage, dateField]);
  const { state, reload } = useCommunityAdminJson<DealResponse>(apiUrl);
  const data = state.data;
  const rows = data?.sessions ?? [];
  const total = state.status === "ok" ? Number(data?.sessionsTotal ?? 0) : null;

  const setTab = (next: string) => {
    const q = new URLSearchParams(sp.toString());
    q.set("tab", next);
    q.delete("panel");
    q.delete("stage");
    q.delete("page");
    router.replace(`${pathname}?${q.toString()}`, { scroll: false });
  };
  const setStage = (next: string) => {
    const q = new URLSearchParams(sp.toString());
    q.set("tab", "in_progress");
    q.delete("panel");
    q.delete("page");
    if (next) q.set("stage", next);
    else q.delete("stage");
    router.replace(`${pathname}?${q.toString()}`, { scroll: false });
  };

  const memberLabel = (m: Member) => (m.withdrawn ? t("admin_trade_v2_c_withdrawn_member") : m.label || "—");
  const flowLabel = (v: string) => {
    const key = tradeDealFlowStatusLabelKey(v);
    return key ? t(key) : t("admin_trade_label_unknown");
  };
  const labelOf = (map: Record<string, MessageKey>, v: string) => (v ? (map[v] ? t(map[v]) : t("admin_trade_label_unknown")) : "—");

  const runAction = useCallback(
    async (row: DealRow, kind: "confirm" | "revert") => {
      const confirmed = await confirmAdminAction({
        level: adminActionLevel(kind === "confirm" ? "approve" : "reject"),
        ko,
        title: t(kind === "confirm" ? "admin_trade_v2_c_confirm_title" : "admin_trade_v2_c_revert_title"),
        description: t(kind === "confirm" ? "admin_trade_v2_c_confirm_desc" : "admin_trade_v2_c_revert_desc", {
          post: row.postTitle ?? "—",
          seller: memberLabel(row.seller),
          buyer: memberLabel(row.buyer),
        }),
        confirmLabel: t(kind === "confirm" ? "admin_trade_v2_c_action_confirm" : "admin_trade_flow_revert_trade"),
        destructive: kind === "revert",
      });
      if (!confirmed.ok) return;
      const tag = kind === "confirm" ? "trade-flow:confirm-buyer" : "trade-flow:revert";
      setBusyId(row.id);
      setActionErr(null);
      logAdminMutation(tag, "start", { roomId: row.id });
      try {
        const res = await fetch(`/api/admin/trade-flow/${kind === "confirm" ? "confirm-buyer" : "revert"}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ roomId: row.id, reason: confirmed.reason ?? "" }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.ok) {
          logAdminMutation(tag, "fail", { roomId: row.id, status: res.status });
          const code = typeof json?.error === "string" ? json.error : "";
          setActionErr(
            TRADE_DEAL_ACTION_ERROR_KEYS[code]
              ? t(TRADE_DEAL_ACTION_ERROR_KEYS[code])
              : resolveAdminHttpErrorMessage(
                  res,
                  json,
                  t,
                  kind === "confirm" ? "admin_trade_completion_process_failed" : "admin_trade_flow_revert_failed"
                )
          );
          return;
        }
        logAdminMutation(tag, "success", { roomId: row.id });
        reload();
      } catch {
        logAdminMutation(tag, "fail", { roomId: row.id });
        setActionErr(t("common_network_error"));
      } finally {
        setBusyId(null);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- memberLabel 는 t 에만 의존
    [ko, reload, t]
  );

  const counts = data?.counts ?? {};
  const categories = data?.categories ?? [];
  const logs = data?.trustEvents ?? [];

  return (
    <div className="space-y-4" data-admin>
      <CommunityListShell
        title={t("admin_trade_v2_c_deal_title")}
        description={t("admin_trade_v2_c_deal_desc")}
        actions={
          <AdminActionButton variant="secondary" onClick={reload} disabled={state.status === "loading"}>
            {t("admin_posts_mgmt_refresh")}
          </AdminActionButton>
        }
        tabs={
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-0 flex-1">
              <CommunityTabs
                tabs={TRADE_DEAL_TABS.map((id) => ({
                  value: id,
                  label: t(TAB_KEYS[id]),
                  count: state.status === "ok" ? counts[id] ?? 0 : null,
                }))}
                value={tab}
                onChange={setTab}
              />
              {tab === "in_progress" ? (
                <div className="mt-2" data-testid="admin-trade-deal-stage">
                  <CommunityTabs
                    tabs={[
                      {
                        value: "",
                        label: t("admin_trade_v2_g_stage_all_in_progress"),
                        count: state.status === "ok" ? counts.in_progress ?? 0 : null,
                      },
                      {
                        value: TRADE_DEAL_AWAITING_BUYER_STAGE,
                        label: t("admin_trade_v2_g_stage_awaiting_buyer"),
                        count: state.status === "ok" ? data?.awaitingBuyerCount ?? 0 : null,
                      },
                    ]}
                    value={stage}
                    onChange={setStage}
                  />
                </div>
              ) : null}
            </div>
            <Link
              href="/admin/posts-management?tab=sold&buyer=none"
              className="pb-2 sam-text-body-secondary text-signature hover:underline"
              data-testid="admin-trade-deal-sold-no-buyer"
            >
              {t("admin_trade_v2_c_tab_sold_no_buyer")}
              {typeof data?.soldNoBuyerCount === "number" ? ` ${data.soldNoBuyerCount}` : ""} →
            </Link>
          </div>
        }
        filterBar={
          <CommunityFilterBar
            lq={lq}
            searchPlaceholder={t("admin_trade_v2_c_search_title")}
            pending={state.status === "loading"}
          >
            <CommunityFilterField label={t("admin_trade_v2_c_filter_seller")}>
              <CommunitySearchInput
                value={lq.query.extras.seller}
                onCommit={(v) => lq.setExtra("seller", v)}
                placeholder={t("admin_trade_v2_c_member_placeholder")}
              />
            </CommunityFilterField>
            <CommunityFilterField label={t("admin_trade_v2_c_filter_buyer")}>
              <CommunitySearchInput
                value={lq.query.extras.buyer}
                onCommit={(v) => lq.setExtra("buyer", v)}
                placeholder={t("admin_trade_v2_c_member_placeholder")}
              />
            </CommunityFilterField>
            <CommunityFilterField label={t("admin_trade_v2_c_filter_category")}>
              <CommunitySelect
                value={lq.query.extras.categoryId}
                onChange={(v) => lq.setExtra("categoryId", v)}
                options={[{ value: "", label: t("common_all") }, ...categories.map((c) => ({ value: c.id, label: c.name }))]}
              />
            </CommunityFilterField>
          </CommunityFilterBar>
        }
        banner={
          <>
            <p className="sam-text-helper text-sam-muted">{t(dateField === "created" ? "admin_trade_v2_c_period_hint_created" : "admin_trade_v2_c_period_hint")}</p>
            {data?.memberMatchCapped ? (
              <p className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 sam-text-body-secondary text-sam-fg">
                {t("admin_trade_v2_c_member_match_capped")}
              </p>
            ) : null}
            {data?.postMatchCapped ? (
              <p className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 sam-text-body-secondary text-sam-fg">
                {t("admin_trade_v2_g_post_match_capped")}
              </p>
            ) : null}
            {actionErr ? (
              <div role="alert" className="rounded-ui-rect border border-sam-danger bg-sam-danger-soft px-3 py-2 sam-text-body text-sam-fg">
                {actionErr}
              </div>
            ) : null}
          </>
        }
        footer={<CommunityListPagination lq={lq} total={total} disabled={state.status === "loading"} />}
      >
        <CommunityListBody
          state={state}
          empty={rows.length === 0}
          lq={lq}
          onRetry={reload}
          emptyMessage={t("admin_trade_flow_no_data")}
        >
          <CommunityTable
            head={[
              t("admin_trade_v2_c_th_post"),
              t("admin_trade_v2_c_th_category"),
              t("admin_trade_v2_c_th_seller"),
              t("admin_trade_v2_c_th_buyer"),
              t("admin_trade_v2_c_th_status"),
              t("admin_trade_v2_c_th_seller_done"),
              t("admin_trade_v2_c_th_buyer_confirmed"),
              t("admin_trade_v2_c_th_reviews"),
              t("admin_trade_v2_c_th_reports"),
              t("admin_trade_v2_c_th_actions"),
            ]}
          >
            {rows.map((r) => {
              const focused = deep.productChatId === r.id;
              return (
                <tr
                  key={r.id}
                  data-focused-flow={focused ? "1" : undefined}
                  className={`border-b border-sam-border-soft ${focused ? "bg-signature/10" : "hover:bg-sam-app/80"}`}
                >
                  <td className={`${COMMUNITY_TD} max-w-[200px]`}>
                    <Link
                      href={withAdminReturnTo(`/admin/products/${encodeURIComponent(r.postId)}`, lq.selfHref)}
                      className="block truncate font-medium text-signature hover:underline"
                      title={r.postTitle ?? ""}
                    >
                      {r.postTitle ?? t("admin_trade_v2_c_post_missing")}
                    </Link>
                  </td>
                  <td className={COMMUNITY_TD}>{r.categoryName ?? "—"}</td>
                  <td className={`${COMMUNITY_TD} max-w-[140px] truncate`}>
                    {r.seller.withdrawn ? <AdminToneBadge tone="danger">{memberLabel(r.seller)}</AdminToneBadge> : r.seller.id ? <Link href={`/admin/trade/members/${encodeURIComponent(r.seller.id)}`} className="text-signature hover:underline">{memberLabel(r.seller)}</Link> : memberLabel(r.seller)}
                  </td>
                  <td className={`${COMMUNITY_TD} max-w-[140px] truncate`}>
                    {r.buyer.withdrawn ? <AdminToneBadge tone="danger">{memberLabel(r.buyer)}</AdminToneBadge> : r.buyer.id ? <Link href={`/admin/trade/members/${encodeURIComponent(r.buyer.id)}`} className="text-signature hover:underline">{memberLabel(r.buyer)}</Link> : memberLabel(r.buyer)}
                  </td>
                  <td className={COMMUNITY_TD}>
                    <AdminToneBadge tone={FLOW_TONE[r.tradeFlowStatus] ?? "neutral"}>{flowLabel(r.tradeFlowStatus)}</AdminToneBadge>
                  </td>
                  <td className={`${COMMUNITY_TD} whitespace-nowrap text-sam-muted`}>{formatAdminManilaDateTime(r.sellerCompletedAt)}</td>
                  <td className={`${COMMUNITY_TD} whitespace-nowrap text-sam-muted`}>{formatAdminManilaDateTime(r.buyerConfirmedAt)}</td>
                  <td className={`${COMMUNITY_TD} min-w-[120px]`}>
                    {r.reviews.length === 0 ? (
                      "—"
                    ) : (
                      <ul className="space-y-0.5">
                        {r.reviews.map((rv, i) => (
                          <li key={i} className={rv.hidden ? "text-sam-muted line-through" : ""}>
                            {labelOf(TRADE_REVIEW_ROLE_LABEL_KEYS, rv.role)} · {labelOf(TRADE_REVIEW_TYPE_LABEL_KEYS, rv.type)}
                            {rv.hidden ? ` (${t("admin_trade_v2_c_review_hidden")})` : ""}
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className={`${COMMUNITY_TD} whitespace-nowrap`}>
                    {r.reportCount === null ? (
                      <AdminUnavailableChip ko={ko} />
                    ) : r.reportCount === 0 ? (
                      "—"
                    ) : (
                      t("admin_trade_v2_c_report_count", { total: r.reportCount })
                    )}
                  </td>
                  <td className={COMMUNITY_TD}>
                    <div className="flex flex-wrap gap-1">
                      {CONFIRMABLE.has(r.tradeFlowStatus) && (r.tradeFlowStatus !== "dispute" || Boolean(r.sellerCompletedAt)) ? (
                        <AdminActionButton
                          variant="primary"
                          size="sm"
                          disabled={busyId === r.id}
                          onClick={() => void runAction(r, "confirm")}
                        >
                          {t("admin_trade_v2_c_action_confirm")}
                        </AdminActionButton>
                      ) : null}
                      {isTradeDealRevertable(r.tradeFlowStatus) ? (
                        <AdminActionButton
                          variant="danger"
                          size="sm"
                          disabled={busyId === r.id}
                          onClick={() => void runAction(r, "revert")}
                        >
                          {t("admin_trade_flow_revert_trade")}
                        </AdminActionButton>
                      ) : null}
                      <AdminActionLink href={adminTradeDealChatHref(r, lq.selfHref)} size="sm" variant="secondary">
                        {t("admin_trade_v2_c_action_chat")}
                      </AdminActionLink>
                      {r.tradeFlowStatus === "dispute" && r.seller.id && !r.seller.withdrawn ? (
                        <AdminActionLink href={`/admin/trade/members/${encodeURIComponent(r.seller.id)}`} size="sm" variant="secondary">
                          {t("admin_trade_v2_c_action_restrict_seller")}
                        </AdminActionLink>
                      ) : null}
                      {r.tradeFlowStatus === "dispute" && r.buyer.id && !r.buyer.withdrawn ? (
                        <AdminActionLink href={`/admin/trade/members/${encodeURIComponent(r.buyer.id)}`} size="sm" variant="secondary">
                          {t("admin_trade_v2_c_action_restrict_buyer")}
                        </AdminActionLink>
                      ) : null}
                      {(r.reportCount ?? 0) > 0 ? (
                        <AdminActionLink href={adminTradeDealReportsHref(r)} size="sm" variant="secondary">
                          {t("admin_trade_v2_c_action_reports")}
                        </AdminActionLink>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
          </CommunityTable>
        </CommunityListBody>
      </CommunityListShell>

      <p className="sam-text-body-secondary text-sam-muted">
        {t("admin_trade_v2_c_reviews_moved")}{" "}
        <Link href="/admin/reviews" className="text-signature hover:underline">
          {t("admin_trade_v2_c_reviews_link")}
        </Link>
      </p>

      <section className="rounded-ui-rect border border-sam-border bg-sam-surface">
        <h2 className="border-b border-sam-border-soft px-4 py-3 sam-text-body font-semibold text-sam-fg">
          {t("admin_trade_flow_rep_logs_title")}
        </h2>
        {logs.length === 0 ? (
          <p className="px-4 py-8 text-center sam-text-body text-sam-muted">{t("admin_trade_flow_no_logs")}</p>
        ) : (
          <CommunityTable
            head={[
              t("admin_trade_th_time"),
              t("admin_trade_v2_c_th_member"),
              t("admin_trade_v2_c_th_rep_source"),
              t("admin_trade_v2_c_th_rep_delta"),
              t("admin_trade_v2_c_th_status"),
              t("admin_trade_flow_th_reason"),
            ]}
          >
            {logs.map((l) => (
              <tr key={l.id} className="border-b border-sam-border-soft">
                <td className={`${COMMUNITY_TD} whitespace-nowrap text-sam-muted`}>{formatAdminManilaDateTime(l.createdAt)}</td>
                <td className={COMMUNITY_TD}>
                  {l.user.withdrawn ? (
                    memberLabel(l.user)
                  ) : (
                    <Link href={`/admin/trade/members/${encodeURIComponent(l.user.id)}`} className="text-signature hover:underline">
                      {memberLabel(l.user)}
                    </Link>
                  )}
                </td>
                <td className={COMMUNITY_TD}>{labelOf(TRADE_TRUST_EVENT_TYPE_LABEL_KEYS, l.eventType)}</td>
                <td className={`${COMMUNITY_TD} tabular-nums`}>
                  {labelOf(TRADE_TRUST_DIRECTION_LABEL_KEYS, l.direction)}
                  {l.adjustment !== null ? ` (${l.adjustment > 0 ? "+" : ""}${l.adjustment})` : ""}
                </td>
                <td className={COMMUNITY_TD}>{labelOf(TRADE_TRUST_STATUS_LABEL_KEYS, l.status)}</td>
                <td className={`${COMMUNITY_TD} max-w-[240px] truncate text-sam-muted`} title={l.reason ?? ""}>
                  {l.reason ?? "—"}
                </td>
              </tr>
            ))}
          </CommunityTable>
        )}
        {typeof data?.trustEventsTotal === "number" && data.trustEventsTotal > 0 ? (
          <div className="border-t border-sam-border-soft px-3 py-2">
            <AdminPagination
              ko={ko}
              page={logPage.page}
              size={logPage.size}
              total={data.trustEventsTotal}
              onPageChange={(page) => setLogPage((p) => ({ ...p, page }))}
              onSizeChange={(size) => setLogPage({ page: 1, size })}
              disabled={state.status === "loading"}
            />
          </div>
        ) : null}
      </section>
    </div>
  );
}
