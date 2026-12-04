import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { normalizeSectionSlug } from "@/lib/community-feed/constants";
import {
  PHILIFE_NEIGHBORHOOD_SECTION_SETTINGS_KEY,
  getPhilifeNeighborhoodSectionSettingsV1Server,
  getPhilifeNeighborhoodSectionSlugServer,
  getPhilifeShowNeighborOnlyFilterServer,
} from "@/lib/community-feed/philife-neighborhood-section";
import { planPhilifeNeighborhoodSectionPatch } from "@/lib/community-feed/plan-philife-neighborhood-section-patch";
import { invalidateAdminSettingSharedCache } from "@/lib/admin-settings/admin-setting-shared-cache.server";
import { clearInfoShareAppCaches } from "@/lib/community-feed/info-share-app-cache.server";
import { sameSettingsTimestamp } from "@/lib/admin/community-admin/community-settings-merge";
import { internalErrorResponse, serviceErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isMissingTable(msg: string | undefined): boolean {
  return !!msg && msg.includes("admin_settings") && msg.includes("does not exist");
}

/** 설정 행 버전(`updated_at`) — 관리자 경로라 DB 를 직접 읽는다 (409 판정용 · 정보 공유 6단계 F2) */
async function readRowUpdatedAt(): Promise<string | null> {
  const { data } = await getSupabaseServer()
    .from("admin_settings")
    .select("updated_at")
    .eq("key", PHILIFE_NEIGHBORHOOD_SECTION_SETTINGS_KEY)
    .maybeSingle();
  return (data as { updated_at?: string | null } | null)?.updated_at ?? null;
}

export async function GET() {
  const gate = await requireCommunityAdmin("content");
  if (!gate.ok) return gate.response;
  try {
    const [slug, showNeighbor, updatedAt] = await Promise.all([
      getPhilifeNeighborhoodSectionSlugServer(undefined, { fresh: true }),
      getPhilifeShowNeighborOnlyFilterServer(undefined, { fresh: true }),
      readRowUpdatedAt(),
    ]);
    return NextResponse.json({
      ok: true,
      section_slug: slug,
      show_neighbor_only_filter: showNeighbor,
      /** PATCH 의 `expectedUpdatedAt` 으로 그대로 돌려준다 */
      updatedAt,
    });
  } catch (e) {
    return serviceErrorResponse((e as Error).message, 503, "load_failed", "[/api/admin/community/philife-neighborhood-section GET]");
  }
}

export async function PUT(req: NextRequest) {
  const gate = await requireCommunityAdmin("content");
  if (!gate.ok) return gate.response;

  let body: { section_slug?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const candidate = normalizeSectionSlug(body.section_slug ?? "");
  if (!candidate) {
    return NextResponse.json({ ok: false, error: "section_slug_required" }, { status: 400 });
  }

  try {
    const sb = getSupabaseServer();
    const { data: sec, error: e1 } = await sb
      .from("community_sections")
      .select("slug")
      .eq("slug", candidate)
      .eq("is_active", true)
      .maybeSingle();
    if (e1 || !sec) {
      return NextResponse.json({ ok: false, error: "unknown_or_inactive_section" }, { status: 400 });
    }

    const prev = await getPhilifeNeighborhoodSectionSettingsV1Server(sb, { fresh: true });
    const { error } = await sb.from("admin_settings").upsert(
      {
        key: PHILIFE_NEIGHBORHOOD_SECTION_SETTINGS_KEY,
        value_json: { ...prev, section_slug: candidate },
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" }
    );
    if (error) {
      if (isMissingTable(error.message)) {
        return NextResponse.json({ ok: false, error: "admin_settings_table_missing" }, { status: 503 });
      }
      return internalErrorResponse("save_failed", "[/api/admin/community/philife-neighborhood-section PUT]", error);
    }
    invalidateAdminSettingSharedCache(PHILIFE_NEIGHBORHOOD_SECTION_SETTINGS_KEY);
    const audit = await appendCommunityAdminAudit(sb, req, {
      actorId: gate.userId,
      targetType: "community_settings",
      targetId: PHILIFE_NEIGHBORHOOD_SECTION_SETTINGS_KEY,
      action: "community_settings.neighborhood_section_update",
      before: { section_slug: (prev as { section_slug?: unknown }).section_slug ?? null },
      after: { section_slug: candidate },
    });
    const app_cache = clearInfoShareAppCaches({ settingKeys: [PHILIFE_NEIGHBORHOOD_SECTION_SETTINGS_KEY] });
    return NextResponse.json({
      ok: true,
      section_slug: candidate,
      app_cache,
      ...(audit.ok ? {} : { audit_warning: "audit_failed" }),
    });
  } catch (e) {
    return serviceErrorResponse((e as Error).message, 503, "save_failed", "[/api/admin/community/philife-neighborhood-section PUT]");
  }
}

/**
 * PATCH { show_neighbor_only_filter: boolean, expectedUpdatedAt?: string|null }
 * 「관심이웃만 보기」 띠 켜기·끄기 (피드·글쓰기 설정 화면 · 정보 공유 6단계 F2).
 * `expectedUpdatedAt` 이 오면 같은 버전일 때만 저장하고, 다르면 409 `stale` + 최신값 (설정 저장 409 규칙과 같음).
 */
export async function PATCH(req: NextRequest) {
  const gate = await requireCommunityAdmin("content");
  if (!gate.ok) return gate.response;
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const plan = planPhilifeNeighborhoodSectionPatch(body ?? {});
  if (!plan.ok) {
    return NextResponse.json({ ok: false, error: plan.error }, { status: 400 });
  }
  const expectedRaw = body.expectedUpdatedAt ?? body.expected_updated_at;
  const expectedUpdatedAt = typeof expectedRaw === "string" && expectedRaw.trim() ? expectedRaw.trim() : null;
  const casRequested = Object.prototype.hasOwnProperty.call(body, "expectedUpdatedAt");
  try {
    const sb = getSupabaseServer();
    /** 저장 직전 병합·버전 비교 — DB 를 직접 읽는다 */
    const { data: curData, error: curErr } = await sb
      .from("admin_settings")
      .select("value_json, updated_at")
      .eq("key", PHILIFE_NEIGHBORHOOD_SECTION_SETTINGS_KEY)
      .maybeSingle();
    if (curErr) {
      if (isMissingTable(curErr.message)) {
        return NextResponse.json({ ok: false, error: "admin_settings_table_missing" }, { status: 503 });
      }
      return internalErrorResponse("save_failed", "[/api/admin/community/philife-neighborhood-section PATCH]", curErr);
    }
    const current = (curData ?? null) as { value_json?: unknown; updated_at?: string | null } | null;
    const prev =
      current?.value_json && typeof current.value_json === "object"
        ? (current.value_json as Record<string, unknown>)
        : {};
    const conflict = () =>
      NextResponse.json(
        {
          ok: false,
          error: "stale",
          show_neighbor_only_filter: prev.show_neighbor_only_filter !== false,
          updatedAt: current?.updated_at ?? null,
        },
        { status: 409 }
      );
    if (casRequested) {
      if (current && !sameSettingsTimestamp(expectedUpdatedAt, current.updated_at ?? null)) return conflict();
      if (!current && expectedUpdatedAt) return conflict();
    }

    const value_json: Record<string, unknown> = {
      ...prev,
      show_neighbor_only_filter: plan.write.show_neighbor_only_filter,
    };
    const nowIso = new Date().toISOString();
    if (casRequested && current) {
      let q = sb
        .from("admin_settings")
        .update({ value_json, updated_at: nowIso })
        .eq("key", PHILIFE_NEIGHBORHOOD_SECTION_SETTINGS_KEY);
      q = current.updated_at == null ? q.is("updated_at", null) : q.eq("updated_at", current.updated_at);
      const { data: upd, error } = await q.select("updated_at");
      if (error) return internalErrorResponse("save_failed", "[/api/admin/community/philife-neighborhood-section PATCH]", error);
      if (!upd || upd.length === 0) return conflict();
    } else {
      const { error } = await sb.from("admin_settings").upsert(
        { key: PHILIFE_NEIGHBORHOOD_SECTION_SETTINGS_KEY, value_json, updated_at: nowIso },
        { onConflict: "key" }
      );
      if (error) {
        if (isMissingTable(error.message)) {
          return NextResponse.json({ ok: false, error: "admin_settings_table_missing" }, { status: 503 });
        }
        return internalErrorResponse("save_failed", "[/api/admin/community/philife-neighborhood-section PATCH]", error);
      }
    }
    invalidateAdminSettingSharedCache(PHILIFE_NEIGHBORHOOD_SECTION_SETTINGS_KEY);
    const audit = await appendCommunityAdminAudit(sb, req, {
      actorId: gate.userId,
      targetType: "community_settings",
      targetId: PHILIFE_NEIGHBORHOOD_SECTION_SETTINGS_KEY,
      action: "community_settings.neighborhood_filter_update",
      before: { show_neighbor_only_filter: prev.show_neighbor_only_filter ?? null },
      after: { show_neighbor_only_filter: plan.write.show_neighbor_only_filter },
    });
    const app_cache = clearInfoShareAppCaches({ settingKeys: [PHILIFE_NEIGHBORHOOD_SECTION_SETTINGS_KEY] });
    return NextResponse.json({
      ok: true,
      show_neighbor_only_filter: plan.write.show_neighbor_only_filter,
      updatedAt: nowIso,
      app_cache,
      ...(audit.ok ? {} : { audit_warning: "audit_failed" }),
    });
  } catch (e) {
    return serviceErrorResponse((e as Error).message, 503, "save_failed", "[/api/admin/community/philife-neighborhood-section PATCH]");
  }
}
