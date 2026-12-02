import "server-only";

import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { classifyInstallSource, epochSecondsToIso, parseInstallReferrer } from "@/lib/ads-measurement/install-source";
import {
  INSTALL_REFERRAL_UNLINKED_RETENTION_DAYS,
  type InstallReferralBody,
} from "@/lib/ads-measurement/install-referral-contract";

/**
 * `public.install_referrals` 쓰기 — 설계 `docs/audit/install-referral-first-open-design-2026-12-02.md`.
 * 마이그레이션: supabase/migrations/20271202140000_install_referrals.sql
 *
 * - 쓰기 실패는 삼킨다(수집 API 는 항상 204).
 * - 같은 설치 키는 처음 값 유지(ignoreDuplicates). 연결은 비어 있을 때만 1회.
 * - 남용 제한 = 로그인 실패 기록과 같은 방식: 인스턴스 분당 60행 · IP 당 시간당 20행. IP 는 메모리 키로만, 저장·로그 안 함.
 * - 연결 안 된 90일 지난 행 삭제는 인스턴스당 1시간에 1회(새 cron 없음).
 */

export const INSTALL_REFERRAL_WRITES_PER_MINUTE = 60;
export const INSTALL_REFERRAL_WRITES_PER_CLIENT_HOUR = 20;
const PRUNE_INTERVAL_MS = 60 * 60_000;
const CLIENT_KEYS_MAX = 5_000;
let lastPruneAt = 0;
let minuteWindowStart = 0;
let minuteWrites = 0;
const clientWrites = new Map<string, { windowStart: number; count: number }>();

export function admitInstallReferralWrite(clientKey: string | null, nowMs: number): boolean {
  if (nowMs - minuteWindowStart >= 60_000) {
    minuteWindowStart = nowMs;
    minuteWrites = 0;
  }
  if (minuteWrites >= INSTALL_REFERRAL_WRITES_PER_MINUTE) return false;
  if (clientKey) {
    const cur = clientWrites.get(clientKey);
    if (!cur || nowMs - cur.windowStart >= 3_600_000) {
      if (clientWrites.size >= CLIENT_KEYS_MAX) clientWrites.clear();
      clientWrites.set(clientKey, { windowStart: nowMs, count: 1 });
    } else {
      if (cur.count >= INSTALL_REFERRAL_WRITES_PER_CLIENT_HOUR) return false;
      cur.count += 1;
    }
  }
  minuteWrites += 1;
  return true;
}

export function resetInstallReferralStoreForTests(): void {
  lastPruneAt = 0;
  minuteWindowStart = 0;
  minuteWrites = 0;
  clientWrites.clear();
}

/** 저장할 행 — 분류는 기존 단일 정의(`install-source.ts`) */
export function buildInstallReferralRow(body: InstallReferralBody) {
  const parsed = parseInstallReferrer(body.available ? body.referrer : "");
  return {
    install_key: body.installKey,
    platform: body.platform,
    source: classifyInstallSource({ platform: body.platform, available: body.available, parsed }),
    utm_source: parsed.utmSource,
    utm_medium: parsed.utmMedium,
    utm_campaign: parsed.utmCampaign,
    utm_content: parsed.utmContent,
    has_gclid: parsed.hasGclid,
    referrer_click_at: body.available ? epochSecondsToIso(body.referrerClickTs) : null,
    install_begin_at: body.available ? epochSecondsToIso(body.installBeginTs) : null,
    app_version: body.appVersion,
  };
}

export async function persistInstallReferral(
  body: InstallReferralBody,
  nowMs: number = Date.now(),
  clientKey: string | null = null,
): Promise<void> {
  if (!admitInstallReferralWrite(clientKey, nowMs)) return;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return;
  try {
    const { error } = await sb
      .from("install_referrals")
      .upsert(buildInstallReferralRow(body), { onConflict: "install_key", ignoreDuplicates: true });
    if (error) console.warn("[install-referral] insert_failed", error.code ?? "");
    if (nowMs - lastPruneAt >= PRUNE_INTERVAL_MS) {
      lastPruneAt = nowMs;
      const cutoff = new Date(nowMs - INSTALL_REFERRAL_UNLINKED_RETENTION_DAYS * 86_400_000).toISOString();
      await sb.from("install_referrals").delete().is("user_id", null).lt("first_open_at", cutoff);
    }
  } catch {
    /* 기록 실패는 무시 */
  }
}

/** 로그인한 회원에 설치 기록 연결 — 비어 있는 행만(이미 다른 회원에 연결됐으면 그대로) */
export async function linkInstallReferral(installKey: string, userId: string, nowMs: number = Date.now()): Promise<void> {
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return;
  try {
    const { error } = await sb
      .from("install_referrals")
      .update({ user_id: userId, linked_at: new Date(nowMs).toISOString() })
      .eq("install_key", installKey)
      .is("user_id", null);
    if (error) console.warn("[install-referral] link_failed", error.code ?? "");
  } catch {
    /* 연결 실패는 무시 */
  }
}
