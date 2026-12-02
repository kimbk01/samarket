/**
 * 알림 보내기 분류 · 결과 — 서버 목록 조건과 관리자 화면이 같은 규칙을 쓴다 (클라이언트 안전, 순수 함수).
 *
 * 분류 4개 (알림 감사 2026-12-02 · Owner 「1단계 진행」) = 회원 앱 알림 설정 · 고객센터 게시판과 1:1:
 * - notice(공지사항)·system(시스템 안내)·update(업데이트 내역) → 회원 설정 「공지·운영 알림」, 저장 유형 notice/system/system
 * - benefit(혜택·이벤트) → 회원 설정 「혜택·이벤트 알림 받기」(직접 동의), 저장 유형 marketing
 * 옛 분류 event·marketing(2026-11-02 「보낼 때 고른 분류」)은 저장값·동의·소리가 같아 benefit 으로 읽는다.
 * 분류가 없는 과거 발송: marketing → benefit, system 중 업데이트 글(target_payload.content_type = update) → update.
 */

export const CAMPAIGN_NOTICE_CATEGORIES = ["notice", "system", "update", "benefit"] as const;
export type CampaignNoticeCategory = (typeof CAMPAIGN_NOTICE_CATEGORIES)[number];

/** 옛 저장값 → 지금 분류 (읽기 전용 호환). */
const LEGACY_NOTICE_CATEGORY: Readonly<Record<string, CampaignNoticeCategory>> = {
  event: "benefit",
  marketing: "benefit",
};

export function isCampaignNoticeCategory(v: unknown): v is CampaignNoticeCategory {
  return typeof v === "string" && (CAMPAIGN_NOTICE_CATEGORIES as readonly string[]).includes(v);
}

/** 저장값(옛 값 포함)을 지금 분류로. 모르는 값은 null. */
export function normalizeCampaignNoticeCategory(v: unknown): CampaignNoticeCategory | null {
  if (isCampaignNoticeCategory(v)) return v;
  if (typeof v === "string" && LEGACY_NOTICE_CATEGORY[v]) return LEGACY_NOTICE_CATEGORY[v];
  return null;
}

/** 분류 → 저장 유형(type). 업데이트 내역은 시스템 유형, 혜택·이벤트는 광고성이라 마케팅 유형. */
export function campaignTypeForNoticeCategory(cat: CampaignNoticeCategory): "notice" | "system" | "marketing" {
  if (cat === "benefit") return "marketing";
  if (cat === "update") return "system";
  return cat;
}

function payloadRecord(payload: unknown): Record<string, unknown> | null {
  return payload && typeof payload === "object" && !Array.isArray(payload) ? (payload as Record<string, unknown>) : null;
}

export function campaignListKindOf(row: { type?: unknown; target_payload?: unknown }): CampaignNoticeCategory {
  const type = typeof row.type === "string" ? row.type : "";
  const p = payloadRecord(row.target_payload);
  const stored = normalizeCampaignNoticeCategory(p?.notice_category);
  if (stored && campaignTypeForNoticeCategory(stored) === type) return stored;
  if (type === "marketing") return "benefit";
  if (type === "system") return p?.content_type === "update" ? "update" : "system";
  return "notice";
}

/**
 * 저장할 때 목적지 정규화(`validateOfficialCampaignSource`)가 target_payload 를 새로 만들어도 남겨야 하는 키.
 * notice_category = 보낼 때 고른 분류 · resend_of = 다시 보내기 원본 알림 id.
 */
export function pickCampaignMetaKeys(
  payload: unknown,
  type: string
): { ok: true; meta: Record<string, string> } | { ok: false; error: "invalid_notice_category" } {
  const p = payloadRecord(payload);
  const meta: Record<string, string> = {};
  if (!p) return { ok: true, meta };
  if (p.notice_category !== undefined && p.notice_category !== null && p.notice_category !== "") {
    const cat = normalizeCampaignNoticeCategory(p.notice_category);
    if (!cat || campaignTypeForNoticeCategory(cat) !== type) {
      return { ok: false, error: "invalid_notice_category" };
    }
    meta.notice_category = cat;
  }
  if (typeof p.resend_of === "string" && /^[0-9a-f-]{36}$/i.test(p.resend_of.trim())) {
    meta.resend_of = p.resend_of.trim();
  }
  return { ok: true, meta };
}

