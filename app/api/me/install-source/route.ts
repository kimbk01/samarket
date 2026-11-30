import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedUserId } from "@/lib/auth/api-session";
import { enforceRateLimit, getRateLimitKey, parseJsonBody } from "@/lib/http/api-route";
import {
  INSTALL_REFERRER_MAX,
  classifyInstallSource,
  epochSecondsToIso,
  parseInstallReferrer,
} from "@/lib/ads-measurement/install-source";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 가입자 설치 출처 1회 기록 — `user_install_sources` (사용자·플랫폼당 1행, 처음 값 유지).
 * 설계 `docs/audit/install-attribution-design-2026-11-30.md`. 앱은 가입 완료 신호 직후 1회만 부른다
 * (`lib/ads-measurement/signup-ad-event.client.ts`). 통화·푸시·기기 등록 경로와 무관.
 */
type Body = {
  platform?: unknown;
  available?: unknown;
  referrer?: unknown;
  referrer_click_ts?: unknown;
  install_begin_ts?: unknown;
  app_version?: unknown;
};

export async function POST(req: NextRequest) {
  const auth = await requireAuthenticatedUserId();
  if (!auth.ok) return auth.response;

  const rateLimit = await enforceRateLimit({
    key: `me:install-source:${getRateLimitKey(req, auth.userId)}`,
    limit: 5,
    windowMs: 60_000,
    code: "install_source_rate_limited",
  });
  if (!rateLimit.ok) return rateLimit.response;

  const parsedBody = await parseJsonBody<Body>(req);
  if (!parsedBody.ok) return parsedBody.response;
  const body = parsedBody.value ?? {};

  const platform = body.platform === "android" || body.platform === "ios" ? body.platform : null;
  if (!platform) {
    return NextResponse.json({ ok: false, error: "invalid_platform" }, { status: 400 });
  }
  const referrerRaw = typeof body.referrer === "string" ? body.referrer : "";
  if (referrerRaw.length > INSTALL_REFERRER_MAX * 4) {
    return NextResponse.json({ ok: false, error: "referrer_too_long" }, { status: 400 });
  }
  const available = body.available === true;
  const parsed = parseInstallReferrer(available ? referrerRaw : "");
  const source = classifyInstallSource({ platform, available, parsed });
  const appVersion =
    typeof body.app_version === "string" && body.app_version.trim() ? body.app_version.trim().slice(0, 40) : null;

  const svc = tryCreateSupabaseServiceClient();
  if (!svc) {
    return NextResponse.json({ ok: false, error: "server_misconfigured" }, { status: 503 });
  }

  const { error } = await svc.from("user_install_sources").upsert(
    {
      user_id: auth.userId,
      platform,
      source,
      utm_source: parsed.utmSource,
      utm_medium: parsed.utmMedium,
      utm_campaign: parsed.utmCampaign,
      utm_content: parsed.utmContent,
      has_gclid: parsed.hasGclid,
      referrer_click_at: available ? epochSecondsToIso(body.referrer_click_ts) : null,
      install_begin_at: available ? epochSecondsToIso(body.install_begin_ts) : null,
      app_version: appVersion,
    },
    { onConflict: "user_id,platform", ignoreDuplicates: true },
  );
  if (error) {
    console.error("[POST /api/me/install-source] insert_failed", error.code ?? "", error.message ?? "");
    return NextResponse.json({ ok: false, error: "insert_failed" }, { status: 500 });
  }
  return NextResponse.json({ ok: true, source });
}
