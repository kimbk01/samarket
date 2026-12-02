/**
 * 발송 내역 › 앱 업데이트 줄 「받은 사람」 — 옛 「업데이트 내역」 탭 받은 사람 창과 같은 정보
 * (`app-release-notice-list.ts` listAppReleaseNoticeRecipients 를 옮김 · 감사 2026-12-02 설계 「앱 업데이트 안내는 발송 내역으로」).
 * 더해진 것: 회원마다 푸시 도착 여부(`notification_deliveries.status='sent'` — 감사 C-1).
 * 묶음 키는 목록과 같다(플랫폼 + 버전 번호, 번호 없는 옛 기록은 번호 없음끼리).
 * 읽기 상한: 안내 1,000행 · 이름·설치 버전은 200명씩.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { authorDisplayName } from "@/lib/admin/notification-campaigns/campaign-list-service";
import { appReleaseGroupKey, parseVersionCode } from "@/lib/admin/notification-history/history-model";

export type AppReleaseHistoryRecipient = {
  user_id: string;
  name: string | null;
  notified_at: string;
  read_at: string | null;
  push_ok: boolean;
  installed_version: string | null;
  installed_seen_at: string | null;
};

export const APP_RELEASE_RECIPIENT_ROW_CAP = 1000;
const CHUNK = 200;

type Raw = {
  user_id: string;
  created_at: string;
  read_at: string | null;
  version_code: string | null;
  version: string | null;
  notification_deliveries: Array<{ status: string | null }> | null;
};

export async function listAppReleaseHistoryRecipients(
  svc: SupabaseClient,
  platform: string,
  versionCode: number | null,
  /** 번호 없는 줄(iOS)의 버전 이름 — 있으면 이름으로 거른다 */
  versionName: string | null = null
): Promise<{ recipients: AppReleaseHistoryRecipient[]; truncated: boolean }> {
  const base = svc
    .from("notification_events")
    .select(
      "user_id, created_at, read_at, version_code:display_payload->legacyMeta->>version_code, version:display_payload->legacyMeta->>version, notification_deliveries(status)"
    )
    .eq("display_payload->legacyMeta->>kind", "app_release")
    .eq("display_payload->legacyMeta->>platform", platform);
  // 버전 거르기는 DB 에서 먼저 — 상한(1,000건)을 플랫폼 전체에 걸면 옛 버전 줄의 받은 사람이 빠진다.
  const name = versionName?.trim() || null;
  const versioned =
    versionCode != null
      ? base.eq("display_payload->legacyMeta->>version_code", String(versionCode))
      : name
        ? base.is("display_payload->legacyMeta->>version_code", null).eq("display_payload->legacyMeta->>version", name)
        : base.is("display_payload->legacyMeta->>version_code", null);
  const { data, error } = await versioned
    .order("created_at", { ascending: false })
    .range(0, APP_RELEASE_RECIPIENT_ROW_CAP - 1);
  if (error) throw new Error(`app_release_recipients_read_failed:${error.message}`);
  const all = (data ?? []) as unknown as Raw[];
  const truncated = all.length >= APP_RELEASE_RECIPIENT_ROW_CAP;
  const want = appReleaseGroupKey(platform, versionCode, versionCode == null ? name : null);
  const notices = all.filter((n) => {
    const code = parseVersionCode(n.version_code);
    return appReleaseGroupKey(platform, code, code == null ? n.version?.trim() || null : null) === want;
  });

  const ids = [...new Set(notices.map((n) => n.user_id))];
  const names = new Map<string, string | null>();
  const installed = new Map<string, { v: string | null; at: string | null }>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const [profiles, devices] = await Promise.all([
      svc.from("profiles").select("id, display_name, nickname, username").in("id", chunk),
      svc
        .from("user_devices")
        .select("user_id, platform, app_version, last_seen_at")
        .in("user_id", chunk)
        .eq("platform", platform)
        .order("last_seen_at", { ascending: false }),
    ]);
    if (profiles.error) throw new Error(`app_release_recipients_profiles_failed:${profiles.error.message}`);
    if (devices.error) throw new Error(`app_release_recipients_devices_failed:${devices.error.message}`);
    for (const p of (profiles.data ?? []) as Array<Record<string, unknown>>) names.set(String(p.id), authorDisplayName(p));
    for (const d of (devices.data ?? []) as Array<Record<string, unknown>>) {
      const uid = String(d.user_id);
      if (installed.has(uid)) continue;
      installed.set(uid, {
        v: typeof d.app_version === "string" ? d.app_version : null,
        at: typeof d.last_seen_at === "string" ? d.last_seen_at : null,
      });
    }
  }
  return {
    truncated,
    recipients: notices.map((n) => ({
      user_id: n.user_id,
      name: names.get(n.user_id) ?? null,
      notified_at: n.created_at,
      read_at: n.read_at,
      push_ok: (n.notification_deliveries ?? []).some((d) => d.status === "sent"),
      installed_version: installed.get(n.user_id)?.v ?? null,
      installed_seen_at: installed.get(n.user_id)?.at ?? null,
    })),
  };
}
