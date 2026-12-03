"use client";

/**
 * 피드 신고 처리 패널 (설계 §C-2·C-3·E-5) — 처리함 오른쪽 시트와 `/admin/reports/[id]` 상세가 **같은 컴포넌트**를 쓴다.
 * 고정 순서: ① 대상 요약 ② 관련 기록(같은 대상 신고 n건 · 이전 조치) ③ 조치 버튼 + 메모 ④ 기술 정보.
 * - 「검토 시작」 L0 → PATCH status=reviewing (expectedStatus)
 * - 「신고 기각」·「신고 인정」 L2 → POST ./decision (신고 CAS · 콘텐츠 조치 · 경고/활동 제한 · 같은 대상 함께 종결 한 요청)
 *   「신고 인정」에서 「계정 정지도 함께」를 고르면(설계 §5-3 S1 — users 권한 필요, 없으면 비활성) 신고 판정 성공 뒤 같은 흐름에서
 *   공통 회원 정지 API(`/api/admin/users/[id]/moderation`, 회원 상세 정보 공유 쪽과 같은 요청)를 L3(`communityAccountSuspend` —
 *   사유 + 회원 이름 재입력)로 부르고 결과를 한 배너에 함께 보인다.
 * - 「다시 열기」 L2 최고 관리자 → PATCH status=open + reason
 * - 메모는 별도 「메모 저장」 (adminMemo 키만 — 상태 변경이 메모를 지우지 않는다)
 * 실패 시 입력·화면 상태 유지 + 배너, 409 → 최신 내용 다시 불러오기.
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CommunityReportAdminRow } from "@/lib/community-feed/admin-community-reports";
import { useAdminMe } from "@/hooks/useAdminMe";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { translate, type MessageKey } from "@/lib/i18n/messages";
import { communityAreaAllowed } from "@/lib/admin/community-admin/community-admin-permissions";
import { COMMUNITY_ADMIN_REASON_MIN_LENGTH } from "@/lib/admin/community-admin/community-admin-reason";
import { COMMUNITY_RESTRICTION_DAY_OPTIONS } from "@/lib/admin/community-admin/community-sanction-input";
import { adminActionAllowsRetype } from "@/lib/admin/operator-ux/admin-action-levels";
import {
  postCommunityAccountAction,
  useCommunityAccountActions,
  type CommunityMemberAccountState,
} from "@/components/admin/community/members/community-member-account-actions";
import {
  adminCommunityLabel,
  splitCommunityReportReason,
} from "@/lib/admin/status-labels/community-status-labels";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import {
  CommunityActionSheet,
  CommunityAuthorCell,
  CommunityStatusBadge,
  CommunitySummaryCard,
  CommunityTimeline,
  useAdminReturnLink,
  type CommunitySheetSettle,
} from "@/components/admin/community/kit/CommunityAdminKit";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { AdminErrorState, AdminLoadingState, AdminTechDetails } from "@/components/admin/ui/AdminStateViews";
import {
  CommunitySection,
  communityActionFetch,
  communityAdminErrorText,
  communityPlainExcerpt,
  communityWarningsOf,
  type CommunityBanner,
} from "./community-report-admin-shared";

type Sheet = null | "dismiss" | "resolve" | "reopen";
type TargetAction = "none" | "hide" | "delete";
type MemberAction = "none" | "warning" | "community_restriction";
type Scope = "post" | "comment" | "all";

const PHT = (iso: string | null | undefined) => (iso ? `${formatAdminManilaDateTime(iso)} PHT` : "—");

const ACTION_LABEL: Record<string, MessageKey> = {
  hide: "admin_community_rdecision_act_hide",
  delete: "admin_community_rdecision_act_delete",
  warning: "admin_community_rdecision_act_warning",
  community_restriction: "admin_community_rdecision_act_restriction",
};

function describeActions(actions: unknown[] | null | undefined, ko: boolean): string[] {
  if (!Array.isArray(actions)) return [];
  const out: string[] = [];
  for (const raw of actions) {
    const a = (raw ?? {}) as { action?: string; skipped?: string; restriction?: string | null; days?: number | null };
    if (!a.action) continue;
    const lang = ko ? "ko" : "en";
    let label = translate(lang, ACTION_LABEL[a.action] ?? "admin_community_rdecision_act_other");
    if (a.action === "community_restriction") {
      const scope = adminCommunityLabel("restriction_scope", a.restriction ?? "", ko).label;
      const period = a.days
        ? translate(lang, "admin_community_rdecision_act_days", { n: a.days })
        : translate(lang, "admin_community_rdecision_act_permanent");
      label += ` (${scope} · ${period})`;
    }
    if (a.skipped) label += translate(lang, "admin_community_rdecision_act_skipped");
    out.push(label);
  }
  return out;
}

function isMerged(r: CommunityReportAdminRow): boolean {
  return Array.isArray(r.resolution_actions) && r.resolution_actions.some((a) => Boolean((a as { merged_into?: string })?.merged_into));
}

/** 신고 상태별 허용 버튼 (전이표 §C-0-3) */
export function nextReportActions(status: string, isSuperAdmin: boolean): Array<"review" | "dismiss" | "resolve" | "reopen"> {
  const s = status.trim().toLowerCase();
  if (s === "open") return ["review", "dismiss", "resolve"];
  if (s === "reviewing") return ["dismiss", "resolve"];
  if ((s === "resolved" || s === "dismissed") && isSuperAdmin) return ["reopen"];
  return [];
}

