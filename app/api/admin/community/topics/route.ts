import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { loadAllCommunityTopicsForAdmin } from "@/lib/community-topics/server";
import {
  adminTopicCreateSortMetadata,
  assertAdminTopicSlugNotSortSlot,
} from "@/lib/community-feed/admin-topic-sort-metadata-contract";
import { normalizeFeedSlug } from "@/lib/community-feed/constants";
import { isMissingDbColumnError } from "@/lib/community-feed/supabase-column-error";
import { isCommunityFeedListSkin, normalizeCommunityFeedListSkin } from "@/lib/community-feed/topic-feed-skin";
import { clearInfoShareAppCaches } from "@/lib/community-feed/info-share-app-cache.server";
import { ADMIN_NAME_EN_REQUIRED_ERROR, adminNameEnViolation } from "@/lib/i18n/admin-name-en-contract";
import { internalErrorResponse, serviceErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const gate = await requireCommunityAdmin("content");
  if (!gate.ok) return gate.response;
  // 조회 실패를 빈 목록(ok)으로 숨기지 않는다 — 화면이 오류 상태를 보인다
  const { rows: topics, error } = await loadAllCommunityTopicsForAdmin();
  if (error) return NextResponse.json({ ok: false, error }, { status: 500 });
  return NextResponse.json({ ok: true, topics });
}

