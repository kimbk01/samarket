import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import {
  applyAdminTopicPatchSortMetadata,
  assertAdminTopicSlugNotSortSlot,
} from "@/lib/community-feed/admin-topic-sort-metadata-contract";
import { normalizeFeedSlug } from "@/lib/community-feed/constants";
import { parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { isMissingDbColumnError } from "@/lib/community-feed/supabase-column-error";
import { isCommunityFeedListSkin, normalizeCommunityFeedListSkin } from "@/lib/community-feed/topic-feed-skin";
import { clearInfoShareAppCaches } from "@/lib/community-feed/info-share-app-cache.server";
import { ADMIN_NAME_EN_REQUIRED_ERROR, adminNameEnViolation } from "@/lib/i18n/admin-name-en-contract";
import { internalErrorResponse, serviceErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 409(다른 관리자 선처리 · 정보 공유 설계 §4-5 E9) — 화면이 읽은 행의 `updated_at` 을 `expectedUpdatedAt` 으로 받으면
 * 저장·삭제를 `.eq("updated_at", expected)` 조건부로 한 번에 처리하고, 0행이면 409 `stale`.
 */
function readExpectedUpdatedAt(body: Record<string, unknown> | null | undefined): string | null {
  const raw = body?.expectedUpdatedAt ?? body?.expected_updated_at;
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

const staleResponse = () => NextResponse.json({ ok: false, error: "stale" }, { status: 409 });

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const gate = await requireCommunityAdmin("content");
  if (!gate.ok) return gate.response;
  const { id } = await ctx.params;
  const tid = id?.trim();
  if (!tid) return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });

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
    expectedUpdatedAt?: string | null;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const expectedUpdatedAt = readExpectedUpdatedAt(body as Record<string, unknown>);

  const patch: Record<string, unknown> = {};
  if (body.section_id != null) {
    const sid = String(body.section_id).trim();
    if (!sid) return NextResponse.json({ ok: false, error: "invalid_section_id" }, { status: 400 });
    patch.section_id = sid;
  }
  if (body.name != null) {
    const n = String(body.name).trim();
    if (!n) return NextResponse.json({ ok: false, error: "invalid_name" }, { status: 400 });
    patch.name = n;
  }
  if (body.name_en !== undefined) {
    patch.name_en =
      body.name_en != null && String(body.name_en).trim() ? String(body.name_en).trim().slice(0, 120) : null;
  }
  let newSlug: string | undefined;
  if (body.slug != null) {
    newSlug = normalizeFeedSlug(body.slug);
    if (!newSlug || newSlug.length < 2) {
      return NextResponse.json({ ok: false, error: "invalid_slug" }, { status: 400 });
    }
    const slugGate = assertAdminTopicSlugNotSortSlot(newSlug);
    if (!slugGate.ok) {
      return NextResponse.json({ ok: false, error: slugGate.error }, { status: 400 });
    }
    patch.slug = newSlug;
  }
  if (typeof body.sort_order === "number") patch.sort_order = body.sort_order;
  if (typeof body.is_active === "boolean") patch.is_active = body.is_active;
  if (typeof body.is_visible === "boolean") patch.is_visible = body.is_visible;
  const sortMeta = applyAdminTopicPatchSortMetadata(body, patch);
  if (!sortMeta.ok) {
    return NextResponse.json({ ok: false, error: sortMeta.error }, { status: 400 });
  }
  if (typeof body.allow_question === "boolean") patch.allow_question = body.allow_question;
  if (body.color !== undefined) {
    patch.color =
      body.color != null && String(body.color).trim() ? String(body.color).trim().slice(0, 32) : null;
  }
  if (body.icon !== undefined) {
    patch.icon =
      body.icon != null && String(body.icon).trim() ? String(body.icon).trim().slice(0, 64) : null;
  }
  if (body.feed_list_skin !== undefined) {
    patch.feed_list_skin = isCommunityFeedListSkin(body.feed_list_skin)
      ? body.feed_list_skin
      : normalizeCommunityFeedListSkin(body.feed_list_skin);
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ ok: false, error: "no_fields" }, { status: 400 });
  }

  /**
   * 저장 후 다시 읽는 칸 — `name_en` 포함. 빠지면 감사 기록 「수정 후」 영어 이름이 null 로 남고 응답에도 영어 이름이 없다
   * (2026-11-12 운영 감사 기록 실측: 실제 값 「Life in the Philippines」 → 기록 null, Owner 「감사 기록 영어 이름 결함 수정」).
   */
  const selectWithSkin =
    "id, section_id, name, name_en, slug, icon, color, sort_order, is_active, is_visible, is_feed_sort, feed_sort_mode, allow_question, feed_list_skin, updated_at";
  const selectNoSkin =
    "id, section_id, name, name_en, slug, icon, color, sort_order, is_active, is_visible, is_feed_sort, feed_sort_mode, allow_question, updated_at";
  /** 버전 칸을 함께 전진시켜야 다음 저장의 조건부 UPDATE 가 의미를 가진다 (트리거에 기대지 않는다). */
  if (expectedUpdatedAt) patch.updated_at = new Date().toISOString();

  try {
    const sb = getSupabaseServer();
    const { data: before } = await sb.from("community_topics").select("*").eq("id", tid).maybeSingle();
    const beforeRow = (before ?? null) as Record<string, unknown> | null;
    /** 언어 SSOT S7 — 있던 영어 이름 비우기·영어 이름 없이 한국어 이름 바꾸기 거부 */
    if (
      beforeRow &&
      adminNameEnViolation({
        creating: false,
        next: {
          name: (patch.name as string | undefined) ?? (beforeRow.name as string | null),
          nameEn: "name_en" in patch ? (patch.name_en as string | null) : (beforeRow.name_en as string | null),
        },
        prev: { name: beforeRow.name as string | null, nameEn: beforeRow.name_en as string | null },
      })
    ) {
      return NextResponse.json({ ok: false, error: ADMIN_NAME_EN_REQUIRED_ERROR }, { status: 400 });
    }
    const auditKeys = Object.keys(patch).filter((k) => k !== "updated_at");
    const beforeAudit = beforeRow
      ? Object.fromEntries(auditKeys.map((k) => [k, beforeRow[k] ?? null]))
      : null;
    const auditPatch = async (afterRow: Record<string, unknown> | null) =>
      appendCommunityAdminAudit(sb, req, {
        actorId: gate.userId,
        targetType: "community_topic",
        targetId: tid,
        action: "community_topic.update",
        before: beforeAudit,
        after: afterRow ? Object.fromEntries(auditKeys.map((k) => [k, afterRow[k] ?? null])) : patch,
      });
    /** 조건부 UPDATE — 화면 버전이 왔으면 같은 버전일 때만 바꾼다 (읽고 비교만 하지 않는다). */
    const casUpdate = (values: Record<string, unknown>) => {
      const q = sb.from("community_topics").update(values).eq("id", tid);
      return expectedUpdatedAt ? q.eq("updated_at", expectedUpdatedAt) : q;
    };
    let { data, error } = await casUpdate(patch).select(selectWithSkin).maybeSingle();

    if (error && isMissingDbColumnError(error, "feed_list_skin")) {
      const savedSkin =
        patch.feed_list_skin !== undefined
          ? isCommunityFeedListSkin(patch.feed_list_skin)
            ? patch.feed_list_skin
            : normalizeCommunityFeedListSkin(patch.feed_list_skin)
          : undefined;
      const patchNoSkin = { ...patch };
      delete patchNoSkin.feed_list_skin;
      if (Object.keys(patchNoSkin).length === 0) {
        const ref = await sb.from("community_topics").select(selectNoSkin).eq("id", tid).maybeSingle();
        if (ref.error) {
          return internalErrorResponse("save_failed", "[/api/admin/community/topics/[id] PATCH]", ref.error);
        }
        if (!ref.data) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
        const merged = {
          ...ref.data,
          feed_list_skin: normalizeCommunityFeedListSkin(savedSkin),
        };
        const oldSlug = (before as { slug?: string } | null)?.slug;
        if (newSlug && oldSlug && newSlug !== oldSlug) {
          await sb.from("community_posts").update({ topic_slug: newSlug }).eq("topic_id", tid);
        }
        const audit = await auditPatch(merged as Record<string, unknown>);
        const app_cache = clearInfoShareAppCaches();
        return NextResponse.json({ ok: true, topic: merged, app_cache, ...(audit.ok ? {} : { audit_warning: "audit_failed" }) });
      }
      const retry = await casUpdate(patchNoSkin).select(selectNoSkin).maybeSingle();
      data = retry.data as typeof data;
      error = retry.error;
      if (data && typeof data === "object" && savedSkin !== undefined) {
        data = { ...data, feed_list_skin: savedSkin } as typeof data;
      }
    }

    if (error) {
      if (error.code === "23505") {
        return NextResponse.json({ ok: false, error: "slug_duplicate_in_section" }, { status: 409 });
      }
      return internalErrorResponse("save_failed", "[/api/admin/community/topics/[id] PATCH]", error);
    }
    if (!data) {
      if (expectedUpdatedAt && beforeRow) return staleResponse();
      return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    }

    const oldSlug = (before as { slug?: string } | null)?.slug;
    if (newSlug && oldSlug && newSlug !== oldSlug) {
      await sb.from("community_posts").update({ topic_slug: newSlug }).eq("topic_id", tid);
    }

    const audit = await auditPatch(data as Record<string, unknown>);
    /** 앱 캐시 비우기(주제 메모·주제 공유 캐시·글 목록·글 상세·/philife) — 결과로 배너 판정 (정보 공유 6단계 F6) */
    const app_cache = clearInfoShareAppCaches();
    return NextResponse.json({ ok: true, topic: data, app_cache, ...(audit.ok ? {} : { audit_warning: "audit_failed" }) });
  } catch (e) {
    return serviceErrorResponse((e as Error).message, 503, "save_failed", "[/api/admin/community/topics/[id] PATCH]");
  }
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const gate = await requireCommunityAdmin("content");
  if (!gate.ok) return gate.response;
  const { id } = await ctx.params;
  const tid = id?.trim();
  if (!tid) return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });
  // 삭제 = L1(communityTaxonomyDelete · CTA 표준 §C-0-2 · 정보 공유 설계 §5-4 E8) — 사유는 선택, 오면 감사 기록에 남긴다.
  // 글이 있으면 삭제하지 않는다(아래 `topic_has_posts`).
  const delBody = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const reason = parseAdminReason(delBody.reason);
  const expectedUpdatedAt = readExpectedUpdatedAt(delBody);

  try {
    const sb = getSupabaseServer();
    const { count, error: countError } = await sb
      .from("community_posts")
      .select("id", { count: "exact", head: true })
      .eq("topic_id", tid);
    // 개수 조회 실패를 0 으로 보고 지우지 않는다 (최종 점검 2026-12-03)
    if (countError) return NextResponse.json({ ok: false, error: "count_failed" }, { status: 500 });
    if ((count ?? 0) > 0) {
      return NextResponse.json({ ok: false, error: "topic_has_posts", count }, { status: 409 });
    }
    const { data: beforeDel } = await sb.from("community_topics").select("*").eq("id", tid).maybeSingle();
    if (expectedUpdatedAt) {
      // 조건부 DELETE — 화면이 읽은 버전일 때만 지운다. 0행이면 다른 관리자가 먼저 바꿨거나 지웠다.
      const { data: deleted, error } = await sb
        .from("community_topics")
        .delete()
        .eq("id", tid)
        .eq("updated_at", expectedUpdatedAt)
        .select("id");
      if (error) return internalErrorResponse("save_failed", "[/api/admin/community/topics/[id] DELETE]", error);
      if (!Array.isArray(deleted) || deleted.length === 0) {
        if (beforeDel) return staleResponse();
        return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
      }
    } else {
      const { data: deleted, error } = await sb.from("community_topics").delete().eq("id", tid).select("id");
      if (error) return internalErrorResponse("save_failed", "[/api/admin/community/topics/[id] DELETE]", error);
      if (!Array.isArray(deleted) || deleted.length === 0) {
        return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
      }
    }
    const audit = await appendCommunityAdminAudit(sb, req, {
      actorId: gate.userId,
      targetType: "community_topic",
      targetId: tid,
      action: "community_topic.delete",
      reason,
      before: (beforeDel ?? null) as Record<string, unknown> | null,
      after: null,
    });
    const app_cache = clearInfoShareAppCaches();
    return NextResponse.json({ ok: true, app_cache, ...(audit.ok ? {} : { audit_warning: "audit_failed" }) });
  } catch (e) {
    return serviceErrorResponse((e as Error).message, 503, "save_failed", "[/api/admin/community/topics/[id] DELETE]");
  }
}
