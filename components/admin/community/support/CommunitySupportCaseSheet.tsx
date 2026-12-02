"use client";

/**
 * 정보 공유 › 고객지원 범위판 — 문의 상세 시트 (설계 v2 §5-3 S6 · §5-4 「문의(범위판)」 · 시안 §4-8).
 * 공통 고객지원(`/admin/support/[caseId]`)과 같은 API·같은 요청 본문 함수만 쓴다 (새 서버 경로·새 원장 없음):
 *   GET   `/api/admin/support/cases/{id}`                         — 문의·대화
 *   PATCH `/api/admin/support/cases/{id}` { action: "seen" }      — 화면에 보인 글 읽음 (공통과 같은 규칙, 상세 1개에 1번)
 *   PATCH … { action: "reply" }  (`buildAdminSupportPublicReplyPayload` · 같은 본문 재시도 = 같은 requestId)
 *   PATCH … { action: "status", status: "RESOLVED" } (`buildAdminSupportResolvePayload` · L1 확인)
 *   PATCH … { action: "assign" } — 공통 화면과 같은 「나에게 배정 / 배정 해제」
 * 버튼 줄: 왼쪽 닫기 → 오른쪽 담당 지정 · 처리 완료 · 답변 보내기(주요).
 * 재오픈·보관·우선순위·내부 메모·글 수정/삭제는 공통 고객지원 화면에만 있다 (이 시트에 없음).
 * 범위 검사 (독립 재감사 2026-12-02 · 설계 §5-1 「밖으로 나감 0」): 주소 `caseId` 로 거래·배달 문의를 열면 내용·버튼 없이
 * 「정보 공유 문의가 아닙니다」만 보인다(읽음 표시도 보내지 않음). 판정 = 목록과 같은 정보 공유 범위 —
 * 상위노출 주문 참조가 아니면 같은 규칙의 메모리 판정 `isSupportCaseInCommunityScope`, 상위노출 주문 참조는 주문 도메인(DB 계산 열)이
 * 필요해 목록 API(`group=community`)에 그 문의 id 로 1번 물어 본다.
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { getCurrentUser } from "@/lib/auth/get-current-user";
import { AdminDetailDrawer } from "@/components/admin/ui/AdminDetailDrawer";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { adminSupportStatusTone } from "@/components/admin/support/admin-support-status";
import {
  adminSupportSeenKey,
  buildAdminSupportPublicReplyPayload,
  buildAdminSupportResolvePayload,
  buildAdminSupportSeenPayload,
  resolveAdminSupportReplyIntent,
  type AdminSupportReplyIntent,
} from "@/components/admin/support/admin-support-reply";
import type { SupportCaseAdminDisplayRow } from "@/lib/support/support-case-service";
import type { SupportMessageRow } from "@/lib/support/support-case-types";
import { supportAdminStatusLabel } from "@/lib/support/support-status-label";
import { adminSupportErrorLabel, supportCategoryLabel } from "@/lib/support/support-display-labels";
import { resolveSupportMessageDisplayBody } from "@/lib/support/support-seed-message-text";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import type { MessageKey } from "@/lib/i18n/messages";
import { isSupportCaseInCommunityScope, SUPPORT_COMMUNITY_CATEGORIES } from "@/lib/support/support-community-filter";

type Detail = { caseId: string; case: SupportCaseAdminDisplayRow; messages: SupportMessageRow[]; inScope: boolean };

/**
 * 정보 공유 범위 판정 — 목록(`group=community`)과 같은 기준. 상위노출 주문 참조는 주문 도메인이 DB 계산 열이라
 * 같은 목록 API 에 그 문의 id 로 물어 본다. 확인 못 하면 null (호출 측이 오류로 보여 준다).
 */
export async function resolveCommunitySupportCaseInScope(
  c: Pick<SupportCaseAdminDisplayRow, "id" | "category" | "reference_type">,
  fetcher: typeof fetch = fetch
): Promise<boolean | null> {
  if (c.reference_type !== "POINT_PROMOTION_ORDER") {
    return isSupportCaseInCommunityScope({ category: c.category, reference_type: c.reference_type });
  }
  if ((SUPPORT_COMMUNITY_CATEGORIES as readonly string[]).includes(String(c.category ?? ""))) return true;
  try {
    const qs = new URLSearchParams({ group: "community", tab: "ALL", search: c.id, limit: "5", offset: "0" });
    const res = await fetcher(`/api/admin/support/cases?${qs.toString()}`, { credentials: "include", cache: "no-store" });
    const j = (await res.json().catch(() => null)) as { ok?: boolean; cases?: { id?: string }[] } | null;
    if (!res.ok || !j?.ok || !Array.isArray(j.cases)) return null;
    return j.cases.some((row) => row?.id === c.id);
  } catch {
    return null;
  }
}

