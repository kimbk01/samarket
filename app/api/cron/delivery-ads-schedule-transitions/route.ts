import { NextResponse } from "next/server";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import { getAuditRequestMeta } from "@/lib/audit/request-meta";
import { clientSafeInternalErrorMessage } from "@/lib/http/api-route";
import { verifyCronRequestAuthorization } from "@/lib/security/cron-auth";
import { runDeliveryAdSchedulePromoterBatch } from "@/lib/stores/advertising/delivery-ad-schedule-promoter";
import { runPartnerMembershipExpiryBatch } from "@/lib/stores/advertising/delivery-ad-partner-membership-writer";
import {
  notifyExpiredPartnerMemberships,
  PARTNER_EXPIRED_NOTICE_LOOKBACK_MS,
} from "@/lib/stores/advertising/delivery-ad-partner-membership-notify.server";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { runStoreCouponAutoEndBatch } from "@/lib/stores/store-coupon-auto-end";
import { rejectCronIfSideEffectsBlocked } from "@/lib/security/cron-side-effect-gate";
import { runDeliveryAdsCronTick } from "@/lib/stores/advertising/delivery-ads-cron-tick";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** v4 W5 DB-03 — 쿠폰 만료 배치 RPC (마이그레이션 20270708150100). 함수가 없거나 실패해도 throw 하지 않는다. */
const COUPON_ENTITLEMENT_EXPIRE_RPC = "expire_stale_coupon_entitlements";
const COUPON_ENTITLEMENT_EXPIRE_BATCH = 500;

