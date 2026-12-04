"use client";

/**
 * 정보 공유 회원 상세 — 계정 조치(정지·해제·차단·탈퇴)와 메모 (설계 §4-1 A6 · §4-3 C11 · §5-4 「회원 상세」 · 시안 §4-6 · 4단계).
 *
 * 계정 조치는 새 기능이 아니다 — 공통 회원 상세(`AdminMemberControlCenter`)와
 * - 같은 판정: `resolveMemberDetailActionPolicy` → `memberDetailDangerActions` (영구 삭제 제외 — 설계 범위 「정지·해제·차단·탈퇴」)
 * - 확인 등급: 정지·차단 = `communityAccountSuspend`(L3 · 사유 + 회원 이름 재입력 — 설계 §5-4 「계정 정지(위험 L3)」, 공통 화면은 L2 그대로)
 *   · 해제 = `liftSanction`(L2) · 탈퇴 = `purge`(L3 · 회원 이름 재입력, 공통과 같음)
 * - 같은 API·본문: `POST /api/admin/users/[id]/moderation` { action, reason } · `POST /api/admin/users/[id]/delete` { mode: "withdraw", reason }
 * - 같은 권한: 접근표 `/admin/users`(= `users` 키) — 권한 확인 중에는 버튼을 끈다.
 * 결과는 화면 결과 배너 하나, 409(다른 관리자가 먼저 바꿈) = 노란 배너 + 다시 불러오기 (`CommunityActionSheet` 공통 처리).
 *
 * 메모 = ① 운영자 내부 메모(`community_admin_member_memos` · `/api/admin/community/members/[userId]/memos` 보기·추가)
 *       ② 회원에게 보낸 쪽지 — 공통 회원 화면과 같은 기록(`GET /api/admin/member-notes?memberUserId=`, 보기).
 *       쪽지 새로 쓰기는 정보 공유 고객지원 범위판(`/admin/community/support?q=<회원 id>&status=all` — 검색어가 회원 id 면
 *       서버가 requester_user_id 로 찾는다)으로 — 공통 고객지원으로 밖으로 나가지 않는다. 쪽지 쓰기 API 는 서버에서 닫혀 있다(410 · A2-2).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import { AdminFormSheet, AdminFormSheetSaveBar } from "@/components/admin/AdminFormSheet";
import { ADMIN_CTA_KEY } from "@/lib/admin/ui-standard/admin-cta";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminEmptyState, AdminErrorState, AdminLoadingState, AdminResultBanner } from "@/components/admin/ui/AdminStateViews";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import {
  CommunityActionSheet,
  CommunityStatusBadge,
  CommunityTimeCell,
  type CommunitySheetResult,
  type CommunitySheetSettle,
} from "@/components/admin/community/kit/CommunityAdminKit";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { useAdminShell } from "@/components/admin/AdminShellContext";
import { adminActionAllowsRetype, adminActionLevel, type AdminActionKind } from "@/lib/admin/operator-ux/admin-action-levels";
import { ADMIN_REASON_MIN_LENGTH } from "@/lib/admin/operator-ux/admin-reason";
import { memberDetailDangerActions, resolveMemberDetailActionPolicy } from "@/lib/admin-users/member-detail-presentation";
import type { MemberAdminActionDecision } from "@/lib/admin-users/member-admin-action-policy";

/** 메모 시트 「쪽지 쓰기」 — 정보 공유 고객지원 범위판에서 그 회원 문의만 (재감사 낮음 8 · 공통 `/admin/support` 로 나가지 않음) */
export function communityMemberNoteComposeHref(userId: string): string {
  return `/admin/community/support?${new URLSearchParams({ q: userId.trim(), status: "all" }).toString()}`;
}

export type CommunityMemberAccountState = {
  /** 화면 배지 키 (account_status) */
  key: "active" | "suspended" | "blocked" | "withdrawn";
  status: string | null;
  moderationStatus: string | null;
  /** 관리자 역할 — 못 읽었으면 undefined (서버 가드가 최종 판정) */
  targetRole?: "admin" | "super_admin" | null;
};

/** 이 화면에서 여는 계정 조치 — 영구 삭제(purge)는 설계 범위 밖이라 뺀다 */
export type CommunityAccountActionId = "suspend" | "unsuspend" | "block" | "unblock" | "withdraw";
const ACCOUNT_ACTION_IDS: readonly CommunityAccountActionId[] = ["suspend", "unsuspend", "block", "unblock", "withdraw"];

