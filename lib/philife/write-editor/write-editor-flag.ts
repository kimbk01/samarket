/**
 * 커뮤니티 글쓰기 편집기 플래그 — 서버 env `COMMUNITY_WYSIWYG_EDITOR`.
 * - `off`   : 모두 기존 편집기
 * - `admin` : (기본값) 관리자 계정이 글쓰기 화면에서 직접 켤 때만 새 편집기 — 일반 회원 비노출
 * - `on`    : 모두 새 편집기 (Owner 공개 승인 후에만 설정)
 */
export type CommunityWriteEditorRollout = "off" | "admin" | "on";

export function resolveCommunityWriteEditorRollout(raw: string | undefined | null): CommunityWriteEditorRollout {
  const v = (raw ?? "").trim().toLowerCase();
  if (v === "on" || v === "off") return v;
  return "admin";
}

/**
 * 실제 적용 값 — 어드민 스위치(피드·글쓰기 설정 › 편집기, `admin_settings.community_feed_ops.write_editor_rollout`) + env.
 * 우선순위 (정보 공유 6단계 F7):
 *  1) env `off` = 비상 차단 — 어드민 값과 상관없이 모두 기존 편집기
 *  2) env `on`  = 강제 공개 — 어드민 값과 상관없이 모두 새 편집기
 *  3) 그 외(env 없음·`admin`) = 어드민 스위치 값, 저장된 값이 없으면 `admin`(예전 기본값)
 * `(main)` 레이아웃은 env 만 보고 `on`·`off` 일 때만 바로 확정하고, 나머지는 `/api/philife/write-editor-mode` 가 이 함수로 정한다.
 */
export function resolveEffectiveCommunityWriteEditorRollout(
  envRaw: string | undefined | null,
  adminValue: unknown
): CommunityWriteEditorRollout {
  const env = resolveCommunityWriteEditorRollout(envRaw);
  if (env === "off" || env === "on") return env;
  if (adminValue === "off" || adminValue === "on" || adminValue === "admin") return adminValue;
  return "admin";
}

/** 관리자 검증용 기기별 선택(localStorage) */
export const COMMUNITY_WRITE_EDITOR_OPT_IN_KEY = "dibay:philife-write-editor";
