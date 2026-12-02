"use client";

/**
 * 이의신청 판정 시트 (설계 §4-3 C10 · §5-4 「이의신청」 · 시안 §4-3).
 * 내용: 대상 조치 · 원 신고 · 숨긴 글/댓글 · 회원 의견(고객지원 대화의 회원 글) · 판정 기록 · 회원에게 보낼 답변.
 * 버튼 줄: 닫기(왼쪽) / 답변만 보내기 · 이의 기각(보조 L2) · 이의 인정(주요 L2).
 *   - 답변 = 기존 고객지원 답변 API·본문 (`PATCH /api/admin/support/cases/:id` · `buildAdminSupportPublicReplyPayload`) — 같은 문의에 기록.
 *   - 인정·기각 = `POST /api/admin/community/appeals/:id/decide` (판정 기록 + 인정이면 제한 해제·다시 공개 + 회원 알림을 서버 한 번).
 *     판정은 같은 트랜잭션에서 문의를 닫으므로(고객지원 「처리 완료」) 답변 칸에 글이 있으면 판정 **전에** 같은 답변 API 로 보낸다
 *     (답변 실패 = 판정 안 함, 글은 남김). 답변이 없어도 판정 결과 알림(인정·기각)은 회원에게 간다.
 * 확인 시트(L2)를 띄우는 동안 판정 시트는 닫아 두고(겹침 없음), 답변 글은 이 컴포넌트가 들고 있다.
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import { AdminDetailDrawer } from "@/components/admin/ui/AdminDetailDrawer";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import {
  buildAdminSupportPublicReplyPayload,
  resolveAdminSupportReplyIntent,
  type AdminSupportReplyIntent,
} from "@/components/admin/support/admin-support-reply";
import type { SupportMessageRow } from "@/lib/support/support-case-types";
import { resolveSupportMessageDisplayBody } from "@/lib/support/support-seed-message-text";
import { adminSupportErrorLabel } from "@/lib/support/support-display-labels";
import { supportAdminStatusLabel } from "@/lib/support/support-status-label";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { adminCommunityLabel } from "@/lib/admin/status-labels/community-status-labels";
import { COMMUNITY_ADMIN_REASON_MIN_LENGTH } from "@/lib/admin/community-admin/community-admin-reason";
import { CommunityActionSheet, type CommunitySheetResult } from "@/components/admin/community/kit/CommunityAdminKit";
import {
  communityActionFetch,
  communityWarningsOf,
  type CommunityBanner,
} from "@/components/admin/community/reports/community-report-admin-shared";
import type { CommunityAppealDecision, CommunityAppealRow } from "@/components/admin/community/appeals/community-appeal-types";

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

const PHT = (iso: string | null | undefined) => (iso ? `${formatAdminManilaDateTime(iso)} PHT` : "—");

/** 이의 대상 한 줄 — 「활동 제한 7일 (글쓰기) · 12-01 조치」 / 「경고 · 12-01 조치」 / 「글 숨김」 */
export function communityAppealTargetText(r: CommunityAppealRow, t: Translate, ko: boolean): string {
  const s = r.target.sanction;
  if (s) {
    const kind = adminCommunityLabel("sanction_kind", s.kind, ko).label;
    const at = s.created_at ? formatAdminManilaDateTime(s.created_at) : "—";
    if (s.kind === "warning") return t("admin_info_share_appeal_target_warning", { kind, at });
    const scope = adminCommunityLabel("restriction_scope", s.restriction, ko).label;
    const days =
      s.start_at && s.end_at
        ? Math.max(1, Math.round((new Date(s.end_at).getTime() - new Date(s.start_at).getTime()) / 86_400_000))
        : null;
    return days === null
      ? t("admin_info_share_appeal_target_restriction_permanent", { kind, scope, at })
      : t("admin_info_share_appeal_target_restriction", { kind, days, scope, at });
  }
  const c = r.target.content;
  if (c) return t(c.type === "post" ? "admin_info_share_appeal_target_post" : "admin_info_share_appeal_target_comment");
  return t("admin_info_share_appeal_target_unknown");
}

/** 판정·답변 API 오류 → 화면 문구 (공통 문구가 없는 코드만) */
const APPEAL_ERROR_KEY: Record<string, MessageKey> = {
  not_appeal: "admin_info_share_appeal_err_not_appeal",
  invalid_reference: "admin_info_share_appeal_err_invalid_reference",
  rpc_missing: "admin_info_share_appeal_err_rpc_missing",
  reason_required: "admin_info_share_appeal_err_reason_required",
};

function withAppealMessage(result: CommunitySheetResult, t: Translate): CommunitySheetResult {
  if (result.ok) return result;
  const key = APPEAL_ERROR_KEY[result.code];
  return key ? { ...result, message: t(key) } : result;
}