const ACTION_LABEL_KEY: Record<CommunityAccountActionId, MessageKey> = {
  suspend: "admin_info_share_scope_i_account_suspend",
  unsuspend: "admin_info_share_scope_i_account_unsuspend",
  block: "admin_info_share_scope_i_account_block",
  unblock: "admin_info_share_scope_i_account_unblock",
  withdraw: "admin_info_share_scope_i_account_withdraw",
};
const ACTION_NOTICE_KEY: Record<CommunityAccountActionId, MessageKey> = {
  suspend: "admin_info_share_scope_i_account_suspend_notice",
  unsuspend: "admin_info_share_scope_i_account_lift_notice",
  block: "admin_info_share_scope_i_account_block_notice",
  unblock: "admin_info_share_scope_i_account_lift_notice",
  withdraw: "admin_info_share_scope_i_account_withdraw_notice",
};
const ACTION_DONE_KEY: Record<CommunityAccountActionId, MessageKey> = {
  suspend: "admin_info_share_scope_i_account_suspend_done",
  unsuspend: "admin_info_share_scope_i_account_unsuspend_done",
  block: "admin_info_share_scope_i_account_block_done",
  unblock: "admin_info_share_scope_i_account_unblock_done",
  withdraw: "admin_info_share_scope_i_account_withdraw_done",
};

/** 확인 등급 — 해제·탈퇴는 공통 회원 상세와 같고, 정지·차단은 설계 §5-4 대로 L3 (정보 공유 화면만) */
export function communityAccountActionKind(id: CommunityAccountActionId): AdminActionKind {
  if (id === "withdraw") return "purge";
  if (id === "unsuspend" || id === "unblock") return "liftSanction";
  return "communityAccountSuspend";
}

/** 공통 회원 API 요청 — `executeMemberManagementAction` 과 같은 주소·본문 (결과에 HTTP 상태를 남겨 409 를 구분한다) */
export function communityAccountActionRequest(
  userId: string,
  id: CommunityAccountActionId,
  reason: string
): { url: string; body: Record<string, unknown> } {
  const base = `/api/admin/users/${encodeURIComponent(userId)}`;
  // 정보 공유 5단계 D7: 범위(scope=community)를 붙인다 — `community`(정보 공유 운영) 키 관리자는 이 범위로만 회원 계정 조치를 한다
  if (id === "withdraw") return { url: `${base}/delete`, body: { mode: "withdraw", reason, scope: "community" } };
  const action = id === "suspend" ? "suspend" : id === "block" ? "ban" : "restore";
  return { url: `${base}/moderation`, body: { action, reason, scope: "community" } };
}

type OwnerStoreSales = { suspended?: { storeName?: string | null }[]; still_suspended?: { storeName?: string | null }[] };

export async function postCommunityAccountAction(
  userId: string,
  id: CommunityAccountActionId,
  reason: string
): Promise<{ result: CommunitySheetResult; ownerStoreSales: OwnerStoreSales | null }> {
  const { url, body } = communityAccountActionRequest(userId, id, reason);
  try {
    const res = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; owner_store_sales?: OwnerStoreSales };
    if (res.ok && json.ok !== false) {
      return { result: { ok: true }, ownerStoreSales: json.owner_store_sales ?? null };
    }
    return { result: { ok: false, status: res.status, code: json.error || `http_${res.status}` }, ownerStoreSales: null };
  } catch {
    return { result: { ok: false, status: 0, code: "network_error" }, ownerStoreSales: null };
  }
}

/** 계정 조치 판정 — 공통 회원 상세와 같은 정책 함수 */
export function useCommunityAccountActions(userId: string, account: CommunityMemberAccountState | null) {
  const accountAction = useAdminRouteAction("/admin/users");
  const snapshot = useAdminShell().adminMe;
  const operatorRole = snapshot?.role ?? null;
  const operatorId = snapshot?.userId ?? null;
  const decisions = useMemo(() => {
    if (!account || accountAction.loading) return [] as MemberAdminActionDecision[];
    const can = accountAction.allowed;
    return memberDetailDangerActions(
      resolveMemberDetailActionPolicy({
        moderationStatus: account.moderationStatus,
        status: account.status,
        operator: {
          canModerate: can,
          canEditProfile: can,
          canResetPassword: /* 재감사 v2 결정 3: 임시 비밀번호 = 최고관리자만 */ operatorRole === "super_admin",
          canManagePrivilege: operatorRole === "super_admin",
          canWithdraw: can,
          canPurge: /* 어드민 감사 2단계 PM3: purge = 최고관리자만 (API 와 같은 판정) */ operatorRole === "super_admin",
          isSelf: Boolean(operatorId && operatorId === userId),
          targetIsSuperAdmin: account.targetRole === "super_admin",
        },
        hasStoreRelationship: false,
        passwordResetSupported: true,
      })
    ).filter((d): d is MemberAdminActionDecision & { id: CommunityAccountActionId } =>
      (ACCOUNT_ACTION_IDS as readonly string[]).includes(d.id)
    );
  }, [account, accountAction.loading, accountAction.allowed, operatorRole, operatorId, userId]);
  return { decisions: decisions as (MemberAdminActionDecision & { id: CommunityAccountActionId })[], accountAction };
}

