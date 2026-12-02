/**
 * 알림 범위판 서비스 구분 (정보 공유 5단계 · 설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-4 D5 · §5-3 S12).
 * - `admin_notification_campaigns.service_domain` = 'community' → 정보 공유 › 알림 보내기에서 만든 알림.
 *   null = 공통(예전 행 포함) — 공통 목록은 그대로, 정보 공유 보낸 알림 목록에는 안 보인다.
 * - 정보 공유 범위판에서 고를 수 있는 받는 사람 = 정보 공유 회원 · 최근 활동(30일) · 회원 지정.
 *   「이 글 작성자」 = 게시글 상세 「알림 보내기」 → 회원 지정에 작성자 id 를 미리 채운다.
 * 클라이언트·서버 공용 (서버 import 없음).
 */

export const CAMPAIGN_SERVICE_DOMAINS = ["community"] as const;
export type CampaignServiceDomain = (typeof CAMPAIGN_SERVICE_DOMAINS)[number];

/** 정보 공유 회원 전체 — 글·댓글 1개 이상 (삭제 제외) */
export const COMMUNITY_MEMBERS_TARGET = "community_members";
/** 최근 활동 — 최근 30일 글·댓글 작성 */
export const COMMUNITY_ACTIVE_TARGET = "community_active";

export const COMMUNITY_CAMPAIGN_TARGET_TYPES = [COMMUNITY_MEMBERS_TARGET, COMMUNITY_ACTIVE_TARGET] as const;

/** 정보 공유 범위판 받는 사람 종류 — 첫 값이 기본 */
export const COMMUNITY_SCOPE_CAMPAIGN_TARGETS = [
  COMMUNITY_MEMBERS_TARGET,
  COMMUNITY_ACTIVE_TARGET,
  "selected_users",
] as const;

export function isCommunityCampaignTarget(targetType: string | null | undefined): boolean {
  return (COMMUNITY_CAMPAIGN_TARGET_TYPES as readonly string[]).includes(String(targetType ?? ""));
}

export function parseCampaignServiceDomain(v: unknown): CampaignServiceDomain | null {
  const s = typeof v === "string" ? v.trim() : "";
  return (CAMPAIGN_SERVICE_DOMAINS as readonly string[]).includes(s) ? (s as CampaignServiceDomain) : null;
}

/** 서버 범위 검사 — 범위판 알림은 그 범위가 연 받는 사람 종류만. */
export function isTargetAllowedForServiceDomain(
  domain: CampaignServiceDomain | null,
  targetType: string
): boolean {
  if (!domain) return true;
  return (COMMUNITY_SCOPE_CAMPAIGN_TARGETS as readonly string[]).includes(targetType);
}
