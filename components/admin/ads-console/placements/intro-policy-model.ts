/**
 * 자리·순서 › 앱 인트로 전체 설정 — 화면 없이 시험할 수 있는 계산 (`IntroPolicyPanel.tsx`).
 * 저장 API·권한 경로는 기존 인트로 목록(`LaunchIntroListPanel`)과 같다.
 */
import { LAUNCH_INTRO_POOL_API } from "@/components/admin/launch-intro/launch-intro-pool-client";
import type { MessageKey } from "@/lib/i18n/messages";
import type { LaunchIntroPoolPolicy } from "@/lib/launch-intro/pool";

/** 저장 권한 판정 경로 — 서버 가드(접근표 `/admin/platform-promotion/intro` · ads)와 같은 키 */
export const INTRO_POLICY_ACCESS_PATH = "/admin/platform-promotion/intro";
export const INTRO_POLICY_PUT_URL = `${LAUNCH_INTRO_POOL_API}/policy`;

export const INTRO_POLICY_FIELDS: readonly { field: keyof LaunchIntroPoolPolicy; labelKey: MessageKey }[] = [
  { field: "enabled", labelKey: "admin_launch_intro_v3_policy_enabled" },
  { field: "showOnOsRestore", labelKey: "admin_launch_intro_v3_policy_os_restore" },
];

/** 한 칸만 바꾼 전체 설정 + 읽은 판(다른 관리자가 먼저 바꿨으면 서버 409) */
export function introPolicyPutBody(
  policy: LaunchIntroPoolPolicy,
  field: keyof LaunchIntroPoolPolicy,
  next: boolean,
  revision: string | null
): { policy: LaunchIntroPoolPolicy; expectedRevision: string | null } {
  return { policy: { ...policy, [field]: next }, expectedRevision: revision };
}