export async function POST(req: NextRequest) {
  const gate = await requireCommunityAdmin("content");
  if (!gate.ok) return gate.response;

  let body: {
    section_id?: string;
    name?: string;
    name_en?: string | null;
    slug?: string;
    sort_order?: number;
    is_active?: boolean;
    is_visible?: boolean;
    is_feed_sort?: boolean;
    feed_sort_mode?: string | null;
    allow_question?: boolean;
    color?: string | null;
    icon?: string | null;
    feed_list_skin?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const section_id = String(body.section_id ?? "").trim();
  const name = String(body.name ?? "").trim();
  const name_en =
    body.name_en != null && String(body.name_en).trim() ? String(body.name_en).trim().slice(0, 120) : null;
  const slug = normalizeFeedSlug(body.slug || body.name || "");
  if (!section_id) return NextResponse.json({ ok: false, error: "section_id_required" }, { status: 400 });
  if (!name) return NextResponse.json({ ok: false, error: "name_required" }, { status: 400 });
  /** 언어 SSOT S7 — 고객 화면 이름은 ko·en 둘 다 필수 */
  if (adminNameEnViolation({ creating: true, next: { name, nameEn: name_en } })) {
    return NextResponse.json({ ok: false, error: ADMIN_NAME_EN_REQUIRED_ERROR }, { status: 400 });
  }
  if (!slug || slug.length < 2) return NextResponse.json({ ok: false, error: "invalid_slug" }, { status: 400 });
  const slugGate = assertAdminTopicSlugNotSortSlot(slug);
  if (!slugGate.ok) {
    return NextResponse.json({ ok: false, error: slugGate.error }, { status: 400 });
  }

  const sort_order = typeof body.sort_order === "number" ? body.sort_order : 0;
  const is_active = body.is_active !== false;
  const is_visible = body.is_visible !== false;
  /** Community Nav SSOT — Admin Topics create never writes legacy sort-slot metadata */
  const { is_feed_sort, feed_sort_mode } = adminTopicCreateSortMetadata();
  /** 질문 허용은 켠 경우에만 (정보 공유 6단계 F1 — 예전에는 새 주제가 무조건 켜짐) */
  const allow_question = body.allow_question === true;
  const color = body.color != null && String(body.color).trim() ? String(body.color).trim().slice(0, 32) : null;
  const icon = body.icon != null && String(body.icon).trim() ? String(body.icon).trim().slice(0, 64) : null;
  const feed_list_skin = isCommunityFeedListSkin(body.feed_list_skin)
    ? body.feed_list_skin
    : normalizeCommunityFeedListSkin(body.feed_list_skin);

  /**
   * 저장 후 다시 읽는 칸 — `name_en` 포함 (감사 기록 「만든 값」·응답에 영어 이름이 남게, Owner 「감사 기록 영어 이름 결함 수정」 2026-11-12).
   * `name_en` 칸이 없는 DB 로 되돌아가는 경로만 `selectWithSkinNoEn`.
   */
  const selectWithSkinNoEn =
    "id, section_id, name, slug, icon, color, sort_order, is_active, is_visible, is_feed_sort, feed_sort_mode, allow_question, feed_list_skin";
  const selectWithSkin =
    "id, section_id, name, name_en, slug, icon, color, sort_order, is_active, is_visible, is_feed_sort, feed_sort_mode, allow_question, feed_list_skin";
  const selectNoSkin =
    "id, section_id, name, name_en, slug, icon, color, sort_order, is_active, is_visible, is_feed_sort, feed_sort_mode, allow_question";
  const baseRow = {
    section_id,
    name,
    name_en,
    slug,
    sort_order,
    is_active,
    is_visible,
    is_feed_sort,
    feed_sort_mode,
    allow_question,
    color,
    icon,
  };

  try {
    const sb = getSupabaseServer();
    let { data, error } = await sb
      .from("community_topics")
      .insert({ ...baseRow, feed_list_skin })
      .select(selectWithSkin)
      .single();
    if (error && isMissingDbColumnError(error, "name_en")) {
      const sub = { ...baseRow, feed_list_skin } as Record<string, unknown>;
      delete sub.name_en;
      const rEn = await sb.from("community_topics").insert(sub).select(selectWithSkinNoEn).single();
      data = rEn.data as typeof data;
      error = rEn.error;
    }
    if (error && isMissingDbColumnError(error, "feed_sort_mode")) {
      const sub = { ...baseRow, feed_list_skin } as Record<string, unknown>;
      delete sub.feed_sort_mode;
      delete sub.name_en;
      const r0 = await sb
        .from("community_topics")
        .insert(sub)
        .select(
          "id, section_id, name, slug, icon, color, sort_order, is_active, is_visible, is_feed_sort, allow_question, feed_list_skin"
        )
        .single();
      data = r0.data as typeof data;
      error = r0.error;
      if (data && typeof data === "object" && "feed_sort_mode" in baseRow) {
        data = { ...data, feed_sort_mode: baseRow.feed_sort_mode } as typeof data;
      }
    }
    if (error && isMissingDbColumnError(error, "feed_list_skin")) {
      const retry = await sb.from("community_topics").insert(baseRow).select(selectNoSkin).single();
      data = retry.data as typeof data;
      error = retry.error;
      if (data && typeof data === "object") {
        data = { ...data, feed_list_skin, feed_sort_mode: baseRow.feed_sort_mode } as typeof data;
      }
    }
    if (error) {
      if (error.code === "23505") {
        return NextResponse.json({ ok: false, error: "slug_duplicate_in_section" }, { status: 409 });
      }
      return internalErrorResponse("save_failed", "[/api/admin/community/topics POST]", error);
    }
    const created = (data ?? null) as Record<string, unknown> | null;
    const audit = await appendCommunityAdminAudit(sb, req, {
      actorId: gate.userId,
      targetType: "community_topic",
      targetId: String(created?.id ?? slug),
      action: "community_topic.create",
      before: null,
      after: created,
    });
    /** 앱 캐시 비우기 결과 — 화면 배너 「앱 반영 완료」 판정 (정보 공유 6단계 F6) */
    const app_cache = clearInfoShareAppCaches();
    return NextResponse.json({ ok: true, topic: data, app_cache, ...(audit.ok ? {} : { audit_warning: "audit_failed" }) });
  } catch (e) {
    return serviceErrorResponse((e as Error).message, 503, "save_failed", "[/api/admin/community/topics POST]");
  }
}
