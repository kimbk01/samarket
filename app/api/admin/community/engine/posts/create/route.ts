import { NextRequest, NextResponse } from "next/server";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { createCommunityAdminPost } from "@/lib/admin/community-admin/community-admin-post-create";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/community/engine/posts/create — 관리자 글 쓰기 (정보 공유 설계 §4-3 C1 · §5-3 S3 · 시안 §4-4 「글 쓰기」).
 * body: { title, content, topicId, topicSlug, images?: string[], locationLguId?: string, isQuestion?: boolean,
 *         isNotice?: boolean, startsAt?: ISO|null, endsAt?: ISO|null, pin?: { scope:'feed'|'topic', until?: ISO|null }, reason?: string }
 * 작성자·피드 노출 칸·공지·고정 규칙은 공지 작성과 같은 `createCommunityAdminPost`.
 * → 201 { ok, post, pin?, auditOk } · 400 title_required|content_required|topic_required|invalid_topic|question_not_allowed|… · 403
 */
export async function POST(req: NextRequest) {
  const admin = await requireCommunityAdmin("content");
  if (!admin.ok) return admin.response;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const res = await createCommunityAdminPost(admin.sb, req, {
    actorId: admin.userId,
    body,
    pinReasonFallback: "",
  });
  return NextResponse.json(res.body, { status: res.status });
}