async function runCouponEntitlementExpireBatch(
  sb: NonNullable<ReturnType<typeof tryGetSupabaseForStores>>
): Promise<{ ok: true; expired: number; reservedReleased: number } | { ok: false; error: string }> {
  try {
    const { data, error } = await sb.rpc(COUPON_ENTITLEMENT_EXPIRE_RPC, {
      p_batch_limit: COUPON_ENTITLEMENT_EXPIRE_BATCH,
    });
    if (error) return { ok: false, error: error.message };
    const rec = (data ?? {}) as { expired_count?: unknown; reserved_released?: unknown };
    const expired = Number(rec.expired_count ?? 0);
    const released = Number(rec.reserved_released ?? 0);
    return {
      ok: true,
      expired: Number.isFinite(expired) ? expired : 0,
      reservedReleased: Number.isFinite(released) ? released : 0,
    };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

async function runSchedulePromoterJob(req: Request) {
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

  try {
    /**
     * 2026-11-19 예약 작업 1번 — 할 일 없는 실행은 DB 함수 1번(`delivery_ads_cron_tick`)으로 끝낸다.
     * 광고 후보가 있거나 함수가 없으면(마이그레이션 전·오류) 아래 기존 순서 그대로(승격 → 정리 3개).
     */
    const tick = await runDeliveryAdsCronTick(sb);
    const idleTick = tick.ok && !tick.scheduleDue ? tick : null;
    if (!tick.ok) console.warn("[cron delivery-ads-schedule-transitions] tick_fallback", tick.error);
    const result = idleTick
      ? { ok: true as const, activated: 0, ended: 0, expired: 0, failed: 0, scanned: 0, results: [] }
      : await runDeliveryAdSchedulePromoterBatch(sb, { batchSize: 50 });
    // ADS-05 — partner membership period end -> ENDED (only periods ending after the apply instant, D-5).
    const partnerExpiry = idleTick ? idleTick.partner : await runPartnerMembershipExpiryBatch(sb, { limit: 200 });
    if (!partnerExpiry.ok) {
      console.error("[cron delivery-ads-schedule-transitions] partner expiry", partnerExpiry.error);
    }
    const partnerEnded = partnerExpiry.ok ? partnerExpiry.ended : null;
    // P4 (2026-12-05) — 기간 만료 종료 알림. D10 (2026-12-06): 이번 실행에서 만료된 멤버십이 없으면(0) 조회하지 않는다 —
    // 할 일 없는 실행은 tick 1회로 끝. 만료 단계 실패(null)면 놓치지 않게 조회한다. 6시간 창이라 이전 실행의 미발송분도 함께 잡힌다.
    // (사장님 가입 함수 안에서 끝난 행은 바로 새 가입 대기가 생기므로 D8 규칙상 알림 대상이 아니다.) 실패는 로그만 — cron 결과 불변.
    // 재감사(2026-12-06): 보내기가 일시 실패하면 다음 실행은 만료 0건이라 영구 누락 — 할 일 없는 실행도 30분에 1번(5분 주기 중 1회)은 다시 조회한다.
    const partnerNoticeRetrySlot = new Date().getUTCMinutes() % 30 < 5;
    const partnerNotice =
      partnerEnded === 0 && !partnerNoticeRetrySlot
        ? { ok: true as const, notified: 0 }
        : await notifyExpiredPartnerMemberships(sb, {
            sinceIso: new Date(Date.now() - PARTNER_EXPIRED_NOTICE_LOOKBACK_MS).toISOString(),
          }).catch((e: unknown) => ({ ok: false as const, error: String(e) }));
    if (!partnerNotice.ok) {
      console.error("[cron delivery-ads-schedule-transitions] partner expiry notice", partnerNotice.error);
    }
    // 3-C ADS-23 — 같은 크론에서 기간 끝난 쿠폰 lifecycle 정합 (실패는 광고 배치 응답에 영향 없음).
    const couponAutoEnd = idleTick
      ? idleTick.couponAutoEnd
      : await runStoreCouponAutoEndBatch(sb).catch((e: unknown) => ({
          ok: false as const,
          error: String(e),
        }));
    if (!couponAutoEnd.ok) console.error("[cron coupon auto end]", couponAutoEnd.error);
    // v4 W5 DB-03 — 기간 지난 쿠폰(available/restored) 만료 + 캠페인 예약 금액 해제 (DB 함수, 같은 크론 · 실패는 응답에 영향 없음).
    const couponExpire = idleTick ? idleTick.couponExpire : await runCouponEntitlementExpireBatch(sb);
    if (!couponExpire.ok) console.error("[cron coupon entitlement expire]", couponExpire.error);
    // 실행 기록은 바뀐 것이 있거나 하위 단계가 실패한 실행만 남긴다 — 0건 실행(5분마다)은 쌓지 않는다.
    const auditWorthy =
      result.activated > 0 ||
      result.ended > 0 ||
      result.expired > 0 ||
      result.failed > 0 ||
      partnerEnded !== 0 ||
      !couponAutoEnd.ok ||
      couponAutoEnd.ended > 0 ||
      !couponExpire.ok ||
      couponExpire.expired > 0 ||
      couponExpire.reservedReleased > 0;
    if (auditWorthy) {
      const rm = getAuditRequestMeta(req);
      void appendAuditLog(sb, {
        actor_type: "system",
        actor_id: null,
        target_type: "cron_job",
        target_id: "delivery-ads-schedule-transitions",
        action: "delivery_ads.schedule_promoter_batch",
        after_json: {
          activated: result.activated,
          ended: result.ended,
          expired: result.expired,
          failed: result.failed,
          scanned: result.scanned,
          partner_memberships_ended: partnerEnded,
          coupon_auto_ended: couponAutoEnd.ok ? couponAutoEnd.ended : null,
          coupon_entitlements_expired: couponExpire.ok ? couponExpire.expired : null,
          coupon_reserved_released_php: couponExpire.ok ? couponExpire.reservedReleased : null,
        },
        ip: rm.ip,
        user_agent: rm.userAgent,
      });
    }
    return NextResponse.json({
      ok: true,
      activated: result.activated,
      ended: result.ended,
      expired: result.expired,
      failed: result.failed,
      scanned: result.scanned,
      partnerMembershipsEnded: partnerEnded,
      results: result.results,
      coupon_auto_ended: couponAutoEnd.ok ? couponAutoEnd.ended : null,
      coupon_entitlements_expired: couponExpire.ok ? couponExpire.expired : null,
    });
  } catch (err) {
    console.error("[cron delivery-ads-schedule-transitions]", err);
    return NextResponse.json(
      { ok: false, error: clientSafeInternalErrorMessage(String(err)) },
      { status: 500 }
    );
  }
}

export async function GET(req: Request) {
  return runSchedulePromoterJob(req);
}

export async function POST(req: Request) {
  return runSchedulePromoterJob(req);
}
