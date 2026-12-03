import type { MetadataRoute } from "next";
import { resolveShareSiteOrigin } from "@/lib/share/share-url";
import { buildSeoRobots } from "@/lib/seo/seo-site-index";

/** 검색 로봇 안내 — 정의는 `lib/seo/seo-site-index.ts` (Owner 2026-12-03 구글 상위 노출 1단계) */
export default function robots(): MetadataRoute.Robots {
  return buildSeoRobots(resolveShareSiteOrigin());
}
