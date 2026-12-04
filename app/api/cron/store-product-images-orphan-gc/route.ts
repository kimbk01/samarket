import { NextResponse } from "next/server";
import { verifyCronRequestAuthorization } from "@/lib/security/cron-auth";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { isStoreProductImagesOrphanGcDeleteEnabled } from "@/lib/stores/store-product-images-orphan-gc";
import {
  STORE_IMAGES_ORPHAN_GC_AUDIT_ACTION,
  loadStoreImagesOrphanGcResumeFrom,
  runStoreProductImagesOrphanGc,
} from "@/lib/stores/store-product-images-orphan-gc.server";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import { rejectCronIfSideEffectsBlocked } from "@/lib/security/cron-side-effect-gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * 3-E PRD-16 — 매장 이미지(`store-product-images/{storeId}/`) 고아 객체 GC. 일 1회 호출 대상.
 * 기본 dry-run: 삭제 0, 매장별 고아 수·샘플만 응답·로그. 실삭제는 Owner 승인 후
 * `STORE_PRODUCT_IMAGES_ORPHAN_GC_DELETE_ENABLED=1` 일 때만 (Storage 데이터 삭제 = D-5 운영 데이터 변경 성격).
 * 인증: `CRON_SECRET` (다른 크론 라우트와 동일).
 *
 * 묶음 4 · O-02 — `vercel.json` crons 에 하루 1회 등록: `30 19 * * *` (UTC) = 매일 03:30 PHT (Asia/Manila, UTC+8).
 * Vercel Cron 은 UTC 만 지원(CRON_TZ 미지원)이라 UTC 로 적고 PHT 를 여기 병기한다. dry-run 유지 — 실삭제 env 는 켜지 않는다
 * (Owner: Storage 일괄 삭제 D-7 제외). 결과(후보 수)는 로그 + 감사 `store_images.orphan_gc` 1건으로 남긴다.
 *
 * 어드민 재감사 v2 §2-9 — 45초 마감. 마감에 걸리면 감사 기록에 partial(일부만 처리)·resume_from(다음 시작 매장)을 남기고,
 * 다음 실행은 마지막 감사 기록의 resume_from 부터 이어 한다(이름 뒤쪽 매장이 매일 같은 자리에서 끊겨 영원히 안 도는 것 방지).
 */
async function run(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return NextResponse.json({ ok: false, error: "cron_secret_not_configured" }, { status: 503 });
  }
  if (!verifyCronRequestAuthorization(req, secret)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const cronSideEffectsBlocked = rejectCronIfSideEffectsBlocked();
  if (cronSideEffectsBlocked) return cronSideEffectsBlocked;
  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const dryRun = !isStoreProductImagesOrphanGcDeleteEnabled();
  const client = sb as import("@supabase/supabase-js").SupabaseClient<any>;
  const resumeFrom = await loadStoreImagesOrphanGcResumeFrom(client);
  const out = await runStoreProductImagesOrphanGc({ sb: client, dryRun, resumeFrom });
  if (!out.ok) {
    return NextResponse.json({ ok: false, error: out.error }, { status: 500 });
  }
  const r = out.result;
  console.info("[cron store-product-images-orphan-gc]", {
    dry_run: r.dry_run,
    partial: r.partial,
    resume_from: r.resume_from,
    stores_scanned: r.stores_scanned,
    stores_skipped: r.stores_skipped,
    objects: r.objects,
    orphans: r.orphans,
    removed: r.removed,
    remove_failed: r.remove_failed,
  });
  // O-02 — 매일 후보 수를 감사 기록으로도 남긴다 (Vercel 로그 보존 기간과 무관하게 추이 확인). 실패해도 응답은 유지.
  await appendAuditLog(sb as unknown as import("@supabase/supabase-js").SupabaseClient, {
    actor_type: "system",
    target_type: "store_images",
    target_id: "store-product-images",
    action: STORE_IMAGES_ORPHAN_GC_AUDIT_ACTION,
    after_json: {
      dry_run: r.dry_run,
      partial: r.partial,
      started_from: r.started_from,
      resume_from: r.resume_from,
      stores_not_reached: r.stores_not_reached,
      stores_scanned: r.stores_scanned,
      stores_skipped: r.stores_skipped,
      objects: r.objects,
      orphans: r.orphans,
      removed: r.removed,
      remove_failed: r.remove_failed,
      stores_with_orphans: r.stores
        .filter((x) => x.orphans > 0)
        .slice(0, 50)
        .map((x) => ({ store_id: x.store_id, orphans: x.orphans })),
    },
  }).catch((e: unknown) => console.error("[cron store-product-images-orphan-gc] audit", e));
  return NextResponse.json({ ok: true, ...r });
}

export async function GET(req: Request) {
  return run(req);
}

export async function POST(req: Request) {
  return run(req);
}
