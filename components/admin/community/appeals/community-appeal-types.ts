/**
 * 정보 공유 › 이의신청 판정 (설계 §4-3 C10 · §5-4 「이의신청」 · 시안 §4-3) — 목록 API 응답 형태·탭.
 * 클라이언트·서버 공용 (타입·상수만).
 */
import type { MessageKey } from "@/lib/i18n/messages";

export const COMMUNITY_APPEAL_TABS = ["pending", "accepted", "rejected", "all"] as const;
export type CommunityAppealTab = (typeof COMMUNITY_APPEAL_TABS)[number];
export type CommunityAppealDecision = "accepted" | "rejected";

export function parseCommunityAppealTab(raw: string | null | undefined): CommunityAppealTab | null {
  const v = String(raw ?? "").trim().toLowerCase();
  return (COMMUNITY_APPEAL_TABS as readonly string[]).includes(v) ? (v as CommunityAppealTab) : null;
}

export const COMMUNITY_APPEAL_TAB_LABEL_KEY: Record<CommunityAppealTab, MessageKey> = {
  pending: "admin_info_share_appeal_tab_pending",
  accepted: "admin_info_share_appeal_tab_accepted",
  rejected: "admin_info_share_appeal_tab_rejected",
  all: "admin_info_share_appeal_tab_all",
};

export type CommunityAppealCounts = Record<CommunityAppealTab, number>;

/** 이의 대상 콘텐츠 (숨긴 글·댓글) */
export type CommunityAppealContent = {
  type: "post" | "comment";
  id: string;
  /** 지금 상태 (active·hidden·deleted) — 없으면 null(지워짐·못 읽음) */
  status: string | null;
  href: string;
};

/** 이의 대상 조치 — 제재 참조면 제재, 글·댓글 참조면 콘텐츠만 */
export type CommunityAppealTarget = {
  sanction: {
    id: string;
    kind: string;
    restriction: string | null;
    start_at: string | null;
    end_at: string | null;
    created_at: string | null;
    status: "active" | "expired" | "revoked";
    href: string;
  } | null;
  /** 원 신고 (제재를 만든 정보 공유 신고) */
  report: { id: string; href: string } | null;
  content: CommunityAppealContent | null;
};

export type CommunityAppealDecisionView = {
  decision: CommunityAppealDecision;
  reason: string;
  decided_at: string;
  decided_by: string;
  decided_by_nickname: string | null;
  sanction_revoked: boolean;
  post_restored: boolean;
  comment_restored: boolean;
};

export type CommunityAppealRow = {
  id: string;
  public_case_no: string;
  status: string;
  category: string;
  subject: string;
  created_at: string;
  last_message_at: string | null;
  requester_user_id: string;
  requester_display_name: string | null;
  reference_type: string | null;
  reference_id: string | null;
  target: CommunityAppealTarget;
  decision: CommunityAppealDecisionView | null;
};

export type CommunityAppealsListResponse = {
  ok: true;
  tab: CommunityAppealTab;
  total: number;
  counts: CommunityAppealCounts;
  limit: number;
  offset: number;
  rows: CommunityAppealRow[];
};

/**
 * 옛 이의신청 주소(`/admin/community/support?type=appeal&…`) → `/admin/community/appeals` 조건 유지 (재감사 낮음 9).
 * status → 탭: waiting·없음 = 판정 대기(기본) · all·waiting_user·resolved = 전체 (문의 상태와 판정 탭은 1:1 이 아니라 빠지는 건이 없게).
 * caseId · 기간(period·from·to)은 그대로.
 */
export function communityAppealsRedirectHref(one: (k: string) => string): string {
  const out = new URLSearchParams();
  const status = one("status").trim().toLowerCase();
  if (status && status !== "waiting") out.set("tab", "all");
  for (const k of ["caseId", "period", "from", "to"]) {
    const v = one(k).trim();
    if (v) out.set(k, v);
  }
  const qs = out.toString();
  return qs ? `/admin/community/appeals?${qs}` : "/admin/community/appeals";
}
