import { NextRequest, NextResponse } from "next/server";
import { gateAdminActorPermissionInScope, requireAdminFirst } from "@/lib/admin/access/admin-guard-first";
import { loadCampaignPermissionScope } from "@/lib/admin/notification-campaigns/campaign-scope-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { invalidateNotificationUnreadCountCache } from "@/lib/notifications/notification-unread-count-cache";
import { invalidateNotificationBadgeCache } from "@/lib/notifications/pipeline/notify-badge-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 회수 대상 조회 한 쪽 크기 · 최대 쪽 수 (500 × 40 = 2만 명) */
const DELIVERY_PAGE = 500;
const DELIVERY_MAX_PAGES = 40;
const RECALL_CHUNK = 500;

const NOTIFICATION_RECALL_UNAVAILABLE = "notification_recall_unavailable" as const;

function isMissingRecallFunction(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = String(error.code ?? "");
  const msg = String(error.message ?? "");
  return (
    code === "PGRST202" ||
    code === "42883" ||
    code === "42703" ||
    /admin_recall_notification_events/i.test(msg) ||
    /hidden_at|hidden_reason/i.test(msg)
  );
}

/**
 * POST /api/admin/notification-campaigns/[campaignId]/recall-inbox — 어드민 감사 5단계 NS4 · Owner 결정 8.
 * 잘못 보낸 알림을 회원 알림함에서 회수한다 (L3: 사유 필수 · 감사 기록).
 *
 * - 대상 = 이 캠페인이 알림함으로 보낸 행(`notification_campaign_deliveries` channel=in_app · notification_event_id).
 * - DB 함수 `admin_recall_notification_events` 가 `hidden_at·hidden_reason` 을 쓰고 회원 알림함 숨김 표시를 붙인다
 *   → 회원 목록·종 숫자·상세가 기존 숨김 판정으로 뺀다 (마이그레이션 20271203170000).
 * - 함수가 없는 예전 DB(마이그레이션 적용 전)면 503 — 아무것도 쓰지 않는다.
 * - 이미 나간 푸시·통화 경로는 건드리지 않는다.
 * - 일부 회수 (재감사 2026-12-03): 두 번째 묶음부터 실패하거나 대상 조회가 2만 명 상한에서 멈추면, 회수한 건수를
 *   감사 기록에 남기고 캐시를 비운 뒤 `{ ok: true, partial: true, partial_reason, recalled }` 로 응답한다
 *   (회수 함수는 이미 회수한 행을 건너뛰어 다시 눌러도 안전).
 * - 권한 = 알림 발송과 같은 `manage` 키 (정보 공유 알림이면 `community` 키도 인정 — 캠페인 행 범위).
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ campaignId: string }> }) {
  // 재감사 v2 §4-8: 관리자 확인 먼저 — 본문·범위 검사 결과를 관리자가 아닌 요청에 돌려주지 않는다
  const base = await requireAdminFirst();
  if (!base.ok) return base.response;
  const { campaignId } = await ctx.params;
  const id = typeof campaignId === "string" ? campaignId.trim() : "";
  if (!id) return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });

  const campaignScope = () => loadCampaignPermissionScope(tryCreateSupabaseServiceClient(), id);
  const gate = await gateAdminActorPermissionInScope(base, "manage", campaignScope);
  if (!gate.ok) return gate.response;

  const body = (await req.json().catch(() => ({}))) as { reason?: unknown };
  const reason = parseAdminReason(body.reason);
  if (!reason) return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });

  const svc = tryCreateSupabaseServiceClient();
  if (!svc) return NextResponse.json({ ok: false, error: "server_misconfigured" }, { status: 503 });

  const { data: campaign, error: campErr } = await svc
    .from("admin_notification_campaigns")
    .select("id, title")
    .eq("id", id)
    .maybeSingle();
  if (campErr) return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  if (!campaign) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });

  const eventIds = new Set<string>();
  const userIds = new Set<string>();
  /** 대상 조회가 상한(2만 명)에서 멈춤 — 뒤쪽 대상은 이번에 회수하지 않는다 → 「일부」 응답·감사 기록 */
  let targetCapped = false;
  for (let page = 0; page < DELIVERY_MAX_PAGES; page += 1) {
    const from = page * DELIVERY_PAGE;
    // 마지막 쪽은 1건 더 읽어 상한 넘침을 안다 (정확히 2만 명이면 「일부」 아님)
    const last = page === DELIVERY_MAX_PAGES - 1;
    const { data, error } = await svc
      .from("notification_campaign_deliveries")
      .select("user_id, notification_event_id")
      .eq("campaign_id", id)
      .eq("channel", "in_app")
      .not("notification_event_id", "is", null)
      .order("id", { ascending: true })
      .range(from, from + DELIVERY_PAGE - (last ? 0 : 1));
    if (error) return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
    const fetched = (data ?? []) as { user_id?: string | null; notification_event_id?: string | null }[];
    if (last && fetched.length > DELIVERY_PAGE) targetCapped = true;
    const rows = fetched.slice(0, DELIVERY_PAGE);
    for (const r of rows) {
      const ev = String(r.notification_event_id ?? "").trim();
      if (!ev) continue;
      eventIds.add(ev);
      const uid = String(r.user_id ?? "").trim();
      if (uid) userIds.add(uid);
    }
    if (rows.length < DELIVERY_PAGE) break;
  }

  const ids = [...eventIds];
  let recalled = 0;
  /** 두 번째 묶음부터 실패 — 앞 묶음은 이미 회수됨(묶음마다 한 트랜잭션). 멈추고 회수한 만큼 기록·캐시 비움·「일부」 응답 */
  let failedChunkAt: number | null = null;
  for (let i = 0; i < ids.length; i += RECALL_CHUNK) {
    const { data, error } = await svc.rpc("admin_recall_notification_events", {
      p_ids: ids.slice(i, i + RECALL_CHUNK),
      p_reason: reason,
    });
    if (error) {
      if (i === 0) {
        if (isMissingRecallFunction(error as { code?: string; message?: string })) {
          // 마이그레이션 적용 전 — 첫 묶음에서 멈추므로 쓴 것이 없다
          return NextResponse.json({ ok: false, error: NOTIFICATION_RECALL_UNAVAILABLE }, { status: 503 });
        }
        // 첫 묶음 실패 = 쓴 것 없음 (함수가 한 트랜잭션) — 기록할 회수가 없다
        console.error("[recall-inbox] first chunk failed", (error as { message?: string }).message ?? "");
        return NextResponse.json({ ok: false, error: "recall_failed", recalled: 0 }, { status: 500 });
      }
      console.error("[recall-inbox] chunk failed", i, (error as { message?: string }).message ?? "");
      failedChunkAt = i;
      break;
    }
    recalled += typeof data === "number" ? data : 0;
  }

  // 이 인스턴스의 종 숫자 캐시를 비운다 (다른 인스턴스는 짧은 캐시가 끝나면 새로 센다).
  // 중간 실패여도 앞 묶음은 회수됐으므로 비운다 (어느 회원이 어느 묶음인지 따로 세지 않고 대상 전원 — 비우기는 해가 없다).
  for (const uid of userIds) {
    invalidateNotificationUnreadCountCache(uid);
    invalidateNotificationBadgeCache(uid);
  }

  const partialReason: "recall_failed" | "target_cap" | null =
    failedChunkAt !== null ? "recall_failed" : targetCapped ? "target_cap" : null;

  await appendAdminRouteAudit(svc, req, {
    actorId: gate.actor.userId,
    targetType: "notification_campaign",
    targetId: id,
    action: "notification_campaign.recall_inbox",
    before: { title: (campaign as { title?: string | null }).title ?? null, targets: ids.length },
    after: {
      reason,
      recalled,
      members: userIds.size,
      partial: partialReason !== null,
      partial_reason: partialReason,
      target_capped: targetCapped,
      ...(failedChunkAt !== null ? { failed_from_index: failedChunkAt } : {}),
    },
  });

  return NextResponse.json({
    ok: true,
    campaign_id: id,
    targets: ids.length,
    recalled,
    partial: partialReason !== null,
    partial_reason: partialReason,
    ...(targetCapped ? { target_cap: DELIVERY_PAGE * DELIVERY_MAX_PAGES } : {}),
  });
}
