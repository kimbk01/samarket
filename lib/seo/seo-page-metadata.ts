import "server-only";

import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { APP_LANGUAGE_COOKIE } from "@/lib/i18n/config";
import { resolveServerInitialLanguage } from "@/lib/i18n/language-preference";
import type { MessageKey } from "@/lib/i18n/messages";
import { safeTranslate } from "@/lib/i18n/safe-translate";
import { APP_PRODUCT_DISPLAY_NAME } from "@/lib/brand/app-display-name";
import { DIBAY_PUBLIC_WEB_ORIGIN } from "@/lib/seo/public-web-origin";

/**
 * 공개 목록 화면(홈·라운지·마켓) 제목·설명 — 앱 이름 한 단어 대신 검색어가 들어간 제목 (Owner 2026-12-03 구글 상위 노출 1단계).
 * 요청 언어(쿠키·기기 언어)를 따른다. 한국어 검색어 전용 화면은 `/ko/{slug}` 키워드 안내 화면이 맡는다.
 */
export async function buildSeoListPageMetadata(titleKey: MessageKey, path: string): Promise<Metadata> {
  const [h, jar] = await Promise.all([headers(), cookies()]);
  const lang = resolveServerInitialLanguage({
    cookieValue: jar.get(APP_LANGUAGE_COOKIE)?.value ?? null,
    acceptLanguage: h.get("accept-language"),
  });
  const title = safeTranslate(lang, titleKey);
  const description = safeTranslate(lang, "seo_page_default_desc");
  const url = `${DIBAY_PUBLIC_WEB_ORIGIN}${path}`;
  return {
    title,
    description,
    /** 공유 미리보기도 같은 제목·설명·주소 — 루트 기본값(「dibaY marketplace」)을 덮는다 (검색 감사 F4) */
    openGraph: { type: "website", siteName: APP_PRODUCT_DISPLAY_NAME, title, description, url },
    twitter: { card: "summary", title, description },
    /** 검색 대표 주소 — 옛 운영 주소로 열려도 구글은 dibay.app 으로 색인 (도메인 연결 1단계) */
    alternates: { canonical: url },
  };
}
