import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { normalizeFeedSlug } from "@/lib/community-feed/constants";
import { parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { clearInfoShareAppCaches } from "@/lib/community-feed/info-share-app-cache.server";
import { getPhilifeNeighborhoodSectionResolvedServer } from "@/lib/community-feed/philife-neighborhood-section";
import { SECTION_USED_BY_FEED_ERROR, sectionChangeBlockedByFeed } from "@/lib/community-feed/section-feed-dependency";
import type { SupabaseClient } from "@supabase/supabase-js";
import { internalErrorResponse, serviceErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 409(다른 관리자 선처리 · 정보 공유 설계 §4-5 E9) — 화면이 읽은 행의 `updated_at` 을 `expectedUpdatedAt` 으로 받으면
 * 저장·삭제를 `.eq("updated_at", expected)` 조건부로 한 번에 처리하고, 0행이면 409 `stale`.
 * 버전 칸은 운영 트리거 `community_sections_updated_at` 이 UPDATE 때 갱신한다.
 */
function readExpectedUpdatedAt(body: Record<string, unknown> | null | undefined): string | null {
  const raw = body?.expectedUpdatedAt ?? body?.expected_updated_at;
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

const staleResponse = () => NextResponse.json({ ok: false, error: "stale" }, { status: 409 });

/** 앱 피드가 쓰는 섹션 slug 후보 — 관리자 경로라 설정을 DB 에서 직접 읽는다 (정보 공유 6단계 F4) */
async function feedSectionSlugs(sb: SupabaseClient): Promise<string[]> {
  const r = await getPhilifeNeighborhoodSectionResolvedServer(sb, undefined, { fresh: true });
  return [r.slug, r.topicsAdminCandidateSlug ?? ""].filter(Boolean);
}

const usedByFeedResponse = () =>
  NextResponse.json({ ok: false, error: SECTION_USED_BY_FEED_ERROR }, { status: 409 });

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const gate = await requireCommunityAdmin("content");
  if (!gate.ok) return gate.response;
  const { id } = await ctx.params;
  const sid = id?.trim();
  if (!sid) return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });

  let body: { name?: string; slug?: string; sort_order?: number; is_active?: boolean; expectedUpdatedAt?: string | null };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const expectedUpdatedAt = readExpectedUpdatedAt(body as Record<string, unknown>);

  const patch: Record<string, unknown> = {};
  if (body.name != null) {
    const n = String(body.name).trim();
    if (!n) return NextResponse.json({ ok: false, error: "invalid_name" }, { status: 400 });
    patch.name = n;
  }
  let newSlug: string | undefined;
  if (body.slug != null) {
    newSlug = normalizeFeedSlug(body.slug);
    if (!newSlug || newSlug.length < 2) {
      return NextResponse.json({ ok: false, error: "invalid_slug" }, { status: 400 });
    }
    patch.slug = newSlug;
  }
  if (typeof body.sort_order === "number") patch.sort_order = body.sort_order;
  if (typeof body.is_active === "boolean") patch.is_active = body.is_active;

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ ok: false, error: "no_fields" }, { status: 400 });
  }

  try {
    const sb = getSupabaseServer();
    const { data: before } = await sb.from("community_sections").select("id, name, slug, sort_order, is_active").eq("id", sid).maybeSingle();
    /** 섹션 보호 (F4) — 앱 피드가 쓰는 섹션은 slug 변경·끄기 금지 */
    if (
      before &&
      ("slug" in patch || patch.is_active === false) &&
      sectionChangeBlockedByFeed({
        currentSlug: (before as { slug?: string }).slug,
        feedSectionSlugs: await feedSectionSlugs(sb as SupabaseClient),
        nextSlug: newSlug ?? null,
        nextActive: typeof patch.is_active === "boolean" ? (patch.is_active as boolean) : null,
      })
    ) {
      return usedByFeedResponse();
    }
    // 조건부 UPDATE — 화면 버전이 왔으면 같은 버전일 때만 바꾼다 (읽고 비교만 하지 않는다).
    let q = sb.from("community_sections").update(patch).eq("id", sid);
    if (expectedUpdatedAt) q = q.eq("updated_at", expectedUpdatedAt);
    const { data, error } = await q.select("id, name, slug, sort_order, is_active, updated_at").maybeSingle();
    if (error) {
      if (error.code === "23505") {
        return NextResponse.json({ ok: false, error: "slug_duplicate" }, { status: 409 });
      }
      return internalErrorResponse("save_failed", "[/api/admin/community/sections/[id] PATCH]", error);
    }
    if (!data) {
      if (expectedUpdatedAt && before) return staleResponse();
      return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    }

    const oldSlug = (before as { slug?: string } | null)?.slug;
    if (newSlug && oldSlug && newSlug !== oldSlug) {
      await sb.from("community_posts").update({ section_slug: newSlug }).eq("section_id", sid);
    }

    const beforeRow = (before ?? null) as Record<string, unknown> | null;
    const afterRow = data as Record<string, unknown>;
    const audit = await appendCommunityAdminAudit(sb, req, {
      actorId: gate.userId,
      targetType: "community_section",
      targetId: sid,
      action: "community_section.update",
      before: beforeRow ? Object.fromEntries(Object.keys(patch).map((k) => [k, beforeRow[k] ?? null])) : null,
      after: Object.fromEntries(Object.keys(patch).map((k) => [k, afterRow[k] ?? null])),
    });
    const app_cache = clearInfoShareAppCaches();
    return NextResponse.json({ ok: true, section: data, app_cache, ...(audit.ok ? {} : { audit_warning: "audit_failed" }) });
  } catch (e) {
    return serviceErrorResponse((e as Error).message, 503, "save_failed", "[/api/admin/community/sections/[id] PATCH]");
  }
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const gate = await requireCommunityAdmin("content");
  if (!gate.ok) return gate.response;
  const { id } = await ctx.params;
  const sid = id?.trim();
  if (!sid) return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });
  // 삭제 = L1(communityTaxonomyDelete · CTA 표준 §C-0-2 · 정보 공유 설계 §5-4 E8) — 사유는 선택, 오면 감사 기록에 남긴다.
  // 글이 있으면 삭제하지 않는다(아래 `section_has_posts`).
  const delBody = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const reason = parseAdminReason(delBody.reason);
  const expectedUpdatedAt = readExpectedUpdatedAt(delBody);

  try {
    const sb = getSupabaseServer();
    // 글·주제가 있으면 지우지 않는다 — 주제는 section_id ON DELETE CASCADE 라 지우면 주제가 감사 기록 없이 함께 사라진다.
    // 개수 조회가 실패하면 0 으로 보지 않고 멈춘다 (최종 점검 2026-12-03).
    const [postCnt, topicCnt] = await Promise.all([
      sb.from("community_posts").select("id", { count: "exact", head: true }).eq("section_id", sid),
      sb.from("community_topics").select("id", { count: "exact", head: true }).eq("section_id", sid),
    ]);
    if (postCnt.error || topicCnt.error) {
      return NextResponse.json({ ok: false, error: "count_failed" }, { status: 500 });
    }
    if ((postCnt.count ?? 0) > 0) {
      return NextResponse.json(
        { ok: false, error: "section_has_posts", count: postCnt.count },
        { status: 409 }
      );
    }
    if ((topicCnt.count ?? 0) > 0) {
      return NextResponse.json(
        { ok: false, error: "section_has_topics", count: topicCnt.count },
        { status: 409 }
      );
    }
    const { data: beforeDel } = await sb
      .from("community_sections")
      .select("id, name, slug, sort_order, is_active")
      .eq("id", sid)
      .maybeSingle();
    if (
      beforeDel &&
      sectionChangeBlockedByFeed({
        currentSlug: (beforeDel as { slug?: string }).slug,
        feedSectionSlugs: await feedSectionSlugs(sb as SupabaseClient),
        deleting: true,
      })
    ) {
      return usedByFeedResponse();
    }
    if (expectedUpdatedAt) {
      // 조건부 DELETE — 화면이 읽은 버전일 때만 지운다. 0행이면 다른 관리자가 먼저 바꿨거나 지웠다.
      const { data: deleted, error } = await sb
        .from("community_sections")
        .delete()
        .eq("id", sid)
        .eq("updated_at", expectedUpdatedAt)
        .select("id");
      if (error) return internalErrorResponse("save_failed", "[/api/admin/community/sections/[id] DELETE]", error);
      if (!Array.isArray(deleted) || deleted.length === 0) {
        if (beforeDel) return staleResponse();
        return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
      }
    } else {
      const { data: deleted, error } = await sb.from("community_sections").delete().eq("id", sid).select("id");
      if (error) return internalErrorResponse("save_failed", "[/api/admin/community/sections/[id] DELETE]", error);
      if (!Array.isArray(deleted) || deleted.length === 0) {
        return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
      }
    }
    const audit = await appendCommunityAdminAudit(sb, req, {
      actorId: gate.userId,
      targetType: "community_section",
      targetId: sid,
      action: "community_section.delete",
      reason,
      before: (beforeDel ?? null) as Record<string, unknown> | null,
      after: null,
    });
    const app_cache = clearInfoShareAppCaches();
    return NextResponse.json({ ok: true, app_cache, ...(audit.ok ? {} : { audit_warning: "audit_failed" }) });
  } catch (e) {
    return serviceErrorResponse((e as Error).message, 503, "save_failed", "[/api/admin/community/sections/[id] DELETE]");
  }
}
