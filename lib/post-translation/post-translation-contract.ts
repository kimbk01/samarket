/**
 * 게시물 「번역 보기」 계약 — 단일 정의 (정보 공유 글 · 마켓 글).
 * 설계: docs/audit/post-auto-translation-design-2026-12-04.md (Owner 「Haiku 5.5로 버튼 번역 구현 진행해」 2026-12-04).
 *
 * - 레거시 앱(인스타그램·페이스북·텔레그램·X)과 같은 구조: 글의 원래 언어가 화면 언어와 다를 때만 버튼이 보이고,
 *   누르면 **화면 언어**(= 내정보에서 고른 언어, 없으면 기기 첫 언어 — `docs/i18n-ssot.md` §2)로 번역한다.
 * - 목표 언어는 계약된 두 언어(ko·en)뿐. 원래 언어는 ko·en·other 세 값만 쓴다(다른 언어 코드는 쓰지 않는다 — SSOT §1).
 * - 번역은 서버가 처음 1번 하고 저장(`post_translations`), 같은 글·같은 언어의 다음 요청은 저장본을 준다.
 */
import type { AppLanguageCode } from "@/lib/i18n/config";
import type { ImportedContentBlock } from "@/lib/community/imported-content-blocks";

export type PostTranslationDomain = "community" | "trade";
export type PostTranslationTargetLang = Extract<AppLanguageCode, "ko" | "en">;
/** 글의 원래 언어 — 한국어·영어 외(따갈로그어 등)는 모두 other */
export type PostSourceLang = "ko" | "en" | "other";

export const POST_TRANSLATION_DOMAINS: readonly PostTranslationDomain[] = [
  "community",
  "trade",
];
export const POST_TRANSLATION_TARGET_LANGS: readonly PostTranslationTargetLang[] =
  ["ko", "en"];

/** 번역 모델 — Owner 결정 2026-12-04 (Claude Haiku 5.5) */
export const POST_TRANSLATION_MODEL = "claude-haiku-5-5";

/**
 * 원문 쪼개기·프롬프트 형식 버전. 바꾸면 원문 지문이 달라져 저장된 번역을 다시 만든다
 * (형식이 바뀐 번역을 예전 저장본으로 보여 주지 않기 위해).
 */
export const POST_TRANSLATION_FORMAT_VERSION = 1;

/**
 * 회원 1명이 지난 24시간에 새로 번역시킬 수 있는 수 — 저장본을 받는 것은 세지 않는다.
 * 운영 DB `post_translation_calls` 행 수로 센다(운영에 Redis 없음 — 서버마다 따로 세면 상한이 안 됨).
 */
export const POST_TRANSLATION_USER_DAILY_MODEL_CALLS = 30;
/** 회원 1명의 1분 요청 수(저장본 포함) — 연타 막기. enforceRateLimit(운영은 서버별 메모리)라 보조 장치일 뿐, 비용 상한은 아래 두 값 */
export const POST_TRANSLATION_USER_PER_MINUTE = 20;
/** 서비스 전체 지난 24시간 새 번역 상한 — 비용 안전장치(지금 규모 하루 새 글 약 6개). 같은 DB 표로 센다 */
export const POST_TRANSLATION_GLOBAL_DAILY_MODEL_CALLS = 2000;

/** API 응답 코드 — 화면 문구는 클라이언트 카탈로그가 정한다 (i18n SSOT §3-3) */
export type PostTranslationErrorCode =
  | "invalid_request"
  | "unauthorized"
  | "post_not_found"
  | "same_language"
  | "nothing_to_translate"
  | "rate_limited"
  | "daily_limit"
  /** 잠깐 쓸 수 없음(DB 읽기·기록 실패) — 그 글에서만 「다시 시도」 */
  | "translation_unavailable"
  /** 번역 서비스가 설정되지 않음(키 미등록 등) — 앱 실행 동안 버튼을 거둔다 */
  | "translation_not_configured"
  | "translation_failed";

/** 상세 화면이 원문 대신 그리는 번역 결과 */
export type PostTranslationPayload = {
  title: string;
  content: string;
  /** 정보 공유 서식 글만 — 원문과 같은 블록 구조(글자만 번역, 링크 주소·사진은 원문 그대로) */
  contentBlocks: ImportedContentBlock[] | null;
};

export type PostTranslationResponse =
  | {
      ok: true;
      sourceLang: PostSourceLang;
      targetLang: PostTranslationTargetLang;
      translation: PostTranslationPayload;
    }
  | { ok: false; code: PostTranslationErrorCode };

export function isPostTranslationDomain(
  v: unknown
): v is PostTranslationDomain {
  return (
    typeof v === "string" &&
    (POST_TRANSLATION_DOMAINS as readonly string[]).includes(v)
  );
}

export function isPostTranslationTargetLang(
  v: unknown
): v is PostTranslationTargetLang {
  return (
    typeof v === "string" &&
    (POST_TRANSLATION_TARGET_LANGS as readonly string[]).includes(v)
  );
}
