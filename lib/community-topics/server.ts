import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { isMissingDbColumnError } from "@/lib/community-feed/supabase-column-error";
import { parseCommunityTopicFeedSortMode } from "@/lib/community-feed/feed-sort-mode";
import { normalizeCommunityFeedListSkin } from "@/lib/community-feed/topic-feed-skin";

/** 관리자 목록용 — 신규 섹션 연동 주제 */
export type CommunityTopicAdminRow = {
  id: string;
  section_id: string;
  section_slug: string | null;
  section_name: string | null;
  name: string;
  name_en: string | null;
  slug: string;
  icon: string | null;
  color: string | null;
  sort_order: number;
  is_active: boolean;
  is_visible: boolean;
  is_feed_sort: boolean;
  /** is_feed_sort 일 때: popular=조회, recommended=랭킹+하위정렬 */
  feed_sort_mode: "popular" | "recommended" | null;
  allow_question: boolean;
  feed_list_skin: ReturnType<typeof normalizeCommunityFeedListSkin>;
  /** 행 버전 — 관리자 저장·삭제의 `expectedUpdatedAt`(409 · 정보 공유 설계 §4-5 E9). 칸이 없으면 null */
  updated_at: string | null;
};

const ADMIN_TOPICS_SELECT_WITH_SKIN =
  "id, section_id, name, name_en, slug, icon, color, sort_order, is_active, is_visible, is_feed_sort, feed_sort_mode, allow_question, feed_list_skin, updated_at, community_sections ( slug, name )";
const ADMIN_TOPICS_SELECT_NO_SKIN =
  "id, section_id, name, name_en, slug, icon, color, sort_order, is_active, is_visible, is_feed_sort, feed_sort_mode, allow_question, updated_at, community_sections ( slug, name )";

export async function listAllCommunityTopicsForAdmin(): Promise<CommunityTopicAdminRow[]> {
  return (await loadAllCommunityTopicsForAdmin()).rows;
}

/**
 * 관리자 화면용 — 조회 실패를 빈 목록과 구분한다 (`error` 코드). 기존 `listAllCommunityTopicsForAdmin` 은 rows 만.
 */
export async function loadAllCommunityTopicsForAdmin(): Promise<{ rows: CommunityTopicAdminRow[]; error: string | null }> {
  try {
    const sb = getSupabaseServer();
    const a1 = await sb
      .from("community_topics")
      .select(ADMIN_TOPICS_SELECT_WITH_SKIN)
      .order("sort_order", { ascending: true });
    let adminRows: unknown = a1.data;
    let error = a1.error;
    if (error && isMissingDbColumnError(error, "name_en")) {
      const aEn = await sb
        .from("community_topics")
        .select(
          "id, section_id, name, slug, icon, color, sort_order, is_active, is_visible, is_feed_sort, feed_sort_mode, allow_question, feed_list_skin, updated_at, community_sections ( slug, name )"
        )
        .order("sort_order", { ascending: true });
      adminRows = aEn.data;
      error = aEn.error;
    }
    if (error && isMissingDbColumnError(error, "feed_sort_mode")) {
      const sel =
        "id, section_id, name, slug, icon, color, sort_order, is_active, is_visible, is_feed_sort, allow_question, feed_list_skin, updated_at, community_sections ( slug, name )";
      const a0 = await sb.from("community_topics").select(sel).order("sort_order", { ascending: true });
      adminRows = a0.data;
      error = a0.error;
    } else if (error && isMissingDbColumnError(error, "feed_list_skin")) {
      const a2 = await sb
        .from("community_topics")
        .select(ADMIN_TOPICS_SELECT_NO_SKIN)
        .order("sort_order", { ascending: true });
      adminRows = a2.data;
      error = a2.error;
    }
    if (error || !Array.isArray(adminRows)) return { rows: [], error: "load_failed" };
    const rows = (adminRows as Record<string, unknown>[]).map((r) => {
      const sec = r.community_sections as { slug?: string; name?: string } | null;
      return {
        id: String(r.id),
        section_id: String(r.section_id ?? ""),
        section_slug: sec?.slug ?? null,
        section_name: sec?.name ?? null,
        name: String(r.name ?? ""),
        name_en: r.name_en != null && String(r.name_en).trim() ? String(r.name_en) : null,
        slug: String(r.slug ?? ""),
        icon: r.icon != null ? String(r.icon) : null,
        color: r.color != null ? String(r.color) : null,
        sort_order: Number(r.sort_order ?? 0),
        is_active: !!r.is_active,
        is_visible: !!r.is_visible,
        is_feed_sort: !!r.is_feed_sort,
        feed_sort_mode: parseCommunityTopicFeedSortMode(r.feed_sort_mode),
        allow_question: !!r.allow_question,
        feed_list_skin: normalizeCommunityFeedListSkin(r.feed_list_skin),
        updated_at: typeof r.updated_at === "string" && r.updated_at ? r.updated_at : null,
      };
    });
    return { rows, error: null };
  } catch {
    return { rows: [], error: "load_failed" };
  }
}