export function CommunityAccountActionButtons({
  decisions,
  loading,
  deniedReason,
  onAction,
}: {
  decisions: (MemberAdminActionDecision & { id: CommunityAccountActionId })[];
  loading: boolean;
  deniedReason: string | null;
  onAction: (id: CommunityAccountActionId) => void;
}) {
  const { t, language } = useI18n();
  if (loading) {
    return (
      <AdminActionButton variant="danger" disabled data-community-account-action="loading">
        {t(ACTION_LABEL_KEY.suspend)}
      </AdminActionButton>
    );
  }
  return (
    <>
      {decisions.map((d) => {
        const lift = d.id === "unsuspend" || d.id === "unblock";
        const title = d.enabled
          ? undefined
          : (deniedReason ?? (language !== "en" && d.disabledReasonKo ? d.disabledReasonKo : t("admin_info_share_scope_i_account_not_runnable")));
        return (
          <AdminActionButton
            key={d.id}
            variant={lift ? "secondary" : "danger"}
            disabled={!d.enabled}
            title={title}
            data-community-account-action={d.id}
            onClick={() => onAction(d.id)}
          >
            {t(ACTION_LABEL_KEY[d.id])}
          </AdminActionButton>
        );
      })}
    </>
  );
}

export function CommunityAccountActionSheet({
  userId,
  memberLabel,
  retypeTarget,
  account,
  action,
  onClose,
  onSettled,
}: {
  userId: string;
  memberLabel: string;
  /** L3(탈퇴) 재입력 값 — 공통 회원 상세와 같은 순서(닉네임 → 아이디 → 회원 id) */
  retypeTarget: string;
  account: CommunityMemberAccountState | null;
  action: CommunityAccountActionId;
  onClose: () => void;
  /** done = 성공 · stale = 409(다른 관리자가 먼저 바꿈) · gone = 404 — extra = 매장 판매 연동 안내 */
  onSettled: (kind: CommunitySheetSettle, okMessage: string, extra?: string[]) => void;
}) {
  const { t } = useI18n();
  const kind = communityAccountActionKind(action);
  const level = adminActionLevel(kind);
  const storeNote = useRef<string[]>([]);
  return (
    <CommunityActionSheet
      title={t(ACTION_LABEL_KEY[action])}
      rows={[
        { label: t("admin_community_reports_member"), value: memberLabel },
        {
          label: t("admin_community_mdetail_row_account_status"),
          value: account ? <CommunityStatusBadge domain="account_status" value={account.key} /> : t("admin_community_dash_unavailable"),
        },
      ]}
      notice={t(ACTION_NOTICE_KEY[action])}
      reason={level === "L1" ? null : { minLength: ADMIN_REASON_MIN_LENGTH, placeholder: t("admin_info_share_scope_i_account_reason_ph") }}
      retypeValue={adminActionAllowsRetype(kind) ? retypeTarget : undefined}
      destructive={action === "suspend" || action === "block" || action === "withdraw"}
      confirmLabel={t(ACTION_LABEL_KEY[action])}
      onClose={onClose}
      onSubmit={async (reason) => {
        const { result, ownerStoreSales } = await postCommunityAccountAction(userId, action, reason);
        storeNote.current = result.ok ? ownerStoreSalesLines(ownerStoreSales, t) : [];
        return result;
      }}
      onSettled={(k) => onSettled(k, t(ACTION_DONE_KEY[action]), storeNote.current)}
    />
  );
}

