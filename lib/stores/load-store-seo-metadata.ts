import {
  getApprovedStoreBySlug,
  STORE_SELECT_SEO,
} from "@/lib/stores/get-approved-store-by-slug";
import { storeAddressRecord } from "@/lib/stores/store-location-label";
import { formatAddress } from "@/lib/addresses/address-format";
import { isSampleStoreKind } from "@/lib/stores/store-public-menu-open";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { translate } from "@/lib/i18n/messages";
import { resolveRequestAppLanguageOr } from "@/lib/i18n/request-app-language";

export type StoreSeoMetadata = {
  title: string;
  description: string;
  canonicalSlug: string;
  ogImageUrl: string | null;
  /** 샘플(시범) 매장 — 검색 제외. 2026-12-04 운영: 보이는 매장 105곳 전부 sample(실제 매장 0) */
  isSample: boolean;
};

/**
 * `generateMetadata` 전용 — HTTP `/api/stores/:slug`·메뉴·meta 집계 없이 DB 1회.
 */
export async function loadStoreSeoMetadataBySlug(slug: string): Promise<StoreSeoMetadata | null> {
  const decoded = decodeURIComponent(slug || "").trim();
  if (!decoded) return null;

  const sb = tryGetSupabaseForStores();
  if (!sb) return null;

  const storeRes = await getApprovedStoreBySlug(sb, decoded, STORE_SELECT_SEO);
  if (storeRes.ok === false) return null;

  const s = storeRes.store;
  const lang = await resolveRequestAppLanguageOr("en");
  const title = String(s.store_name ?? translate(lang, "my_store_orders_store_fallback"));
  const descRaw = typeof s.description === "string" ? s.description.trim() : "";
  const region = formatAddress(storeAddressRecord(s), "area") ?? "";
  const description = (
    descRaw ||
    (region ? translate(lang, "store_seo_desc_region", { region }) : translate(lang, "store_seo_desc_default"))
  ).slice(0, 160);
  const ogImageUrl =
    typeof s.profile_image_url === "string" && s.profile_image_url.trim()
      ? s.profile_image_url.trim()
      : null;
  const canonicalSlug = String(s.slug ?? decoded);

  return { title, description, canonicalSlug, ogImageUrl, isSample: isSampleStoreKind(s.store_kind) };
}
