import { NextRequest, NextResponse } from "next/server";
import { getRouteUserId } from "@/lib/auth/get-route-user-id";
import { validateActiveSession } from "@/lib/auth/server-guards";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { getStoreIfOwner, getStoreIfOwnerForOperationalWrite } from "@/lib/stores/owner-product-gate";
import { filterStoreOwnedImageUrls } from "@/lib/stores/store-owned-image-urls";
import { parseNoticeImages } from "@/lib/stores/store-banners-notices-public";
import { afterStoreBannerOrNoticeWrite } from "@/lib/stores/store-banners.server";
import { deleteStoreNoticeWithImages } from "@/lib/stores/store-notices.server";
import {
  isStoreNoticesTableMissingError,
  storeNoticesUnavailableBody,
} from "@/lib/stores/store-notices-availability";
import {
  diffRemovedImageUrls,
  removeCanonicalImagesFromPublicUrls,
} from "@/lib/media/canonical-image-lifecycle.server";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PLACEMENTS = new Set(["store_top", "menu_top", "review_top", "info_tab"]);

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ storeId: string; noticeId: string }> }
) {
  const userId = await getRouteUserId();
  if (!userId) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const session = await validateActiveSession(userId);
  if (!session.ok) return session.response;

  const { storeId, noticeId } = await context.params;
  const sid = typeof storeId === "string" ? storeId.trim() : "";
  const nid = typeof noticeId === "string" ? noticeId.trim() : "";
  if (!sid || !nid) return NextResponse.json({ ok: false, error: "missing_param" }, { status: 400 });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  const gate = await getStoreIfOwnerForOperationalWrite(sb, userId, sid);
  if (!gate.ok) return NextResponse.json({ ok: false, error: gate.error }, { status: gate.status });

  const { data: existing, error: findErr } = await sb
    .from("store_notices")
    .select("id, images_json")
    .eq("id", nid)
    .eq("store_id", sid)
    .maybeSingle();
  if (isStoreNoticesTableMissingError(findErr)) {
    return NextResponse.json(storeNoticesUnavailableBody(), { status: 503 });
  }
  if (findErr || !existing) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });

  const patch: Record<string, unknown> = {};
  if (body.title !== undefined) {
    const t = typeof body.title === "string" ? body.title.trim().slice(0, 200) : "";
    if (!t) return NextResponse.json({ ok: false, error: "title_empty" }, { status: 400 });
    patch.title = t;
  }
  if (body.body !== undefined) {
    patch.body = typeof body.body === "string" ? body.body.trim().slice(0, 8000) : "";
  }
  if (body.images_json !== undefined) {
    patch.images_json = parseNoticeImages(body.images_json);
  }
  if (body.placement !== undefined) {
    const p = String(body.placement).trim();
    if (!PLACEMENTS.has(p)) return NextResponse.json({ ok: false, error: "invalid_placement" }, { status: 400 });
    patch.placement = p;
  }
  if (body.sort_order !== undefined) {
    const n = Number(body.sort_order);
    patch.sort_order = Number.isFinite(n) ? Math.max(0, Math.min(9999, Math.floor(n))) : 0;
  }
  if (body.is_active !== undefined) patch.is_active = !!body.is_active;
  if (body.start_at !== undefined) {
    patch.start_at = typeof body.start_at === "string" && body.start_at.trim() ? body.start_at.trim() : null;
  }
  if (body.end_at !== undefined) {
    patch.end_at = typeof body.end_at === "string" && body.end_at.trim() ? body.end_at.trim() : null;
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ ok: false, error: "empty_patch" }, { status: 400 });
  }

  const { error: upErr } = await sb.from("store_notices").update(patch).eq("id", nid).eq("store_id", sid);
  if (upErr) {
    console.error("[PATCH store_notices]", { code: (upErr as { code?: string }).code, message: upErr.message });
    return internalErrorResponse("save_failed", "[/api/me/stores/[storeId]/notices/[noticeId] PATCH]", upErr, 500);
  }

  if (body.images_json !== undefined) {
    const before = parseNoticeImages((existing as { images_json?: unknown }).images_json);
    const after = parseNoticeImages(patch.images_json);
    const removed = filterStoreOwnedImageUrls(sid, diffRemovedImageUrls(before, after));
    if (removed.length > 0) {
      const removal = await removeCanonicalImagesFromPublicUrls({
        sb,
        urls: removed,
        context: "owner/notice/replace-image",
      });
      if (removal.failed.length > 0) {
        console.error("[PATCH store_notices] storage cleanup partial failure", removal.failed);
      }
    }
  }

  await afterStoreBannerOrNoticeWrite(sb, sid, "owner_store.notice_update"); // OPS-02

  return NextResponse.json({ ok: true });
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ storeId: string; noticeId: string }> }
) {
  const userId = await getRouteUserId();
  if (!userId) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const session = await validateActiveSession(userId);
  if (!session.ok) return session.response;

  const { storeId, noticeId } = await context.params;
  const sid = typeof storeId === "string" ? storeId.trim() : "";
  const nid = typeof noticeId === "string" ? noticeId.trim() : "";
  if (!sid || !nid) return NextResponse.json({ ok: false, error: "missing_param" }, { status: 400 });

  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  const gate = await getStoreIfOwnerForOperationalWrite(sb, userId, sid);
  if (!gate.ok) return NextResponse.json({ ok: false, error: gate.error }, { status: gate.status });

  const done = await deleteStoreNoticeWithImages(sb, { storeId: sid, noticeId: nid, context: "owner/notice/hard-delete" });
  if (!done.ok) {
    if (done.unavailable) return NextResponse.json(storeNoticesUnavailableBody(), { status: 503 });
    if (done.status === 500) {
      return internalErrorResponse("delete_failed", "[/api/me/stores/[storeId]/notices/[noticeId] DELETE]", done.cause, 500);
    }
    // 없는 공지(not_found)는 예전처럼 성공으로 응답 — 지울 것이 없을 뿐.
  // 행 조회 실패(lookup_failed)는 지우지 않고 위에서 500 — 예전처럼 조회 실패에도 지우면 사진 주소를 잃는다(재감사 2026-12-03).
  }

  await afterStoreBannerOrNoticeWrite(sb, sid, "owner_store.notice_delete", done.ok ? done.slug : undefined); // OPS-02

  return NextResponse.json({ ok: true });
}
