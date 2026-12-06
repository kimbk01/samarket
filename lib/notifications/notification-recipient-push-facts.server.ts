import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { parseExplicitAppLanguage, type AppLanguageCode } from "@/lib/i18n/config";
import { resolveNotificationLanguage } from "@/lib/notifications/notification-user-language";
import type { PreloadedNotificationPreferences } from "@/lib/notifications/web-push-user-settings-gate";
import {
  preferencesFromTableRows,
  pushTargetsFromRows,
  type PreferenceTableRows,
} from "@/lib/push/dispatch/chat-push-facts-batch";
import type { PushTarget } from "@/lib/push/dispatch/push-payload-types";
import { resolvePushEnvironment, type PushEnvironment } from "@/lib/push/push-environment";

/**
 * 2026-12-06 4번 (Owner 「구현 승인」) — 라운지 공감·댓글 알림 받는 사람의 언어·알림 설정·푸시 대상을 DB 함수 1번으로.
 * 예전 8번: 언어 2(`loadNotificationUserLanguage`) + 설정 4(`readNormalizedNotificationPreferenceSnapshot`) + 대상 2(`loadActivePushTargets`).
 * DB 는 행만 돌려주고 판정은 기존 순수 함수(`resolveNotificationLanguage` · `preferencesFromTableRows` · `pushTargetsFromRows`)가 한다.
 * null = 함수 없음(적용 전)·오류·모양 다름 → 호출부는 지금 경로(한 건씩 조회)로 간다.
 * 통화 푸시는 이 함수를 쓰지 않는다. 설계·통화 영향 분석: docs/audit/supabase-request-surge-2026-11-18/notification-recipient-context-call-impact-2026-12-06.md (로컬).
 */
export const NOTIFICATION_RECIPIENT_PUSH_FACTS_RPC = "notification_recipient_push_facts";

export type NotificationRecipientPushFacts = {
  language: AppLanguageCode;
  preferences: PreloadedNotificationPreferences;
  targets: PushTarget[];
};

let missingUntilMs = 0;
const MISSING_RETRY_MS = 5 * 60_000;

export function resetNotificationRecipientPushFactsMissingForTests(): void {
  missingUntilMs = 0;
}

function rowsOf(v: unknown): Record<string, unknown>[] | null {
  if (!Array.isArray(v)) return null;
  return v.filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === "object" && !Array.isArray(r));
}

export async function loadNotificationRecipientPushFacts(
  sb: SupabaseClient,
  userId: string,
  opts?: { environment?: PushEnvironment; now?: Date }
): Promise<NotificationRecipientPushFacts | null> {
  const uid = userId.trim();
  if (!uid) return null;
  if (Date.now() < missingUntilMs) return null;
  const environment = opts?.environment ?? resolvePushEnvironment();
  try {
    const { data, error } = await sb.rpc(NOTIFICATION_RECIPIENT_PUSH_FACTS_RPC, {
      p_user: uid,
      p_environment: environment,
      // loadActivePushTargets 와 같다: 웹 푸시 구독은 production 에서만 읽는다
      p_include_web: environment === "production",
    });
    if (error) {
      const code = String((error as { code?: unknown }).code ?? "");
      const msg = String(error.message ?? "").toLowerCase();
      // 함수 없음(적용 전)·권한 없음 — 알림마다 실패 호출을 더하지 않게 잠시 건너뜀
      if (code === "PGRST202" || code === "42883" || code === "42501" || msg.includes("could not find the function")) {
        missingUntilMs = Date.now() + MISSING_RETRY_MS;
      }
      return null;
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    const o = data as Record<string, unknown>;
    const langSettings = rowsOf(o.lang_settings);
    const ns = rowsOf(o.ns);
    const legacy = rowsOf(o.legacy);
    const owner = rowsOf(o.owner);
    const admin = rowsOf(o.admin);
    const devices = rowsOf(o.devices);
    const web = rowsOf(o.web);
    if (!langSettings || !ns || !legacy || !owner || !admin || !devices || !web) return null;

    // readUserSettingsLanguage: maybeSingle — 행 1개일 때만 값, 0개·2개 이상(오류) = null
    const settingsLanguage =
      langSettings.length === 1 ? parseExplicitAppLanguage(langSettings[0]!.preferred_language) : null;
    const deviceLanguage = parseExplicitAppLanguage(o.lang_device);
    const parts: [PreferenceTableRows, PreferenceTableRows, PreferenceTableRows, PreferenceTableRows] = [
      { rows: ns },
      { rows: legacy },
      { rows: owner },
      { rows: admin },
    ];
    return {
      language: resolveNotificationLanguage(settingsLanguage, deviceLanguage),
      preferences: preferencesFromTableRows(parts, opts?.now ?? new Date()),
      targets: pushTargetsFromRows(devices, web, environment),
    };
  } catch {
    return null;
  }
}
