import type { AppLanguageCode } from "@/lib/i18n/config";

/**
 * 언어로 값을 고르는 단일 정의 (재감사 v2 §6-12 — 화면 코드의 `language === "en" ? … : …` 삼항을 여기로 모은다).
 * 화면 문구는 이 함수가 아니라 `t("키")` 로 쓴다. 이 함수는 서버·DB 가 이미 두 언어로 준 값(`labelKo`·`labelEn`)을 고를 때만 쓴다.
 */

/** 알 수 없는 값을 지원 언어 코드로 — 영어가 아니면 한국어. */
export function appLanguageOf(value: unknown): AppLanguageCode {
  return value === "en" ? "en" : "ko";
}

/** 서버·DB 가 준 두 언어 값 중 화면 언어 쪽. */
export function pickByLanguage<T>(language: unknown, ko: T, en: T): T {
  return appLanguageOf(language) === "en" ? en : ko;
}

/** 날짜·숫자 형식용 로캘 태그. */
export function appLocaleTag(language: unknown): "en-US" | "ko-KR" {
  return appLanguageOf(language) === "en" ? "en-US" : "ko-KR";
}
