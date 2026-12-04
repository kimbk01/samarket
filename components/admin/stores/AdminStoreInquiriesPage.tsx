"use client";

import { adminServerErrorCode } from "@/lib/admin/operator-ux/admin-server-error-code";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { useAdminListQuery } from "@/lib/admin/list-query/use-admin-list-query";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import {
  AdminEmptyState,
  AdminErrorState,
  AdminLoadingState,
  AdminTechDetails,
} from "@/components/admin/ui/AdminStateViews";
import { AdminToneBadge, type AdminTone } from "@/components/admin/ui/AdminToneBadge";
import { businessCcBackToStoreHref } from "@/lib/admin-business/business-control-center-links";
import { catalogPair } from "@/lib/i18n/catalog-pair";
import type { MessageKey } from "@/lib/i18n/messages";
import { AdminFilterBar } from "@/components/admin/ui/AdminFilterBar";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import { dibayAlert } from "@/components/ui/dibay-overlay";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";
import { AdminModerationExtraSelect } from "@/components/admin/business/AdminModerationExtraSelect";
import {
  ADMIN_STORE_INQUIRY_STATUSES,
  ADMIN_STORE_INQUIRY_TYPES,
} from "@/lib/admin-business/admin-store-moderation-list";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";

type Row = {
  id: string;
  store_id: string;
  store_name: string;
  from_user_id: string;
  from_user_label?: string | null;
  inquiry_type: string;
  subject: string;
  content: string;
  status: string;
  answer: string | null;
  answered_at: string | null;
  /** 어드민 감사 5단계 G3 — 답변한 사람 (서버가 매장 사장님 id 와 비교해 정함 · 예전 행은 null) */
  answered_by_role?: "owner" | "admin" | null;
  created_at: string;
};

/** 관리자 답변을 받는 상태 — 서버와 같음 (사장님 답변은 덮어쓰지 않는다). */
const ADMIN_ANSWERABLE = new Set(["open", "escalated"]);

const STATUS_LABELS: Record<string, { ko: string; en: string; tone: AdminTone }> = {
  open: { ...catalogPair("admin_unanswered"), tone: "waiting" },
  answered: { ...catalogPair("admin_platform_inquiry_status_answered"), tone: "success" },
  closed: { ...catalogPair("admin_stores_inquiries_status_closed"), tone: "neutral" },
  escalated: { ...catalogPair("admin_escalated"), tone: "warning" },
};

/** 거름 상태 이름 — 위 STATUS_LABELS 와 같은 키 */
const STATUS_FILTER_KEYS: Record<(typeof ADMIN_STORE_INQUIRY_STATUSES)[number], MessageKey> = {
  open: "admin_unanswered",
  answered: "admin_platform_inquiry_status_answered",
  closed: "admin_stores_inquiries_status_closed",
  escalated: "admin_escalated",
};

const TYPE_LABELS: Record<string, MessageKey> = {
  product: "admin_stores_inquiry_type_product",
  order: "admin_stores_inquiry_type_order",
  store: "admin_stores_inquiry_type_store",
  complaint: "admin_stores_inquiry_type_complaint",
};

/**
 * 목록 조건 = 주소 (`store_id` 딥링크 · `status` · `q` · `from`/`to` · `type` · `page` · `size`).
 * `status=open` = 처리 대기 카드(사장님 답변 대기)가 여는 보기 — 카드 숫자와 같은 조건 (감사 2026-11-24).
 * 감사 v2 매장-8: 상태·기간·검색(매장·내용)·유형 거름.
 * 어드민 감사 5단계 G3: 관리자도 문의 종료·관리자 답변(사장님 답이 없을 때만)을 한다 — business 키 · 사유 · 감사.
 * 「숨김」은 없다 (결정 9 · 기록 보존).
 */
const LIST_CONFIG = { extras: ["store_id", "type"] as const, statuses: ADMIN_STORE_INQUIRY_STATUSES };