type Detail = { messages: SupportMessageRow[]; status: string; lastMessageAt: string | null; initialSummary: string | null };

export function CommunityAppealSheet({
  row,
  canDecide,
  deniedReason,
  memberHref,
  onClose,
  onBanner,
  onChanged,
}: {
  row: CommunityAppealRow;
  /** 판정 쓰기 권한 (접근표 action) */
  canDecide: boolean;
  deniedReason: string | null;
  memberHref: string;
  onClose: () => void;
  onBanner: (b: CommunityBanner) => void;
  /** 판정·답변 뒤 목록·건수 다시 읽기 */
  onChanged: () => void;
}) {
  const { t, safeT, language } = useI18n();
  const ko = language !== "en";
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<CommunityAppealDecision | null>(null);
  const replyIntentRef = useRef<AdminSupportReplyIntent | null>(null);
  const lastJson = useRef<Record<string, unknown>>({});

  const load = useCallback(async () => {
    setLoadErr(null);
    try {
      const res = await fetch(`/api/admin/support/cases/${encodeURIComponent(row.id)}`, { credentials: "include", cache: "no-store" });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        case?: { status?: string; last_message_at?: string | null; initial_summary?: string | null };
        messages?: SupportMessageRow[];
      };
      if (!res.ok || !j.ok || !j.case) {
        setLoadErr(j.error ?? (res.status === 403 ? "forbidden" : "load_failed"));
        return;
      }
      setDetail({
        messages: j.messages ?? [],
        status: String(j.case.status ?? row.status),
        lastMessageAt: j.case.last_message_at ?? null,
        initialSummary: j.case.initial_summary ?? null,
      });
    } catch {
      setLoadErr("network_error");
    }
  }, [row.id, row.status]);

  useEffect(() => {
    void load();
  }, [load]);

  const caseStatus = detail?.status ?? row.status;
  const open = caseStatus === "OPEN" || caseStatus === "WAITING_ADMIN" || caseStatus === "WAITING_USER";
  const decided = Boolean(row.decision);

  /** 답변 1건 보내기 — 고객지원 화면과 같은 본문·같은 재시도 규칙. 성공이면 true */
  const sendReply = async (text: string): Promise<{ ok: boolean; code?: string }> => {
    const intent = resolveAdminSupportReplyIntent(replyIntentRef.current, { caseId: row.id, mode: "public", body: text });
    replyIntentRef.current = intent;
    try {
      const res = await fetch(`/api/admin/support/cases/${encodeURIComponent(row.id)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildAdminSupportPublicReplyPayload(text, detail?.lastMessageAt ?? row.last_message_at, intent.requestId)),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !j.ok) {
        const code = j.error ?? (res.status === 403 ? "forbidden" : "action_failed");
        if (code === "request_id_conflict") replyIntentRef.current = null;
        return { ok: false, code };
      }
      replyIntentRef.current = null;
      return { ok: true };
    } catch {
      return { ok: false, code: "network_error" };
    }
  };

  const replyOnly = async () => {
    const text = draft.trim();
    if (!text || !open || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const r = await sendReply(text);
    setBusy(false);
    if (!r.ok) {
      setError(adminSupportErrorLabel(safeT, r.code ?? "action_failed"));
      return;
    }
    setDraft("");
    setNotice(t("admin_info_share_appeal_reply_sent"));
    await load();
    onChanged();
  };

  const memberMessages = (detail?.messages ?? []).filter((m) => m.sender_type === "MEMBER" && m.message_type !== "INTERNAL_NOTE" && !m.deleted_at);

  const s = row.target.sanction;
  const c = row.target.content;
  const d = row.decision;

  if (deciding) {
    const accepted = deciding === "accepted";
    const reply = draft.trim();
    return (
      <CommunityActionSheet
        moderationReasons={!accepted}
        title={accepted ? t("admin_info_share_appeal_accept") : t("admin_info_share_appeal_reject")}
        rows={[
          { label: t("admin_info_share_appeal_col_member"), value: row.requester_display_name?.trim() || t("admin_community_support_no_name") },
          { label: t("admin_info_share_appeal_row_target"), value: communityAppealTargetText(row, t, ko) },
          ...(reply && open ? [{ label: t("admin_info_share_appeal_row_reply"), value: reply }] : []),
        ]}
        notice={accepted ? t("admin_info_share_appeal_accept_notice") : t("admin_info_share_appeal_reject_notice")}
        reason={{ minLength: COMMUNITY_ADMIN_REASON_MIN_LENGTH, placeholder: t("admin_info_share_appeal_reason_placeholder") }}
        ready={canDecide}
        confirmLabel={accepted ? t("admin_info_share_appeal_accept") : t("admin_info_share_appeal_reject")}
        onClose={() => setDeciding(null)}
        onSubmit={async (reason) => {
          if (!canDecide) return { ok: false, status: 403, code: "forbidden" };
          // 판정은 같은 트랜잭션에서 문의를 닫는다(고객지원 「처리 완료」) — 닫힌 문의엔 답변이 막히므로 답변을 먼저 보낸다.
          // 답변이 실패하면 판정하지 않는다(글은 칸에 남는다).
          if (reply && open) {
            const sent = await sendReply(reply);
            if (!sent.ok) {
              return {
                ok: false,
                status: 0,
                code: sent.code ?? "action_failed",
                message: t("admin_info_share_appeal_reply_failed_before_decide", { error: adminSupportErrorLabel(safeT, sent.code ?? "action_failed") }),
              };
            }
            setDraft("");
          }
          const { result, json } = await communityActionFetch(
            `/api/admin/community/appeals/${encodeURIComponent(row.id)}/decide`,
            "POST",
            { decision: deciding, reason }
          );
          lastJson.current = json;
          return withAppealMessage(result, t);
        }}
        onSettled={(kind) => {
          setDeciding(null);
          onChanged();
          void load();
          if (kind === "stale") {
            onBanner({ tone: "warning", text: t("admin_info_share_appeal_already_decided") });
            return;
          }
          if (kind === "gone") {
            onBanner({ tone: "error", text: t("admin_info_share_appeal_gone") });
            onClose();
            return;
          }
          const json = lastJson.current;
          const extra = communityWarningsOf(json, language);
          const effects: string[] = [];
          if (json.sanctionRevoked) effects.push(t("admin_info_share_appeal_effect_sanction_revoked"));
          if (json.postRestored) effects.push(t("admin_info_share_appeal_effect_post_restored"));
          if (json.commentRestored) effects.push(t("admin_info_share_appeal_effect_comment_restored"));
          onBanner({
            tone: extra.length ? "warning" : "success",
            text: accepted
              ? effects.length
                ? t("admin_info_share_appeal_done_accept_effects", { effects: effects.join(" · ") })
                : t("admin_info_share_appeal_done_accept")
              : t("admin_info_share_appeal_done_reject"),
            extra,
          });
        }}
      />
    );
  }

  const disabledTitle = canDecide ? undefined : (deniedReason ?? undefined);

  return (
    <AdminDetailDrawer
      open
      onClose={onClose}
      ko={ko}
      pending={busy}
      dirty={Boolean(draft.trim())}
      title={t("admin_info_share_appeal_sheet_title", { no: row.public_case_no })}
      subtitle={supportAdminStatusLabel(caseStatus, t)}
      dangerActions={
        <AdminActionButton variant="quiet" disabled={busy} onClick={onClose} data-appeal-sheet-close="1">
          {adminCta("close", ko)}
        </AdminActionButton>
      }
      primaryActions={
        <>
          <AdminActionButton
            variant="secondary"
            disabled={busy || !open || !draft.trim()}
            onClick={() => void replyOnly()}
            data-appeal-sheet-reply="1"
          >
            {busy ? t("admin_info_share_appeal_sending") : t("admin_info_share_appeal_reply_only")}
          </AdminActionButton>
          {!decided ? (
            <>
              <AdminActionButton
                variant="secondary"
                disabled={busy || !canDecide}
                title={disabledTitle}
                onClick={() => setDeciding("rejected")}
                data-appeal-sheet-reject="1"
              >
                {t("admin_info_share_appeal_reject")}
              </AdminActionButton>
              <AdminActionButton
                variant="primary"
                disabled={busy || !canDecide}
                title={disabledTitle}
                onClick={() => setDeciding("accepted")}
                data-appeal-sheet-accept="1"
              >
                {t("admin_info_share_appeal_accept")}
              </AdminActionButton>
            </>
          ) : null}
        </>
      }
    >
      <div className="space-y-4" data-appeal-sheet={row.id}>
        <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px]">
          <dt className="text-sam-muted">{t("admin_info_share_appeal_col_member")}</dt>
          <dd>
            <Link href={memberHref} className="text-sam-primary hover:underline">
              {row.requester_display_name?.trim() || t("admin_community_support_no_name")}
            </Link>
          </dd>
          <dt className="text-sam-muted">{t("admin_info_share_appeal_row_target")}</dt>
          <dd className="flex flex-wrap items-center gap-2">
            {s ? (
              <Link href={s.href} className="text-sam-primary hover:underline">
                {communityAppealTargetText(row, t, ko)}
              </Link>
            ) : (
              <span>{communityAppealTargetText(row, t, ko)}</span>
            )}
            {s ? <span className="sam-text-xxs text-sam-muted">{adminCommunityLabel("restriction_state", s.status, ko).label}</span> : null}
          </dd>
          <dt className="text-sam-muted">{t("admin_info_share_appeal_row_report")}</dt>
          <dd>
            {row.target.report ? (
              <Link href={row.target.report.href} className="text-sam-primary hover:underline">
                {t("admin_info_share_appeal_view_report")}
              </Link>
            ) : (
              <span className="text-sam-muted">—</span>
            )}
          </dd>
          <dt className="text-sam-muted">{t("admin_info_share_appeal_row_content")}</dt>
          <dd className="flex flex-wrap items-center gap-2">
            {c ? (
              <>
                <Link href={c.href} className="text-sam-primary hover:underline">
                  {t(c.type === "post" ? "admin_info_share_appeal_view_post" : "admin_info_share_appeal_view_comment")}
                </Link>
                {c.status ? (
                  <span className="sam-text-xxs text-sam-muted">
                    {adminCommunityLabel("content_status", c.status, ko).label}
                  </span>
                ) : null}
              </>
            ) : (
              <span className="text-sam-muted">—</span>
            )}
          </dd>
        </dl>

        <section className="space-y-1">
          <h3 className="text-[13px] font-semibold text-sam-muted">{t("admin_info_share_appeal_member_opinion")}</h3>
          {!detail ? (
            loadErr ? (
              <div className="space-y-2" role="alert">
                <p className="text-sm text-sam-danger">{adminSupportErrorLabel(safeT, loadErr)}</p>
                <AdminActionButton variant="secondary" size="sm" onClick={() => void load()}>
                  {adminCta("refresh", ko)}
                </AdminActionButton>
              </div>
            ) : (
              <AdminLoadingState ko={ko} />
            )
          ) : memberMessages.length ? (
            <div className="space-y-2">
              {memberMessages.map((m) => (
                <div key={m.id} className="rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 text-[13px]" data-appeal-msg={m.id}>
                  <p className="mb-0.5 text-[12px] text-sam-muted">{PHT(m.created_at)}</p>
                  <p className="whitespace-pre-wrap">{resolveSupportMessageDisplayBody(safeT, m.body)}</p>
                </div>
              ))}
            </div>
          ) : detail.initialSummary ? (
            <p className="whitespace-pre-wrap rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 text-[13px]">{detail.initialSummary}</p>
          ) : (
            <p className="text-[13px] text-sam-muted">{t("admin_info_share_appeal_no_opinion")}</p>
          )}
        </section>

        {d ? (
          <section className="space-y-1 rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2 text-[13px]" data-appeal-decision={d.decision}>
            <div className="flex flex-wrap items-center gap-2">
              <AdminToneBadge tone={d.decision === "accepted" ? "success" : "neutral"}>
                {t(d.decision === "accepted" ? "admin_info_share_appeal_decision_accepted" : "admin_info_share_appeal_decision_rejected")}
              </AdminToneBadge>
              <span className="text-sam-muted">
                {t("admin_info_share_appeal_decided_line", {
                  by: d.decided_by_nickname?.trim() || t("admin_community_restrict_admin"),
                  at: PHT(d.decided_at),
                })}
              </span>
            </div>
            <p className="whitespace-pre-wrap">{t("admin_info_share_appeal_decided_reason", { reason: d.reason })}</p>
            {d.sanction_revoked || d.post_restored || d.comment_restored ? (
              <p className="sam-text-xxs text-sam-muted">
                {[
                  d.sanction_revoked ? t("admin_info_share_appeal_effect_sanction_revoked") : null,
                  d.post_restored ? t("admin_info_share_appeal_effect_post_restored") : null,
                  d.comment_restored ? t("admin_info_share_appeal_effect_comment_restored") : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            ) : null}
          </section>
        ) : null}

        {error ? (
          <p role="alert" className="rounded-ui-rect border border-sam-danger bg-sam-danger-soft px-3 py-2 text-[13px] text-sam-fg">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p role="status" className="rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2 text-[13px] text-sam-fg">
            {notice}
          </p>
        ) : null}

        <section className="space-y-1">
          <h3 className="text-[13px] font-semibold text-sam-muted">{t("admin_info_share_appeal_reply_label")}</h3>
          {open ? (
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              rows={4}
              disabled={busy}
              placeholder={t("admin_info_share_appeal_reply_placeholder")}
              className="w-full rounded-ui-rect border border-sam-border bg-sam-surface p-2 text-[14px]"
              data-appeal-sheet-draft="1"
            />
          ) : (
            <p className="rounded-ui-rect bg-sam-surface-muted px-3 py-2 text-[12px] text-sam-muted">{t("admin_info_share_appeal_case_closed")}</p>
          )}
          {!decided ? <p className="sam-text-xxs text-sam-muted">{t("admin_info_share_appeal_accept_hint")}</p> : null}
        </section>
      </div>
    </AdminDetailDrawer>
  );
}
