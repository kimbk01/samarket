import { NextRequest, NextResponse } from "next/server";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import {
  formatAdminMemberLabel,
  loadAdminMemberIdentityMap,
} from "@/lib/admin-community/member-identity";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";

const REVISION_BASE_COLS = "id, post_id, editor_id, editor_role, title, content, content_blocks, topic_id, topic_slug, reason, created_at";
/** 마이그레이션 20271202210000 이 더하는 칸 — 사진·동네·질문 표시 변경 이력 */
const REVISION_FIELD_COLS = "images, location_id, region_label, is_question, extra_fields_recorded";

function isMissingRevisionFieldColumn(err: { message?: string; code?: string }): boolean {
  const m = String(err.message ?? "");
  return err.code === "42703" || err.code === "PGRST204" || /column .*(images|location_id|region_label|is_question|extra_fields_recorded).* does not exist/i.test(m);
}
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/community/engine/posts/:postId/revisions?limit=50
 * 게시글 수정 이력 (설계 §E-3) — 각 행은 그 수정 **전** 값. 최신순.
 * → { ok, revisions: [{ id, post_id, editor_id, editor_role, editor_nickname, editor_label,
 *      title, content, content_blocks, topic_id, topic_slug, reason, created_at,
 *      images?, location_id?, region_label?, is_question? }], fieldsReady }
 * 사진·동네·질문 표시 칸(마이그레이션 20271202210000)이 아직 없으면 기존 칸만 읽고 `fieldsReady: false` (3단계 재감사 2).
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ postId: string }> }) {
  const admin = await requireCommunityAdmin("content");
  if (!admin.ok) return admin.response;
  const { sb } = admin;

  const { postId } = await ctx.params;
  const id = postId?.trim();
  if (!id) return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });

  const limitRaw = Number(req.nextUrl.searchParams.get("limit") ?? 50);
  const limit = Math.min(200, Math.max(1, Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 50));

  const run = (cols: string) =>
    sb
      .from("community_post_revisions")
      .select(cols)
      .eq("post_id", id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit);
  let fieldsReady = true;
  let { data, error } = await run(`${REVISION_BASE_COLS}, ${REVISION_FIELD_COLS}`);
  if (error && isMissingRevisionFieldColumn(error)) {
    fieldsReady = false;
    ({ data, error } = await run(REVISION_BASE_COLS));
  }
  if (error) return internalErrorResponse("load_failed", "[/api/admin/community/engine/posts/[postId]/revisions GET]", error);

  const rows = (data ?? []) as unknown as Array<Record<string, unknown>>;
  const identityMap = await loadAdminMemberIdentityMap(
    sb,
    rows.map((r) => String(r.editor_id ?? ""))
  );
  const revisions = rows.map((r) => {
    const editorId = r.editor_id != null ? String(r.editor_id) : null;
    const identity = editorId ? identityMap.get(editorId) : undefined;
    return {
      ...r,
      id: String(r.id ?? ""),
      editor_id: editorId,
      editor_role: String(r.editor_role ?? "system"),
      editor_nickname: identity?.nickname ?? null,
      editor_label: editorId ? formatAdminMemberLabel(identity ?? null) : null,
    };
  });

  // 동네 이름 — 이력의 location_id 를 사람이 읽는 이름으로 (region_label 이 비었을 때만 locations 조회)
  const missingLoc = [
    ...new Set(
      rows
        .filter((r) => r.location_id && !String(r.region_label ?? "").trim())
        .map((r) => String(r.location_id))
    ),
  ];
  const locName = new Map<string, string>();
  if (missingLoc.length) {
    const { data: locs } = await sb.from("locations").select("id, name").in("id", missingLoc);
    for (const l of (locs ?? []) as Array<{ id: string; name?: string | null }>) locName.set(String(l.id), String(l.name ?? ""));
  }
  const withLoc = revisions.map((r: Record<string, unknown>) =>
    r.location_id && !String(r.region_label ?? "").trim() ? { ...r, region_label: locName.get(String(r.location_id)) ?? null } : r
  );

  return NextResponse.json({ ok: true, revisions: withLoc, fieldsReady });
}