export function AdminStoreInquiriesPage() {
  return (
    <Suspense fallback={null}>
      <AdminStoreInquiriesPageInner />
    </Suspense>
  );
}

function AdminStoreInquiriesPageInner() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const lq = useAdminListQuery(LIST_CONFIG);
  const storeIdFilter = lq.query.extras.store_id.trim();
  const openOnly = lq.query.status === "open";
  const apiQs = lq.apiQueryString;
  const [total, setTotal] = useState(0);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ code: string; status?: number } | null>(null);
  /** 매장 쓰기 = business 키 (서버 PATCH 가드와 같은 키) — 사유 입력 전에 막는다 */
  const writeGuard = useAdminWriteGuard("/admin/business");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [answering, setAnswering] = useState<{ id: string; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/admin/store-inquiries?${apiQs}`, { credentials: "include" });
      const json = await res.json().catch(() => null);
      if (!json?.ok) {
        // 실패해도 직전 목록은 지우지 않는다 (§8-5). 잘못된 매장 ID(400)는 오류 맵 문구로.
        // E-11: 서버 원인 코드 유지 (table_missing·supabase_unconfigured·forbidden…)
        setLoadError({ code: adminServerErrorCode(json, res.status), status: res.status });
        return;
      }
      setRows(json.inquiries ?? []);
      setTotal(Number(json.total) || 0);
    } catch {
      setLoadError({ code: "network_error" });
    } finally {
      setLoading(false);
    }
  }, [apiQs]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refreshKey 는 같은 조건 다시 불러오기 포함
  }, [lq.refreshKey]);

  const act = async (row: Row, action: "close" | "answer") => {
    if (!writeGuard.allowed) return;
    const answer = action === "answer" ? (answering?.id === row.id ? answering.text.trim() : "") : "";
    if (action === "answer" && !answer) return;
    const c = await confirmAdminAction({
      level: adminActionLevel(action === "close" ? "reject" : "approve"),
      ko,
      title: action === "close" ? t("admin_s5a_inquiry_close_title") : t("admin_s5a_inquiry_answer_title"),
      description: action === "close" ? t("admin_s5a_inquiry_close_desc") : t("admin_s5a_inquiry_answer_desc"),
      confirmLabel: action === "close" ? t("admin_s5a_inquiry_close") : t("admin_s5a_inquiry_answer_submit"),
      destructive: action === "close",
    });
    if (!c.ok) return;
    setBusyId(row.id);
    try {
      const res = await fetch(`/api/admin/store-inquiries/${encodeURIComponent(row.id)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "close" ? { action: "close", reason: c.reason } : { action: "answer", answer, reason: c.reason }),
      });
      const j = ((await res.json().catch(() => null)) ?? {}) as { ok?: boolean; error?: string };
      if (!res.ok || !j.ok) {
        await dibayAlert({ title: adminOperatorErrorMessage(j.error ?? "action_failed", ko) });
        return;
      }
      setAnswering(null);
      await dibayAlert({ title: t("admin_s5a_done") });
      lq.refresh();
    } catch {
      await dibayAlert({ title: adminOperatorErrorMessage("network_error", ko) });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <AdminPageHeader title={t("admin_stores_store_inquiries")} />
      <p className="sam-text-body-secondary text-sam-muted">{t("admin_stores_inquiries_desc")}</p>
      {storeIdFilter ? (
        <p className="sam-text-helper text-sam-muted">
          {t("admin_stores_filtered_to_one_store")}{" "}
          <Link href={businessCcBackToStoreHref(storeIdFilter)} className="text-signature hover:underline">
            {t("admin_stores_back_to_store")}
          </Link>
          {" · "}
          <Link href="/admin/store-inquiries" className="text-signature hover:underline">
            {t("admin_stores_show_all_inquiries")}
          </Link>
        </p>
      ) : null}
      {openOnly ? (
        <p className="sam-text-helper text-sam-muted" data-testid="admin-store-inquiries-open-only">
          {t("admin_queue_filter_waiting")}
          {" · "}
          <AdminActionButton variant="ghost" size="sm" onClick={() => lq.setStatus("")}>
            {t("admin_stores_show_all_inquiries")}
          </AdminActionButton>
        </p>
      ) : null}

      <AdminFilterBar
        ko={ko}
        draft={lq.draft}
        onDraftChange={lq.setDraft}
        onSubmit={lq.submit}
        onReset={lq.reset}
        pending={loading}
        searchPlaceholder={t("admin_dipick_v2_moderation_search_store_content")}
        status={{
          value: lq.query.status,
          onChange: lq.setStatus,
          options: ADMIN_STORE_INQUIRY_STATUSES.map((v) => ({ value: v, label: t(STATUS_FILTER_KEYS[v]) })),
        }}
      >
        <AdminModerationExtraSelect
          label={t("admin_dipick_v2_moderation_filter_type")}
          allLabel={t("common_all")}
          value={lq.query.extras.type}
          onChange={(v) => lq.setExtra("type", v)}
          options={ADMIN_STORE_INQUIRY_TYPES.map((v) => ({ value: v, label: t(TYPE_LABELS[v]) }))}
        />
      </AdminFilterBar>

      {loadError ? (
        <AdminErrorState ko={ko} code={loadError.code} httpStatus={loadError.status} onRetry={lq.refresh} />
      ) : null}
      {loading && rows.length === 0 ? (
        <AdminLoadingState ko={ko} />
      ) : rows.length === 0 ? (
        loadError ? null : (
          <AdminEmptyState
            ko={ko}
            message={lq.isFiltered ? undefined : t("admin_stores_inquiries_empty")}
            onReset={lq.isFiltered ? lq.reset : undefined}
          />
        )
      ) : (
        <AdminManagementTableViewport className="px-3">
          {/* 표준 표 (§2.8 목록) — 열: 매장·상태·유형·문의자·일시·문의·매장 답변 */}
          <table className="w-full min-w-[68rem] border-collapse text-left sam-text-body-secondary" data-admin-store-inquiries-table="1">
            <thead>
              <tr className="border-b border-sam-border text-left sam-text-xxs text-sam-muted">
                <th className="py-2 pr-2 font-medium">{t("common_store")}</th>
                <th className="py-2 pr-2 font-medium">{t("admin_stores_home_shelves_col_status")}</th>
                <th className="py-2 pr-2 font-medium">{t("admin_stores_type_from")}</th>
                <th className="py-2 pr-2 font-medium">{t("admin_stores_created")}</th>
                <th className="py-2 pr-2 font-medium">{t("admin_stores_inquiry")}</th>
                <th className="py-2 pr-2 font-medium">{t("admin_stores_inquiries_store_reply")}</th>
                <th className="py-2 pr-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const st = STATUS_LABELS[r.status];
                const type = TYPE_LABELS[r.inquiry_type];
                return (
                  <tr key={r.id} className="border-b border-sam-border/70 align-top">
                    <td className="py-2 pr-2 font-semibold text-sam-fg">
                      {r.store_id ? (
                        <Link href={businessCcBackToStoreHref(r.store_id)} className="hover:text-signature hover:underline">
                          {r.store_name || t("admin_stores_unnamed_store")}
                        </Link>
                      ) : (
                        r.store_name || t("admin_stores_unnamed_store")
                      )}
                      <AdminTechDetails ko={ko}>
                        <div>inquiry_id: {r.id}</div>
                        <div>store_id: {r.store_id}</div>
                        <div>from_user_id: {r.from_user_id}</div>
                        <div>status: {r.status}</div>
                      </AdminTechDetails>
                    </td>
                    <td className="py-2 pr-2">
                      <AdminToneBadge tone={st?.tone ?? "neutral"}>
                        {st ? (ko ? st.ko : st.en) : t("admin_stores_unknown_status")}
                      </AdminToneBadge>
                    </td>
                    <td className="py-2 pr-2 text-[12px] text-sam-muted">
                      <div>{type ? t(type) : t("admin_stores_other")}</div>
                      <div>
                        {r.from_user_id ? (
                          <Link
                            href={`/admin/users/${encodeURIComponent(r.from_user_id)}`}
                            className="hover:text-signature hover:underline"
                          >
                            {r.from_user_label || t("admin_stores_name_unavailable")}
                          </Link>
                        ) : (
                          r.from_user_label || t("admin_stores_name_unavailable")
                        )}
                      </div>
                    </td>
                    <td className="whitespace-nowrap py-2 pr-2 text-[12px] text-sam-muted">
                      {formatAdminManilaDateTime(r.created_at)}
                    </td>
                    <td className="max-w-[20rem] py-2 pr-2">
                      <p className="font-medium text-sam-fg">{r.subject}</p>
                      <p className="mt-1 whitespace-pre-wrap text-sam-fg">{r.content}</p>
                    </td>
                    <td className="max-w-[16rem] py-2 pr-2">
                      {r.answer ? (
                        <>
                          {r.answered_by_role ? (
                            <AdminToneBadge tone={r.answered_by_role === "admin" ? "progress" : "neutral"}>
                              {r.answered_by_role === "admin"
                                ? t("admin_s5a_inquiry_answered_by_admin")
                                : t("admin_s5a_inquiry_answered_by_owner")}
                            </AdminToneBadge>
                          ) : null}
                          <p className="whitespace-pre-wrap text-sam-fg">{r.answer}</p>
                          {r.answered_at ? (
                            <p className="mt-1 sam-text-xxs text-sam-meta">{formatAdminManilaDateTime(r.answered_at)}</p>
                          ) : null}
                        </>
                      ) : (
                        <span className="text-sam-meta">—</span>
                      )}
                      {answering?.id === r.id ? (
                        <div className="mt-2 space-y-2" data-admin-store-inquiry-answer-form={r.id}>
                          <textarea
                            className="w-full rounded-ui-rect border border-sam-border bg-sam-surface px-2 py-1.5 text-[16px] text-sam-fg"
                            rows={3}
                            maxLength={8000}
                            placeholder={t("admin_s5a_inquiry_answer_ph")}
                            value={answering.text}
                            onChange={(e) => setAnswering({ id: r.id, text: e.target.value })}
                          />
                          <div className="flex gap-2">
                            <AdminGuardedButton
                              guardPath="/admin/business"
                              variant="primary"
                              size="sm"
                              disabled={busyId === r.id || !answering.text.trim()}
                              onClick={() => void act(r, "answer")}
                            >
                              {t("admin_s5a_inquiry_answer_submit")}
                            </AdminGuardedButton>
                            <AdminActionButton variant="quiet" size="sm" onClick={() => setAnswering(null)}>
                              {t("common_cancel")}
                            </AdminActionButton>
                          </div>
                        </div>
                      ) : null}
                    </td>
                    <td className="py-2 pr-2">
                      <div className="flex flex-col items-start gap-1.5">
                        {ADMIN_ANSWERABLE.has(r.status) && answering?.id !== r.id ? (
                          <AdminGuardedButton
                            guardPath="/admin/business"
                            variant="secondary"
                            size="sm"
                            disabled={busyId === r.id}
                            onClick={() => setAnswering({ id: r.id, text: "" })}
                          >
                            {t("admin_s5a_inquiry_answer")}
                          </AdminGuardedButton>
                        ) : null}
                        {r.status !== "closed" ? (
                          <AdminGuardedButton
                            guardPath="/admin/business"
                            variant="neutral"
                            size="sm"
                            disabled={busyId === r.id}
                            onClick={() => void act(r, "close")}
                          >
                            {t("admin_s5a_inquiry_close")}
                          </AdminGuardedButton>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </AdminManagementTableViewport>
      )}
      {rows.length > 0 ? (
        <AdminPagination
          ko={ko}
          page={lq.query.page}
          size={lq.query.size}
          total={total}
          onPageChange={lq.setPage}
          onSizeChange={lq.setSize}
          disabled={loading}
        />
      ) : null}
    </div>
  );
}