export function CommunityReportDecisionPanel({
  reportId,
  initialRow = null,
  onMutated,
  onClose,
}: {
  reportId: string;
  initialRow?: CommunityReportAdminRow | null;
  /** 처리 후 목록 갱신 등 */
  onMutated?: () => void;
  /** 시트 안에서 열릴 때 — 하단 버튼 줄 왼쪽 「닫기」 */
  onClose?: () => void;
}) {
  const returnLink = useAdminReturnLink();
  const { t: tr, language } = useI18n();
  const ko = language !== "en";
  const { permissions, isSuperAdmin, loading: meLoading } = useAdminMe();
  const [row, setRow] = useState<CommunityReportAdminRow | null>(initialRow);
  const [loadErr, setLoadErr] = useState<{ code: string; status: number } | null>(null);
  const toast = useAdminToast();
  /** S5 — 결과 안내는 공용 토스트로 (성공 = 성공 · 경고 = 안내 · 오류 = 오류). 부가 줄은 한 줄로 잇는다. */
  const showResult = (b: CommunityBanner) => {
    if (!b) return;
    const message = [b.text, ...(b.extra ?? [])].join(" · ");
    if (b.tone === "error") toast.error(message);
    else if (b.tone === "warning") toast.info(message);
    else toast.success(message);
  };
  const [memo, setMemo] = useState(initialRow?.admin_memo ?? "");
  const [memoBusy, setMemoBusy] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  const lastJson = useRef<Record<string, unknown>>({});

  // 신고 인정 조치 선택
  const [targetAction, setTargetAction] = useState<TargetAction>("none");
  const [memberAction, setMemberAction] = useState<MemberAction>("none");
  const [scope, setScope] = useState<Scope>("all");
  const [days, setDays] = useState<string>("7");
  const [closeSameTarget, setCloseSameTarget] = useState(true);
  /** 신고 인정과 함께 계정 정지 (S1 · L3) — 결과는 신고 판정 배너에 한 줄로 */
  const [suspendAccount, setSuspendAccount] = useState(false);
  const suspendResult = useRef<{ ok: true } | { ok: false; code: string } | null>(null);
  /**
   * 계정 정지 선택지 = 회원 상세와 같은 공통 판정(`resolveMemberDetailActionPolicy` — 이미 정지·차단·탈퇴·최고 관리자·본인).
   * 대상 회원 계정 상태 = 정보 공유 회원 상세 API `?fields=account`(계정 상태만 · 프로필 + 관리자 역할 2건)를 「신고 인정」 시트를 열 때 1번.
   */
  const suspendTargetId = String(row?.post_author_id ?? "").trim();
  const [suspendAccountState, setSuspendAccountState] = useState<
    { userId: string; status: "loading" } | { userId: string; status: "ok"; account: CommunityMemberAccountState | null } | { userId: string; status: "error" } | null
  >(null);
  const suspendPolicy = useCommunityAccountActions(
    suspendTargetId,
    suspendAccountState?.status === "ok" && suspendAccountState.userId === suspendTargetId ? suspendAccountState.account : null
  );
  useEffect(() => {
    if (sheet !== "resolve" || !suspendTargetId) return;
    let cancelled = false;
    setSuspendAccountState({ userId: suspendTargetId, status: "loading" });
    void (async () => {
      try {
        const res = await fetch(`/api/admin/community/members/${encodeURIComponent(suspendTargetId)}?fields=account`, {
          credentials: "include",
          cache: "no-store",
        });
        const j = (await res.json().catch(() => ({}))) as { ok?: boolean; account?: CommunityMemberAccountState | null };
        if (cancelled) return;
        setSuspendAccountState(
          res.ok && j.ok && j.account ? { userId: suspendTargetId, status: "ok", account: j.account } : { userId: suspendTargetId, status: "error" }
        );
      } catch {
        if (!cancelled) setSuspendAccountState({ userId: suspendTargetId, status: "error" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sheet, suspendTargetId]);

  const load = useCallback(async () => {
    setLoadErr(null);
    try {
      const res = await fetch(`/api/admin/community-reports/${encodeURIComponent(reportId)}`, {
        credentials: "include",
        cache: "no-store",
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; row?: CommunityReportAdminRow; error?: string };
      if (res.ok && j.ok && j.row) {
        setRow(j.row);
        setMemo(j.row.admin_memo ?? "");
        return j.row;
      }
      setLoadErr({ code: j.error ?? `http_${res.status}`, status: res.status });
    } catch {
      setLoadErr({ code: "network_error", status: 0 });
    }
    return null;
  }, [reportId]);

  useEffect(() => {
    // 단건 조회에만 같은 대상 신고 목록이 있다 → initialRow 가 있어도 목록이 없으면 다시 읽는다
    if (!initialRow || !initialRow.same_target_reports) void load();
  }, [initialRow, load]);

  const canModerate = !meLoading && communityAreaAllowed(permissions, "moderation", isSuperAdmin);
  const canUsers = isSuperAdmin || permissions.includes("users");

  if (!row) {
    if (loadErr) {
      return (
        <AdminErrorState
          ko={ko}
          code={loadErr.code === "not_found" ? "not_found" : loadErr.code}
          httpStatus={loadErr.status}
          onRetry={() => void load()}
        />
      );
    }
    return <AdminLoadingState ko={ko} />;
  }

  const status = row.status;
  const allowed = canModerate ? nextReportActions(status, isSuperAdmin) : [];
  const displayTarget = row.display_target ?? (row.target_type === "comment" ? "comment" : "post");
  const isUserTarget = row.target_type === "user";
  const targetTypeLabel = isUserTarget
    ? tr("admin_community_rdecision_member")
    : displayTarget === "reply"
      ? tr("admin_community_target_type_reply")
      : displayTarget === "comment"
        ? tr("admin_community_target_type_comment")
        : tr("admin_community_target_type_post");
  const authorId = String(row.post_author_id ?? "").trim();
  const postId = displayTarget === "post" && !isUserTarget ? row.target_id : String(row.context_post_id ?? "");
  const siblings = row.same_target_reports ?? [row];
  const pendingSiblings = siblings.filter((r) => r.id !== row.id && (r.status === "open" || r.status === "reviewing"));
  const reporterCount = new Set(siblings.map((r) => r.reporter_id).filter(Boolean)).size;
  const contentActionAvailable = !isUserTarget && row.target_found !== false;

  const finishStale = async () => {
    setSheet(null);
    await load();
    onMutated?.();
    showResult({ tone: "warning", text: tr("admin_community_post_stale") });
  };

  const settle = async (kind: CommunitySheetSettle, success: () => CommunityBanner) => {
    if (kind === "stale") return finishStale();
    setSheet(null);
    if (kind === "gone") {
      showResult({ tone: "error", text: communityAdminErrorText("not_found", ko) });
      await load();
      onMutated?.();
      return;
    }
    const b = success();
    await load();
    onMutated?.();
    showResult(b);
  };

  const startReview = async () => {
    setReviewBusy(true);
    const { result, json } = await communityActionFetch(
      `/api/admin/community-reports/${encodeURIComponent(row.id)}`,
      "PATCH",
      { status: "reviewing", expectedStatus: status }
    );
    setReviewBusy(false);
    if (result.ok) {
      const warn = communityWarningsOf(json, language);
      await load();
      onMutated?.();
      showResult({ tone: warn.length ? "warning" : "success", text: tr("admin_community_rdecision_review_started"), extra: warn });
      return;
    }
    if (result.status === 409) return finishStale();
    showResult({ tone: "error", text: communityAdminErrorText(result.code, ko) });
  };

  const saveMemo = async () => {
    setMemoBusy(true);
    const { result, json } = await communityActionFetch(
      `/api/admin/community-reports/${encodeURIComponent(row.id)}`,
      "PATCH",
      { adminMemo: memo.trim() ? memo.trim().slice(0, 2000) : null }
    );
    setMemoBusy(false);
    if (result.ok) {
      const warn = communityWarningsOf(json, language);
      setRow((prev) => (prev ? { ...prev, admin_memo: memo.trim() || null } : prev));
      showResult({ tone: warn.length ? "warning" : "success", text: tr("admin_community_rdecision_memo_saved"), extra: warn });
      return;
    }
    // 입력한 메모는 그대로 둔다
    showResult({ tone: "error", text: communityAdminErrorText(result.code, ko) });
  };

  const openResolve = () => {
    setTargetAction("none");
    setMemberAction("none");
    setScope("all");
    setDays("7");
    setCloseSameTarget(true);
    setSuspendAccount(false);
    setSheet("resolve");
  };
  const openDismiss = () => {
    setCloseSameTarget(true);
    setSheet("dismiss");
  };

  const decisionSummary = (json: Record<string, unknown>, verb: string): CommunityBanner => {
    const closed = Array.isArray(json.closedReportIds) ? json.closedReportIds.length : 0;
    const extra: string[] = [];
    if (closed > 0) extra.push(tr("admin_community_rdecision_siblings_closed", { n: closed }));
    const acts = describeActions(Array.isArray(json.actions) ? (json.actions as unknown[]) : [], ko);
    if (acts.length) extra.push(tr("admin_community_rdecision_actions_run", { actions: acts.join(", ") }));
    const warn = communityWarningsOf(json, language);
    return { tone: warn.length ? "warning" : "success", text: verb, extra: [...extra, ...warn] };
  };

  /** 신고 인정 배너 = 판정 요약 + 계정 정지 결과(골랐을 때) */
  const resolveSummary = (): CommunityBanner => {
    const b = decisionSummary(lastJson.current, tr("admin_community_rdecision_resolved"));
    const sr = suspendResult.current;
    if (!b || !sr) return b;
    if (sr.ok) return { ...b, extra: [...(b.extra ?? []), tr("admin_info_share_report_suspend_done")] };
    return {
      ...b,
      tone: "warning",
      extra: [...(b.extra ?? []), tr("admin_info_share_report_suspend_failed", { error: communityAdminErrorText(sr.code, ko) })],
    };
  };
  /** 계정 정지 재입력 값 — 회원 상세와 같은 순서(닉네임 → 아이디 → 회원 id) */
  const suspendRetype = row.author_identity?.nickname?.trim() || row.author_identity?.username?.trim() || authorId;
  const suspendDecision = suspendPolicy.decisions.find((d) => d.id === "suspend") ?? null;
  const suspendLoaded = suspendAccountState?.status === "ok" && suspendAccountState.userId === authorId && !suspendPolicy.accountAction.loading;
  const canSuspend = canUsers && Boolean(authorId) && suspendLoaded && suspendDecision?.enabled === true;
  /** 비활성 이유 — 권한 → 확인 중 → 상태 확인 실패 → 공통 판정 이유(이미 정지·탈퇴·최고 관리자·본인) */
  const suspendDisabledReason = !canUsers
    ? tr("admin_community_rdecision_perm_users")
    : suspendAccountState?.status === "loading" || suspendPolicy.accountAction.loading
      ? tr("admin_info_share_report_suspend_checking")
      : suspendAccountState?.status !== "ok"
        ? tr("admin_info_share_report_suspend_unknown")
        : suspendDecision?.enabled
          ? null
          : ko && suspendDecision?.disabledReasonKo
            ? suspendDecision.disabledReasonKo
            : tr("admin_info_share_scope_i_account_not_runnable");

  const sheetRows = [
    { label: tr("admin_community_rdecision_row_report_target"), value: targetTypeLabel },
    {
      label: tr("admin_community_rdecision_row_target"),
      value: isUserTarget
        ? row.author_label ?? "—"
        : communityPlainExcerpt(
            displayTarget === "post" ? row.post_title || row.target_content_preview : row.target_content_preview,
            80
          ) || "—",
    },
    { label: tr("admin_community_rdecision_row_author"), value: row.author_label ?? "—" },
    { label: tr("admin_community_rdecision_row_reports"), value: tr("admin_community_rdecision_reports_count", { n: siblings.length, reporters: reporterCount }) },
  ];

  const sameTargetCheckbox =
    pendingSiblings.length > 0 ? (
      <label className="flex items-start gap-2 text-[13px] text-sam-fg">
        <input
          type="checkbox"
          checked={closeSameTarget}
          onChange={(e) => setCloseSameTarget(e.target.checked)}
          className="mt-0.5"
        />
        <span>{tr("admin_community_rdecision_close_siblings", { n: pendingSiblings.length })}</span>
      </label>
    ) : null;

  const timelineItems = siblings
    .filter((r) => (r.status === "resolved" || r.status === "dismissed") && r.processed_at && !isMerged(r))
    .map((r) => {
      const acts = describeActions(r.resolution_actions, ko);
      const decision = adminCommunityLabel("report_status", r.status, ko).label;
      return {
        id: r.id,
        at: r.processed_at as string,
        actor: r.processed_by_label ?? tr("admin_community_rdecision_admin"),
        action: acts.length ? `${decision} · ${acts.join(", ")}` : decision,
        reason: r.decision_reason,
      };
    });
  const mergedCount = siblings.filter(isMerged).length;

  return (
    <div className="space-y-4" data-community-report-panel={row.id}>
      {/* ① 대상 요약 */}
      <CommunitySection title={tr("admin_community_rdecision_target_title")}>
        <CommunitySummaryCard
          rows={[
            { label: tr("admin_community_rdecision_row_type"), value: targetTypeLabel },
            {
              label: tr("admin_community_rdecision_row_target"),
              value: isUserTarget ? (
                <CommunityAuthorCell
                  userId={row.target_id}
                  nickname={row.author_identity?.nickname}
                  handle={row.author_identity?.username}
                />
              ) : (
                <span className="flex flex-col gap-1">
                  {row.moderation_href ? (
                    <Link href={row.moderation_href} className="font-medium text-sam-info hover:underline">
                      {displayTarget === "post"
                        ? row.post_title?.trim() || tr("admin_posts_no_title")
                        : communityPlainExcerpt(row.target_content_preview, 60) || tr("admin_community_rdecision_no_content")}
                    </Link>
                  ) : (
                    <span>{row.post_title?.trim() || "—"}</span>
                  )}
                  {displayTarget !== "post" && row.post_title ? (
                    <span className="sam-text-xxs text-sam-muted">{tr("admin_community_rdecision_post_title", { title: row.post_title })}</span>
                  ) : null}
                </span>
              ),
            },
            ...(isUserTarget
              ? []
              : [
                  {
                    label: tr("admin_community_rdecision_row_preview"),
                    value: (
                      <span className="whitespace-pre-wrap text-sam-fg">
                        {communityPlainExcerpt(row.target_content_preview, 200) || "—"}
                      </span>
                    ),
                  },
                  { label: tr("admin_community_rdecision_row_category"), value: row.post_topic_name ?? "—" },
                  {
                    label: tr("admin_community_rdecision_row_author"),
                    value: (
                      <CommunityAuthorCell
                        userId={authorId || null}
                        nickname={row.author_identity?.nickname}
                        handle={row.author_identity?.username}
                      />
                    ),
                  },
                  { label: tr("admin_community_rdecision_row_created"), value: PHT(row.target_created_at) },
                  {
                    label: tr("admin_community_rdecision_row_target_status"),
                    value:
                      row.target_found === false ? (
                        <span className="text-sam-danger">{tr("admin_community_rdecision_target_gone")}</span>
                      ) : (
                        <CommunityStatusBadge domain="content_status" value={row.target_status} ko={ko} />
                      ),
                  },
                ]),
            { label: tr("admin_community_rdecision_row_report_status"), value: <CommunityStatusBadge domain="report_status" value={status} ko={ko} /> },
            { label: tr("admin_community_rdecision_row_reports"), value: tr("admin_community_rdecision_reports_count", { n: siblings.length, reporters: reporterCount }) },
          ]}
        />
        <div className="flex flex-wrap gap-3 text-[13px]">
          {row.moderation_href ? (
            <Link href={row.moderation_href} className="text-sam-info hover:underline">
              {isUserTarget ? tr("admin_community_rdecision_view_author") : tr("admin_community_report_moderate_target")}
            </Link>
          ) : null}
          {postId ? (
            <Link
              href={`/philife/${encodeURIComponent(postId)}`}
              target="_blank"
              rel="noreferrer"
              className="text-sam-info hover:underline"
            >
              {tr("admin_community_view_on_site")}
            </Link>
          ) : null}
          {authorId ? (
            <Link
              href={`/admin/community/reports?status=all&authorId=${encodeURIComponent(authorId)}`}
              className="text-sam-info hover:underline"
            >
              {tr("admin_community_rdecision_author_reports")}
            </Link>
          ) : null}
        </div>
      </CommunitySection>

      {/* ② 관련 기록 */}
      <CommunitySection title={tr("admin_community_rdecision_siblings_title", { n: siblings.length })}>
        <ol className="space-y-2">
          {siblings.map((r) => {
            const { code, text } = splitCommunityReportReason(r.reason_text);
            const reason = adminCommunityLabel("report_reason", code, ko);
            return (
              <li
                key={r.id}
                className={`rounded-ui-rect border px-3 py-2 text-[13px] ${
                  r.id === row.id ? "border-sam-primary bg-sam-surface" : "border-sam-border-soft bg-sam-surface"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <CommunityAuthorCell
                      userId={r.reporter_id || null}
                      nickname={r.reporter_identity?.nickname}
                      handle={r.reporter_identity?.username}
                    />
                  </span>
                  <span className="flex items-center gap-2 text-sam-muted">
                    <CommunityStatusBadge domain="report_status" value={r.status} ko={ko} />
                    {PHT(r.created_at)}
                  </span>
                </div>
                <p className="mt-1">
                  <span className="font-semibold text-sam-fg">{reason.known ? reason.label : tr("admin_community_rdecision_reason_other")}</span>
                  {text ? <span className="ml-2 whitespace-pre-wrap text-sam-muted">{text}</span> : null}
                </p>
              </li>
            );
          })}
        </ol>
      </CommunitySection>

      <CommunitySection title={tr("admin_community_rdecision_history_title")}>
        <CommunityTimeline items={timelineItems} />
        {mergedCount > 0 ? (
          <p className="text-[12px] text-sam-muted">{tr("admin_community_rdecision_merged", { n: mergedCount })}</p>
        ) : null}
      </CommunitySection>

      {/* ③ 조치 */}
      <CommunitySection title={tr("admin_community_rdecision_action_title")}>
        {allowed.length === 0 && !canModerate ? (
          <p className="text-[13px] text-sam-muted">{tr("admin_community_rdecision_perm_reports")}</p>
        ) : null}
        {allowed.length === 0 && canModerate && (status === "resolved" || status === "dismissed") ? (
          <p className="text-[13px] text-sam-muted">{tr("admin_community_rdecision_closed_note")}</p>
        ) : null}
        {/* 버튼 줄 = 시트 하단 고정 (설계 v2 §5-4 「시트: 닫기 / 검토 시작 · 신고 기각 · 신고 인정」 · E6) — 왼쪽 닫기 → 보조 → 주요, 위험은 오른쪽 끝 */}
        <div
          className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center justify-end gap-2 border-t border-sam-border bg-sam-surface px-1 py-2"
          data-admin-report-cta-state={status}
          data-admin-report-cta-sticky="1"
        >
          {onClose ? (
            <AdminActionButton variant="secondary" className="mr-auto" onClick={onClose}>
              {tr("admin_chat_sheet_close")}
            </AdminActionButton>
          ) : null}
          {allowed.includes("reopen") ? (
            <AdminActionButton variant="secondary" onClick={() => setSheet("reopen")}>
              {tr("admin_community_rdecision_reopen")}
            </AdminActionButton>
          ) : null}
          {allowed.includes("review") ? (
            <AdminActionButton variant="secondary" disabled={reviewBusy} onClick={() => void startReview()}>
              {reviewBusy ? tr("admin_community_rdecision_processing") : tr("admin_community_rdecision_start_review")}
            </AdminActionButton>
          ) : null}
          {allowed.includes("dismiss") ? (
            <AdminActionButton variant="secondary" disabled={reviewBusy} onClick={openDismiss}>
              {tr("admin_community_rdecision_dismiss")}
            </AdminActionButton>
          ) : null}
          {allowed.includes("resolve") ? (
            <AdminActionButton variant="primary" disabled={reviewBusy} onClick={openResolve}>
              {tr("admin_community_rdecision_resolve")}
            </AdminActionButton>
          ) : null}
          {authorId ? (
            canUsers ? (
              <AdminActionLink variant="danger" {...returnLink(`/admin/users/${encodeURIComponent(authorId)}`)}>
                {tr("admin_community_rdecision_go_suspend")}
              </AdminActionLink>
            ) : (
              <AdminActionButton variant="danger" disabled title={tr("admin_community_rdecision_perm_users")}>
                {tr("admin_community_rdecision_go_suspend")}
              </AdminActionButton>
            )
          ) : null}
        </div>

        <label className="block">
          <span className="text-[12px] font-medium text-sam-muted">{tr("admin_community_rdecision_memo_label")}</span>
          <textarea
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            rows={3}
            maxLength={2000}
            disabled={!canModerate}
            className="mt-1 w-full rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-2 text-[13px] text-sam-fg"
          />
        </label>
        <div className="flex justify-end">
          <AdminActionButton
            variant="secondary"
            disabled={!canModerate || memoBusy || (memo.trim() || null) === (row.admin_memo?.trim() || null)}
            onClick={() => void saveMemo()}
          >
            {memoBusy ? tr("admin_community_rdecision_processing") : tr("admin_community_rdecision_save_memo")}
          </AdminActionButton>
        </div>
      </CommunitySection>

      {/* ④ 기술 정보 */}
      <AdminTechDetails ko={ko}>
        <div>{tr("admin_community_rdecision_tech_report_id", { id: row.id })}</div>
        <div>{tr("admin_community_rdecision_tech_target", { type: row.target_type, id: row.target_id })}</div>
        <div>{tr("admin_community_rdecision_tech_status", { status: row.status })}</div>
        {row.processed_by ? <div>{tr("admin_community_rdecision_tech_handler", { id: row.processed_by })}</div> : null}
      </AdminTechDetails>

      {sheet === "dismiss" ? (
        <CommunityActionSheet
          title={tr("admin_community_rdecision_dismiss_title")}
          rows={sheetRows}
          notice={tr("admin_community_rdecision_dismiss_notice")}
          reason={{ minLength: COMMUNITY_ADMIN_REASON_MIN_LENGTH, placeholder: tr("admin_community_rdecision_dismiss_reason") }}
          confirmLabel={tr("admin_community_rdecision_dismiss_button")}
          onClose={() => setSheet(null)}
          onSubmit={async (reason) => {
            const { result, json } = await communityActionFetch(
              `/api/admin/community-reports/${encodeURIComponent(row.id)}/decision`,
              "POST",
              {
                expectedStatus: status,
                decision: "dismissed",
                reason,
                targetAction: "none",
                closeSameTarget: pendingSiblings.length > 0 && closeSameTarget,
              }
            );
            lastJson.current = json;
            return result;
          }}
          onSettled={(kind) => void settle(kind, () => decisionSummary(lastJson.current, tr("admin_community_rdecision_dismissed")))}
        >
          {sameTargetCheckbox}
        </CommunityActionSheet>
      ) : null}

      {sheet === "resolve" ? (
        <CommunityActionSheet
          moderationReasons
          title={tr("admin_community_rdecision_resolve_title")}
          rows={sheetRows}
          notice={[
            memberAction === "community_restriction"
              ? tr("admin_community_rdecision_restrict_notice")
              : tr("admin_community_rdecision_resolve_notice"),
            ...(suspendAccount && canSuspend ? [tr("admin_info_share_report_suspend_notice")] : []),
          ].join(" ")}
          reason={{ minLength: COMMUNITY_ADMIN_REASON_MIN_LENGTH, placeholder: tr("admin_community_rdecision_resolve_reason") }}
          retypeValue={suspendAccount && canSuspend && adminActionAllowsRetype("communityAccountSuspend") ? suspendRetype : undefined}
          destructive={targetAction === "delete" || memberAction === "community_restriction" || (suspendAccount && canSuspend)}
          confirmLabel={tr("admin_community_rdecision_resolve_button")}
          onClose={() => setSheet(null)}
          onSubmit={async (reason) => {
            const sanction =
              memberAction === "none"
                ? null
                : memberAction === "warning"
                  ? { kind: "warning" }
                  : { kind: "community_restriction", restriction: scope, days: days === "perm" ? null : Number(days) };
            const { result, json } = await communityActionFetch(
              `/api/admin/community-reports/${encodeURIComponent(row.id)}/decision`,
              "POST",
              {
                expectedStatus: status,
                decision: "resolved",
                reason,
                targetAction: contentActionAvailable ? targetAction : "none",
                sanction,
                closeSameTarget: pendingSiblings.length > 0 && closeSameTarget,
              }
            );
            lastJson.current = json;
            suspendResult.current = null;
            // 신고 판정이 저장된 뒤에만 계정 정지 — 공통 회원 정지 API(같은 사유) · 실패해도 판정은 그대로, 배너에 함께 알림
            if (result.ok && suspendAccount && canSuspend) {
              const s = await postCommunityAccountAction(authorId, "suspend", reason);
              suspendResult.current = s.result.ok ? { ok: true } : { ok: false, code: s.result.code };
            }
            return result;
          }}
          onSettled={(kind) => void settle(kind, resolveSummary)}
        >
          <fieldset className="space-y-1">
            <legend className="text-[12px] font-semibold text-sam-fg">{tr("admin_community_rdecision_content_action")}</legend>
            {(
              [
                ["none", "admin_community_rdecision_no_action"],
                ["hide", "admin_community_rdecision_hide_option"],
                ["delete", "admin_community_rdecision_delete_option"],
              ] as const
            ).map(([v, label]) => (
              <label key={v} className="mr-4 inline-flex items-center gap-1.5 text-[13px] text-sam-fg">
                <input
                  type="radio"
                  name="targetAction"
                  checked={targetAction === v}
                  disabled={v !== "none" && !contentActionAvailable}
                  onChange={() => setTargetAction(v)}
                />
                {tr(label)}
              </label>
            ))}
            {!contentActionAvailable ? (
              <p className="text-[12px] text-sam-muted">
                {isUserTarget
                  ? tr("admin_community_rdecision_no_content_action_user")
                  : tr("admin_community_rdecision_no_content_action_gone")}
              </p>
            ) : null}
          </fieldset>
          <fieldset className="space-y-1">
            <legend className="text-[12px] font-semibold text-sam-fg">{tr("admin_community_rdecision_member_action")}</legend>
            {(
              [
                ["none", "admin_community_rdecision_no_action"],
                ["warning", "admin_community_rdecision_act_warning"],
                ["community_restriction", "admin_community_rdecision_restrict_option"],
              ] as const
            ).map(([v, label]) => (
              <label key={v} className="mr-4 inline-flex items-center gap-1.5 text-[13px] text-sam-fg">
                <input
                  type="radio"
                  name="memberAction"
                  checked={memberAction === v}
                  disabled={v !== "none" && !authorId}
                  onChange={() => setMemberAction(v)}
                />
                {tr(label)}
              </label>
            ))}
            {memberAction === "community_restriction" ? (
              <div className="flex flex-wrap gap-3 pt-1">
                <label className="flex flex-col gap-1 text-[12px] text-sam-muted">
                  {tr("admin_community_rdecision_field_scope")}
                  <select
                    value={scope}
                    onChange={(e) => setScope(e.target.value as Scope)}
                    className="rounded-ui-rect border border-sam-border bg-sam-surface px-2 py-1.5 text-[13px] text-sam-fg"
                  >
                    <option value="post">{tr("admin_community_restrict_scope_post")}</option>
                    <option value="comment">{tr("admin_community_restrict_scope_comment")}</option>
                    <option value="all">{tr("admin_community_restrict_scope_all")}</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-[12px] text-sam-muted">
                  {tr("admin_community_rdecision_field_period")}
                  <select
                    value={days}
                    onChange={(e) => setDays(e.target.value)}
                    className="rounded-ui-rect border border-sam-border bg-sam-surface px-2 py-1.5 text-[13px] text-sam-fg"
                  >
                    {COMMUNITY_RESTRICTION_DAY_OPTIONS.map((d) => (
                      <option key={d} value={String(d)}>
                        {tr("admin_community_rdecision_days_n", { n: d })}
                      </option>
                    ))}
                    <option value="perm">{tr("admin_community_restrict_permanent")}</option>
                  </select>
                </label>
              </div>
            ) : null}
            {authorId ? (
              <label
                className="flex items-start gap-2 pt-1 text-[13px] text-sam-fg"
                title={suspendDisabledReason ?? undefined}
                data-report-suspend-option="1"
              >
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={suspendAccount && canSuspend}
                  disabled={!canSuspend}
                  onChange={(e) => setSuspendAccount(e.target.checked)}
                />
                <span>
                  {tr("admin_info_share_report_suspend_option")}
                  {suspendDisabledReason ? (
                    <span className="ml-1 text-[12px] text-sam-muted" data-report-suspend-disabled-reason="1">
                      ({suspendDisabledReason})
                    </span>
                  ) : null}
                </span>
              </label>
            ) : (
              <p className="text-[12px] text-sam-muted">{tr("admin_community_rdecision_no_author")}</p>
            )}
          </fieldset>
          {sameTargetCheckbox}
        </CommunityActionSheet>
      ) : null}

      {sheet === "reopen" ? (
        <CommunityActionSheet
          title={tr("admin_community_rdecision_reopen_title")}
          rows={sheetRows}
          notice={tr("admin_community_rdecision_reopen_notice")}
          reason={{ minLength: COMMUNITY_ADMIN_REASON_MIN_LENGTH, placeholder: tr("admin_community_rdecision_reopen_reason") }}
          confirmLabel={tr("admin_community_rdecision_reopen_button")}
          onClose={() => setSheet(null)}
          onSubmit={async (reason) => {
            const { result, json } = await communityActionFetch(
              `/api/admin/community-reports/${encodeURIComponent(row.id)}`,
              "PATCH",
              { status: "open", expectedStatus: status, reason }
            );
            lastJson.current = json;
            return result;
          }}
          onSettled={(kind) =>
            void settle(kind, () => {
              const warn = communityWarningsOf(lastJson.current, language);
              return { tone: warn.length ? "warning" : "success", text: tr("admin_community_rdecision_reopened"), extra: warn };
            })
          }
        />
      ) : null}
    </div>
  );
}
