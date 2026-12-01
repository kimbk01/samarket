/**
 * 운영 배너 조치 (광고 상세 일시중지·재개·종료) — 기존 저장 경로로만 보낸다 (impl-spec §3 「기존 처리 함수만」).
 * - 홈 배너 → 홈 구성 저장 PUT `/api/admin/home-layout` (읽은 판 번호 `expectedRevision` · 다르면 409 그대로 돌려주고 멈춤 · 다시 덮어쓰지 않음).
 *   저장 기록은 그 PUT 이 남긴다(`home_layout.update`).
 * - 이벤트 배너(상단) → 이벤트 배포 저장 PUT `/api/admin/platform-events/[eventId]/distribution` (`onlyChannels: ["banner"]` — 팝업·푸시·알림은 다시 쓰지 않음).
 *   배포 저장 기록(`platform_event_distribution.update`) + 광고 이력 기록(`ad:event_hero`).
 */
import "server-only";
import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PUT as homeLayoutPut } from "@/app/api/admin/home-layout/route";
import { PUT as eventDistributionPut } from "@/app/api/admin/platform-events/[eventId]/distribution/route";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { loadHomeLayoutFromStore } from "@/lib/home/load-home-layout-server";
import { distributionsToToggles, listDistributionsForEvent } from "@/lib/platform-promotion-distribution/repository";
import {
  planEventHeroControl,
  planHomeBannerControl,
  type OperatorBannerControl,
} from "@/lib/admin/ads-console/operator-banner-plan";

function subRequest(req: NextRequest, path: string, body: unknown): NextRequest {
  const headers = new Headers(req.headers);
  headers.delete("content-length");
  headers.set("content-type", "application/json");
  return new NextRequest(new URL(path, req.url), { method: "PUT", headers, body: JSON.stringify(body) });
}

const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

const PLAN_FAIL_STATUS: Record<string, number> = { not_found: 404 };

export async function homeBannerControl(
  req: NextRequest,
  input: { bannerId: string; action: OperatorBannerControl }
): Promise<NextResponse> {
  let layout: Awaited<ReturnType<typeof loadHomeLayoutFromStore>>;
  try {
    layout = await loadHomeLayoutFromStore();
  } catch {
    return fail("read_failed", 503);
  }
  if (layout.source !== "db") return fail("not_found", 404);
  const plan = planHomeBannerControl(layout.config, input.bannerId, input.action, new Date().toISOString());
  if (!plan.ok) return fail(plan.error, PLAN_FAIL_STATUS[plan.error] ?? 409);
  // 시작 때 읽은 판 번호로만 저장 — 그 사이 다른 저장이 있으면 409(stale_revision) 그대로 (다시 읽어 덮어쓰지 않는다)
  return homeLayoutPut(subRequest(req, "/api/admin/home-layout", { config: plan.config, expectedRevision: layout.revision }));
}

export async function eventHeroControl(
  req: NextRequest,
  input: { sb: SupabaseClient; adminUserId: string; distributionId: string; action: OperatorBannerControl; reason: string }
): Promise<NextResponse> {
  const { data, error } = await input.sb
    .from("platform_promotion_distributions")
    .select("id, content_type, content_id, channel, enabled, config")
    .eq("id", input.distributionId)
    .maybeSingle();
  if (error) return fail("read_failed", 500);
  const row = (data ?? null) as {
    id: string;
    content_type: string;
    content_id: string;
    channel: string;
    enabled: boolean | null;
    config: Record<string, unknown> | null;
  } | null;
  if (!row || row.content_type !== "platform_event" || row.channel !== "banner") return fail("not_found", 404);
  const eventId = String(row.content_id);
  const current = { enabled: row.enabled === true, config: row.config && typeof row.config === "object" ? row.config : {} };
  const plan = planEventHeroControl(current, input.action, new Date().toISOString());
  if (!plan.ok) return fail(plan.error, 409);

  let rows;
  try {
    rows = await listDistributionsForEvent(input.sb, eventId);
  } catch {
    return fail("read_failed", 500);
  }
  const toggles = distributionsToToggles(rows);
  const configOf = (channel: "popup" | "push" | "bell") => rows.find((r) => r.channel === channel)?.config ?? {};
  const res = await eventDistributionPut(
    subRequest(req, `/api/admin/platform-events/${encodeURIComponent(eventId)}/distribution`, {
      toggles: { popup: toggles.popup, banner: plan.enabled, push: toggles.push, bell: toggles.bell },
      popup: configOf("popup"),
      banner: plan.config,
      push: configOf("push"),
      bell: configOf("bell"),
      onlyChannels: ["banner"],
    }),
    { params: Promise.resolve({ eventId }) }
  );
  if (!res.ok) return res;
  await appendAdminRouteAudit(input.sb, req, {
    actorId: input.adminUserId,
    targetType: "ad:event_hero",
    targetId: row.id,
    action: `event_hero.${input.action}`,
    before: { enabled: current.enabled, endAt: current.config.endAt ?? null },
    after: { enabled: plan.enabled, endAt: plan.config.endAt ?? null, reason: input.reason },
  });
  return NextResponse.json({ ok: true, enabled: plan.enabled });
}