/** 공통 화면과 같은 판정 — 이 오류면 상세가 낡은 것이라 다시 읽는다 */
const RELOAD_ON_ERROR = new Set(["case_updated", "case_closed", "status_conflict", "invalid_transition", "invalid_seen_last_message_at"]);

export function CommunitySupportCaseSheet({
  caseId,
  onClose,
  onChanged,
  memberHref,
  referenceLink,
}: {
  caseId: string | null;
  onClose: () => void;
  /** 저장 뒤 목록·탭 건수 다시 읽기 */
  onChanged: () => void;
  /** 회원 상세 (이 작업 공간 안) */
  memberHref: (userId: string) => string;
  /** 참조 대상 링크 (이 작업 공간 안) — 없으면 null */
  referenceLink: (c: SupportCaseAdminDisplayRow) => { href: string; label: string } | null;
}) {
  const { t, safeT, language } = useI18n();
  const ko = language !== "en";
  const selfAdminId = getCurrentUser()?.id?.trim() || "";
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const seqRef = useRef(0);
  const caseIdRef = useRef<string | null>(caseId);
  const replyIntentRef = useRef<AdminSupportReplyIntent | null>(null);
  const lastErrorRef = useRef<string | null>(null);
  const seenKeyRef = useRef<string | null>(null);

  const load = useCallback(async (id: string) => {
    const seq = ++seqRef.current;
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/support/cases/${encodeURIComponent(id)}`, { credentials: "include", cache: "no-store" });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        case?: SupportCaseAdminDisplayRow;
        messages?: SupportMessageRow[];
        error?: string;
      };
      if (seq !== seqRef.current || caseIdRef.current !== id) return;
      if (!res.ok || !json.ok || !json.case || json.case.id !== id) {
        setError(json.error ?? (res.status === 403 ? "forbidden" : "load_failed"));
        return;
      }
      const inScope = await resolveCommunitySupportCaseInScope(json.case);
      if (seq !== seqRef.current || caseIdRef.current !== id) return;
      if (inScope === null) {
        setError("load_failed");
        return;
      }
      // 범위 밖이면 내용·대화는 담지 않는다 (안내만)
      setDetail(
        inScope
          ? { caseId: id, case: json.case, messages: json.messages ?? [], inScope: true }
          : { caseId: id, case: json.case, messages: [], inScope: false }
      );
    } catch {
      if (seq === seqRef.current && caseIdRef.current === id) setError("network_error");
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    caseIdRef.current = caseId;
    setDetail(null);
    setError(null);
    setNotice(null);
    setDraft("");
    replyIntentRef.current = null;
    if (caseId) void load(caseId);
    else seqRef.current += 1;
  }, [caseId, load]);

  // 읽음 = 화면에 보인 글 (공통 화면 계약 §3 A-1) — 같은 상세에는 1번, 탭이 보일 때만
  useEffect(() => {
    if (!detail || detail.caseId !== caseId || !detail.inScope) return;
    if (typeof document === "undefined" || document.visibilityState !== "visible") return;
    const payload = buildAdminSupportSeenPayload(detail.messages, detail.case.last_message_at);
    const key = adminSupportSeenKey(detail.caseId, payload);
    if (seenKeyRef.current === key) return;
    seenKeyRef.current = key;
    void fetch(`/api/admin/support/cases/${encodeURIComponent(detail.caseId)}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then((r) => {
        if (!r.ok && seenKeyRef.current === key) seenKeyRef.current = null;
      })
      .catch(() => {
        if (seenKeyRef.current === key) seenKeyRef.current = null;
      });
  }, [detail, caseId]);

  const loaded = detail && detail.caseId === caseId ? detail : null;
  /** 범위 밖 문의 — 내용·버튼 대신 안내만 */
  const outOfScope = Boolean(loaded && !loaded.inScope);
  const shown = loaded?.inScope ? loaded : null;
  const c = shown?.case ?? null;
  const open = c ? c.status === "OPEN" || c.status === "WAITING_ADMIN" || c.status === "WAITING_USER" : false;

  const patch = async (payload: Record<string, unknown>, doneKey: MessageKey): Promise<boolean> => {
    const id = c?.id ?? null;
    if (!id || busyRef.current || caseIdRef.current !== id) return false;
    busyRef.current = true;
    lastErrorRef.current = null;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/support/cases/${encodeURIComponent(id)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; unseenCustomerMessages?: number };
      const stillOpen = caseIdRef.current === id;
      if (!res.ok || !json.ok) {
        const code = json.error ?? (res.status === 403 ? "forbidden" : "action_failed");
        lastErrorRef.current = code;
        if (stillOpen && RELOAD_ON_ERROR.has(code)) await load(id);
        if (stillOpen) setError(code);
        return false;
      }
      if (stillOpen) await load(id);
      onChanged();
      if (stillOpen) {
        if (Number(json.unseenCustomerMessages ?? 0) > 0) setError("reply_unseen_customer_messages");
        else setNotice(t(doneKey));
      }
      return true;
    } catch {
      lastErrorRef.current = "network_error";
      if (caseIdRef.current === id) setError("network_error");
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const sendReply = async () => {
    const text = draft.trim();
    if (!text || !c || !open) return;
    const sentId = c.id;
    const intent = resolveAdminSupportReplyIntent(replyIntentRef.current, { caseId: sentId, mode: "public", body: text });
    replyIntentRef.current = intent;
    const ok = await patch(
      buildAdminSupportPublicReplyPayload(text, c.last_message_at, intent.requestId),
      "admin_info_share_scope_support_done_reply"
    );
    if ((ok || lastErrorRef.current === "request_id_conflict") && replyIntentRef.current === intent) replyIntentRef.current = null;
    if (ok && caseIdRef.current === sentId) setDraft("");
  };

  const resolve = async () => {
    if (!c || !open) return;
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: t("admin_info_share_scope_support_resolve"),
      description: t("admin_info_share_scope_support_resolve_desc", { no: c.public_case_no }),
      confirmLabel: t("admin_info_share_scope_support_resolve"),
    });
    if (!confirmed.ok) return;
    await patch(buildAdminSupportResolvePayload(c.last_message_at), "admin_info_share_scope_support_done_resolve");
  };

  const mine = Boolean(c?.assigned_admin_id) && c?.assigned_admin_id === selfAdminId;
  const toggleAssign = () => {
    if (!c) return;
    void patch(
      { action: "assign", assigneeAdminId: mine ? null : selfAdminId },
      "admin_info_share_scope_support_done_assign"
    );
  };

  const senderLabel = (m: SupportMessageRow) => {
    if (m.message_type === "INTERNAL_NOTE") return t("admin_info_share_scope_support_sender_note");
    if (m.sender_type === "SYSTEM") return t("admin_info_share_scope_support_sender_system");
    if (m.sender_type === "ADMIN")
      return m.sender_admin_id && m.sender_admin_id === selfAdminId
        ? t("admin_info_share_scope_support_sender_me")
        : t("admin_info_share_scope_support_sender_admin");
    return c?.requester_display_name?.trim() || t("admin_info_share_scope_support_member");
  };

  const ref = c ? referenceLink(c) : null;
  const assigneeWho = !c?.assigned_admin_id
    ? t("admin_info_share_scope_support_assignee_none")
    : mine
      ? t("admin_info_share_scope_support_assignee_me")
      : t("admin_info_share_scope_support_assignee_other");

  return (
    <AdminDetailDrawer
      open={Boolean(caseId)}
      onClose={onClose}
      ko={ko}
      pending={busy}
      dirty={Boolean(draft.trim())}
      title={
        c
          ? t("admin_info_share_scope_support_sheet_title", { no: c.public_case_no })
          : outOfScope
            ? t("admin_community_support_title_community")
            : "…"
      }
      subtitle={c ? c.subject || supportCategoryLabel(safeT, c.category) : undefined}
      dangerActions={
        <AdminActionButton variant="quiet" disabled={busy} onClick={onClose} data-community-support-sheet-close="1">
          {adminCta("close", ko)}
        </AdminActionButton>
      }
      primaryActions={
        c && open ? (
          <>
            <AdminActionButton
              variant="secondary"
              disabled={busy || (!mine && !selfAdminId)}
              onClick={toggleAssign}
              data-community-support-sheet-assign="1"
            >
              {mine ? t("admin_info_share_scope_support_unassign") : t("admin_info_share_scope_support_assign")}
            </AdminActionButton>
            <AdminActionButton variant="secondary" disabled={busy} onClick={() => void resolve()} data-community-support-sheet-resolve="1">
              {t("admin_info_share_scope_support_resolve")}
            </AdminActionButton>
            <AdminActionButton
              variant="primary"
              disabled={busy || !draft.trim()}
              aria-busy={busy || undefined}
              onClick={() => void sendReply()}
              data-community-support-sheet-send="1"
            >
              {busy ? t("admin_info_share_scope_support_sending") : t("admin_info_share_scope_support_send")}
            </AdminActionButton>
          </>
        ) : null
      }
    >
      {outOfScope ? (
        <p
          className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 text-[13px] text-sam-fg"
          data-community-support-out-of-scope="1"
        >
          {t("admin_info_share_scope_support_not_in_scope")}
        </p>
      ) : !c ? (
        loading || !error ? (
          <AdminLoadingState ko={ko} />
        ) : (
          <div className="space-y-2" role="alert">
            <p className="text-sm text-sam-danger">{adminSupportErrorLabel(safeT, error)}</p>
            <AdminActionButton variant="secondary" size="sm" onClick={() => caseId && void load(caseId)}>
              {adminCta("refresh", ko)}
            </AdminActionButton>
          </div>
        )
      ) : (
        <div className="space-y-4" data-community-support-sheet={c.id}>
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <AdminToneBadge tone={adminSupportStatusTone(c.status)}>{supportAdminStatusLabel(c.status, t)}</AdminToneBadge>
            <span className="text-sam-muted">{supportCategoryLabel(safeT, c.category)}</span>
            <span className="text-sam-muted">{t("admin_info_share_scope_support_assignee", { who: assigneeWho })}</span>
          </div>
          <dl className="grid grid-cols-[5rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-[13px]">
            <dt className="text-sam-muted">{t("admin_info_share_scope_support_member")}</dt>
            <dd>
              <Link href={memberHref(c.requester_user_id)} className="text-sam-primary hover:underline">
                {c.requester_display_name?.trim() || c.requester_email || t("admin_community_support_no_name")}
              </Link>
            </dd>
            <dt className="text-sam-muted">{t("admin_info_share_scope_support_reference")}</dt>
            <dd>
              {ref ? (
                <Link href={ref.href} className="text-sam-primary hover:underline">
                  {ref.label}
                </Link>
              ) : (
                <span className="text-sam-muted">—</span>
              )}
            </dd>
          </dl>

          {error ? (
            <p role="alert" className="rounded-ui-rect border border-sam-danger bg-sam-danger-soft px-3 py-2 text-[13px] text-sam-fg">
              {adminSupportErrorLabel(safeT, error)}
            </p>
          ) : null}
          {notice ? (
            <p role="status" className="rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2 text-[13px] text-sam-fg">
              {notice}
            </p>
          ) : null}

          <section className="space-y-2">
            <h3 className="text-[13px] font-semibold text-sam-muted">{t("admin_info_share_scope_support_conversation")}</h3>
            <div className="space-y-2">
              {(shown?.messages ?? []).map((m) => {
                const admin = m.sender_type === "ADMIN";
                const system = m.sender_type === "SYSTEM";
                const note = m.message_type === "INTERNAL_NOTE";
                const tone = note
                  ? "border border-dashed border-sam-warning bg-sam-warning-soft"
                  : system
                    ? "bg-transparent text-sam-muted"
                    : admin
                      ? "bg-sam-primary/10"
                      : "border border-sam-border bg-sam-surface";
                return (
                  <div
                    key={m.id}
                    className={`max-w-[85%] ${system ? "mx-auto text-center" : admin ? "ml-auto" : "mr-auto"}`}
                    data-community-support-msg={m.id}
                  >
                    <div className={`rounded-ui-rect px-3 py-2 text-[13px] ${tone}`}>
                      <p className="mb-0.5 text-[12px] text-sam-muted">
                        {senderLabel(m)} · {formatAdminManilaDateTime(m.created_at)} PHT
                      </p>
                      {m.deleted_at ? (
                        <p className="text-[12px] italic text-sam-muted">{t("admin_info_share_scope_support_deleted")}</p>
                      ) : (
                        <p className="whitespace-pre-wrap">{resolveSupportMessageDisplayBody(safeT, m.body)}</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="space-y-1">
            <h3 className="text-[13px] font-semibold text-sam-muted">{t("admin_info_share_scope_support_reply_label")}</h3>
            {open ? (
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    void sendReply();
                  }
                }}
                rows={4}
                disabled={busy}
                placeholder={t("admin_info_share_scope_support_reply_placeholder")}
                className="w-full rounded-ui-rect border border-sam-border bg-sam-surface p-2 text-[14px]"
                data-community-support-sheet-draft="1"
              />
            ) : (
              <p className="rounded-ui-rect bg-sam-surface-muted px-3 py-2 text-[12px] text-sam-muted">
                {t("admin_info_share_scope_support_closed")}
              </p>
            )}
          </section>
        </div>
      )}
    </AdminDetailDrawer>
  );
}