/** 받는 사람 거르기 값 (= target_type). */
export const CAMPAIGN_AUDIENCE_FILTERS = [
  "all",
  "selected_users",
  "marketing_opt_in",
  "active_users",
  "region",
  "community_members",
  "community_active",
] as const;
export type CampaignAudienceFilter = (typeof CAMPAIGN_AUDIENCE_FILTERS)[number];

/** 결과 거르기 — 목록 결과 배지와 같은 세 가지: 실패 있음 / 일부 못 받음 / 전부 도착 (재감사 2026-12-02: 「실패 없음」에 일부 못 받음이 섞이던 것). */
export const CAMPAIGN_RESULT_FILTERS = ["fail", "partial", "ok"] as const;
export type CampaignResultFilter = (typeof CAMPAIGN_RESULT_FILTERS)[number];

export type CampaignResultMemberStats =
  | { push_fail: number; push_none: number; target?: number; inbox?: number }
  | null
  | undefined;

export type CampaignResultBadge =
  | "pending"
  | "repeating"
  /** 푸시 실패가 1명이라도 있음 — 거르기 「푸시 실패 있음」과 같은 기준 */
  | "fail"
  /** 받을 회원 중 알림함·푸시를 못 받은 회원이 있음(동의 없음·설정 꺼짐·방해금지·기기 없음) — 실패 아님, 이유는 「받은 사람」 창 */
  | "partial"
  | "ok"
  /** 받는 사람 0명 회차 — 「전부 도착」 아님 (확정 설계 B-13) */
  | "empty"
  | "status";

/**
 * 「결과」 칸 (알림 감사 2026-12-02 1단계 — 「푸시 없음 있음」 폐지):
 * 보내는 중 · 반복 중 · 받을 회원 없음 · 실패 있음(푸시 실패) · 일부 못 받음(실패 아닌 이유) · 전부 도착.
 * 아직 보내지 않은 알림(작성 중·예약·취소 등)은 상태 이름을 그대로 보여 준다(`status`).
 */
export function campaignResultBadge(input: {
  status: string;
  sendMode?: string | null;
  stats: CampaignResultMemberStats;
  /** 캠페인 채널 — 알림함 전용이면 푸시 결과를 보지 않는다 */
  channel?: string | null;
}): CampaignResultBadge {
  const s = input.status;
  if (s === "sending") return "pending";
  if (input.sendMode === "recurring" && (s === "active" || s === "paused")) return "repeating";
  if (s === "sent" || s === "partially_failed" || s === "failed") {
    if (!input.stats) return "pending";
    const target = input.stats.target;
    if (target === 0) return "empty";
    const inboxShort = typeof target === "number" && (input.stats.inbox ?? target) < target;
    if (input.channel === "in_app_only") return inboxShort ? "partial" : "ok";
    if (input.stats.push_fail > 0) return "fail";
    // 푸시만(옛 push_only) — 알림함 기록이 원래 없으므로 알림함 부족을 보지 않는다.
    if (input.channel === "push_only") return input.stats.push_none > 0 ? "partial" : "ok";
    if (inboxShort || input.stats.push_none > 0) return "partial";
    return "ok";
  }
  return "status";
}

/** 결과 거르기 = 목록 결과 배지 판정(`campaignResultBadge`) 그대로 — 거르기와 배지가 어긋나지 않는다. */
export function matchesCampaignResultFilter(
  f: CampaignResultFilter,
  row: { status: string; send_mode?: string | null; channel?: string | null; stats: CampaignResultMemberStats }
): boolean {
  if (!row.stats) return false;
  return campaignResultBadge({ status: row.status, sendMode: row.send_mode, channel: row.channel, stats: row.stats }) === f;
}