function ownerStoreSalesLines(raw: OwnerStoreSales | null, t: (k: MessageKey, v?: Record<string, string | number>) => string): string[] {
  if (!raw) return [];
  const names = (rows?: { storeName?: string | null }[]) =>
    (rows ?? []).map((x) => x.storeName || t("admin_info_share_scope_i_store_fallback")).join(", ");
  if (raw.suspended?.length) return [t("admin_info_share_scope_i_store_sales_stopped", { names: names(raw.suspended) })];
  if (raw.still_suspended?.length) return [t("admin_info_share_scope_i_store_sales_still_stopped", { names: names(raw.still_suspended) })];
  return [];
}

type NoteThread = { id: string; subject?: string | null; status?: string | null; last_message_at?: string | null; created_at?: string | null };
type InternalMemo = { id: string; body: string; author_label?: string | null; created_at: string };
type LoadState<T> = { status: "loading" } | { status: "ok"; data: T } | { status: "error"; code: string; httpStatus: number };

/** 메모 본문 상한 — 서버(`memos` POST)·DB check 와 같다 */
export const COMMUNITY_MEMBER_MEMO_MAX = 2000;

function useJsonLoad<T>(url: string, pick: (j: Record<string, unknown>) => T) {
  const [state, setState] = useState<LoadState<T>>({ status: "loading" });
  const [tick, setTick] = useState(0);
  const pickRef = useRef(pick);
  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    void (async () => {
      try {
        const res = await fetch(url, { credentials: "include", cache: "no-store" });
        const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (cancelled) return;
        if (!res.ok || json.ok === false) {
          setState({ status: "error", code: String(json.error || `http_${res.status}`), httpStatus: res.status });
        } else setState({ status: "ok", data: pickRef.current(json) });
      } catch {
        if (!cancelled) setState({ status: "error", code: "network_error", httpStatus: 0 });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url, tick]);
  return { state, reload: () => setTick((n) => n + 1) };
}

/** 메모 저장 요청 — 화면·시험 공용 */
export async function postCommunityMemberMemo(
  userId: string,
  body: string
): Promise<{ ok: true } | { ok: false; status: number; code: string }> {
  try {
    const res = await fetch(`/api/admin/community/members/${encodeURIComponent(userId)}/memos`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body }),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (res.ok && json.ok !== false) return { ok: true };
    return { ok: false, status: res.status, code: json.error || `http_${res.status}` };
  } catch {
    return { ok: false, status: 0, code: "network_error" };
  }
}

/**
 * 메모 시트 — 위: 운영자 내부 메모(보기·추가, 「메모 저장」 = 주요 · 확인 없음 L0) ·
 * 아래: 회원에게 보낸 쪽지(공통 회원 화면과 같은 기록 · 보기, 새로 쓰기 = 고객지원).
 */
