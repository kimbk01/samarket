/**
 * 어드민 API 가 감사·운영 기록에 남기는 문구 — 단일 정의 (재감사 v2 §6-12).
 * 서버 문구 = 요청 언어(`docs/i18n-ssot.md` §2: 쿠키 → Accept-Language). 요청 밖이면 ko.
 * route 안에 한국어 문자열을 두지 않는다 — `app-api-server-hangul-zero.test.ts` 가 0 으로 강제.
 */
import { resolveRequestAppLanguageOr } from "@/lib/i18n/request-app-language";
import { translateBy } from "@/lib/i18n/translate-by";
import type { MessageKey } from "@/lib/i18n/messages";

export type AdminAuditNoteKey = Extract<MessageKey, `admin_audit_note_${string}`>;

export async function adminAuditNote(
  key: AdminAuditNoteKey,
  vars?: Record<string, unknown>
): Promise<string> {
  const language = await resolveRequestAppLanguageOr("ko");
  return translateBy(language, key, vars);
}
