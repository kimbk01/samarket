import "server-only";

import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { APP_LANGUAGE_COOKIE } from "@/lib/i18n/config";
import { resolveServerInitialLanguage } from "@/lib/i18n/language-preference";
import type { MessageKey } from "@/lib/i18n/messages";
import { safeTranslate } from "@/lib/i18n/safe-translate";

/**
 * 공개 목록 화면(홈·라운지·마켓) 제목·설명 — 앱 이름 한 단어 대신 검색어가 들어간 제목 (Owner 2026-12-03 구글 상위 노출 1단계).
 * 요청 언어(쿠키·기기 언어)를 따른다. 한국어 검색어 전용 화면은 `/ko/{slug}` 키워드 안내 화면이 맡는다.
 */
export async function buildSeoListPageMetadata(titleKey: MessageKey): Promise<Metadata> {
  const [h, jar] = await Promise.all([headers(), cookies()]);
  const lang = resolveServerInitialLanguage({
    cookieValue: jar.get(APP_LANGUAGE_COOKIE)?.value ?? null,
    acceptLanguage: h.get("accept-language"),
  });
  return {
    title: safeTranslate(lang, titleKey),
    description: safeTranslate(lang, "seo_page_default_desc"),
  };
}
