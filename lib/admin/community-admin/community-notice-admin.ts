/**
 * 커뮤니티 피드 공지 (설계 §F-5-2 · M10) — 서버 공용 상수·검증. 공지 = community_posts(origin_kind='admin', is_notice).
 */
/**
 * 관리자 글 작성자 표시 이름(DB `display_author_name` 저장값)의 문구 키 — 저장값은 한국어 문구 그대로(「DIBAY 운영팀」).
 * 어드민 감사 7단계 S7: 코드 안 한국어 대신 키로 두고 서버가 저장할 때 `translate("ko", key)` 로 채운다.
 */
export const COMMUNITY_NOTICE_AUTHOR_NAME_KEY = "admin_community_kit_ops_team" as const;

/**
 * 공지 작성 때 고정 사유를 안 보냈을 때 DB(pin_reason)에 저장하는 언어 무관 코드값 — 화면은 `communityPinReasonLabelKey` 로 문구 키를 고른다
 * (코드 안 한국어 금지 · 3단계 재감사 11).
 */
export const COMMUNITY_NOTICE_PIN_REASON_CODE = "notice_pin";
/** 운영 DB pin_reason 값 있는 행 0건(2026-12-02 읽기 조회) — 예전 한국어 기본값 호환 불필요 */
export function isCommunityNoticePinReasonCode(reason: string | null | undefined): boolean {
  return String(reason ?? "").trim() === COMMUNITY_NOTICE_PIN_REASON_CODE;
}

export const COMMUNITY_NOTICE_LIST_SELECT =
  "id, user_id, origin_kind, display_author_name, title, summary, status, topic_id, topic_slug, " +
  "is_notice, notice_starts_at, notice_ends_at, pinned_at, pinned_until, pinned_by, pin_scope, pin_rank, pin_reason, " +
  "view_count, comment_count, created_at, published_at, updated_at";

function toIsoOrNull(raw: unknown): { ok: true; value: string | null } | { ok: false } {
  if (raw === undefined || raw === null || raw === "") return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false };
  const t = Date.parse(raw);
  if (Number.isNaN(t)) return { ok: false };
  return { ok: true, value: new Date(t).toISOString() };
}

/** PHT 입력은 화면에서 ISO(UTC)로 바꿔 보낸다. 종료는 시작 이후여야 한다. */
export function parseNoticeWindow(
  startsRaw: unknown,
  endsRaw: unknown
): { ok: true; startsAt: string | null; endsAt: string | null } | { ok: false; error: string } {
  const s = toIsoOrNull(startsRaw);
  if (!s.ok) return { ok: false, error: "invalid_starts_at" };
  const e = toIsoOrNull(endsRaw);
  if (!e.ok) return { ok: false, error: "invalid_ends_at" };
  if (s.value && e.value && Date.parse(e.value) <= Date.parse(s.value)) {
    return { ok: false, error: "invalid_notice_window" };
  }
  return { ok: true, startsAt: s.value, endsAt: e.value };
}