export function CommunityMemberMemoSheet({
  userId,
  canWrite,
  deniedTitle,
  onClose,
}: {
  userId: string;
  /** 메모 추가 권한(moderation 영역) — 서버 가드와 같은 키 */
  canWrite: boolean;
  deniedTitle?: string;
  onClose: () => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const memos = useJsonLoad<{ ready: boolean; memos: InternalMemo[] }>(
    `/api/admin/community/members/${encodeURIComponent(userId)}/memos`,
    (j) => ({ ready: j.ready !== false, memos: Array.isArray(j.memos) ? (j.memos as InternalMemo[]) : [] })
  );
  const notes = useJsonLoad<NoteThread[]>(`/api/admin/member-notes?memberUserId=${encodeURIComponent(userId)}&scope=community`, (j) =>
    Array.isArray(j.threads) ? (j.threads as NoteThread[]) : []
  );
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: true; message: string } | { ok: false; code: string } | null>(null);
  const trimmed = draft.trim();
  const ready = memos.state.status === "ok" ? memos.state.data.ready : true;

  const save = async () => {
    if (!trimmed || saving || !canWrite) return;
    setSaving(true);
    setResult(null);
    const r = await postCommunityMemberMemo(userId, trimmed);
    setSaving(false);
    if (r.ok) {
      setDraft("");
      setResult({ ok: true, message: t("admin_info_share_scope_i_memo_saved") });
      memos.reload();
    } else setResult({ ok: false, code: r.code });
  };

  return (
    <AdminFormSheet
      title={t("admin_info_share_scope_i_memo_title")}
      subtitle={t("admin_info_share_scope_i_memo_internal_subtitle")}
      onClose={onClose}
      footer={
        <AdminFormSheetSaveBar
          onCancel={onClose}
          cancelLabel={t(ADMIN_CTA_KEY.close)}
          saving={saving}
          saveDisabled={!canWrite || !ready || !trimmed}
          saveTitle={canWrite ? undefined : deniedTitle}
          saveLabel={t("admin_info_share_scope_i_memo_save")}
          onSave={() => void save()}
          saveData={{ "data-community-member-memo-save": "1" }}
        />
      }
    >
      <div className="space-y-4" data-community-member-memo="1">
        <section className="space-y-2" data-community-member-memo-internal="1">
          <h3 className="text-[13px] font-semibold text-sam-fg">{t("admin_info_share_scope_i_memo_internal_title")}</h3>
          <AdminResultBanner ko={ko} result={result} onClose={() => setResult(null)} />
          {!ready ? (
            <p className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 text-[12px] text-sam-warning">
              {t("admin_info_share_scope_i_memo_not_ready")}
            </p>
          ) : null}
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, COMMUNITY_MEMBER_MEMO_MAX))}
            rows={3}
            disabled={!canWrite || !ready || saving}
            placeholder={t("admin_info_share_scope_i_memo_placeholder")}
            aria-label={t("admin_info_share_scope_i_memo_internal_title")}
            className="block w-full rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-1.5 text-[13px] text-sam-fg outline-none focus:border-sam-primary"
          />
          <div className="flex items-center gap-2">
            <span className="flex-1 text-[12px] text-sam-muted">
              {trimmed.length}/{COMMUNITY_MEMBER_MEMO_MAX}
            </span>
          </div>
          {memos.state.status === "loading" ? (
            <AdminLoadingState ko={ko} />
          ) : memos.state.status === "error" ? (
            <AdminErrorState ko={ko} code={memos.state.code} httpStatus={memos.state.httpStatus} onRetry={memos.reload} />
          ) : memos.state.data.memos.length === 0 ? (
            ready ? <AdminEmptyState ko={ko} message={t("admin_info_share_scope_i_memo_internal_empty")} /> : null
          ) : (
            <ul className="divide-y divide-sam-border-soft rounded-ui-rect border border-sam-border">
              {memos.state.data.memos.map((m) => (
                <li key={m.id} className="space-y-1 px-3 py-2 text-[13px]">
                  <p className="whitespace-pre-wrap text-sam-fg [overflow-wrap:anywhere]">{m.body}</p>
                  <div className="flex flex-wrap items-center gap-2 text-[12px] text-sam-muted">
                    <span>{m.author_label || t("admin_community_dash_admin_fallback")}</span>
                    <CommunityTimeCell iso={m.created_at} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-2 border-t border-sam-border-soft pt-3" data-community-member-memo-notes="1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="flex-1 text-[13px] font-semibold text-sam-fg">{t("admin_info_share_scope_i_memo_notes_title")}</h3>
            <AdminActionLink href={communityMemberNoteComposeHref(userId)} variant="secondary">
              {t("admin_info_share_scope_i_memo_write")}
            </AdminActionLink>
          </div>
          <p className="text-[12px] text-sam-muted">{t("admin_info_share_scope_i_memo_write_note")}</p>
          {notes.state.status === "loading" ? (
            <AdminLoadingState ko={ko} />
          ) : notes.state.status === "error" ? (
            <AdminErrorState ko={ko} code={notes.state.code} httpStatus={notes.state.httpStatus} onRetry={notes.reload} />
          ) : notes.state.data.length === 0 ? (
            <AdminEmptyState ko={ko} message={t("admin_info_share_scope_i_memo_empty")} />
          ) : (
            <ul className="divide-y divide-sam-border-soft rounded-ui-rect border border-sam-border">
              {notes.state.data.map((th) => (
                <li key={th.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-[13px]">
                  <span className="min-w-0 flex-1 font-medium text-sam-fg [overflow-wrap:anywhere]">
                    {th.subject || t("admin_community_support_no_subject")}
                  </span>
                  {th.status ? (
                    <AdminToneBadge tone={th.status === "open" ? "warning" : "neutral"}>
                      {t(th.status === "open" ? "admin_info_share_scope_i_note_status_open" : th.status === "answered" ? "admin_info_share_scope_i_note_status_answered" : "admin_info_share_scope_i_note_status_other")}
                    </AdminToneBadge>
                  ) : null}
                  <CommunityTimeCell iso={th.last_message_at || th.created_at} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </AdminFormSheet>
  );
}
