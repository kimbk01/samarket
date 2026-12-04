/**
 * 게시물 「번역 보기」 문구 (정보 공유 글 · 마켓 글) — 레거시 앱과 같은 이름: 번역 보기 / 원문 보기.
 * 계약: `lib/post-translation/post-translation-contract.ts` · 설계 docs/audit/post-auto-translation-design-2026-12-04.md
 */
export const postTranslationMessages = {
  ko: {
    post_translation_see_translation_btn: "번역 보기",
    post_translation_see_original_btn: "원문 보기",
    post_translation_retry_btn: "다시 시도",
    post_translation_loading: "번역 중…",
    post_translation_from_ko: "한국어에서 번역됨",
    post_translation_from_en: "영어에서 번역됨",
    post_translation_from_other: "다른 언어에서 번역됨",
    post_translation_failed_error: "번역하지 못했어요",
    post_translation_busy_error: "잠시 기다려 주세요",
    post_translation_daily_limit_error: "오늘 번역할 수 있는 횟수를 다 썼어요. 내일 다시 이용해 주세요",
    post_translation_unavailable_error: "지금은 번역할 수 없어요",
  },
  en: {
    post_translation_see_translation_btn: "See translation",
    post_translation_see_original_btn: "See original",
    post_translation_retry_btn: "Try again",
    post_translation_loading: "Translating…",
    post_translation_from_ko: "Translated from Korean",
    post_translation_from_en: "Translated from English",
    post_translation_from_other: "Translated from another language",
    post_translation_failed_error: "Couldn't translate",
    post_translation_busy_error: "Please wait a moment",
    post_translation_daily_limit_error: "You've reached today's translation limit. Try again tomorrow",
    post_translation_unavailable_error: "Translation isn't available right now",
  },
} as const;
